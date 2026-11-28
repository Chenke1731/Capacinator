#!/usr/bin/env tsx
/**
 * I56 一次性回填：把旧自定义关键日期映射到六节点检查清单。
 *
 * 规则（2026-11-28）：
 * - 只映射中间节点；开工/结项锁定，不自动改。
 * - 先映射“联调/交付件评审”，再映射“提测/转测”；提测必须不早于已排期的联调，
 *   否则保留为自定义节点（用户已确认顺序：联调 → 转测）。
 * - 固定节点已排期的不覆盖；同一类型只取第一条可映射记录，其余保留自定义。
 * - 默认 dry-run；--apply 落库。
 *
 * 用法：
 *   npx tsx scripts/backfill-iteration-checklist.ts
 *   npx tsx scripts/backfill-iteration-checklist.ts --apply
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { db } from '../src/server/database/index.js';

const MAP: Record<string, string> = {
  联调: 'integration',
  联调开始: 'integration',
  集成: 'integration',
  方案评审: 'deliverable_review',
  交付件评审: 'deliverable_review',
  提测: 'test_handoff',
  转测: 'test_handoff',
  测试: 'test_handoff',
};

const parse = () => ({ apply: process.argv.includes('--apply') });

async function main() {
  const { apply } = parse();
  const iterations = await db('iterations').select('id', 'name', 'start_date', 'end_date').orderBy('start_date');
  const plan: Array<{ iteration: string; type: string; label: string; date: string; customId: string }> = [];

  for (const it of iterations) {
    const rows = await db('iteration_milestones').where({ iteration_id: it.id }).orderBy('position');
    const fixed = new Map(rows.filter((r: any) => r.node_type).map((r: any) => [r.node_type, r]));
    const used = new Set<string>();
    const dates = new Map<string, string>();
    for (const [type, row] of fixed) if (!row.unscheduled) dates.set(type, row.date);
    const customs = rows.filter((r: any) => !r.node_type);

    const tryMap = (custom: any, type: string) => {
      if (used.has(type)) return false;
      const target = fixed.get(type);
      if (!target || !target.unscheduled) return false;
      if (custom.date < it.start_date || custom.date > it.end_date) return false;
      // 联调不能晚于已排期的转测；交付件评审不能晚于已排期的 Code/联调/转测。
      const later = type === 'integration' ? dates.get('test_handoff')
        : type === 'deliverable_review' ? (dates.get('code') ?? dates.get('integration') ?? dates.get('test_handoff'))
        : null;
      if (later && custom.date > later) return false;
      // 提测必须不早于已排期的联调；联调未排期时也保留为自定义。
      if (type === 'test_handoff') {
        const integrationDate = dates.get('integration');
        if (!integrationDate || custom.date < integrationDate) return false;
      }
      used.add(type);
      dates.set(type, custom.date);
      plan.push({ iteration: it.name, type, label: custom.label, date: custom.date, customId: custom.id });
      return true;
    };

    for (const custom of customs) {
      const type = MAP[String(custom.label).trim()];
      if (type === 'integration' || type === 'deliverable_review') tryMap(custom, type);
    }
    for (const custom of customs) {
      const type = MAP[String(custom.label).trim()];
      if (type === 'test_handoff') tryMap(custom, type);
    }
  }

  if (!plan.length) {
    console.log('没有可映射的旧关键日期。');
    return;
  }
  console.table(plan);
  if (!apply) {
    console.log(`\nDRY-RUN：${plan.length} 条可映射；加 --apply 落库。`);
    return;
  }

  await db.transaction(async (trx: any) => {
    for (const item of plan) {
      const it = iterations.find((x) => x.name === item.iteration);
      if (!it) continue;
      await trx('iteration_milestones')
        .where({ iteration_id: it.id, node_type: item.type })
        .update({ date: item.date, unscheduled: 0, updated_at: new Date() });
      await trx('iteration_milestones').where({ id: item.customId }).del();
    }
  });
  console.log(`\nAPPLIED：${plan.length} 条已映射，旧自定义行已删除。`);
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
