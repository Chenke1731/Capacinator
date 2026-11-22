import type { Knex } from 'knex';
import { logger } from '../logging/config.js';
import type { AuditLogRow } from './auditEntry.js';

/**
 * I22 债-1：审计 outbox（D-1）。
 *
 * 写入顺序是「先落 outbox，再投递 audit_log」：只要 enqueue 成功，审计意图
 * 就已经持久化；audit_log 写入失败或进程在投递前退出，行仍会在
 * next_attempt_at 之后被重试。投递成功后删除 outbox 行（队列，不是账本）。
 *
 * 投递是幂等的：audit_log 以 outbox 的 id 为主键，重复投递走
 * ON CONFLICT DO NOTHING，再删 outbox 行。
 */

const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

export interface AuditOutboxRow {
  id: string;
  payload: string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: Date | string;
  created_at: Date | string;
}

export interface DeliverySummary {
  delivered: number;
  failed: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class AuditOutboxService {
  constructor(private readonly db: Knex) {}

  /** Persist the audit intent before any delivery attempt. */
  async enqueue(row: AuditLogRow): Promise<string> {
    await this.db('audit_outbox').insert({
      id: row.id,
      payload: JSON.stringify({ ...row, changed_at: row.changed_at.toISOString() }),
      attempts: 0,
      next_attempt_at: new Date(),
      created_at: new Date(),
    });
    return row.id;
  }

  /**
   * Try to deliver one queued audit row. Returns true when audit_log holds the
   * row (either just inserted or already present). Every DB call after enqueue
   * is inside a failure boundary: a failed pending read leaves the row queued
   * and this method returns false instead of rejecting.
   */
  async deliver(id: string): Promise<boolean> {
    let pending: AuditOutboxRow | undefined;
    try {
      pending = await this.db<AuditOutboxRow>('audit_outbox').where({ id }).first();
    } catch (error) {
      // The row may still be there; we could not even read it. Treat as
      // undelivered so logChange never rejects after a successful enqueue.
      logger.warn('Audit outbox read failed; row left queued for retry', {
        id,
        error: errorMessage(error),
      });
      return false;
    }
    if (!pending) return true; // already delivered

    try {
      const payload = JSON.parse(pending.payload) as AuditLogRow & { changed_at: string };
      await this.db('audit_log')
        .insert({ ...payload, changed_at: new Date(payload.changed_at) })
        .onConflict('id')
        .ignore();
      await this.db('audit_outbox').where({ id }).del();
      return true;
    } catch (error) {
      const attempts = Number(pending.attempts ?? 0) + 1;
      const delay = Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
      try {
        await this.db('audit_outbox').where({ id }).update({
          attempts,
          last_error: errorMessage(error),
          next_attempt_at: new Date(Date.now() + delay),
        });
      } catch (updateError) {
        // The row is still there; only the retry metadata is stale.
        logger.error('Audit outbox retry metadata update failed', updateError instanceof Error ? updateError : undefined, {
          id,
        });
      }
      logger.warn('Audit delivery failed; queued for retry', {
        id,
        attempts,
        retryInMs: delay,
        error: errorMessage(error),
      });
      return false;
    }
  }

  /** Deliver every due row. Call sites: startup, interval, tests. */
  async deliverPending(limit = 50): Promise<DeliverySummary> {
    const due = await this.db<AuditOutboxRow>('audit_outbox')
      .where('next_attempt_at', '<=', new Date())
      .orderBy('created_at')
      .limit(limit);

    let delivered = 0;
    let failed = 0;
    for (const row of due) {
      if (await this.deliver(row.id)) delivered += 1;
      else failed += 1;
    }
    return { delivered, failed };
  }

  /** Pending rows — surfaced by the sweep so a growing backlog is visible. */
  async pendingCount(): Promise<number> {
    const row = (await this.db('audit_outbox').count('* as count').first()) as { count?: number | string } | undefined;
    return Number(row?.count ?? 0);
  }

  /**
   * Background retry loop for the server process. `unref` keeps the timer from
   * holding the process open; shutdown can call the returned stop function.
   * Queue rows are audit intents, not disposable logs: they are retried
   * indefinitely (capped backoff) rather than expired, and a backlog is
   * reported at error level so "audit is down" cannot stay silent.
   */
  startDeliveryLoop(intervalMs = 30_000): () => void {
    const tick = () => {
      void (async () => {
        try {
          const summary = await this.deliverPending();
          const pending = await this.pendingCount();
          if (summary.failed > 0 || pending > 0) {
            logger.error('Audit outbox backlog', undefined, {
              pending,
              failedThisSweep: summary.failed,
            });
          }
        } catch (error) {
          logger.error('Audit outbox delivery sweep failed', error instanceof Error ? error : undefined);
        }
      })();
    };
    tick();
    const timer = setInterval(tick, intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }
}
