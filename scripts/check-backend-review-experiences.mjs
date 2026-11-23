#!/usr/bin/env node
/**
 * 后端评审经验库完整性检查（docs/backend-review/experiences.md）。
 *
 * 镜像 scripts/check-ui-review-experiences.mjs，仅两点不同：
 * 1. 目标文件为 docs/backend-review/experiences.md；
 * 2. id 格式为 EXP-BNN（B 前缀区分后端域）。
 *
 * 规则（与 backend-reviewer 提示词 §9 对齐）：
 * 1. 每条经验必须有 id/source/class/disposition/status；
 * 2. GUARD 必须有 guard + verification（断言草案与变异自证）；
 * 3. DECISION 必须引用 decision；
 * 4. NIT 必须有 expires，过期未 retired 即失败；
 * 5. 同 class 出现 ≥2 次：禁止 NIT，且必须至少一条 GUARD（同族升级）；
 * 6. status=enforced：guard 不得为 proposed、verification 不得为 pending，
 *    且不得残留 checklist_item（禁止人机双源）。
 * 7. 每个代码围栏必须闭合（2026-11-24 与 UI 检查器同步：最后一条少了收尾的 ``` 时，
 *    整条经验会被静默跳过、检查照过）。
 *
 * 退出码：0 = 通过；1 = 有错误。
 * 用法：node scripts/check-backend-review-experiences.mjs [--selftest]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'docs/backend-review/experiences.md');
const ID_RE = /^EXP-B\d{2,3}$/;
const OPEN_RE = /```yaml exp\r?\n/g;
const BLOCK_RE = /```yaml exp\r?\n([\s\S]*?)```/g;

/** 纯函数：对一段经验库文本跑全部规则，返回 { summary, errors }。 */
export function check(raw) {
  const openings = (raw.match(OPEN_RE) ?? []).length;
  const blocks = [...raw.matchAll(BLOCK_RE)].map((m) => m[1]);

  const entries = blocks.map((block, index) => {
    const entry = { __index: index + 1 };
    for (const line of block.split(/\r?\n/)) {
      const m = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
      if (m) entry[m[1]] = m[2].trim();
    }
    return entry;
  });

  const errors = [];
  const fail = (entry, msg) => {
    errors.push(`${entry.id ?? `#${entry.__index}`}: ${msg}`);
  };

  if (openings !== blocks.length) {
    errors.push(`#围栏: 有 ${openings} 个 \`yaml exp 开头、只匹配到 ${blocks.length} 个闭合块——最后一条或中间某条缺少收尾的 \`\`\`，被静默跳过`);
  }

  const DISPOSITIONS = new Set(['GUARD', 'DECISION', 'NIT']);
  const STATUSES = new Set(['candidate', 'enforced', 'retired']);
  const seenIds = new Set();
  const classCounts = new Map();

  const today = new Date().toISOString().slice(0, 10);

  for (const entry of entries) {
    if (!entry.id) {
      fail(entry, '缺少 id');
      continue;
    }
    if (!ID_RE.test(entry.id)) fail(entry, `id 格式应为 EXP-BNN，实际 ${entry.id}`);
    if (seenIds.has(entry.id)) fail(entry, `id 重复 ${entry.id}`);
    seenIds.add(entry.id);

    for (const key of ['source', 'class', 'disposition', 'status']) {
      if (!entry[key]) fail(entry, `缺少 ${key}`);
    }
    if (entry.disposition && !DISPOSITIONS.has(entry.disposition)) {
      fail(entry, `disposition 非法: ${entry.disposition}（应为 GUARD|DECISION|NIT）`);
    }
    if (entry.status && !STATUSES.has(entry.status)) {
      fail(entry, `status 非法: ${entry.status}（应为 candidate|enforced|retired）`);
    }

    if (entry.class) classCounts.set(entry.class, (classCounts.get(entry.class) ?? 0) + 1);

    if (entry.disposition === 'GUARD') {
      if (!entry.guard) fail(entry, 'GUARD 缺少 guard（断言草案）');
      if (!entry.verification) fail(entry, 'GUARD 缺少 verification（变异自证）');
    }
    if (entry.disposition === 'DECISION' && !entry.decision) {
      fail(entry, 'DECISION 缺少 decision（裁决引用）');
    }
    if (entry.disposition === 'NIT') {
      if (!entry.expires) fail(entry, 'NIT 缺少 expires');
      else if (entry.expires < today && entry.status !== 'retired') {
        fail(entry, `NIT 已过期（${entry.expires}）——必须 retired 或升级`);
      }
    }

    if (entry.status === 'enforced') {
      if (/^proposed/i.test(entry.guard ?? '')) fail(entry, 'enforced 条目 guard 仍为 proposed');
      if (/^pending/i.test(entry.verification ?? '')) fail(entry, 'enforced 条目 verification 仍为 pending');
      if (entry.checklist_item) fail(entry, 'enforced 条目仍残留 checklist_item（禁止人机双源）');
    }
  }

  for (const [cls, count] of classCounts) {
    if (count < 2) continue;
    const family = entries.filter((e) => e.class === cls);
    for (const e of family) {
      if (e.disposition === 'NIT') {
        fail(e, `同族第 ${count} 次禁止 NIT（class=${cls}）——必须升级为 GUARD`);
      }
    }
    if (!family.some((e) => e.disposition === 'GUARD')) {
      fail(family[0], `同族第 ${count} 次必须至少一条 GUARD（class=${cls}）`);
    }
  }

  return {
    summary: {
      entries: entries.length,
      guard: entries.filter((e) => e.disposition === 'GUARD').length,
      decision: entries.filter((e) => e.disposition === 'DECISION').length,
      nit: entries.filter((e) => e.disposition === 'NIT').length,
      enforced: entries.filter((e) => e.status === 'enforced').length,
    },
    errors,
  };
}

function selftest() {
  const good = [
    '```yaml exp',
    'id: EXP-B901',
    'source: selftest',
    'class: selftest-ok',
    'mechanism_slice: a × b',
    'disposition: GUARD',
    'guard: enabled — something.ts',
    'verification: done — mutation red',
    'status: enforced',
    'note: n/a',
    '```',
  ].join('\n');
  const cases = [
    { label: '合法文本零违例', text: good, wantOk: true },
    {
      label: '规则 7：最后一条缺少收尾围栏',
      text: [
        ...good.split('\n'),
        '',
        '```yaml exp',
        'id: EXP-B902',
        'source: selftest',
        'class: selftest-unclosed',
        'disposition: GUARD',
        'guard: g',
        'verification: v',
        'status: candidate',
      ].join('\n'),
      wantError: /围栏/,
    },
    {
      label: '规则 2：GUARD 缺 verification',
      text: good.replace('verification: done — mutation red\n', ''),
      wantError: /缺少 verification/,
    },
    {
      label: '规则 1：缺少 id',
      text: good.replace('id: EXP-B901\n', ''),
      wantError: /缺少 id/,
    },
  ];
  let failed = false;
  for (const c of cases) {
    const { errors } = check(c.text);
    const ok = c.wantOk ? errors.length === 0 : errors.some((e) => c.wantError.test(e));
    if (!ok) {
      failed = true;
      console.error(`✗ selftest「${c.label}」: 期望${c.wantOk ? '零违例' : `命中 /${c.wantError.source}/`}，实际 ${JSON.stringify(errors)}`);
    }
  }
  if (failed) process.exit(1);
  console.log('✓ check-backend-review-experiences selftest passed（规则 7 / 2 / 1 各注入必红；合法文本必绿）');
}

if (process.argv.includes('--selftest')) {
  selftest();
  process.exit(process.exitCode ?? 0);
}

if (!fs.existsSync(file)) {
  console.error(`✗ 经验库不存在: ${path.relative(root, file)}`);
  process.exit(1);
}

const { summary, errors } = check(fs.readFileSync(file, 'utf8'));

console.log(
  `扫描 ${summary.entries} 条经验：GUARD ${summary.guard} / DECISION ${summary.decision} / NIT ${summary.nit}；enforced ${summary.enforced}`
);

if (errors.length > 0) {
  console.error(`✗ ${errors.length} 处违规：`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('PASS — 经验库结构完整');
