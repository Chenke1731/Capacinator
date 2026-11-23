/**
 * I19a：审计脱敏的递归覆盖。
 *
 * 旧实现只替换顶层精确键；嵌套 JSON（如 profile.password）与大小写变体
 * （Password）会原样进入审计。本用例锁定递归 + 数组 + 大小写不敏感。
 * 变异自证：把 redactValue 的嵌套分支改回直接返回原值 → 本用例必红。
 */
import { describe, test, expect } from '@jest/globals';
import { buildAuditLogRow } from '../../../../src/server/services/audit/auditEntry';

describe('audit entry redaction (I19a)', () => {
  test('redacts nested objects, arrays and case variants', () => {
    const row = buildAuditLogRow({
      tableName: 'people',
      recordId: 'person-1',
      action: 'UPDATE',
      newValues: {
        name: 'Ada',
        password: 'top-level',
        Password: 'case-variant',
        profile: {
          password: 'nested',
          token: ['token-1', 'token-2'],
          nested: { secret: 'deep' }
        },
        history: [{ token: 'in-array' }, { note: 'kept' }]
      }
    }, ['password', 'token', 'secret']);

    const parsed = JSON.parse(row.new_values!);
    expect(parsed.name).toBe('Ada');
    expect(parsed.password).toBe('[REDACTED]');
    expect(parsed.Password).toBe('[REDACTED]');
    expect(parsed.profile.password).toBe('[REDACTED]');
    // 敏感键本身持有数组时整值替换；非敏感键下的数组才递归（history 证明）
    expect(parsed.profile.token).toBe('[REDACTED]');
    expect(parsed.profile.nested.secret).toBe('[REDACTED]');
    expect(parsed.history[0].token).toBe('[REDACTED]');
    expect(parsed.history[1].note).toBe('kept');
    expect(JSON.stringify(parsed)).not.toContain('top-level');
    expect(JSON.stringify(parsed)).not.toContain('deep');
    expect(JSON.stringify(parsed)).not.toContain('in-array');
  });

  test('redacts key-name variants but leaves common lookalikes readable', () => {
    const row = buildAuditLogRow({
      tableName: 'people',
      recordId: 'person-1',
      action: 'UPDATE',
      newValues: {
        api_key: 'k1',
        access_token: 'k2',
        client_secret: 'k3',
        refreshToken: 'k4',
        passwordHash: 'k5',
        secretValue: 'k6',
        Password: 'k7',
        public_key: 'k8',
        // 非敏感近形：不应被误脱
        keyName: 'sort',
        keyboard: 'kb',
        tokenizer: 'tk',
        tokenCount: 3
      }
    }, ['password', 'token', 'secret', 'key', 'hash']);

    const parsed = JSON.parse(row.new_values!);
    for (const key of ['api_key', 'access_token', 'client_secret', 'refreshToken', 'passwordHash', 'secretValue', 'Password', 'public_key']) {
      if (parsed[key] !== '[REDACTED]') throw new Error(`${key} was not redacted: ${JSON.stringify(parsed[key])}`);
    }
    expect(parsed.keyName).toBe('sort');
    expect(parsed.keyboard).toBe('kb');
    expect(parsed.tokenizer).toBe('tk');
    expect(parsed.tokenCount).toBe(3);
  });

  test('a multi-word configured field stays exact and does not redact its words', () => {
    const row = buildAuditLogRow({
      tableName: 'bank',
      recordId: 'acc-1',
      action: 'CREATE',
      newValues: { bank_account: 'secret-account', account_number: 'ACC-001', amount: 10 }
    }, ['bank_account']);

    const parsed = JSON.parse(row.new_values!);
    expect(parsed.bank_account).toBe('[REDACTED]');
    expect(parsed.account_number).toBe('ACC-001');
    expect(parsed.amount).toBe(10);
  });
});
