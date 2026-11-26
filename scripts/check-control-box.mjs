#!/usr/bin/env node
/**
 * 控件盒检查（2026-11-24，I30：浏览器字号 20px 下拉文字被裁 + 页签面板鼠标点击留框）
 *
 * 机制切片：浏览器默认字号 × 控件盒——全站状态检查 / 画面对照都在默认字号（16px）下做，
 * "高度钉在 px、字号与内边距是 rem"的控件只在把浏览器字号调大的使用者那里出问题。
 * 触发时机：批末档（改到控件面样式时，verify-tier T1）与里程碑档（T2，无条件）。
 *
 * 断言（每条对应一个故障假设，自证里各有一份"注入必红"）：
 *  C1 文字装得下：可见的原生下拉内容盒 ≥ 字形高度；全部文字录入类控件内容盒 ≥ 行高
 *     （不依赖声明来源：CSS / Tailwind 高度类 / 内联 style 一视同仁——静态规则 14 只扫 .css）。
 *  C2 同排等高：筛选行内 输入框 / 下拉 / 按钮 高度一致（±1px，两档都量）；表格操作列
 *     （同一行单元格内）的直接子按钮高度一致——图标钮不随字号长，会比旁边的文字钮矮一截。
 *     需求看板的工具栏（.projects-toolbar，2026-11-25 补进名单）里搜索框是"外层盒子带边框、
 *     里面的输入框没有边框和底色"的结构，看得见的控件是外层盒子，量外层盒子——前提是
 *     输入框仍然四边无边框、透明、并且撑满盒子内腔（输入框一旦有了底色或边框，就按它自己量，
 *     会报 38 对 40：看得见的控件变了，量法要跟着改）。这一行里带文字的按钮也查"装得下一行"；
 *     这一行至少要量到 8 个控件，量不到即红。
 *  C3 标准字号不回退：16px 档筛选行控件高 40px。
 *  C4 焦点环带不压内容：页签面板左右边缘内侧 1px、沿全高每 6px 做命中测试，栈顶是交互元素
 *     或含直接文字即 FAIL（面板键盘焦点框画在边缘内侧 2px）。下边缘不查（滚动内容在那里被裁是正常的）。
 *  C5 鼠标不留框：点面板空白处、点图表，获得焦点的元素没有轮廓。
 *  C6 键盘仍有框：从当前页签按 Tab 进面板，面板有轮廓（:focus-visible）。
 *  另有 150% 字号档（根字号 24px）盯防两处保留 px 高度的紧凑控件（lint:ui 规则 14 的白名单：
 *  路线图表头日期框 36px、迭代行挂接下拉 24px）——它们到 150% 仍装得下一行字，装不下即 C1 红。
 *
 * 用法：
 *   node scripts/check-control-box.mjs              # 检查（有问题 exit 1）
 *   node scripts/check-control-box.mjs --selftest   # 自证：干净必绿；注入原缺陷 C1–C6 逐条必红
 *   ONLY=reports,settings node scripts/check-control-box.mjs   # 调试：按路径关键字过滤
 * 前置：开发栈在跑（UI_AUDIT_BASE=3120 / UI_AUDIT_API=3110）。只读：非 GET 请求一律中止。
 */
import { chromium } from 'playwright';
import { auditEnvironment, authenticate, setupReadOnlyPage } from './lib/ui-profiles.mjs';

