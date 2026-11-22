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

export function filterSensitiveFields(
  values: Record<string, any> | undefined,
  sensitiveFields: string[]
): Record<string, any> | null {
  if (!values) return null;

  const filtered = { ...values };
  sensitiveFields.forEach((field) => {
    if (field in filtered) {
      filtered[field] = '[REDACTED]';
    }
  });

  return filtered;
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
