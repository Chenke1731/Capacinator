// 视觉防线: 像素基线 diff + axe 规则扫描 + 几何碰撞,主题×视口矩阵。
// 用法:
//   node scripts/verify-visual.mjs                 # 对比基线(基线缺失的组合自动报警)
//   node scripts/verify-visual.mjs --shard 1/4     # 只跑第 1/4 片(供并行运行器调用)
//   npm run verify:visual:shards -- --shards 4     # 4 进程并行全量
//   node scripts/verify-visual.mjs --timing        # 打印每个组合耗时
//   UPDATE_BASELINES=1 node scripts/verify-visual.mjs   # (重新)采集基线——仅在页面确认无问题时用
// 基线锁定的是采集当日的数据内容;用户改了演示数据导致的 diff 属"内容变化",需人工判断是否回归。
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCollisions, findOverflow } from './lib/layout-guards.mjs';
import { getProfile, resolveProfile, prepareProfile, auditEnvironment, authenticate, setupReadOnlyPage, assertProfileReady, saveAuditReport } from './lib/ui-profiles.mjs';
import { assessAxe, pixelOperation, isNeutralBackdrop } from './lib/visual-budget.mjs';
import {prepareImportState} from './lib/ui-prepared-states.mjs';
import {installContrastHelpers} from './lib/ui-state-audit.mjs';
import {measureSvgAxes} from './lib/svg-chart-audit.mjs';
import {parseShard, applyShard, shardSuffix} from './lib/visual-shard.mjs';

const BASE = auditEnvironment.base;
const CHROME = auditEnvironment.chrome;
const processStartedAt = Date.now();
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'visual');
const SHOT_DIR = path.join(DIR, '__screenshots__');
const BUDGET_FILE = path.join(DIR, 'axe-budget.json');
const EXCEPTIONS_FILE = path.join(DIR, 'axe-exceptions.json');
const argv=process.argv.slice(2),value=k=>argv.includes(k)?argv[argv.indexOf(k)+1]:undefined;
const valid=new Set(['--profile','--page','--state','--shard','--timing','--selftest','--help','--record-existing-axe','--capture-fixtures','--inject-test-violation','--inject-svg-test-violation']);
for(let i=0;i<argv.length;i++){if(!valid.has(argv[i]))throw new Error(`Unknown argument ${argv[i]}`);if(['--profile','--page','--state','--shard'].includes(argv[i])){if(!argv[i+1]||argv[i+1].startsWith('--'))throw new Error(`Missing value for ${argv[i]}`);i++;}}
if(argv.includes('--selftest')){const t=await import('./tests/visual-budget.test.mjs');t.runVisualSelfTests();process.exit(0);}
if(argv.includes('--help')){console.log('verify-visual: [--profile name|--page path] [--state default|hover|focus|phase-hover|phase-edit|create|edit|filter|merge|merge-confirm|compare|compare-results] [--shard i/n] [--timing] [--record-existing-axe] [--capture-fixtures]; UPDATE_BASELINES=1 only updates pixels; branch states require scenarios-rich');process.exit(0);}
const UPDATE = process.env.UPDATE_BASELINES==='1';
const REGISTER=argv.includes('--record-existing-axe');
if(value('--profile')&&value('--page'))throw new Error('Select either profile or page');
const FILTER=value('--profile')?getProfile(value('--profile')):value('--page')?getProfile(undefined,value('--page')):null;
const requestedState=value('--state');
const preparedStates=['default','hover','focus','phase-hover','phase-edit','template-add','import-advanced','import-file','import-success','import-error','import-running','create','edit','filter','merge','merge-confirm','compare','compare-results'];
if(requestedState&&!FILTER)throw new Error('A state requires an explicit profile');
if(requestedState&&!preparedStates.includes(requestedState))throw new Error(`Unsupported prepared state ${requestedState}`);
if(['create','edit','filter','merge','merge-confirm','compare','compare-results'].includes(requestedState)&&!FILTER?.name.startsWith('scenarios'))throw new Error('Scenario states require a scenario profile');
if(['merge','merge-confirm','compare','compare-results'].includes(requestedState)&&FILTER?.name!=='scenarios-rich')throw new Error('Branch states require the controlled scenarios-rich fixture');
if(requestedState?.startsWith('phase-')&&FILTER.name!=='project-detail-phases')throw new Error('Phase states require project-detail-phases');
if(requestedState==='template-add'&&FILTER?.name!=='phase-template')throw new Error('Template states require phase-template');
if(requestedState?.startsWith('import-')&&FILTER?.name!=='import')throw Error('Import states require import profile');
if(argv.includes('--inject-test-violation')&&(!FILTER||REGISTER))throw new Error('Injection requires a single profile and cannot register exceptions');
if(argv.includes('--inject-svg-test-violation')&&(!FILTER||REGISTER||argv.includes('--inject-test-violation')))throw Error('SVG injection requires a single profile, no other injection, and no exception registration');