const SELFTEST = process.argv.includes('--selftest');
const WORKERS = Number(process.env.WORKERS || 3);
const VIEWPORT = { width: 1912, height: 936 };
// /projects（不带参数）是需求看板：此前名单里只有它的七个页签加收件箱，看板本身的工具栏
// 从没被量过——使用者字号 20px 下搜索框（连边框）44.5px、筛选框 40px 就这样漏到了 2026-11-25
// （16px 下也有 42 对 40）。
const ROW_PAGES = ['/projects', '/reports', '/assignments', '/audit-log', '/people', '/projects?tab=intake', '/projects?tab=types'];
/** 哪些页面上、哪一行至少要量到几个可见控件；量不到就是这一行没渲染或类名改了，不能空过。 */
const ROW_FLOORS = { '/projects': { 'projects-toolbar': 8 }, '/reports': { 'report-filters': 5 } };
const TAB_PAGES = [
  ...['tickets', 'affairs', 'roadmap', 'components'].map((t) => `/projects?tab=${t}`),
  ...['roles', 'availability'].map((t) => `/people?tab=${t}`),
  ...['capacity', 'utilization', 'gaps', 'components'].map((t) => `/reports?tab=${t}`),
  ...['import', 'export'].map((t) => `/import?tab=${t}`),
  ...['system', 'import', 'users', 'github', 'appearance'].map((t) => `/settings?tab=${t}`),
];
const JOBS = [
  ...ROW_PAGES.map((url) => [url, 20]),
  ...ROW_PAGES.map((url) => [url, 16]),
  ...TAB_PAGES.map((url) => [url, 20]),
  // 150% 字号档：[url, 根字号, 准备动作]
  ['/projects', 24],
  ['/projects?tab=roadmap', 24],
  ['/iterations', 24, 'open-form'],
];
/** 自证用注入：每一份对应一条断言的"原缺陷形态"。 */
const INJECT = {
  // C1 / C2：下拉高度钉回 40px（令牌曾是 px），字号 20px 时装不下一行。
  // 2026-11-26（I37）：报表页的原生下拉换成了按钮式下拉，注入靶改用同一行的日期框——
  // 它与原来的下拉共用同一套输入框盒规则（内边距 0.5rem + 0.875rem 字），失效形态不变
  clip: '.report-filters .filter-group input[type="date"] { height: 40px !important; min-height: 40px !important; }',
  // C4：报表页头贴边
  flush: '.reports-tab-content .page-header { padding-inline: 0 !important; }',
  // C5：面板用 :focus 画环
  ring: '.unified-tab-content:focus { outline: 2px solid red !important; }',
  // C3：标准字号下筛选行不再是 40px
  regress: '.report-filters .filter-group input[type="date"] { height: 44px !important; min-height: 44px !important; }',
  // C2（筛选行）：按钮式下拉不跟输入框高度令牌——20px 字号下日期框 50px、它还是 40px
  triggerFixed: '.report-filters .board-filter-trigger { height: 40px !important; min-height: 40px !important; }',
  // C6：面板的键盘焦点框被拿掉
  noKbRing: '.unified-tab-content:focus-visible { outline: none !important; }',
  // C2（操作列）：人员页的图标钮退回"只有一个 14px 图标"的高度（2026-11-24 评审附带观察的形态）
  iconShort: '.people-page .btn.quick-action-icon::after { display: none !important; } .people-page .btn.quick-action-icon { font-size: 0.75rem !important; }',
  // 150% 档：紧凑下拉被压到装不下一行字（I46：挂接下拉开成自绘，靶点跟到触发钮）
  tinySelect: '#iteration-name { height: 18px !important; min-height: 18px !important; font-size: .875rem !important; line-height: 1.5 !important; padding: 0 !important; }',
  // C2 / C3（需求看板）：搜索框的输入框叠回全局的上下内边距与 40px 下限——它比带边框的外层盒子
  // 还高，搜索框就成了这一行里最高的控件（2026-11-25 之前一直是这样）
  searchTall: '.projects-toolbar .board-search-input { padding: 0.5rem 0.75rem !important; align-self: auto !important; min-height: 40px !important; }',
  // C0：需求看板的工具栏整行不在（没渲染或类名改了）——别的控件还在，只凭"量到了控件"会空过
  noToolbar: '.projects-toolbar { display: none !important; }',
  // C2：外壳式输入框不再撑满外层盒子（变矮、贴底），文字装得下但上下留白点不到
  inputShort: '.projects-toolbar .board-search-input { align-self: flex-end !important; height: 20px !important; }',
  // C1：工具栏里带文字的按钮被压到装不下一行
  buttonShort: '.projects-toolbar .board-filter-trigger { height: 18px !important; min-height: 18px !important; }',
};

/** 找一个肯定不是交互元素的点（顶栏左侧的时间显示区），用来进入"鼠标操作"模式。 */
async function clickNeutral(page) {
  for (const [x, y] of [[80, 20], [120, 20], [40, 20], [200, 20]]) {
    const ok = await page.evaluate(([px, py]) => {
      const hit = document.elementFromPoint(px, py);
      return !!hit && !hit.closest('button, a, input, select, textarea, [role="button"], [tabindex]');
    }, [x, y]);
    if (ok) { await page.mouse.click(x, y); return true; }
  }
  return false;
}

