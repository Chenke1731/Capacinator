import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { getProfile, resolveProfile, prepareProfile, auditEnvironment, authenticate, setupReadOnlyPage, assertProfileReady, saveAuditReport } from './ui-profiles.mjs';

/** Browser-native color conversion handles rgb/oklab/color(srgb), including alpha. */
export function installContrastHelpers() {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const parse=value=>{
    if(!value||!CSS.supports('color',value))return null;
    ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);
    const c=[...ctx.getImageData(0,0,1,1).data];return[c[0],c[1],c[2],c[3]/255];
  };
  const over=(base,c)=>c.slice(0,3).map((v,i)=>v*(c[3]??1)+base[i]*(1-(c[3]??1)));
  const background=el=>{
    const layers=[];
    // 2026-11-10（availability 首档）：不透明 backgroundColor 先行短路——
    // form-select 的箭头是 background-image 装饰画在不透明底上，整体 bail
    // 会把可解析的白色底误报 unknown-background。透明/半透明底之上仍有
    // image（渐变填充）时维持 bail：无法合成，见 selftest 渐变案例。
    for(let n=el;n;n=n.parentElement){const s=getComputedStyle(n);const c=parse(s.backgroundColor);
      if(c&&c[3]>=.999){layers.push(c);break;}
      if(s.backgroundImage!=='none')return null;
      if(c&&c[3]>0)layers.push(c);}
    if(!layers.length||layers.at(-1)[3]<.999)return null;
    let b=layers.pop().slice(0,3);while(layers.length)b=over(b,layers.pop());return b;
  };
  const luminance=c=>c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
  const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  window.__auditColor={parse,over,background,ratio};
}

/**
 * axe over `root` for the two WCAG rules the states checker enforces. Shared
 * by both states pipelines (runProfileStates here and the overlay discovery in
 * verify-states.mjs) so an overlay's plain text is checked the same way.
 */
export async function axeIssues(page, root) {
  const axe = await new AxeBuilder({ page }).include(root).withRules(['color-contrast', 'target-size']).analyze();
  return axe.violations.flatMap((v) => v.nodes.map((n) => ({ rule: v.id, target: n.target, html: n.html })));
}

/**
 * Which states need axe: the default scene, and every later state whose
 * CONTENT signature differs from it — an opened overlay, hover-revealed
 * content, CSS-revealed hidden text, or an equal-count replacement. A pure
 * hover/focus repaint leaves the signature untouched and skips axe:
 * enumerateState already measures each control's own contrast.
 */
export const shouldRunAxe = (state, baseSignature, currentSignature) => state === 'default' || currentSignature !== baseSignature;

/**
 * Fault injection shared by the selftests and --inject-test-violation: a
 * low-contrast, non-interactive paragraph pinned over the top-left of an open
 * layer. Fixed + pointer-events:none leaves the light scan (target size,
 * occlusion, hover geometry) untouched, so the only thing that can catch the
 * fault is axe — which is the claim being proven. #d4d4d4 on white is 1.48:1,
 * deliberately not 1:1: axe files an exact 1:1 ratio under `incomplete`
 * (it cannot tell hidden text from invisible text) and the checker reads
 * `violations` only.
 */
export async function injectOverlayText(layer, marker) {
  await layer.evaluate((host, probeMarker) => {
    const probe = document.createElement('p');
    probe.setAttribute('data-states-probe', probeMarker);
    probe.textContent = `${probeMarker}: low-contrast overlay text`;
    // A child of the layer (inside the axe scope of that layer) but fixed
    // (out of flow: nothing moves). Left/top are corrected after placement so
    // a transformed ancestor acting as containing block cannot misplace it.
    probe.style.cssText = 'position:fixed;margin:0;padding:2px 4px;z-index:2147483647;pointer-events:none;color:#d4d4d4;background-color:#ffffff;font-size:12px;';
    host.appendChild(probe);
    const target = host.getBoundingClientRect();
    // `left/top` are offsets from the containing block (the viewport for fixed,
    // unless a transformed ancestor takes over) — measure, then correct once.
    probe.style.left = `${Math.round(target.left + 8)}px`;
    probe.style.top = `${Math.round(target.top + 4)}px`;
    const placed = probe.getBoundingClientRect();
    if (Math.abs(placed.left - (target.left + 8)) > 1 || Math.abs(placed.top - (target.top + 4)) > 1) {
      probe.style.left = `${parseFloat(probe.style.left) + target.left + 8 - placed.left}px`;
      probe.style.top = `${parseFloat(probe.style.top) + target.top + 4 - placed.top}px`;
    }
  }, marker);
}

