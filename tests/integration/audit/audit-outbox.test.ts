/**
 * I22 债-1（P1）/ D-1：审计 outbox 的故障注入与重试验收。
 *
 * 验收口径：业务写提交后，审计写入失败时 2xx 仍然返回，但审计意图必须已经
 * 持久化在 audit_outbox；故障解除后由投递器补写 audit_log 并清空队列。
 * 变异自证：把 AuditService.logChange 的 outbox 写入去掉，本文件第一条用例
 * 会以"outbox 无行"失败（审计永久丢失）。
 */
import { describe, test, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import express, { type Express } from 'express';
import supertest from 'supertest';
import { db } from '../setup';
import { AuditService, type AuditConfig } from '../../../src/server/services/audit/AuditService';
import { AuditOutboxService } from '../../../src/server/services/audit/AuditOutboxService';
import { createEnhancedAuditMiddleware } from '../../../src/server/middleware/enhancedAuditMiddleware';

jest.mock('../../../src/server/config/index.js', () => ({
  getAuditConfig: () => ({
    maxHistoryEntries: 1000,
    retentionDays: 365,
    sensitiveFields: ['password'],
    enabledTables: ['people'],
  }),
  isTableAudited: (tableName: string) => tableName === 'people',
  getConfig: () => ({
    env: 'test',
    isProduction: false,
    isDevelopment: false,
    isTest: true,
    isE2E: false,
    logging: { level: 'error', serviceName: 'test', enableTestLogs: false },
    audit: { enabled: true, maxHistoryEntries: 1000, retentionDays: 365, sensitiveFields: ['password'], enabledTables: ['people'] },
  }),
  isAuditEnabled: () => true,
}));

const auditConfig: AuditConfig = {
  maxHistoryEntries: 1000,
  retentionDays: 365,
  sensitiveFields: ['password'],
  enabledTables: ['people'],
};

const PROBE_TABLE = 'audit_outbox_probe';

async function failAuditInserts(): Promise<void> {
  await db.raw(
    `CREATE TRIGGER audit_log_fail_probe BEFORE INSERT ON audit_log
     BEGIN SELECT RAISE(ABORT, 'injected audit_log failure'); END`
  );
}

async function healAuditInserts(): Promise<void> {
  await db.raw('DROP TRIGGER IF EXISTS audit_log_fail_probe');
}

async function queueProbe(overrides: Partial<Parameters<AuditService['logChange']>[0]> = {}) {
  const service = new AuditService(db, auditConfig);
  return service.logChange({
    tableName: PROBE_TABLE,
    recordId: 'probe-1',
    action: 'CREATE',
    changedBy: 'probe-user',
    newValues: { name: 'probe', password: 'secret-value' },
    comment: 'outbox fault injection',
    ...overrides,
  });
}

beforeAll(() => {
  // Nothing to do: the shared integration DB is built from the migration chain,
  // which now includes 079_audit_outbox.
});

beforeEach(async () => {
  await healAuditInserts();
  await db('audit_outbox').del();
  await db('audit_log').where('table_name', PROBE_TABLE).del();
});

afterAll(async () => {
  // The shared in-memory DB is destroyed by tests/integration/setup.ts; no
  // cross-file cleanup is needed here (and querying after destroy would race).
});

describe('audit outbox (I22 债-1)', () => {
  test('an audit_log failure keeps the intent durably in audit_outbox', async () => {
    await failAuditInserts();

    const auditId = await queueProbe();
    expect(auditId).toBeTruthy();

    const queued = await db('audit_outbox').where({ id: auditId }).first();
    expect(queued).toBeTruthy();
    expect(queued.attempts).toBe(1);
    expect(String(queued.last_error)).toMatch(/injected audit_log failure/);
    expect(await db('audit_log').where({ id: auditId }).first()).toBeFalsy();
  });

  test('redaction happens before enqueue, not at delivery time', async () => {
    await failAuditInserts();

    const auditId = await queueProbe();
    const queued = await db('audit_outbox').where({ id: auditId }).first();
    const payload = JSON.parse(queued.payload);
    expect(payload.new_values).toContain('[REDACTED]');
    expect(payload.new_values).not.toContain('secret-value');
  });

  test('the queued audit is delivered after the fault is cleared, then the queue row is removed', async () => {
    await failAuditInserts();
    const auditId = await queueProbe();
    await healAuditInserts();

    const outbox = new AuditOutboxService(db);

    // Backoff means the row is not due immediately.
    const early = await outbox.deliverPending();
    expect(early.delivered).toBe(0);

    await db('audit_outbox').where({ id: auditId }).update({ next_attempt_at: new Date(Date.now() - 1000) });
    const summary = await outbox.deliverPending();
    expect(summary).toEqual({ delivered: 1, failed: 0 });

    const delivered = await db('audit_log').where({ id: auditId }).first();
    expect(delivered).toBeTruthy();
    expect(delivered.table_name).toBe(PROBE_TABLE);
    expect(JSON.parse(delivered.new_values)).toEqual({ name: 'probe', password: '[REDACTED]' });
    expect(await db('audit_outbox').where({ id: auditId }).first()).toBeFalsy();
  });

  test('delivery is idempotent when audit_log already holds the row', async () => {
    await failAuditInserts();
    const auditId = await queueProbe();
    const queued = await db('audit_outbox').where({ id: auditId }).first();
    await healAuditInserts();

    // Simulate a crash after audit_log insert but before the outbox delete.
    const payload = JSON.parse(queued.payload);
    await db('audit_log').insert({ ...payload, changed_at: new Date(payload.changed_at) });
    await db('audit_outbox').where({ id: auditId }).update({ next_attempt_at: new Date(Date.now() - 1000) });

    const summary = await new AuditOutboxService(db).deliverPending();
    expect(summary).toEqual({ delivered: 1, failed: 0 });
    expect(await db('audit_log').where({ id: auditId })).toHaveLength(1);
    expect(await db('audit_outbox').where({ id: auditId }).first()).toBeFalsy();
  });

  test('the middleware path keeps a durable outbox row when audit_log fails (2xx kept)', async () => {
    await failAuditInserts();

    const app: Express = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).user = { id: 'probe-user' };
      (req as any).requestId = 'probe-request';
      (req as any).logger = { info() {}, debug() {}, warn() {}, error() {} };
      next();
    });
    app.use(createEnhancedAuditMiddleware(db));
    app.post('/api/probe-writes', async (req, res) => {
      // The business write is already committed before the audit call, exactly
      // like the controllers that await logAuditEvent after their transaction.
      await (req as any).logAuditEvent(
        'people',
        'probe-person',
        'UPDATE',
        { password: 'old-secret' },
        { password: 'new-secret' },
        '2xx invariant probe'
      );
      res.status(201).json({ data: { id: 'probe-person' } });
    });

    const response = await supertest(app)
      .post('/api/probe-writes')
      .send({ name: 'probe' })
      .timeout(3000);

    expect(response.status).toBe(201);

    const queued = (await db('audit_outbox')).find(
      (row: { payload: string }) => JSON.parse(row.payload).record_id === 'probe-person'
    );
    expect(queued).toBeTruthy();
    expect(await db('audit_log').where({ record_id: 'probe-person' }).first()).toBeFalsy();
  });
});