// 全量矩阵约 160 组合串行约 18–25 min。--shard i/n 按组合序号轮转切分，
// 让多个进程并行跑互不相交的页面/主题/视口；报告与基线路径天然按 tag
// 隔离。--record-existing-axe / --capture-fixtures 会写共享预算/夹具文件，
// 与分片并发写冲突，直接拒绝而不是让后写者静默覆盖。
const shardRaw=value('--shard');
const SHARD=parseShard(shardRaw);
if(SHARD.total>1&&REGISTER)throw new Error('--shard cannot be combined with --record-existing-axe (shared budget writes)');
if(SHARD.total>1&&argv.includes('--capture-fixtures'))throw new Error('--shard cannot be combined with --capture-fixtures (shared fixture write)');
const TIMING=argv.includes('--timing');

// 矩阵: 页面 × 主题 × 视口(核心页加测 1366)
const PAGES = [
  { name: 'projects', path: '/projects', widths: [1600,1366] },
  { name: 'people', path: '/people', widths:[1600,1366] },
  { name: 'assignments', path: '/assignments', widths:[1600,1366] },
  /* assignment-recommendations 已移除（批 C）：?tab=recommendations 于
     2026-10-16 随假推荐引擎 UI 移除，页面归一 URL 使本档必炸——死档清账 */
  { name: 'dashboard', path: '/dashboard', widths:[1600,1366] },
  // 2026-10 任务B: 路线图入矩阵——151 处主色消费修复的回归防线
  // (真实路由: /projects?tab=roadmap;/projects/roadmap 是重定向)
  { name: 'roadmap', path: '/projects?tab=roadmap', widths: [1600,1366] },
  // 任务B 复审收口: 项目详情页(图表页签样式加载链事故页——reports.css
  // 不在详情页加载,曾出白字白底 1.05:1)。用固定种子行,断链类问题再犯即红
  { name: 'project-detail', path: '/projects/project-1789912193111-zikdnz8c5', widths:[1600,1366] },
  { name: 'project-detail-phases', widths: [1600,1366], states: ['default','phase-hover','phase-edit'] },
  { name: 'scenarios', widths: [1600,1366] },
  { name: 'scenarios-rich', widths: [1600,1366], states:['default','create','filter','merge-confirm','compare-results'] },
  { name: 'settings', widths: [1600,1366] },
  { name: 'settings-appearance', widths: [1600,1366] },
  { name: 'project-type-detail', widths: [1600,1366] },
  { name: 'project-detail-tagged', widths: [1600,1366] },
  { name: 'phase-template', widths: [1600,1366], states:['default','template-add'] },
  { name: 'person-workload', widths: [1600,1366] },
  ...['import','import-export','project-types','project-types-hierarchy','iterations','reports','reports-capacity','reports-utilization','reports-gaps','reports-demand-trend','reports-capacity-trend','reports-gaps-trend','locations','audit-log','person-detail','role-detail'].map(name=>({name,widths:[1600,1366],...(name==='import'?{states:['default','import-advanced','import-file','import-success','import-error','import-running']}: {})})),
];
const ALL_COMBOS = [];
const selected=FILTER?[{name:FILTER.name,path:FILTER.path,widths:[1600,1366],states:[requestedState??'default']}]:PAGES;
for (const p of selected) for(const state of p.states??['default']) for (const theme of ['dark', 'light']) for(const w of p.widths??[1600]) ALL_COMBOS.push({ ...p, state, theme, w, h:w===1600?900:768 });
const COMBOS = applyShard(ALL_COMBOS, SHARD);
if(!COMBOS.length)throw new Error(`No visual combinations selected${SHARD.total>1?` for shard ${SHARD.index}/${SHARD.total}`:''}`);

