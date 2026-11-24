#!/usr/bin/env node
/**
 * 弹窗底部按钮检查（2026-11-24，I33：弹窗内容超过视口时「取消 / 创建」被滚到可视区外）
 *
 * 机制切片：视口 × 浏览器字号 × 弹窗内容高度——弹窗是否滚动态取决于这三个量的组合，
 * 默认条件下的状态检查与像素对照都碰不到"内容比窗口高"的弹窗。
 * 触发时机：批末档（改到弹窗原语或弹窗组件时，verify-tier T1）与里程碑档（T2，无条件）。
 *
 * 断言：
 *  D0 弹窗打得开、且带共享底部操作区（.dialog-footer）——入口改名或去掉 DialogFooter 即红，
 *     防止清单空转。
 *  D1 不滚动就能看到：底部操作区里的按钮全部完整落在可视区内。
 *  D2 滚到底不跳：弹窗可滚动时，操作区在"滚动条=0"与"滚动条=末尾"两个位置的下沿相差 ≤ 1.5px。
 *  D3 不滚动的弹窗里操作区在原位：操作区是弹窗最后一个盒子时，它下沿到弹窗内沿的距离
 *     = 弹窗底部内边距（贴底偏移写错会把按钮整体抬高，按钮仍可见，D1 看不见）。
 *
 * 三种条件各量一遍：使用者（1912×936、根字号 20px）、标准（1600×900、16px）、
 * 小窗口（1366×768、16px）。
 *
 * 用法：
 *   node scripts/check-dialog-footers.mjs              # 检查（有问题 exit 1）
 *   node scripts/check-dialog-footers.mjs --selftest   # 自证：干净必绿；去掉贴底 / 让尾部留白回来 必红
 *   ONLY=people,locations node scripts/check-dialog-footers.mjs   # 调试：按路径关键字过滤
 * 前置：开发栈在跑（UI_AUDIT_BASE=3120 / UI_AUDIT_API=3110）。只读：非 GET 请求一律中止
 *（直接读开发库而不是回放录制——弹窗里的行数与字段数要跟真实数据走）。
 */
import { chromium } from 'playwright';
import { auditEnvironment, authenticate } from './lib/ui-profiles.mjs';

const SELFTEST = process.argv.includes('--selftest');
const WORKERS = Number(process.env.WORKERS || 3);
const CONDITIONS = [
  { name: 'user', width: 1912, height: 936, root: 20 },
  { name: 'standard', width: 1600, height: 900, root: 16 },
  { name: 'small', width: 1366, height: 768, root: 16 },
];
/** 自证用注入：每份对应一条断言的"原缺陷形态"。 */
const INJECT = {
  // D1：去掉贴底（整个弹窗一起滚动，操作区跟着内容走）
  noSticky: '.dialog-footer { position: static !important; }',
  // D2：包装层的尾部留白回来、操作区不再自带这段留白（滚到底时操作区上跳）
  trailing: '.dialog-content > .py-4:has(> form > .dialog-footer:last-child) { padding-bottom: 1rem !important; } .dialog-content > .py-4 > form > .dialog-footer:last-child { padding-bottom: 0 !important; }',
  // D3：贴底偏移不是 0——不滚动的弹窗里操作区被整体抬高（按钮仍在可视区，D1 看不见）
  lift: '.dialog-footer { bottom: 1.5rem !important; }',
};

/** 弹窗族：[页面, 入口按钮的可访问名, 标签]。入口 = 打开弹窗的按钮（文字或 aria-label）。 */
async function family(token) {
  const res = await fetch(`${auditEnvironment.api}/api/projects?limit=1`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`cannot read a project id for the dialog family (HTTP ${res.status})`);
  const body = await res.json();
  const list = body.data?.data ?? body.data ?? body;
  const project = Array.isArray(list) ? list[0] : list?.items?.[0];
  if (!project?.id) throw new Error('no project available for the dialog family');
  return [
    ['/projects?tab=demand', /^新增需求$/, '需求-新增'],
    ['/projects?tab=demand', /^编辑$/, '需求-编辑'],
    ['/people?tab=people', /^添加人员$/, '人员-新增'],
    ['/people?tab=people', /^编辑$/, '人员-编辑'],
    ['/assignments', /^新建分配$/, '分配-新建'],
    ['/assignments', /^编辑$/, '分配-编辑'],
    ['/projects?tab=types', /^添加项目类型$/, '项目类型'],
    ['/projects?tab=components', /^新增组件$/, '组件'],
    ['/projects?tab=intake', /^录入$/, '快速录入'],
    // IntakeTriageDialog（收件箱"转为事项"）不在此列：入口只在 status=new 的行上出现，开发库里
    // 当前没有这种行，造一条要写库。它的操作区已挂 .dialog-footer，与快速录入同一条规则。
    ['/scenarios', /^新建场景$/, '场景-新建'],
    ['/scenarios', /^编辑场景$/, '场景-编辑'],
    ['/scenarios', /^比较场景$/, '场景-比较'],
    ['/locations', /^添加地点$/, '地点'],
    [`/projects/${project.id}`, /添加阶段/, '阶段-添加'],
  ];
}

