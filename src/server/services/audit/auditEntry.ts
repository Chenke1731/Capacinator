import { v4 as uuidv4 } from 'uuid';

/**
 * I22 债-1：审计行的唯一构造入口（AuditService 与 outbox 共用）。
 *
 * 脱敏与 changed_fields 计算必须与原先 AuditService 内联实现逐字一致：
 * outbox 中持久化的是审计行本身，敏感字段在入队前就已替换，重试投递时
 * 不会再接触原始业务数据。
 */
export interface AuditEntryParams {
  tableName: string;
  recordId: string;
  action: string;
  changedBy?: string;
  oldValues?: Record<string, any>;
  newValues?: Record<string, any>;
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
  comment?: string;
}

export interface AuditLogRow {
  id: string;
  table_name: string;
  record_id: string;
  action: string;
  old_values: string | null;
  new_values: string | null;
  changed_fields: string | null;
  changed_by: string | null;
  changed_at: Date;
  request_id: string | null;
  ip_address: string | null;
  user_agent: string | null;
  comment: string | null;
}

/** 把键名拆成小写词段：camelCase / snake_case / kebab-case 都覆盖。 */
function keySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());
}

/**
 * I19a：精确键名匹配会漏掉 `api_key` / `access_token` / `client_secret` /
 * `refreshToken` 这类写法。规则（宁可多脱，但避开明显的元数据字段）：
 *   - 配置的完整字段名（可含下划线，如 bank_account）按整名精确匹配；
 *   - password / secret 作为任一词段出现即脱敏（它们几乎不做元数据前缀）；
 *   - token / hash / key 只在作为末段时才算：覆盖 passwordHash / api_key，
 *     同时放过 tokenCount / hashAlgorithm / keyName 这类计数字段。
 */
function isSensitiveKey(key: string, exact: Set<string>, words: Set<string>): boolean {
  if (exact.has(key.toLowerCase())) return true;
  const segments = keySegments(key);
  if (segments.length === 0) return false;
  const anyPosition = segments.some((segment) => (segment === 'password' || segment === 'secret') && words.has(segment));
  const last = segments[segments.length - 1];
  return anyPosition || words.has(last);
}

function redactValue(value: unknown, exact: Set<string>, words: Set<string>): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, exact, words));
  }
  if (value instanceof Date) {
    return value;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key, exact, words) ? '[REDACTED]' : redactValue(nested, exact, words);
    }
    return out;
  }
  return value;
}

export function filterSensitiveFields(
  values: Record<string, any> | undefined,
  sensitiveFields: string[]
): Record<string, any> | null {
  if (!values) return null;

  // I19a：旧实现只替换顶层精确键，嵌套 JSON / 大小写变体会把敏感值原样
  // 写进审计。递归处理对象与数组；整名精确匹配 + 单词字段按词段匹配。
  const exact = new Set(sensitiveFields.map((field) => field.toLowerCase()));
  const words = new Set(
    sensitiveFields.filter((field) => keySegments(field).length === 1).map((field) => field.toLowerCase())
  );
  return redactValue(values, exact, words) as Record<string, any>;
}

export function getChangedFields(
  oldValues?: Record<string, any>,
  newValues?: Record<string, any>
): string[] | null {
  if (!oldValues || !newValues) return null;

  const changed: string[] = [];
  const allKeys = new Set([...Object.keys(oldValues), ...Object.keys(newValues)]);

  for (const key of allKeys) {
    if (JSON.stringify(oldValues[key]) !== JSON.stringify(newValues[key])) {
      changed.push(key);
    }
  }

  return changed.length > 0 ? changed : null;
}

export function buildAuditLogRow(params: AuditEntryParams, sensitiveFields: string[]): AuditLogRow {
  const filteredOldValues = filterSensitiveFields(params.oldValues, sensitiveFields);
  const filteredNewValues = filterSensitiveFields(params.newValues, sensitiveFields);

  // I01v 交付评审 N5：业务域前缀事件（INTAKE_UPDATE 等）同样应记变更字段
  const isUpdateAction = params.action === 'UPDATE' || String(params.action).endsWith('_UPDATE');
  const changedFields = isUpdateAction
    ? getChangedFields(filteredOldValues || undefined, filteredNewValues || undefined)
    : null;

  return {
    id: uuidv4(),
    table_name: params.tableName,
    record_id: params.recordId,
    action: params.action,
    changed_by: params.changedBy || null,
    old_values: filteredOldValues ? JSON.stringify(filteredOldValues) : null,
    new_values: filteredNewValues ? JSON.stringify(filteredNewValues) : null,
    changed_fields: changedFields ? JSON.stringify(changedFields) : null,
    request_id: params.requestId || null,
    ip_address: params.ipAddress || null,
    user_agent: params.userAgent || null,
    comment: params.comment || null,
    changed_at: new Date(),
  };
}
