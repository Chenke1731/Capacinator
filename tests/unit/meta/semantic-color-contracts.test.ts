/**
 * 语义颜色工具类契约（2026-11-23，"保存提示条透明"事故沉淀）。
 *
 * 现象：bg-background / text-muted-foreground / bg-popover 这类语义工具类全站约
 * 500 处使用，自 2025-07 迁移 Tailwind v4 起一条规则都没生成过——v4 是 CSS 优先
 * 配置，不读 tailwind.config.js 的 theme.extend.colors。只靠它们上色的元素（保存
 * 提示条、下拉菜单、标签页轨道…）因此一直是透明的；项目自己的未分层样式兜住了
 * 大部分页面，所以各层视觉守卫全绿、16 个月没人发现。
 *
 * 守卫限度：守"源码里用到的语义类一定有规则""映射一定指向双主题都定义的令牌"
 * "三个文字色类全站只有一个定义"；守不住"映射的取值好不好看"（人眼与 verify-states）。
 *
 * 三层 oracle，各自会红的原因不同：
 *  1) 编译层（机制本身）：用项目自己的 postcss 配置真编译 globals.css，源码里出现
 *     过的每个语义类，产物里必须有对应规则——@theme 块被删/改成非 inline/工具
 *     升级改了行为，这层红；
 *  2) 映射层：@theme inline 里每个 --color-* 指向的令牌，必须在 index.css 的浅色
 *     与深色两个令牌块里都有定义——指到 --primary-light 这类从未定义的名字，
 *     规则生成了但 computed 仍是透明，只有这层红；
 *  3) 归属层：.text-primary / .text-secondary / .text-destructive 全站只在
 *     index.css 定义一次——页面样式再定义会随加载顺序覆盖（.text-primary 曾在
 *     Import.css 里取正文色）。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const root = process.cwd();
const globalsCss = readFileSync(join(root, 'client/src/globals.css'), 'utf8');
const indexCss = readFileSync(join(root, 'client/src/index.css'), 'utf8');

const SEMANTIC = 'background|foreground|popover|card|primary|secondary|muted|accent|destructive|border|input|ring';
const CORE = new RegExp(
  `\\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|placeholder|caret|accent|shadow|decoration|border-[trblxy])` +
    `-(${SEMANTIC})(?:-foreground)?(?:\\/\\d+)?(?![\\w-]|\\/)`,
  'g',
);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !/__tests__|__fixtures__/.test(full)) {
      out.push(full);
    }
  }
  return out;
}

/** 源码（非测试、非夹具）里出现过的语义类核心形式，含变体前缀所在的那一个。 */
function semanticTokensInSource(): Set<string> {
  const tokens = new Set<string>();
  for (const file of walk(join(root, 'client/src'))) {
    for (const m of readFileSync(file, 'utf8').matchAll(CORE)) tokens.add(m[0]);
  }
  return tokens;
}