export function enumerateState({root,fonts}) {
  const nodes=[...document.querySelectorAll(`${root} button, ${root} [role="button"], ${root} input:not([type="hidden"]), ${root} textarea, ${root} select, ${root} a, ${root} .clickable, ${root} [role="treeitem"], ${root} [role="combobox"], ${root} [role="checkbox"], ${root} [role="switch"]`)];
  const suppressed=e=>Boolean(e.closest('[aria-hidden="true"],[inert],[hidden]'))||/^rect\(0px,? 0px,? 0px,? 0px\)$/.test(getComputedStyle(e).clip);
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return !suppressed(e)&&r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth&&s.visibility!=='hidden'&&s.display!=='none';};
  const selector=e=>{
    if(e.dataset.testid)return`[data-testid="${e.dataset.testid}"]`;
    const parts=[];for(let n=e;n&&n!==document.body&&!n.matches(root);n=n.parentElement){const siblings=n.parentElement?[...n.parentElement.children].filter(x=>x.tagName===n.tagName):[];parts.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(n)+1})`);}
    return parts.join(' > ');
  };
  const rows=[],issues=[];
  for(const e of nodes){if(suppressed(e))continue;const r=e.getBoundingClientRect(),s=getComputedStyle(e);if(s.position==='fixed'&&(r.left < -8||r.right>innerWidth+8||r.top < -8||r.bottom>innerHeight+8))issues.push({selector:selector(e),kind:'viewport'});}
  for(const e of nodes.filter(visible)) {
    const r=e.getBoundingClientRect(),s=getComputedStyle(e),sel=selector(e),bg=window.__auditColor.background(e),fg=window.__auditColor.parse(s.color);
    const text=Boolean(e.textContent.trim()||e.matches('input,select'));
    const disabled=e.disabled||e.getAttribute('aria-disabled')==='true';
    const contrast=bg&&fg?window.__auditColor.ratio(window.__auditColor.over(bg,fg),bg):null;
    // 2026-11-10（录入按钮 hover 越界事故）：容器边界几何——最近滚动/裁剪祖先
    // 的 top + 元素相对其的 offsetTop。用相对量比较可免疫"Playwright 滚动
    // 到视口"造成的整页位移，只捕捉元素自身的悬停位移。
    // 批 R（2026-11-11，F-09）：同步取 left（横向悬停位移判定用）。
    let clip=null,clipL=null,clipRect=null;
    for(let n=e.parentElement;n&&n!==document.body;n=n.parentElement){
      const cs=getComputedStyle(n);
      if(cs.overflowY!=='visible'||cs.overflowX!=='visible'){const pr=n.getBoundingClientRect();clip=pr.top;clipL=pr.left;clipRect=pr;break;}
    }
    const row={selector:sel,family:`${e.className}|${e.getAttribute('data-state')??''}`,text:e.textContent.trim().slice(0,30),foreground:s.color,background:s.backgroundColor,effectiveBackground:bg,contrast,textual:text,disabled,width:r.width,height:r.height,font:parseFloat(s.fontSize),top:r.top,clipTop:clip,offsetTop:clip===null?null:r.top-clip,left:r.left,clipLeft:clipL,offsetLeft:clipL===null?null:r.left-clipL};
    rows.push(row);
    if(!disabled&&contrast===null)issues.push({selector:sel,kind:'unknown-background'});
    if(!disabled&&text&&contrast!==null&&contrast<4.5)issues.push({selector:sel,kind:'text-contrast',ratio:contrast});
    // target-size 下限 24px，带 0.05px 容差：标称 24px 的目标在设备像素
    // 取整下偶得 23.99997px（T2 2026-11-22 实测值），无容差会让同一元素
    // 在两次运行间随机红/绿。真实 23px 及以下仍红（容差远小于 1px）。
    if(!disabled&&Math.min(r.width,r.height)<24-0.05)issues.push({selector:sel,kind:'target-size',value:Math.min(r.width,r.height)});
    if(fonts&&text&&!fonts.includes(row.font))issues.push({selector:sel,kind:'font-token',value:row.font});
    const hitX=r.left+r.width/2, hitY=Math.min(innerHeight-2,r.top+r.height/2);
    // 内部滚动容器裁掉的元素中心不在可见裁剪区内：elementFromPoint 的
    // null/底层元素不是遮挡，而是“滚出可视区”（浮动面板常见）。
    const outsideScrollClip=clipRect&&(hitX<clipRect.left||hitX>clipRect.right||hitY<clipRect.top||hitY>clipRect.bottom);
    const hit=outsideScrollClip?null:document.elementFromPoint(hitX,hitY);
    if(!disabled&&hit&&!e.contains(hit)&&hit!==e&&!hit.contains(e))issues.push({selector:sel,kind:'occlusion'});
  }
  // 同排工具栏控件等高（2026-11-10 录入按钮事故）：同一 toolbar/filters/filter-bar
  // 行内的控件高度差 >2px 即报——只有更高的那个会顶到容器边界并在悬停时越界。
  // FilterBar（F-06）：裸 select 无 textContent，filters/filter-bar 行内的
  // input/select/textarea 也计入；普通 toolbar 行仍只比文字控件，避免把搜索框
  // 与自定义图标钮混比。
  const rowGroups=new Map();
  // 行容器按“最近匹配祖先”识别（2026-11-10 D-01 B+）：控件常嵌在
  // .filter-item/.filter-group 里，只看直接父级会漏检（report-filters 实测
  // 36 vs 44 未红）。向上 climb 到最近的 toolbar/filters/filter-bar 容器。
  const rowContainer=(e)=>{
    for(let n=e.parentElement;n&&n!==document.body;n=n.parentElement){
      const cls=String(n.className||'');
      if(/(toolbar|filters|filter-bar)/i.test(cls))return n;
      try{if(n.matches(root))break;}catch{/* selector 非法则继续 climb */}
    }
    return null;
  };
  for(const e of nodes.filter(visible)){
    const p=rowContainer(e);if(!p)continue;
    const cls=String(p.className||'');
    // checkbox/radio 是行内标记而非同排控件（16px 属正常尺寸），不参与等高比较
    if(e.tagName==='INPUT'&&/^(checkbox|radio)$/i.test(e.getAttribute('type')||''))continue;
    const isField=/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
    if(isField&&!/(filters|filter-bar)/i.test(cls))continue;
    if(!isField&&!e.textContent.trim())continue;
    if(e.disabled||e.getAttribute('aria-disabled')==='true')continue;
    let key;try{key=selector(p);}catch{continue;}
    const h=e.getBoundingClientRect().height,g=rowGroups.get(key)??{min:Infinity,max:0};
    g.min=Math.min(g.min,h);g.max=Math.max(g.max,h);rowGroups.set(key,g);
  }
  for(const [sel,g] of rowGroups)if(g.max-g.min>2)issues.push({selector:sel,kind:'row-height-mismatch',value:`${g.min}~${g.max}`});
  // Content signature for the axe decision: visible text elements, total text
  // length and a text hash. A node count alone missed two classes the review
  // flagged — CSS-revealed hidden text (count unchanged) and equal-count
  // replacements (tooltip A → B).
  const scopeRoots=[...document.querySelectorAll(root)];
  const inScope=(node)=>scopeRoots.some((scopeRoot)=>scopeRoot.contains(node));
  let textElements=0,textLength=0,textHash=5381;
  const textSeen=new Set();
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  for(let textNode=walker.nextNode();textNode;textNode=walker.nextNode()){
    const text=(textNode.textContent||'').trim();
    if(!text)continue;
    const host=textNode.parentElement;
    if(!host||!inScope(host)||!visible(host))continue;
    if(!textSeen.has(host)){textSeen.add(host);textElements++;}
    textLength+=text.length;
    for(let i=0;i<text.length;i++)textHash=((textHash*33)^text.charCodeAt(i))>>>0;
  }
  const signature=`${textElements}|${textLength}|${textHash}`;
  return {rows,issues,domNodes:document.getElementsByTagName('*').length,signature};
}

/**
 * 悬停几何不变量（2026-11-10，新机制切片：悬停位移 × 容器边界）：
 * 对比 default 与 hover 两态的同选择器行——元素相对其裁剪容器向上位移，
 * 且位移后距容器顶边 <4px，即判 hover-crosses-container-top。
 * 只比较 offsetTop（相对量）→ 滚动导致的整页位移不误报。
 *
 * 批 R（2026-11-11，F-09 四向化）：横向同理——元素相对裁剪容器左移且距
 * 左边 <4px 判 hover-crosses-container-left。顶/左两个方向都有真实事故形态
 * （translateY 上移越顶、translateX/负 margin 左移越左）；底/右方向的"越界"
 * 表现为容器内容区遮挡/横向滚动，由 overflow/碰撞检测独立覆盖，不在此重复。
 */
export function checkHoverGeometry(defaultRows, currentRows){
  const issues=[];
  // G-02（工作台 v2 评审）：同选择器多元素按 selector#ordinal 配对——重复
  // data-testid 的列表元素（泳道 bar 等）若按 selector 整键匹配，default
  // 基线 Map 取"最后一条"而 hover 行逐条比较，产生 "0.0 (was 44.8)" 串键
  // 假阳性。数量不齐时（悬停态元素增删）多余行跳过，不猜配对。
  const groupBySelector=(rows)=>{
    const m=new Map();
    for(const r of rows??[]){const l=m.get(r.selector)??[];l.push(r);m.set(r.selector,l);}
    return m;
  };
  const baseGroups=groupBySelector(defaultRows);
  for(const [sel,currentGroup] of groupBySelector(currentRows)){
    const baseGroup=baseGroups.get(sel)??[];
    currentGroup.forEach((row,i)=>{
      const base=baseGroup[i];
      if(!base||row.offsetTop==null||base.offsetTop==null)return;
      const movedUp=row.offsetTop<base.offsetTop-0.5;
      if(movedUp&&row.offsetTop<4){
        issues.push({selector:sel,kind:'hover-crosses-container-top',value:`offset ${row.offsetTop.toFixed(1)} (was ${base.offsetTop.toFixed(1)})`});
      }
      // F-09（批 R）：左向——hover 后相对裁剪容器左移且距左边 <4px
      if(row.offsetLeft!=null&&base.offsetLeft!=null){
        const movedLeft=row.offsetLeft<base.offsetLeft-0.5;
        if(movedLeft&&row.offsetLeft<4){
          issues.push({selector:sel,kind:'hover-crosses-container-left',value:`offset ${row.offsetLeft.toFixed(1)} (was ${base.offsetLeft.toFixed(1)})`});
        }
      }
    });
  }
  return issues;
}

/**
 * F-10 静息顶边（2026-11-11，批 R）：default 态（无悬停/焦点）下，控件距其
 * 裁剪容器顶边的静息间隙 <4px 即报——悬停态不变量的静态姊妹版。契约值
 * --page-top-gap:8px 是页面级顶距；控件级硬底线取 <4px（与 hover 版一致），
 * 4~8px 属契约漂移留给人看，不拦门。
 */
export function checkStaticTopGap(defaultRows){
  const issues=[];
  for(const row of defaultRows??[]){
    if(row.offsetTop==null||row.disabled)continue;
    if(row.offsetTop<4&&row.offsetTop>=0){
      issues.push({selector:row.selector,kind:'static-top-gap',value:`offset ${row.offsetTop.toFixed(1)}`});
    }
  }
  return issues;
}

export function assertCoverage(data,profile){
  if(data.rows.length<profile.minElements||data.rows.length>700)throw new Error(`Coverage failed: ${data.rows.length} elements`);
}

export async function runProfileStates(profileName,{selftest=false,quick=false,recordExisting=false,root=process.cwd(),injectViolation=false}={}) {
  const auth=await authenticate(),profile=await resolveProfile(getProfile(profileName),auth),browser=await chromium.launch({executablePath:auditEnvironment.chrome});
  const report={profile:profileName,phases:[],writes:[],errors:[]};
  const budgetFile=path.join(root,'tests/visual/state-budget.json');
  const budget=fs.existsSync(budgetFile)?JSON.parse(fs.readFileSync(budgetFile,'utf8')):{};
  const registeredKeys=new Set();
  let failed=false;
  try {
    for(const theme of quick?['light']:['light','dark']) {
      // profile 可按需指定视口（1366 档历史事故高发，见 U06/U16）
      const viewport=profile.viewport??{width:1600,height:900};
      const context=await browser.newContext({viewport});
      const r=await setupReadOnlyPage(context,auth,theme),page=r.page;
      await page.goto(`${auditEnvironment.base}${profile.path}`,{waitUntil:'domcontentloaded'});
      await assertProfileReady(page,profile,auditEnvironment.base);
      // 状态检查只枚举视口内的可交互元素；趋势档的 scrollInto 是给像素截图定位用的
      // （滚到图表卡），照做会把筛选栏等控件移出视口、只剩 2 个按钮或链接（I35 实测，
      // 低于下限 5）。状态档保持页首采样——与已提交的状态报告（筛选栏 + 卡片链接
      // 共 7 个）一致；像素档仍按 scrollInto 截图。
      await prepareProfile(page, profile.scrollInto ? { ...profile, scrollInto: undefined } : profile);
      // 动画冻结（与 projects 自带管线 / visual 管线同款）：主题切换与悬停走
      // transition，三 profile 并行时 axe 会在插值中间帧测得过渡色 → 按钮对比
      // 度批量假红（T2 2026-11-22 #4：people-availability|dark|default 38 条
      // axe 红，紧随的 hover-0 全绿、同帧自算对比度无告警）。758630f1 只把
      // 冻结加进了 verify-states.mjs 的 projects 自带管线，本管线（其余 39
      // 档）漏了——T2#5 该档转绿是 1/3 概率的运气，不是修复生效。
      // 冻结后 :hover/:focus 态即时生效；悬停几何/对比度检查不受影响。
      await page.addStyleTag({content:'*,*::before,*::after{transition:none!important;animation:none!important}'});
      await page.evaluate(installContrastHelpers);
      if(await page.locator('html').getAttribute('data-theme')!==theme)throw new Error('Theme did not render');
      let hoverBase=null,sigBase=null;
      const capture=async(state)=>{
        const floating=profile.floatingRoot&&await page.locator(profile.floatingRoot).filter({visible:true}).count();
        const root=floating?profile.floatingRoot:profile.root;
        const data=await page.evaluate(enumerateState,{root,fonts:profile.fonts});
        data.scope=root;
        // 2026-11-10 新机制切片：悬停位移 × 容器边界（见 checkHoverGeometry）
        // F-08：focus 态同样可能有 padding+负 margin 外扩，纳入同一断言。
        if(state==='default'){
          hoverBase=data.rows;
          sigBase=data.signature;
          // F-10（批 R）：静息顶边——非门禁观察值（预算键不含），先量后裁，
          // 存量清零后可升硬门禁
          data.staticGaps=checkStaticTopGap(data.rows);
          if(data.staticGaps.length)console.log(`note: 静息顶边 <4px ×${data.staticGaps.length}（F-10 观察值，未拦门） [${profileName}|${theme}]`);
        }
        else if(hoverBase&&(state.startsWith('hover')||state==='keyboard-focus'))data.issues.push(...checkHoverGeometry(hoverBase,data.rows));
        // Hover/focus can hide hover-only actions or scroll another control
        // into view. The ready/default scene keeps its profile cardinality;
        // subsequent states still enumerate every visible control and reject 0.
        assertCoverage(data,floating?{...profile,minElements:profile.floatingMin??3}:{...profile,minElements:state==='default'?profile.minElements:1});
        // axe on the default scene and on every state whose DOM changed since
        // (see shouldRunAxe). 027bd43 limited it to default on the reasoning
        // that hover/focus add nothing — true for hover/focus, not for
        // `opened-*`: enumerateState only walks interactive controls, so an
        // overlay's title/description/label contrast had no check at all.
        if(shouldRunAxe(state,sigBase,data.signature)&&!selftest) {
          data.axe=await axeIssues(page,root);
          data.issues.push(...data.axe.map(a=>({selector:a.target.join('|'),kind:`axe:${a.rule}`})));
        } else {
          data.axe=[];
        }
        const keys=[...new Set(data.issues.map(i=>`${i.selector}|${i.kind}`))].sort();
        const key=`${profileName}|${theme}|${state}`;
        // Task C closes color debt: old geometry budgets must never absorb a
        // contrast failure when a new profile/state is first registered.
        const colorProblems=data.issues.filter(i=>i.kind==='text-contrast'||i.kind==='axe:color-contrast');
        const registered=recordExisting&&!colorProblems.length&&!Object.hasOwn(budget,key);
        if(registered){budget[key]=keys;registeredKeys.add(key);}
        // N6（批 C 尾项，2026-11-11）预算腐化提示（不拦门，同 lint:ui ALLOWLIST
        // note 先例）：本相位登记在册但当前未再产出的条目——连续多轮未命中即为
        // 陈旧候选（DOM 变更致 nth-of-type 路径失配），修复后应手术清除。
        const stale=(budget[key]??[]).filter(k=>!keys.includes(k));
        if(stale.length&&!registered)console.log(`note: 预算条目当前未命中(陈旧候选,修复后可手术清除) ${key}: ${stale.length} 条`);
        const added=keys.filter(k=>!(budget[key]??[]).includes(k));
        if((added.length&&!registered||colorProblems.length)&&!selftest)failed=true;
        if(process.argv.includes('--debug')&&added.length)console.log(`  [debug] new issues ${key}:`, JSON.stringify(added.slice(0,40)));
        report.phases.push({theme,state,...data,newIssues:added});
        console.log(`${(added.length&&!registered||colorProblems.length)&&!selftest?'FAIL':'PASS'} ${key}: ${data.rows.length} elements, ${keys.length} existing/current, ${added.length} new, ${colorProblems.length} color${registered?' (first coverage)':''}`);
        return data;
      };
      const initial=await capture('default');
      if(selftest) {
        const first=page.locator(profile.root).locator('button:not(:disabled)').filter({hasText:/\S/}).first();
        await first.evaluate(e=>{e.style.setProperty('color','#fff','important');e.style.setProperty('background','#fff','important');});
        await page.waitForTimeout(600);
        const injected=await page.evaluate(enumerateState,{root:profile.root});
        if(!injected.issues.some(i=>i.kind==='text-contrast'))throw new Error('Contrast injection was not detected');
        // 渐变案例按 background() 的现行语义(2026-11-10 起):不透明 backgroundColor 先行
        // 短路(装饰性箭头画在实色底上可解析),只有透明/半透明底之上的 image 才 bail。
        // 此前这里把渐变叠在上一步留下的白底上,短路后不再报 unknown——自检自那天起
        // 对本管线恒红,而 verify:states:selftest 只跑 projects 档,无人看见。
        // 底色要等 transition 落定:过渡中的 computed 值优先于行内 !important,立刻量
        // 读到的还是白底。
        await first.evaluate(e=>{e.style.setProperty('background','transparent','important');e.style.setProperty('background-image','linear-gradient(white, black)','important')});
        await page.waitForTimeout(600);
        const gradient=await page.evaluate(enumerateState,{root:profile.root});
        if(!gradient.issues.some(i=>i.kind==='unknown-background'))throw new Error('Unknown gradient background was silently accepted');
        await first.evaluate(e=>e.style.setProperty('background-image','none','important'));
        await first.evaluate(e=>{e.style.position='fixed';e.style.left='-200px';});
        await page.waitForTimeout(200);
        const out=await page.evaluate(enumerateState,{root:profile.root});if(!out.issues.some(i=>i.kind==='viewport'))throw new Error('Out-of-bounds injection was not detected');
        await first.evaluate(e=>{e.style.position='';e.style.left='';});
        // 2026-11-10 悬停越界注入自证：把带裁剪容器的元素上移，必须被
        // checkHoverGeometry 抓到（新切片的变异自证，防恒绿防线）。
        const targetRow=initial.rows.find(r=>r.offsetTop!=null);
        if(!targetRow)throw new Error('Hover-cross selftest: no element inside a clipping container');
        // 目标必须是被量测的那一个:同一选择器可匹配多个元素,不假设 .first()
        // 就是它——按记录下来的几何位置在所有匹配里认出来。
        const candidates=page.locator(profile.root).locator(targetRow.selector);
        let target=null;
        for(let k=0;k<await candidates.count();k++){
          const box=await candidates.nth(k).boundingBox();
          if(box&&Math.abs(box.y-targetRow.top)<1&&Math.abs(box.x-targetRow.left)<1&&Math.abs(box.width-targetRow.width)<1){target=candidates.nth(k);break;}
        }
        if(!target)throw new Error('Hover-cross selftest: measured element not found for its selector');
        // 精确上移出容器顶边 10px（而非 -500：移出视口会被可见性过滤排除，
        // 枚举不到就谈不上比较——注入必须留在枚举闭包内）
        // settle 必须 ≥ 项目的 0.25s transition 底线:行内 transform 同样会被过渡,
        // 200ms 时元素还在半路(离容器边越远越量不到 <4px)——dashboard 档的左移
        // 案例曾因此恒红。
        // 注入必须带 !important:样式表里带 !important 的规则会压过普通行内声明,
        // 位移根本没发生——import/phase-template 两档选中的目标是复选框,曾因此
        // "注入未被发现"。
        const shift=Math.round(targetRow.offsetTop+10);
        await target.evaluate((e,dy)=>{e.style.setProperty('transform',`translateY(-${dy}px)`,'important');},shift);
        await page.waitForTimeout(350);
        const moved=await page.evaluate(enumerateState,{root:profile.root});
        if(!checkHoverGeometry(initial.rows,moved.rows).some(i=>i.kind==='hover-crosses-container-top'))throw new Error('Hover-cross-container injection was not detected');
        await target.evaluate(e=>{e.style.removeProperty('transform');});
        await page.waitForTimeout(350);
        // 批 R（F-09/F-10）变异自证：左移越容器左边必须红；静息 <4px 顶边必须量到
        if(targetRow.offsetLeft!=null){
          const shiftL=Math.round(targetRow.offsetLeft+10);
          await target.evaluate((e,dx)=>{e.style.setProperty('transform',`translateX(-${dx}px)`,'important');},shiftL);
          await page.waitForTimeout(350);
          const movedL=await page.evaluate(enumerateState,{root:profile.root});
          if(!checkHoverGeometry(initial.rows,movedL.rows).some(i=>i.kind==='hover-crosses-container-left'))throw new Error('Hover-cross-container-left injection was not detected');
          await target.evaluate(e=>{e.style.removeProperty('transform');});
          await page.waitForTimeout(150);
        }
        if(!Array.isArray(checkStaticTopGap([{selector:'x',offsetTop:2,disabled:false},{selector:'y',offsetTop:8,disabled:false}]))||checkStaticTopGap([{selector:'x',offsetTop:2},{selector:'y',offsetTop:8}]).length!==1)throw new Error('Static-top-gap detector has no teeth');
        // 决策函数自证（纯函数）：default 必跑；签名变了必跑；签名不变不跑
        if(!(shouldRunAxe('default','s1','s1')&&shouldRunAxe('opened-0','s1','s2')&&shouldRunAxe('hover-3','s1','s2')&&!shouldRunAxe('hover-0','s1','s1')&&!shouldRunAxe('keyboard-focus','s1','s1')))throw new Error('shouldRunAxe lost its decision rule');
        // 结构签名自证（2026-11-21 评审第 3 点）：隐藏文字显形（节点数不变）与
        // 等量文本替换都必须改变签名——旧规则只比节点总数，两者都会漏跑 axe。
        {
          await page.evaluate((root)=>{const host=document.querySelector(root);const probe=document.createElement('p');probe.setAttribute('data-states-selftest','signature');probe.textContent='signature probe alpha';probe.style.cssText='position:fixed;top:8px;left:8px;z-index:2147483647;pointer-events:none;display:none;color:#d4d4d4;background:#ffffff;';host.appendChild(probe);},profile.root);
          const hidden=await page.evaluate(enumerateState,{root:profile.root});
          await page.evaluate((root)=>{document.querySelector(`${root} [data-states-selftest="signature"]`).style.display='block';},profile.root);
          const shown=await page.evaluate(enumerateState,{root:profile.root});
          if(hidden.signature===shown.signature)throw new Error('Hidden text reveal did not change the content signature');
          if(!shouldRunAxe('hover-0',hidden.signature,shown.signature))throw new Error('shouldRunAxe ignored a content signature change');
          await page.evaluate((root)=>{document.querySelector(`${root} [data-states-selftest="signature"]`).textContent='signaturf probe alpha';},profile.root);
          const swapped=await page.evaluate(enumerateState,{root:profile.root});
          if(shown.signature===swapped.signature)throw new Error('Equal-length text replacement did not change the content signature');
          await page.evaluate((root)=>{document.querySelector(`${root} [data-states-selftest="signature"]`)?.remove();},profile.root);
        }
        // 浮层普通文字维度（2026-11-21）：opened 状态曾因"axe 只跑 default"失去检查，
        // 轻量扫描又只枚举交互控件——弹窗标题/说明/label 的对比度无人看。向打开的
        // 浮层注入一段非交互低对比文字，axe 必须报出。
        if(profile.safeTriggers) {
          await page.locator(profile.root).locator(profile.safeTriggers).first().click();
          await page.waitForTimeout(300);
          // 注入到"当前可见"的浮层上(DOM 里可能有隐藏的同名节点在先),axe 只量可见文字
          const layerSelector=profile.floatingRoot&&await page.locator(profile.floatingRoot).filter({visible:true}).count()?profile.floatingRoot:profile.root;
          const layer=profile.floatingRoot&&layerSelector===profile.floatingRoot?page.locator(profile.floatingRoot).filter({visible:true}).first():page.locator(profile.root).first();
          await injectOverlayText(layer,'selftest');
          await page.waitForTimeout(150);
          const seen=(await axeIssues(page,layerSelector)).some(a=>a.rule==='color-contrast'&&a.html.includes('data-states-probe="selftest"'));
          if(!seen)throw new Error(`Low-contrast overlay text injection was not detected in ${layerSelector} (opened-state axe has no teeth)`);
          await page.keyboard.press('Escape');
        }
        await page.locator(profile.root).first().evaluate(e=>e.remove());
        const empty=await page.evaluate(enumerateState,{root:profile.root});if(empty.rows.length!==0)throw new Error('Missing-root injection failed');
        let zeroRejected=false;try{assertCoverage(empty,profile);}catch{zeroRejected=true;}if(!zeroRejected)throw new Error('Zero-coverage guard has no teeth');
        console.log(`SELFTEST PASS ${profileName}/${theme}: contrast, unknown gradient, viewport, hover-cross-container, root/zero coverage${profile.safeTriggers?', overlay text':''}`);
        await context.close();continue;
      }
      const representatives=new Map();
      for(const row of initial.rows.filter(x=>!x.disabled))if(!representatives.has(row.family+'|'+row.foreground+'|'+row.background))representatives.set(row.family+'|'+row.foreground+'|'+row.background,row.selector);
      if(!representatives.size)throw new Error('Zero hover families');
      for(const [i,selector] of [...representatives.values()].entries()) {
        const control=page.locator(profile.root).locator(selector).first();
        if(await control.count()&&profile.hoverReveal) {
          const point=await control.evaluate((e,selector)=>{const ancestor=e.closest(selector);if(!ancestor)return null;const r=ancestor.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};},profile.hoverReveal);
          if(point)await page.mouse.move(point.x,point.y);
        }
        if(await control.count()){await control.hover({force:true});await page.waitForTimeout(200);await capture(`hover-${i}`);}
      }
      await page.mouse.move(0,0);
      let focusReached=false;
      for(let i=0;i<100;i++){await page.keyboard.press('Tab');focusReached=await page.evaluate(r=>!!document.activeElement?.closest(r),profile.root);if(focusReached)break;}
      if(!focusReached)throw new Error('Keyboard focus never reached profile root');
      // Tab can trigger smooth scroll-into-view; measuring mid-animation yields
      // fractional getBoundingClientRect heights (24 → 23.9999) and false
      // target-size failures. Let the scroll settle before enumerating.
      await page.waitForTimeout(200);
      await capture('keyboard-focus');
      if(profile.safeTriggers) {
        const controls=page.locator(profile.root).locator(profile.safeTriggers);
        const count=await controls.count();if(!count||count<(profile.requiredTriggers??1))throw new Error('Required safe triggers not found');if(count>8)throw new Error(`Safe-trigger set exceeds explicit capacity: ${count}; split the prepared states`);
        for(let i=0;i<count;i++){
          await controls.nth(i).click();await page.waitForTimeout(200);
          // Fault injection (--inject-test-violation): low-contrast, non-
          // interactive text over the first opened layer. The run must go red
          // on it — proving opened-state text is actually checked.
          if(injectViolation&&i===0){
            const hasLayer=Boolean(profile.floatingRoot)&&await page.locator(profile.floatingRoot).filter({visible:true}).count()>0;
            await injectOverlayText(hasLayer?page.locator(profile.floatingRoot).filter({visible:true}).first():page.locator(profile.root).first(),'injection');
          }
          await capture(`opened-${i}`);await page.keyboard.press('Escape');}
      }
      report.writes.push(...r.writes);report.errors.push(...r.errors);
      if(r.writes.length||r.errors.length)failed=true;
      await context.close();
    }
  } finally {await browser.close();}
  if(recordExisting&&registeredKeys.size&&!failed){
    const lock=`${budgetFile}.lock`;let fd;
    for(let i=0;i<100;i++){try{fd=fs.openSync(lock,'wx');break;}catch(e){if(e.code!=='EEXIST')throw e;await new Promise(resolve=>setTimeout(resolve,20));}}
    if(fd===undefined)throw new Error('Another profile is writing the budget; retry without resetting it');
    try {
      const latest=fs.existsSync(budgetFile)?JSON.parse(fs.readFileSync(budgetFile,'utf8')):{};
      for(const key of registeredKeys){if(Object.hasOwn(latest,key)&&JSON.stringify(latest[key])!==JSON.stringify(budget[key]))throw new Error(`Concurrent initial baseline conflict ${key}`);latest[key]=budget[key];}
      const temporary=`${budgetFile}.${process.pid}.tmp`;fs.writeFileSync(temporary,`${JSON.stringify(latest,null,2)}\n`);fs.renameSync(temporary,budgetFile);
    }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
  }
  const file=saveAuditReport(root,`states-${profileName}${selftest?'-selftest':injectViolation?'-injected':''}`,report);
  console.log(`State report: ${path.relative(root,file)}`);
  if(failed)throw new Error('New state violation, browser error, or unexpected write; see report');
  return report;
}