const results = [];
const comboDurations = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const shardLabel = SHARD.total>1 ? ` [shard ${SHARD.index}/${SHARD.total}]` : '';

const browser = await chromium.launch({ executablePath: CHROME });
fs.mkdirSync(SHOT_DIR, { recursive: true });
const budget = fs.existsSync(BUDGET_FILE) ? JSON.parse(fs.readFileSync(BUDGET_FILE, 'utf8')) : {};
const originalBudget=JSON.stringify(budget);
const exceptions=fs.existsSync(EXCEPTIONS_FILE)?JSON.parse(fs.readFileSync(EXCEPTIONS_FILE,'utf8')):{};
const auth=await authenticate();
const evidence=[];
try {
for (const combo of COMBOS) {
  const comboStartedAt=Date.now();
  const STATE=combo.state;
  const comboStart=results.length;
  const tag = `${combo.name}${STATE==='default'?'':`-${STATE}`}-${combo.theme}-${combo.w}`;
  const context = await browser.newContext({ viewport: { width: combo.w, height: combo.h } });
  const profile=await resolveProfile(getProfile(combo.name),auth);
  const session=await setupReadOnlyPage(context,auth,combo.theme);
  const page = session.page;
  await page.goto(`${BASE}${profile.path}`, { waitUntil: 'networkidle' });
  // networkidle already waited for data + images to go quiet, and
  // assertProfileReady below pins the data-driven skeleton; the rest of the
  // settle happens after state prep (document.fonts.ready + animation freeze
  // + 300ms). The old fixed 1800ms sleep here cost ~1.4s x 160 combos for no
  // extra stability: the full matrix still compares at 0.00% with 400ms.
  await page.waitForTimeout(400);
  await assertProfileReady(page,profile,BASE);
  await prepareProfile(page,profile);
  if(await page.locator('html').getAttribute('data-theme')!==combo.theme)throw new Error(`Theme not rendered ${tag}`);
  if(STATE!=='default') {
    if(STATE.startsWith('import-')) {
      await prepareImportState(page,profile,STATE,session);
    } else if(STATE==='template-add') {
      await page.locator('.add-phase-btn').click();
      await page.locator('.add-phase-panel').waitFor({state:'visible'});
      await page.locator('.add-phase-panel').scrollIntoViewIfNeeded();
    } else if(['create','edit','filter','merge','merge-confirm','compare','compare-results'].includes(STATE)) {
      if(STATE==='create')await page.locator('.scenarios-page .page-header > button').click();
      else if(STATE==='edit')await page.locator('.hierarchy-row.baseline .action-button.edit').click();
      else if(STATE==='filter')await page.locator('.filter-button').click();
      else if(STATE.startsWith('merge')){await page.locator('.hierarchy-row.branch .action-button.merge').click();await page.locator('[role="dialog"]').waitFor();if(STATE==='merge-confirm')await page.locator('#confirm-merge').click();}
      else {await page.locator('.hierarchy-row.branch .action-button.compare').click();await page.locator('[role="dialog"]').waitFor();if(STATE==='compare-results'){/* I44：比较目标下拉改自绘——展开后按 data-value 选基线 */await page.locator('[data-testid="compare-scenario-select"]').click();await page.locator('[role="option"][data-value="baseline-0000-0000-0000-000000000000"]').click();await page.getByRole('dialog').locator('.comparison-actions button').click();await page.locator('.comparison-results').waitFor();}}
      await page.locator(STATE==='filter'?'.filter-dropdown-content':'[role="dialog"]').waitFor({state:'visible'});
    } else {
    const phaseState=STATE.startsWith('phase-');
    const target=page.locator(profile.root).locator(phaseState?'.timeline-container > div:has(> span[style*="white-space"])':combo.name.startsWith('project-detail')?'.chart-tab':'.today-btn, button').first();
    if(phaseState){
      const point=await page.locator(profile.root).evaluate(root=>{
        for(const e of root.querySelectorAll('.timeline-container > div:has(> span[style*="white-space"])')){
          const r=e.getBoundingClientRect(),c=e.parentElement.getBoundingClientRect();
          const left=Math.max(0,r.left,c.left),right=Math.min(innerWidth,r.right,c.right),top=Math.max(42,r.top,c.top),bottom=Math.min(innerHeight,r.bottom,c.bottom);
          if(right-left>12&&bottom-top>12)return{x:(left+right)/2,y:(top+bottom)/2};
        }
        return null;
      });
      if(!point)throw new Error('No visible phase intersects the prepared viewport');
      if(STATE==='phase-hover')await page.mouse.move(point.x,point.y);
      // D-04 Stage 2（2026-11-11）：editingPhase 弹窗已迁 Radix——等待锚从
      // .modal-overlay 改为 [role="dialog"]（批 C 复活本门禁时发现的漏网）
      else {await page.mouse.dblclick(point.x,point.y);await page.locator('[role="dialog"]').waitFor({state:'visible'});}
    }
    else if(STATE==='hover')await target.hover();
    else {let entered=false;for(let i=0;i<100;i++){await page.keyboard.press('Tab');entered=await page.evaluate(s=>!!document.activeElement?.closest(s),profile.root);if(entered)break;}if(!entered)throw new Error('Focus preparation missed profile');}
    }
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
    document.head.appendChild(style);
  });
  await page.waitForTimeout(300);
  if(argv.includes('--inject-test-violation'))await page.evaluate(()=>{
    const e=document.createElement('button');e.id='audit-injected-bad-contrast';e.textContent='Injected contrast regression';
    e.style.cssText='position:fixed;left:400px;top:400px;z-index:2147483647;color:#eeeeee;background:white;font-size:16px;border:0;padding:12px';document.body.append(e);
  });
  if(argv.includes('--inject-svg-test-violation'))await page.evaluate(()=>{
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),text=document.createElementNS(ns,'text');
    svg.setAttribute('aria-hidden','true');svg.style.cssText='position:fixed;left:400px;top:400px;width:350px;height:60px;z-index:2147483647;background:white';
    text.setAttribute('class','recharts-cartesian-axis-tick-value');text.setAttribute('x','10');text.setAttribute('y','35');text.style.setProperty('fill','#fff','important');text.textContent='Injected SVG regression';svg.append(text);document.body.append(svg);
  });

  const backdrops=await page.locator('.modal-overlay,.modal-backdrop,.dialog-overlay').evaluateAll(elements=>elements.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden';}).map(e=>{
    const color=getComputedStyle(e).backgroundColor,canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return {color,rgba:[...ctx.getImageData(0,0,1,1).data]};
  }));
  if(backdrops.some(b=>!isNeutralBackdrop(b.rgba)))session.errors.push('Modal backdrop lost its neutral dimming surface');

  // 1. axe: 对比度 + 命中目标(WCAG 工业规则),按预算控制存量
  const axe = await new AxeBuilder({ page })
    .withRules(['color-contrast', 'target-size'])
    .analyze()
    .catch((e) => ({ violations: [], error: String(e) }));
  const key = `${combo.name}${STATE==='default'?'':`-${STATE}`}-${combo.theme}`;
  const verdict=assessAxe(axe.violations,key,budget,exceptions,{recordExisting:REGISTER,rejectColors:true});
  const nViol=verdict.count,cap=verdict.cap;
  await page.evaluate(installContrastHelpers);
  const svgAxisText=await page.evaluate(measureSvgAxes),svgFailures=svgAxisText.filter(r=>r.ratio===null||r.ratio<r.threshold);
  check(
    `axe ${tag}: 对比度/命中目标违规 ≤ 预算`,
    !axe.error && verdict.ok && svgFailures.length===0,
    axe.error ? `axe出错:${axe.error.slice(0, 40)}` : `${nViol}/${cap} new=${verdict.added.length}, SVG ${svgFailures.length}/${svgAxisText.length} bad`
  );

  // 2. 几何: 碰撞 + 页面横向溢出
  const collisionScope=await page.locator('[role="dialog"]').filter({visible:true}).count()?'[role="dialog"]':await page.locator('.modal-overlay').count()?'.modal-overlay':STATE==='filter'?'.filter-dropdown-content':await page.locator('.unified-tab-content').count()?'.unified-tab-content':profile.root;
  if(!await page.locator(collisionScope).count())throw new Error(`Missing collision root ${collisionScope}`);
  const collisions = await findCollisions(page, collisionScope);
  // COLLISION_EXCEPTIONS 已解冻移除（批 D 收官，2026-11-11）：两对需求台
  // 重叠真因=操作列默认宽 92px 装不下 112px 内容（3 钮+2 间距），居中 flex
  // 左侧溢出 12px、左钮渗过 8px 列距压进 primary 列——列宽默认 92→112px
  //（JS def + CSS 四处字面量）+ .requirements-actions min-width:max-content
  // 兜底后碰撞双主题清零，冻结清账。
  check(`碰撞 ${tag}: 零重叠`, collisions.length === 0, collisions.slice(0, 3).join(' | '));
  const overflow = await findOverflow(page);
  check(`溢出 ${tag}: 无横向滚动`, overflow.length === 0, overflow.join(' | '));

  // 3. 像素基线 diff(遮住页头时钟——它每秒都变)
  const shot = await page.screenshot();
  const file = path.join(SHOT_DIR, `${tag}.png`);
  const grayClock = async (png) => {
    const el = await page.$('.time-display');
    if (!el) return png;
    const { x, y, width, height } = await el.boundingBox();
    const s = png.width / combo.w;
    for (let py = Math.max(0, y * s); py < Math.min(png.height, (y + height) * s); py++) {
      for (let px = Math.max(0, x * s); px < Math.min(png.width, (x + width) * s); px++) {
        const i = (png.width * Math.round(py) + Math.round(px)) << 2;
        png.data[i] = png.data[i + 1] = png.data[i + 2] = 128;
      }
    }
    return png;
  };
  const cur = await grayClock(PNG.sync.read(shot));
  // A failed comparison must still expose the actual rendered image for review.
  // Baseline paths alone can otherwise point reviewers at yesterday's colors.
  const currentArtifact=path.join(process.cwd(),'tests/visual/reports',`visual-${tag}${argv.includes('--inject-test-violation')?'-injected':argv.includes('--inject-svg-test-violation')?'-svg-injected':''}.png`);
  fs.writeFileSync(currentArtifact,PNG.sync.write(cur));
  const operation=pixelOperation({update:UPDATE,baselineExists:fs.existsSync(file)});
  if (operation==='update') {
    const eligible=results.slice(comboStart).every(r=>r.ok)&&session.writes.length===0&&session.errors.length===0;
    if(eligible)fs.writeFileSync(file, PNG.sync.write(cur));
    check(`基线 ${tag}: ${eligible?'已采集':'前置失败,拒绝更新'}`, eligible);
  } else if(operation==='missing') {
    check(`基线 ${tag}: 缺失,须显式采集`,false);
  } else {
    const base = PNG.sync.read(fs.readFileSync(file));
    const { width, height } = base;
    const diff = new PNG({ width, height });
    const n = pixelmatch(base.data, cur.data, diff.data, width, height, {
      threshold: 0.1,
      includeAA: false,
      alpha: 0.2,
    });
    const ratio = n / (width * height);
    const ok = ratio <= 0.005;
    if (!ok) fs.writeFileSync(path.join(SHOT_DIR, `${tag}.diff.png`), PNG.sync.write(diff));
    check(`像素 ${tag}: 与基线一致(≤0.5%)`, ok, `diff=${(ratio * 100).toFixed(2)}%${ok ? '' : `, 明细见 __screenshots__/${tag}.diff.png`}`);
  }
  check(`只读与运行 ${tag}`,session.writes.length===0&&session.errors.length===0,[...session.writes,...session.errors].join(' | '));
  evidence.push({tag,profile:combo.name,path:profile.path,theme:combo.theme,state:STATE,viewport:{width:combo.w,height:combo.h},axe:{count:nViol,cap,added:verdict.added,identities:axe.violations.flatMap(v=>v.nodes.map(n=>({rule:v.id,target:n.target,html:n.html})))},collisions,overflow,writes:session.writes,errors:session.errors,checks:results.slice(comboStart),artifact:path.relative(process.cwd(),currentArtifact),baseline:path.relative(process.cwd(),file)});
  evidence.at(-1).backdrops=backdrops;
  evidence.at(-1).svgAxisText=svgAxisText;
  if(session.mockedWrites)evidence.at(-1).mockedWrites=session.mockedWrites;
  if(session.releaseMock)await session.releaseMock();
  await context.close();
  const comboDurationMs=Date.now()-comboStartedAt;
  evidence.at(-1).durationMs=comboDurationMs;
  comboDurations.push({tag,ms:comboDurationMs});
  if(TIMING)console.log(`TIMING ${tag} ${comboDurationMs}ms`);
}