/** Tailwind 产物里类名的写法（/ → \/）；再转成正则字面量。 */
const classPattern = (token: string) => {
  const escaped = token.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
  return new RegExp(`${escaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
};

function themeBlock(selectorStart: string): string {
  const at = indexCss.indexOf(selectorStart);
  if (at < 0) throw new Error(`block not found: ${selectorStart}`);
  const open = indexCss.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < indexCss.length; i += 1) {
    if (indexCss[i] === '{') depth += 1;
    if (indexCss[i] === '}') {
      depth -= 1;
      if (depth === 0) return indexCss.slice(open + 1, i);
    }
  }
  throw new Error(`unterminated block: ${selectorStart}`);
}

async function compileTailwind(): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postcss = require('postcss');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const tailwind = require('@tailwindcss/postcss');
  const from = join(root, 'client/src/globals.css');
  const result = await postcss([tailwind({ base: root })]).process(globalsCss, { from });
  return result.css;
}

describe('semantic color utilities are really generated', () => {
  const tokens = semanticTokensInSource();

  test('source actually uses semantic utilities (otherwise this guard proves nothing)', () => {
    expect(tokens.size).toBeGreaterThan(20);
    expect(tokens.has('bg-background')).toBe(true);
    expect(tokens.has('text-muted-foreground')).toBe(true);
  });

  test('every semantic utility used in source has a generated rule (compile oracle)', async () => {
    const compiled = await compileTailwind();
    const missing = [...tokens].filter((t) => !classPattern(t).test(compiled));
    if (missing.length) throw new Error(`no generated rule for: ${missing.join(', ')}`);
    expect(missing).toEqual([]);
    // 抽查两类取值形态：不透明类指向令牌、带透明度的类走 color-mix。
    expect(compiled).toMatch(/\.bg-background\s*\{\s*background-color:\s*var\(--bg-primary\)/);
    expect(compiled).toMatch(/color-mix\(in oklab,\s*var\(--bg-tertiary\)\s*50%,\s*transparent\)/);
  }, 120_000);

  test('@theme inline maps every semantic name to a token defined in both themes', () => {
    const at = globalsCss.indexOf('@theme inline {');
    if (at < 0) throw new Error('globals.css has no "@theme inline {" block');
    const open = globalsCss.indexOf('{', at);
    const close = globalsCss.indexOf('\n}', open);
    const block = globalsCss.slice(open + 1, close);
    const entries = [...block.matchAll(/--color-([a-z-]+):\s*var\(--([a-z0-9-]+)\)/g)];
    const light = themeBlock(':root,\n[data-theme="light"] {');
    const dark = themeBlock('[data-theme="dark"] {');
    const problems: string[] = [];
    for (const [, name, token] of entries) {
      const re = new RegExp(`(?:^|\\n)\\s*--${token}\\s*:`);
      if (!re.test(light)) problems.push(`--color-${name} → --${token} not defined in light block`);
      if (!re.test(dark)) problems.push(`--color-${name} → --${token} not defined in dark block`);
    }
    if (problems.length) throw new Error(problems.join('; '));
    // 名字齐备：三个主题定义（globals/tailwind.config/theme-config）里出现过的语义名都要有映射。
    for (const name of SEMANTIC.split('|')) {
      expect(entries.map((e) => e[1])).toContain(name);
    }
    for (const fg of ['card', 'popover', 'primary', 'secondary', 'muted', 'accent', 'destructive']) {
      expect(entries.map((e) => e[1])).toContain(`${fg}-foreground`);
    }
  }, 30_000);

  test('text-role classes (.text-primary/.text-secondary/.text-destructive) have exactly one owner', () => {
    const defs: Record<string, string[]> = { primary: [], secondary: [], destructive: [] };
    for (const file of walkCss(join(root, 'client/src'))) {
      const css = readFileSync(file, 'utf8');
      for (const m of css.matchAll(/^\s*\.text-(primary|secondary|destructive)\s*\{/gm)) {
        defs[m[1]].push(relative(root, file));
      }
    }
    for (const [name, owners] of Object.entries(defs)) {
      if (owners.length !== 1 || owners[0] !== 'client/src/index.css') {
        throw new Error(`.text-${name} owners: ${owners.join(', ') || '(none)'} — expected only client/src/index.css`);
      }
    }
    expect(defs.primary).toEqual(['client/src/index.css']);
    // 取值：作文字用时走"前景版"令牌（深色主题下与作实心底的取值不同）。
    expect(indexCss).toMatch(/\.text-primary\s*\{\s*color:\s*var\(--primary-text\)/);
    expect(indexCss).toMatch(/\.text-destructive\s*\{\s*color:\s*var\(--status-danger-text\)/);
    expect(indexCss).toMatch(/\.text-secondary\s*\{\s*color:\s*var\(--text-secondary\)/);
  });
});

function walkCss(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules') continue;
      walkCss(full, out);
    } else if (name.endsWith('.css')) out.push(full);
  }
  return out;
}
