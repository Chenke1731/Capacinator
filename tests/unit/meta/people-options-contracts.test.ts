/**
 * 「按接口不返回的字段筛人」这一族的源码契约（I26，2026-11-23）。
 *
 * 现象：「上级」「负责人」四个下拉（ProjectModal / PersonModal / PersonNew / ProjectNew）按
 * "角色名含 manager / owner / lead"或 `is_supervisor` 筛人，而人员列表接口不返回 `roles`、
 * 也没有 `is_supervisor`——筛出来永远是空的（「添加人员」的上级只有"无"）。
 *
 * 两层，会红的原因不同：
 *  1) 全库扫描：client/src 里不得再出现这类旧筛法谓词（角色名子串匹配、`is_supervisor === true`、
 *     `can_own_projects === true`）——新增一处即红；
 *  2) 接线：四个消费方都必须从 lib/peopleOptions 取候选——"不筛掉人、只排序"只有这一处实现。
 * 放 tests/unit/meta：要读源文件，client 的类型检查不含 node 类型。
 * 变异自证：在任一组件里加回一句 `person.is_supervisor === true` → 第 1 层红；把某个消费方的
 * import 去掉 → 第 2 层红。
 */
import { describe, test } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'client/src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === '__tests__' || name === '__fixtures__') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const files = walk(SRC).map((full) => ({ rel: relative(ROOT, full), text: readFileSync(full, 'utf8') }));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// 旧筛法的形状：按角色名子串、按人员接口并不返回的布尔标记
const LEGACY = [
  /role_name\?\.toLowerCase\(\)\.includes\(\s*['"](manager|owner|lead|senior)['"]\s*\)/,
  /\bis_supervisor\s*===?\s*true\b/,
  /\bcan_own_projects\s*===?\s*true\b/,
  /suitable_project_types\?\.includes\(/,
];

const CONSUMERS = [
  'client/src/components/modals/ProjectModal.tsx',
  'client/src/components/modals/PersonModal.tsx',
  'client/src/pages/PersonNew.tsx',
  'client/src/pages/ProjectNew.tsx',
];

describe('people candidates are derived from fields the people API really returns (I26)', () => {
  test('no legacy filter predicate remains anywhere in client/src', () => {
    const hits: string[] = [];
    for (const f of files) {
      if (f.rel.endsWith('lib/peopleOptions.ts')) continue; // 共用推导自己可以看 is_supervisor（接口将来返回时算上级）
      const lines = strip(f.text).split('\n');
      lines.forEach((line, i) => {
        if (LEGACY.some((re) => re.test(line))) hits.push(`${f.rel}:${i + 1}  ${line.trim().slice(0, 110)}`);
      });
    }
    if (hits.length) throw new Error(`legacy people filters found:\n${hits.join('\n')}`);
  });

  test('every supervisor / owner dropdown takes its candidates from lib/peopleOptions', () => {
    const missing = CONSUMERS.filter((rel) => {
      const text = files.find((f) => f.rel === rel)?.text ?? '';
      return !/from\s+['"][^'"]*lib\/peopleOptions['"]/.test(text);
    });
    const helperMissing = CONSUMERS.filter((rel) => {
      const text = files.find((f) => f.rel === rel)?.text ?? '';
      return !/supervisorCandidates\(|ownerCandidates\(/.test(text);
    });
    if (missing.length) throw new Error(`not importing lib/peopleOptions: ${missing.join(', ')}`);
    if (helperMissing.length) throw new Error(`not calling supervisorCandidates / ownerCandidates: ${helperMissing.join(', ')}`);
  });

  test('the shared helper only reads fields the people list endpoint returns', () => {
    const helper = files.find((f) => f.rel === 'client/src/lib/peopleOptions.ts');
    if (!helper) throw new Error('client/src/lib/peopleOptions.ts is missing');
    // 人员列表接口的字段见 src/server 的 people 列表；这里只拦"又去读 roles / title 必有值"的回潮
    if (/\.roles\b/.test(strip(helper.text))) throw new Error('peopleOptions.ts reads person.roles — the people list endpoint does not return it');
  });
});