if (REGISTER) {
  if(results.every(r=>r.ok)) {
    fs.writeFileSync(BUDGET_FILE, `${JSON.stringify(budget,null,2)}\n`);
    fs.writeFileSync(EXCEPTIONS_FILE, `${JSON.stringify(exceptions,null,2)}\n`);
  }
} else if(JSON.stringify(budget)!==originalBudget)throw new Error('Pixel update mutated accessibility budgets');
} finally {await browser.close();}
const reportName=`visual-${FILTER?.name??'matrix'}-${requestedState??'default'}${shardSuffix(SHARD)}${argv.includes('--inject-test-violation')?'-injection':argv.includes('--inject-svg-test-violation')?'-svg-injection':''}`;
saveAuditReport(process.cwd(),reportName,{totalCombinations:ALL_COMBOS.length,combinations:COMBOS.length,shard:SHARD,checks:results.length,updatePixels:UPDATE,registerExistingAxe:REGISTER,evidence});

const failed = results.filter((r) => !r.ok);
console.log(`\n${shardLabel}${results.filter((r) => r.ok).length}/${results.length} passed`);
const totalComboMs=comboDurations.reduce((sum,row)=>sum+row.ms,0);
const slowest=[...comboDurations].sort((a,b)=>b.ms-a.ms).slice(0,5);
if(comboDurations.length)console.log(`TIMING${shardLabel} combo-sum=${(totalComboMs/1000).toFixed(1)}s wall=${((Date.now()-processStartedAt)/1000).toFixed(1)}s combos=${comboDurations.length}${slowest.length?` slowest=${slowest.map(row=>`${row.tag}:${(row.ms/1000).toFixed(1)}s`).join(', ')}`:''}`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