const MEASURE = `const ds = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter((d) => { const r = d.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
if (!ds.length) return { opened: false };
const d = ds[ds.length - 1];
const f = d.querySelector('.dialog-footer');
if (!f) return { opened: true, footer: false, title: (d.querySelector('h2')?.textContent || '').trim().slice(0, 20) };
const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const btns = [...f.querySelectorAll('button')].filter(shown);
const rects = btns.map((b) => b.getBoundingClientRect());
const inView = rects.length > 0 && rects.every((q) => q.bottom <= innerHeight + 0.5 && q.top >= -0.5 && q.right <= innerWidth + 0.5 && q.left >= -0.5);
const scrollable = d.scrollHeight > d.clientHeight + 1;
const atStart = f.getBoundingClientRect().bottom;
let atEnd = atStart;
if (scrollable) { const top = d.scrollTop; d.scrollTop = d.scrollHeight; atEnd = f.getBoundingClientRect().bottom; d.scrollTop = top; }
// D3：操作区是不是弹窗里的最后一个盒子（往上每一层都没有排在它后面的兄弟）
let last = true;
for (let p = f; p && p !== d && last; p = p.parentElement) {
  for (let s = p.nextElementSibling; s; s = s.nextElementSibling) { const r = s.getBoundingClientRect(); if (r.height > 0 && getComputedStyle(s).position !== 'absolute') last = false; }
}
const dcs = getComputedStyle(d);
const gapBelow = d.getBoundingClientRect().bottom - parseFloat(dcs.borderBottomWidth) - f.getBoundingClientRect().bottom;
return {
  opened: true, footer: true, title: (d.querySelector('h2')?.textContent || '').trim().slice(0, 20),
  buttons: btns.map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 8)),
  footerTop: Math.min(...rects.map((q) => q.top)), footerBottom: Math.max(...rects.map((q) => q.bottom)), viewportH: innerHeight,
  inView, scrollable, atStart, atEnd, last, gapBelow, padBottom: parseFloat(dcs.paddingBottom),
};`;

/** 打开一个弹窗并量测。任务 = { page, trigger, condition, inject }；返回 { bad: string[] }。 */
async function measure({ browser, auth, page, trigger, condition, inject = [] }) {
  const context = await browser.newContext({ viewport: { width: condition.width, height: condition.height }, deviceScaleFactor: 1, locale: 'zh-CN' });
  try {
    await context.addInitScript(({ user, token }) => {
      localStorage.setItem('capacinator_current_user', JSON.stringify(user));
      localStorage.setItem('auth_token', token);
      localStorage.setItem('capacinator-language', 'zh-CN');
      localStorage.setItem('theme', 'light');
    }, { user: auth.user, token: auth.accessToken });
    await context.route('**/api/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
    const tab = await context.newPage();
    await tab.goto(`${auditEnvironment.base}${page}`, { waitUntil: 'networkidle', timeout: 45000 });
    await tab.waitForTimeout(1100);
    await tab.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
    for (const css of inject) await tab.addStyleTag({ content: css });
    // 字号在点开弹窗之前设好：弹窗的尺寸从第一步就按目标字号排
    await tab.evaluate((r) => { document.documentElement.style.fontSize = `${r}px`; }, condition.root);
    await tab.waitForTimeout(250);
    const triggerLocator = tab.locator('main').getByRole('button', { name: trigger }).first();
    if (!(await triggerLocator.count())) return { bad: [`C0 找不到入口按钮「${String(trigger)}」：${page}`] };
    await triggerLocator.scrollIntoViewIfNeeded();
    await triggerLocator.click({ timeout: 3000 });
    await tab.waitForTimeout(650);
    const m = await tab.evaluate(new Function(MEASURE));
    if (!m.opened) return { bad: [`C0 点了「${String(trigger)}」没有弹窗打开：${page}`] };
    if (!m.footer) return { bad: [`C0 「${m.title}」没有共享底部操作区（.dialog-footer）：入口 ${String(trigger)}`] };
    const bad = [];
    if (!m.inView) bad.push(`D1 底部按钮不滚动看不到「${m.buttons.join('/')}」：按钮下沿 ${Math.round(m.footerBottom)} / 窗口高 ${m.viewportH}`);
    if (m.scrollable && Math.abs(m.atEnd - m.atStart) > 1.5) bad.push(`D2 滚到底时操作区跳了 ${Math.abs(m.atEnd - m.atStart).toFixed(1)}px「${m.buttons.join('/')}」`);
    // D3 只对"不滚动且操作区是最后一个盒子"的弹窗成立：这时它下沿到弹窗内沿的距离就是弹窗的
    // 底部内边距。贴底偏移写错（bottom 不是 0）会把这类弹窗里的按钮整体抬高，按钮仍在可视区，
    // D1 看不见。
    if (!m.scrollable && m.last && Math.abs(m.gapBelow - m.padBottom) > 1.5) {
      bad.push(`D3 不滚动的弹窗里操作区不在原位：下沿到弹窗内沿 ${m.gapBelow.toFixed(1)}px，应为底部内边距 ${m.padBottom.toFixed(1)}px「${m.buttons.join('/')}」`);
    }
    return { bad, found: true, scrollable: m.scrollable };
  } finally {
    await context.close();
  }
}

/** 固定大小的工人池。 */
async function runJobs(browser, auth, jobs) {
  const results = new Array(jobs.length);
  let next = 0;
  const started = Date.now();
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      try {
        results[index] = await measure({ browser, auth, ...jobs[index] });
      } catch (error) {
        results[index] = { bad: [`C0 量测失败：${String(error.message).split('\n')[0].slice(0, 120)}`] };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(WORKERS, jobs.length) }, worker));
  return { results, wall: (Date.now() - started) / 1000 };
}