/** 一次页面量测：打开 → 等就绪 → 设根字号 → C1–C6。返回违例字符串数组。 */
async function measure({ browser, auth, url, root, inject = [], prep }) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, locale: 'zh-CN' });
  const s = await setupReadOnlyPage(context, auth, 'light', { language: 'zh-CN' });
  const { page } = s;
  try {
    await page.goto(`${auditEnvironment.base}${url}`, { waitUntil: 'networkidle' });
    // 分配 / 审计日志是整页路由（没有页签面板），只量 C1–C3；其余页面带页签面板
    await page.waitForSelector('.unified-tab-content, .report-filters select, .filter-bar select, .filter-bar input, .intake-filters input, .it-item-row, .itp-row', { timeout: 20000 });
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
    // 就绪：面板内没有"正在加载"字样，且元素数连续两次采样不变（最长 12 秒）。
    // 回放数据缺某页请求时会一直停在加载态——元素数连续 6 次（3 秒）不变也视为到位，C4 不计加载态。
    // 运行中改根字号会读到过渡中间态——先冻结过渡再量（评审提醒）。
    let stable = 0;
    for (let k = 0; k < 24; k++) {
      const busy = await page.evaluate(() => /正在加载|Loading/.test(document.querySelector('.unified-tab-content, main')?.textContent || ''));
      const n1 = await page.evaluate(() => document.querySelectorAll('*').length);
      await page.waitForTimeout(500);
      const n2 = await page.evaluate(() => document.querySelectorAll('*').length);
      stable = n1 === n2 ? stable + 1 : 0;
      if (stable && (!busy || stable >= 6)) break;
    }
    for (const css of inject) await page.addStyleTag({ content: css });
    // 先用鼠标点一下非交互区域：进入"鼠标操作"模式（键盘态由 C6 单独制造）
    const neutral = await clickNeutral(page);
    await page.evaluate((r) => { document.documentElement.style.fontSize = `${r}px`; }, root);
    await page.waitForTimeout(300);
    // 准备动作：迭代页重排后桌上没有表单控件；打开新建对话框，量里面的输入框（150% 档）。
    // 放在 clickNeutral 之后：模态遮罩上的那一击会把对话框关掉。
    if (prep === 'open-form' && !(await page.$('[data-testid="iteration-form-dialog"]'))) {
      const btn = page.locator('[data-testid="it-new-iteration"]');
      if (await btn.count()) {
        await btn.click();
        await page.waitForTimeout(400);
      }
    }
    const bad = [];
    // C1 + C2
    const ctl = await page.evaluate(() => {
      const bad = [];
      const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const TEXT_INPUT = /^(text|search|email|password|number|tel|url|date|time|datetime-local|month|week)$/;
      const ctx = document.createElement('canvas').getContext('2d');
      let seen = 0;
      for (const c of document.querySelectorAll('select')) {
        if (!shown(c) || c.closest('[hidden], .sr-only') || c.getBoundingClientRect().height < 6) continue;
        seen++;
        const cs = getComputedStyle(c);
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const m = ctx.measureText('国');
        const inner = c.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        if (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent - inner > 0.75) {
          bad.push(`C1 下拉装不下文字「${(c.options[c.selectedIndex]?.text || '').slice(0, 10)}」 内 ${inner.toFixed(1)}px < 字 ${(m.fontBoundingBoxAscent + m.fontBoundingBoxDescent).toFixed(1)}px`);
        }
      }
      // 2026-11-26（I46）：无单位 line-height（合法 CSS，如 1 / 1.2）此前被 parseFloat 当成 1px，
      // C1 对这类控件实际失效；无单位值要乘字号。
      const lineOf = (cs) => {
        if (cs.lineHeight === 'normal') return parseFloat(cs.fontSize) * 1.2;
        const raw = cs.lineHeight.trim();
        const value = parseFloat(raw);
        return /^\d*\.?\d+$/.test(raw) ? value * parseFloat(cs.fontSize) : value;
      };
      for (const c of document.querySelectorAll('input, textarea, [role="combobox"]')) {
        if (!shown(c) || c.closest('[hidden], .sr-only')) continue;
        const type = (c.type || 'text').toLowerCase();
        if (c.tagName === 'INPUT' && !TEXT_INPUT.test(type)) continue;
        if (c.closest('[role="dialog"][data-state="closed"]')) continue;
        seen++;
        const cs = getComputedStyle(c);
        const box = c.getAttribute('role') === 'combobox' ? (c.querySelector(':scope > span') || c) : c;
        const bs = getComputedStyle(box);
        // 自绘下拉（按钮触发钮）：文字在内层 span 里，裁不裁由触发钮的内容盒决定——
        // 只量 span 会把"按钮被压矮、文字溢出"看漏（I46 挂接下拉改成按钮后自证实测漏检）。
        const available = c.tagName === 'INPUT' ? c.clientHeight : Math.min(c.clientHeight, box.clientHeight);
        const inner = available - parseFloat(bs.paddingTop) - parseFloat(bs.paddingBottom);
        const need = lineOf(cs);
        if (inner < need - 0.75) bad.push(`C1 文字录入控件装不下一行「${(c.placeholder || c.value || c.textContent || '').trim().slice(0, 10) || c.tagName.toLowerCase()}」 内 ${inner.toFixed(1)}px < 行 ${need.toFixed(1)}px`);
      }
      const rowHeights = [];
      const rowCounts = {};
      const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
      for (const row of document.querySelectorAll('.report-filters, .filter-bar, .intake-filters, .projects-toolbar')) {
        if (!shown(row)) continue;
        // 需求看板的搜索框是"外壳式输入框"：输入框自己四边无边框、没有底色，带边框的是外层盒子。
        // 看得见的控件是外层盒子，所以量外层盒子——但只在输入框确实撑满盒子内腔时才这样量：
        // 输入框变矮或错位时按输入框自己量（它比同排矮，会报不等高），并单独说明。
        // 只在 .projects-toolbar 里这样映射：别处的输入框多半自己就是看得见的控件。
        const shellLike = (e) => {
          if (e.tagName !== 'INPUT' || !e.closest('.projects-toolbar') || !e.parentElement) return false;
          const own = getComputedStyle(e);
          if (SIDES.some((s) => parseFloat(own[`border${s}Width`]) > 0) || own.backgroundColor !== 'rgba(0, 0, 0, 0)') return false;
          const pc = getComputedStyle(e.parentElement);
          return SIDES.every((s) => parseFloat(pc[`border${s}Width`]) > 0);
        };
        const visual = (e) => {
          if (!shellLike(e)) return e;
          const er = e.getBoundingClientRect();
          const pr = e.parentElement.getBoundingClientRect();
          const pc = getComputedStyle(e.parentElement);
          const innerTop = pr.top + parseFloat(pc.borderTopWidth);
          const innerBottom = pr.bottom - parseFloat(pc.borderBottomWidth);
          const fills = Math.abs(er.top - innerTop) <= 1 && Math.abs(er.bottom - innerBottom) <= 1 && er.left >= pr.left - 1 && er.right <= pr.right + 1;
          if (!fills) bad.push(`C2 外壳式输入框没有撑满外层盒子（输入框 ${er.height.toFixed(1)}px，盒子内腔 ${(innerBottom - innerTop).toFixed(1)}px）`);
          return e.parentElement;
        };
        const cs = [...row.querySelectorAll('input, select, button')].filter((e) => shown(e) && !/^(checkbox|radio|hidden|file)$/.test(e.type || ''));
        const hs = cs.map((e) => visual(e).getBoundingClientRect().height);
        const key = [...row.classList].find((c) => ['report-filters', 'filter-bar', 'intake-filters', 'projects-toolbar'].includes(c)) || row.className;
        rowCounts[key] = (rowCounts[key] || 0) + hs.length;
        if (!hs.length) continue;
        rowHeights.push(...hs);
        if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 1) bad.push(`C2 筛选行控件不等高 [${[...new Set(hs.map((h) => h.toFixed(1)))].join(', ')}]px`);
        // C1（需求看板的工具栏）：这一行的六个筛选框是按钮，不是下拉——带文字的按钮，内容盒也要装得下一行
        if (row.classList.contains('projects-toolbar')) {
          for (const b of cs) {
            if (b.tagName !== 'BUTTON' || !(b.textContent || '').trim()) continue;
            const bs = getComputedStyle(b);
            const inner = b.clientHeight - parseFloat(bs.paddingTop) - parseFloat(bs.paddingBottom);
            const need = lineOf(bs);
            if (inner < need - 0.75) bad.push(`C1 按钮装不下一行「${(b.textContent || '').trim().slice(0, 10)}」 内 ${inner.toFixed(1)}px < 行 ${need.toFixed(1)}px`);
          }
        }
      }
      // C2（操作列）：表格行内同一个容器里的直接子按钮。只看表格行，表头的图标钮 + 文字钮
      // 组合另有自己的尺寸约定。
      const actionSeen = new Set();
      for (const cell of document.querySelectorAll('tr *, [role="row"] *')) {
        if (!shown(cell) || cell.querySelector('tr, [role="row"]')) continue;
        const btns = [...cell.children].filter((e) => /^(BUTTON|A)$/.test(e.tagName) && shown(e) && (e.tagName === 'BUTTON' || e.classList.contains('btn')));
        if (btns.length < 2) continue;
        const hs = btns.map((e) => e.getBoundingClientRect().height);
        if (Math.max(...hs) - Math.min(...hs) <= 1) continue;
        const key = `${cell.tagName.toLowerCase()}.${String(cell.className).split(/\s+/).slice(0, 2).join('.')}`;
        if (actionSeen.has(key)) continue;
        actionSeen.add(key);
        bad.push(`C2 操作列按钮不等高 ${key} [${[...new Set(hs.map((h) => h.toFixed(1)))].join(', ')}]px`);
      }
      return { bad, rowHeights, textControls: seen, rowCounts };
    });
    bad.push(...ctl.bad);
    // C3（只在 16px 档）：筛选行控件 40px
    if (root === 16) {
      for (const h of ctl.rowHeights) if (Math.abs(h - 40) > 0.5) bad.push(`C3 标准字号下筛选行控件高 ${h.toFixed(1)}px ≠ 40px`);
    }
    // C4：面板键盘焦点环带（左右边缘内侧）不得压到交互元素或文字。
    bad.push(...(await page.evaluate(() => {
      const panel = document.querySelector('.unified-tab-content');
      if (!panel) return [];
      const pr = panel.getBoundingClientRect(), out = [];
      const offenders = new Set();
      for (const side of ['left', 'right']) {
        for (let y = pr.top + 3; y < Math.min(pr.bottom, innerHeight) - 3; y += 6) {
          const x = side === 'left' ? pr.left + 1 : pr.right - 1;
          // 排除面板自身与它的祖先：没有内容盖住时，栈里紧跟着的是祖先容器
          const top = document.elementsFromPoint(x, y).find((e) => e !== panel && !e.contains(panel));
          if (!top) continue;
          // 加载中 / 骨架是过渡态，不是布局：回放数据缺该页请求时会一直停在加载态
          if (top.closest('.loading, .skeleton, [aria-busy="true"], [role="status"]')) continue;
          const text = [...top.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
          const interactive = /^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(top.tagName) || top.hasAttribute('tabindex') || top.getAttribute('role') === 'button';
          if (interactive || text) offenders.add(`${side}:${top.tagName.toLowerCase()}.${String(top.className?.baseVal ?? top.className).split(/\s+/).slice(0, 2).join('.')}「${(top.textContent || '').trim().slice(0, 8)}」`);
        }
      }
      for (const o of offenders) out.push(`C4 面板边缘环带压到内容 ${o}`);
      return out;
    })));
    // C5：真实鼠标点击面板空白处 / 图表后，焦点元素不得有轮廓。
    const pt = await page.evaluate(() => {
      const panel = document.querySelector('.unified-tab-content');
      if (!panel) return null;
      const pr = panel.getBoundingClientRect();
      for (let fy = 0.1; fy < 0.9; fy += 0.05) {
        for (let fx = 0.45; fx < 0.98; fx += 0.03) {
          const x = pr.left + pr.width * fx, y = pr.top + pr.height * fy;
          if (y > innerHeight - 12) continue;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !panel.contains(hit)) continue;
          const interactive = hit.closest('button, a, input, select, textarea, [role="button"], [role="tab"], [role="combobox"], [tabindex]');
          if (interactive && interactive !== panel) continue;
          return { x, y };
        }
      }
      return null;
    });
    if (pt) {
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(120);
      const r = await page.evaluate(() => {
        const a = document.activeElement, c = getComputedStyle(a);
        return c.outlineStyle !== 'none' ? `C5 点面板空白处留框 ${String(a.className).split(/\s+/)[0] || a.tagName}:${c.outlineStyle}` : null;
      });
      if (r) bad.push(r);
    }
    const svg = await page.$('svg[role="application"][tabindex="0"]');
    if (svg) {
      await svg.scrollIntoViewIfNeeded();
      const b = await svg.boundingBox();
      if (b && b.y >= 0 && b.y + b.height <= VIEWPORT.height) {
        await page.mouse.click(b.x + b.width / 2, b.y + Math.min(b.height / 2, 160));
        await page.waitForTimeout(120);
        const r = await page.evaluate(() => {
          const a = document.activeElement, c = getComputedStyle(a);
          return c.outlineStyle !== 'none' ? `C5 点图表留框 ${a.tagName}:${c.outlineStyle}` : null;
        });
        if (r) bad.push(r);
      }
    }
    // C6：键盘 Tab 进面板，面板必须有轮廓。
    if (await page.$('.unified-tab--active')) {
      await page.focus('.unified-tab--active');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(120);
      const r = await page.evaluate(() => {
        const a = document.activeElement, c = getComputedStyle(a);
        if (a.classList.contains('unified-tab-content') && c.outlineStyle !== 'none') return null;
        return `C6 键盘 Tab 进面板后没有焦点框（焦点在 ${String(a.className).split(/\s+/)[0] || a.tagName}）`;
      });
      if (r) bad.push(r);
    }
    // 自证"看到了东西"：每页至少量到页签面板
    if (!ctl.rowHeights.length && !ctl.textControls && !await page.$('.unified-tab-content')) bad.push(`C0 页面上没量到任何控件（没加载完或选择器失效）：${url}`);
    // 登记过的行必须真的量到东西：只凭"页面上有别的控件"，一行没渲染或类名改了时这一页会空过
    for (const [name, floor] of Object.entries(ROW_FLOORS[url] || {})) {
      const n = ctl.rowCounts[name] || 0;
      if (n < floor) bad.push(`C0 没量到登记过的行（${url} 的 .${name} 里应有至少 ${floor} 个可见控件，量到 ${n} 个）`);
    }
    if (!neutral) bad.push(`C0 没找到非交互区域来进入鼠标模式（顶栏布局变了？）：${url}`);
    return bad;
  } finally {
    await context.close();
  }
}