const browser = await chromium.launch({ executablePath: auditEnvironment.chrome });
const auth = await authenticate();
let failed = 0;
try {
  if (SELFTEST) {
    const entries = await family(auth.accessToken);
    const tall = entries.find(([, , label]) => label === '需求-新增');
    const short = entries.find(([, , label]) => label === '地点');
    const user = CONDITIONS[0];
    const cases = [
      { name: '干净（需求-新增 + 地点，使用者与标准条件）', jobs: [tallToJob(tall, user), tallToJob(short, CONDITIONS[1])], mustRed: [], mustGreen: true },
      { name: '去掉贴底', job: tallToJob(tall, user, { inject: [INJECT.noSticky] }), mustRed: ['D1'] },
      { name: '尾部留白回来（滚到底跳）', job: tallToJob(tall, CONDITIONS[2], { inject: [INJECT.trailing] }), mustRed: ['D2'] },
      // 这一条同时证明 D3 不是空转：不滚动的弹窗被抬高时 D1 看不见，只有 D3 会报
      { name: '贴底偏移写成 1.5rem（不滚动的弹窗被抬高）', job: tallToJob(short, CONDITIONS[1], { inject: [INJECT.lift] }), mustRed: ['D3'] },
      { name: '入口找不到', job: tallToJob(tall, user, { trigger: /^这个入口不存在xyz$/ }), mustRed: ['C0'] },
    ];
    // 多任务的用例按顺序展开；结果按用例归并
    const flat = [];
    for (const c of cases) for (const j of c.jobs ?? [c.job]) flat.push({ c, j });
    const { results } = await runJobs(browser, auth, flat.map((x) => x.j));
    cases.forEach((c) => {
      const bad = flat.filter((x) => x.c === c).flatMap((x) => results[flat.indexOf(x)].bad);
      const missing = c.mustRed.filter((k) => !bad.some((d) => d.startsWith(k)));
      const ok = c.mustGreen ? bad.length === 0 : missing.length === 0;
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'} 自证「${c.name}」：${bad.length} 条${missing.length ? `，缺 ${missing.join('、')}` : ''}`);
      for (const b of bad) console.log(`     ${b}`);
    });
    console.log(failed ? 'SELF-TEST FAIL: check-dialog-footers 检测器失灵' : 'SELF-TEST PASS: check-dialog-footers（干净 0 条；D1 / D2 / D3 / C0 注入必红）');
  } else {
    const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
    const entries = (await family(auth.accessToken)).filter(([page]) => !ONLY || ONLY.some((k) => page.includes(k)));
    const jobs = [];
    for (const condition of CONDITIONS) for (const [page, trigger, label] of entries) jobs.push({ page, trigger, label, condition, inject: [] });
    const { results, wall } = await runJobs(browser, auth, jobs);
    const scrolled = new Set();
    results.forEach((r, i) => {
      const { label, condition } = jobs[i];
      if (r.scrollable) scrolled.add(label);
      console.log(`${r.bad.length ? 'FAIL' : 'PASS'} ${label} @${condition.name}（${condition.width}×${condition.height}，${condition.root}px）${r.bad.length ? '\n   ' + r.bad.join('\n   ') : ''}`);
      failed += r.bad.length;
    });
    console.log(`\n${failed ? `check-dialog-footers FAIL — ${failed} 处` : `check-dialog-footers PASS — ${jobs.length} 组`}（并行 ${WORKERS}，墙钟 ${wall.toFixed(1)}s；${scrolled.size} 个弹窗在至少一种条件下滚动：${[...scrolled].join('、') || '无'}）`);
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

/** 族条目 + 条件 → 任务。自证里用 override 临时替换 trigger。 */
function tallToJob([page, trigger, label], condition, override = {}) {
  return { page, trigger, label, condition, inject: [], ...override };
}