/** 固定大小的工人池：每个任务一个独立浏览器上下文。 */
async function runJobs(browser, auth, jobs) {
  const results = new Array(jobs.length);
  let next = 0;
  const started = Date.now();
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      const job = jobs[index];
      const t0 = Date.now();
      try {
        results[index] = { bad: await measure({ browser, auth, ...job }), secs: (Date.now() - t0) / 1000 };
      } catch (error) {
        results[index] = { bad: [`C0 量测失败：${String(error.message).split('\n')[0]}`], secs: (Date.now() - t0) / 1000 };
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
    const reports = (root, inject) => ({ url: '/reports', root, inject });
    // 干净样本覆盖每条断言的"负空间"：报表页有筛选行 / 页签面板 / 图表 / 贴边页头，
    // 人员页有表格操作列（4 颗钮一格）——只放一个页面时，操作列断言里的笔误
    // （Math.min 漏了展开符，相等也判不等）在自证里是绿的（2026-11-24 实录）。
    // 需求看板（/projects，使用者字号）是"输入框量外层盒子"那条映射的负空间：搜索框里的
    // 输入框比盒子矮 2px，按输入框自己量就会误报不等高。
    const cases = [
      { name: '干净页面（报表 + 人员 + 需求看板 + 150% 档的迭代页）', jobs: [reports(20), { url: '/people', root: 16, inject: [] }, { url: '/projects', root: 20, inject: [] }, { url: '/iterations', root: 24, prep: 'attach-select', inject: [] }], mustRed: [], mustGreen: true },
      { name: '需求看板搜索框叠回全局内边距，比同排控件高', job: { url: '/projects', root: 20, inject: [INJECT.searchTall] }, mustRed: ['C2 筛选行控件不等高'] },
      { name: '需求看板工具栏整行不在', job: { url: '/projects', root: 20, inject: [INJECT.noToolbar] }, mustRed: ['C0 没量到登记过的行'] },
      { name: '需求看板搜索框的输入框不再撑满外层盒子', job: { url: '/projects', root: 20, inject: [INJECT.inputShort] }, mustRed: ['C2 外壳式输入框没有撑满外层盒子'] },
      { name: '需求看板筛选框被压到装不下一行', job: { url: '/projects', root: 20, inject: [INJECT.buttonShort] }, mustRed: ['C1 按钮装不下一行'] },
      { name: '下拉高度钉回 40px + 页头贴边 + 面板 :focus 画环', job: reports(20, [INJECT.clip, INJECT.flush, INJECT.ring]), mustRed: ['C1', 'C2', 'C4', 'C5'] },
      { name: '报表筛选框不跟输入框高度令牌（20px 下 40 对 50）', job: reports(20, [INJECT.triggerFixed]), mustRed: ['C2 筛选行控件不等高'] },
      { name: '标准字号下筛选行 44px', job: reports(16, [INJECT.regress]), mustRed: ['C3'] },
      { name: '面板键盘焦点框被拿掉', job: reports(20, [INJECT.noKbRing]), mustRed: ['C6'] },
      { name: '操作列图标钮退回 24px', job: { url: '/people', root: 16, inject: [INJECT.iconShort] }, mustRed: ['C2 操作列按钮不等高'] },
      // 这一条同时证明 150% 档不是空转：挂接下拉若没被准备动作点出来，这里就缺 C1
      { name: '150% 字号下表单输入框被压到 18px', job: { url: '/iterations', root: 24, prep: 'open-form', inject: [INJECT.tinySelect] }, mustRed: ['C1 文字录入控件装不下一行'] },
    ];
    const flat = cases.flatMap((c) => (c.jobs ?? [c.job]).map((job) => ({ case: c, job })));
    const { results } = await runJobs(browser, auth, flat.map((f) => f.job));
    cases.forEach((c) => {
      const mine = flat.filter((f) => f.case === c).map((f) => results[flat.indexOf(f)]);
      const bad = mine.flatMap((r) => r.bad);
      const missing = c.mustRed.filter((k) => !bad.some((d) => d.startsWith(k)));
      const ok = c.mustGreen ? bad.length === 0 : missing.length === 0;
      if (!ok) failed++;
      console.log(`${ok ? 'PASS' : 'FAIL'} 自证「${c.name}」：${bad.length} 条${missing.length ? `，缺 ${missing.join('、')}` : ''}`);
      for (const b of [...new Set(bad)]) console.log(`     ${b}`);
    });
    console.log(failed ? 'SELF-TEST FAIL: check-control-box 检测器失灵' : 'SELF-TEST PASS: check-control-box（干净 0 条；C1–C6 注入逐条必红）');
  } else {
    const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
    const jobs = ONLY ? JOBS.filter(([u]) => ONLY.some((k) => u.includes(k))) : JOBS;
    const { results, wall } = await runJobs(browser, auth, jobs.map(([url, root, prep]) => ({ url, root, prep })));
    results.forEach(({ bad, secs }, i) => {
      const [url, root] = jobs[i];
      console.log(`${bad.length ? 'FAIL' : 'PASS'} ${url}@${root}px (${secs.toFixed(1)}s)${bad.length ? '\n   ' + bad.join('\n   ') : ''}`);
      failed += bad.length;
    });
    const slowest = results.map((r, i) => [jobs[i][0], r.secs]).sort((a, b) => b[1] - a[1])[0];
    console.log(`\n${failed ? `check-control-box FAIL — ${failed} 处` : `check-control-box PASS — ${jobs.length} 组`}（并行 ${WORKERS}，墙钟 ${wall.toFixed(1)}s，最慢 ${slowest[0]} ${slowest[1].toFixed(1)}s）`);
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
