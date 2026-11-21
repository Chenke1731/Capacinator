import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanSources, initialLedger, checkLedger, resolveOrphan, refreshClassification, refreshUnused, sourceHash, summarize } from '../lib/color-debt.mjs';
import { uiReachability } from '../lib/ui-reachability.mjs';

export async function runSelfTests() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'capacinator-color-audit-'));
  try {
    const source='/* #f00\n red */\n:root { --accent: #ff0000; }\n.a, .b { color: red; box-shadow: 0 0 2px rgba(1,2,3,.4), 0 0 1px #abcd; background: var(--x, #fff); }';
    const files=[['client/src/a.css',source],['client/src/View.tsx','const x = { color: "#f00", shadow: "linear-gradient(red, blue)" }; // #abcdef\nconst notColor="project-#123";'],['client/src/__tests__/a.test.ts','const x="#f00";']];
    const scan=scanSources(files);
    assert.equal(scan.errors.length,0);
    assert.equal(scan.entries.reduce((n,e)=>n+e.count,0),8);
    assert.equal(scan.entries.find(e=>e.kind==='token-definition').literal,'#ff0000');
    assert.equal(scan.entries.find(e=>e.file.endsWith('a.css')&&e.literal==='red').locations[0].line,4);
    assert.equal(scan.excluded.length,1);
    const old=initialLedger(scan,'baseline','selftest');
    assert.deepEqual(checkLedger(scan,structuredClone(old),old,root),[]);
    const shifted=scanSources(files.map(([f,s])=>[f,'\n\n'+s]));
    assert.deepEqual(checkLedger(shifted,structuredClone(old),old,root),[]);
    const extra=scanSources([...files,['client/src/new.css','.new {color:#abc123;}']]);
    assert(checkLedger(extra,old,old,root).some(x=>x.startsWith('Unregistered')));
    const repeated=scanSources(files.map(([f,s])=>[f,f.endsWith('a.css')?s+'\n.a, .b {color:red;}':s]));
    const altered=structuredClone(old);altered.entries=repeated.entries;altered.summary=initialLedger(repeated,'baseline','selftest').summary;
    assert(checkLedger(repeated,altered,old,root).some(x=>x.startsWith('Unapproved new/increased')));
    // non-color 分类的同指纹增长不触发 additions 审批(2026-10-17:
    // className 段等 not-debt 用法 count 只是出现次数;People.gray 1→2
    // 曾因无通道卡死)——新指纹仍需登记,豁免仅限同指纹增长。
    // 夹具要点:两处同 literal 必须在同一作用域(context 相同)才是
    // 同指纹 count 增长;not-debt 决定必须带 reason
    const ncSource='function tier(x){ if(x) return {color:"gray"}; return {color:"gray"}; }';
    const ncOld=initialLedger(scanSources([['client/src/Tiers.tsx',ncSource.replace(' return {color:"gray"};','')]]),'baseline','selftest');
    assert.equal(ncOld.entries.length,1);
    const grownLedger=structuredClone(ncOld);
    grownLedger.entries[0].kind='non-color';
    grownLedger.entries[0].decision='not-debt';
    grownLedger.entries[0].reason='className tier segment, not a CSS color';
    const ncGrown=scanSources([['client/src/Tiers.tsx',ncSource]]);
    assert.equal(ncGrown.entries.length,1);
    assert.equal(ncGrown.entries[0].count,2); // 同指纹增长而非新条目
    grownLedger.entries[0].count=2;
    // classificationSourceHash 留空:stale 门只在有值时读盘,selftest 是
    // 内存扫描(scanSources 不落盘),真实工作区由 verify:colors 覆盖
    grownLedger.summary=summarize(grownLedger.entries);
    assert.deepEqual(checkLedger(ncGrown,grownLedger,ncOld,root),[]);
    const removed=scanSources(files.filter(([f])=>!f.endsWith('View.tsx')));
    assert(checkLedger(removed,old,old,root).some(x=>x.startsWith('Orphan')));
    let resolved=structuredClone(old);
    for(const e of old.entries.filter(x=>x.file.endsWith('View.tsx'))) resolved=resolveOrphan(resolved,e.fingerprint,{resolution:'retired-unused',reason:'unused module',baselineHead:'baseline'},removed);
    assert.deepEqual(checkLedger(removed,resolved,old,root),[]);
    const renamed=scanSources([['client/src/a.css',source.replace('.a, .b','.renamed')],...files.slice(1)]);
    let ren=structuredClone(old);
    for(const e of old.entries.filter(x=>x.owner==='.a, .b')) {
      const dest=renamed.entries.find(x=>x.owner==='.renamed'&&x.literal===e.literal);
      ren=resolveOrphan(ren,e.fingerprint,{resolution:'rename',reason:'selector rename',to:dest.fingerprint,baselineHead:'baseline'},renamed);
    }
    assert.deepEqual(checkLedger(renamed,ren,old,root),[]);
    assert(ren.entries.filter(x=>x.owner==='.renamed').every(x=>x.decision==='pending'&&!x.evidence.length));
    assert.throws(()=>resolveOrphan(structuredClone(old),old.entries[0].fingerprint,{resolution:'delete',reason:'still present'},scan));
    const tokenSource=source.replace('color: red','color: var(--accent)'),tokenScan=scanSources([['client/src/a.css',tokenSource],...files.slice(1)]),original=old.entries.find(e=>e.file.endsWith('a.css')&&e.literal==='red');
    let tokenLedger=resolveOrphan(structuredClone(old),original.fingerprint,{resolution:'tokenize',token:'--accent',reason:'measured semantic accent',baselineHead:'baseline'},tokenScan);
    assert.deepEqual(checkLedger(tokenScan,tokenLedger,old,root),[]);
    tokenLedger.resolutions.at(-1).token='--not-the-consumer';
    assert(checkLedger(tokenScan,tokenLedger,old,root).some(x=>x.includes('matching consumer')));
    const corrupt=structuredClone(old);corrupt.summary.occurrences--;
    assert(checkLedger(scan,corrupt,old,root).some(x=>x.includes('Summary')));
    const exempt=structuredClone(old);exempt.entries.find(x=>x.literal==='red').decision='accepted-literal';
    assert(checkLedger(scan,exempt,old,root).some(x=>x.includes('evidence')));
    fs.mkdirSync(path.join(root,'client/src'),{recursive:true});fs.writeFileSync(path.join(root,'client/src/a.css'),source);fs.writeFileSync(path.join(root,'proof.json'),'{}');
    const approved=structuredClone(old),accepted=approved.entries.find(e=>e.file.endsWith('a.css')&&e.literal==='red');
    Object.assign(accepted,{decision:'accepted-literal',semanticRole:'fixture',reason:'selftest measured fixture'});
    accepted.evidence=['light','dark'].map(theme=>({fingerprint:accepted.fingerprint,fileHash:sourceHash(source),theme,state:'default',profile:'selftest',viewport:{width:1600,height:900},implementationHead:'test',foreground:'red',background:'white',threshold:4.5,ratio:5,artifact:'proof.json',artifactHash:sourceHash('{}'),dependencies:{'client/src/a.css':sourceHash(source)}}));
    approved.summary=summarize(approved.entries);
    assert.deepEqual(checkLedger(scan,approved,old,root),[]);
    const low=structuredClone(approved);low.entries.find(e=>e.fingerprint===accepted.fingerprint).evidence[0].ratio=2;
    assert(checkLedger(scan,low,old,root).some(x=>x.includes('evidence')));
    fs.writeFileSync(path.join(root,'proof.json'),'{"changed":true}');
    assert(checkLedger(scan,approved,old,root).some(x=>x.includes('evidence')));
    fs.writeFileSync(path.join(root,'proof.json'),'{}');
    accepted.evidence[0].dependencies['client/src/a.css']='old-global-theme';
    assert(checkLedger(scan,approved,old,root).some(x=>x.includes('evidence')));
    const disguised=structuredClone(old);const consumer=disguised.entries.find(x=>x.literal==='red');consumer.kind='token-definition';consumer.decision='not-debt';consumer.reason='fake exemption';
    assert(checkLedger(scan,disguised,old,root).some(x=>x.includes('disguised')));
    assert(scanSources([['client/src/b.css','.b {color:red;']]).errors.length);
    const templateTail=scanSources([['client/src/fragment.tsx','const style = {backgroundColor: `color-mix(in srgb, ${ink} 55%, #1f2937)`};']]);
    assert.equal(templateTail.entries[0].literal,'#1f2937');
    const tokenTail=scanSources([['client/src/fragment.tsx','const style = {backgroundColor: `color-mix(in srgb, ${ink} 35%, var(--solid-shade))`};']]);
    assert(tokenTail.variables.some(v=>v.owner==='backgroundColor'&&v.name==='--solid-shade'));
    const closed=structuredClone(old);closed.governanceComplete=true;
    assert(checkLedger(scan,closed,old,root).some(e=>e.includes('zero unclassified')));
    assert(checkLedger(scan,old,closed,root).some(e=>e.includes('dropping its classification gate')));
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "./active.css"; if(false) import("./dev");');
    fs.writeFileSync(path.join(root,'client/src/active.css'),'@import "./a.css";');
    fs.writeFileSync(path.join(root,'client/src/dev.ts'),'export {};');
    fs.writeFileSync(path.join(root,'client/src/View.tsx'),files[1][1]);
    assert(uiReachability(root).files.includes('client/src/a.css'));
    assert(uiReachability(root).files.includes('client/src/dev.ts'));
    const inactive=structuredClone(old);
    for(const e of inactive.entries.filter(e=>e.file.endsWith('View.tsx')))Object.assign(e,{decision:'retained-unused',semanticRole:'unloaded legacy component',reason:'Absent from conservative entry closure',unusedEvidence:{entry:'client/src/main.tsx',fileHash:sourceHash(files[1][1]),futureDisposition:'Verify and tokenize before reintroduction'}});
    inactive.summary=summarize(inactive.entries);
    assert.deepEqual(checkLedger(scan,inactive,old,root),[]);
    fs.appendFileSync(path.join(root,'client/src/main.tsx'),'import "./View";');
    assert(checkLedger(scan,inactive,old,root).some(e=>e.includes('unused disposition')));
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import(name);');
    assert(checkLedger(scan,inactive,old,root).some(e=>e.includes('dynamic import')));
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "@new-alias/legacy";');
    assert(checkLedger(scan,inactive,old,root).some(e=>e.includes('Unknown package/alias')));
    // ── refreshClassification(2026-11-20):官方重验入口——非颜色是人裁分类,
    // 扫描器不能重推;准入=同指纹在当前扫描中身份字段逐位一致(用途真变了
    // 会变孤儿+新指纹双红,不许在此吸收)。任何拒绝整批失败,不部分落账。
    const rcSource='function tone(x){ if(x) return {color:"gray"}; return {color:"gray"}; }';
    fs.writeFileSync(path.join(root,'client/src/Tone.tsx'),rcSource);
    const rcScan=scanSources([['client/src/Tone.tsx',rcSource]]);
    const rcBase=initialLedger(rcScan,'baseline','selftest');
    const rcLedger=structuredClone(rcBase);
    Object.assign(rcLedger.entries[0],{kind:'non-color',decision:'not-debt',reason:'className tone segment, not a CSS color',classificationSourceHash:'deadbeef'});
    rcLedger.summary=summarize(rcLedger.entries);
    assert(checkLedger(rcScan,rcLedger,rcBase,root).some(x=>x.startsWith('Stale non-color')));
    const {refreshed}=refreshClassification(rcLedger,[rcLedger.entries[0].fingerprint],{reason:'file edited elsewhere; usage re-verified identical',head:'baseline'},rcScan,root);
    assert.equal(refreshed.length,1);
    assert.equal(rcLedger.entries[0].classificationSourceHash,sourceHash(rcSource));
    assert.deepEqual(checkLedger(rcScan,rcLedger,rcBase,root),[]);
    assert.equal(rcLedger.classificationRefreshes.length,1);
    // 变异①:用法改成真样式消费→旧指纹消失,必须拒绝(孤儿走 --resolve-orphan)
    const turnedStyle='function tone(x){ if(x) return <span style={{color:"gray"}} />; return <span style={{color:"gray"}} />; }';
    fs.writeFileSync(path.join(root,'client/src/Tone.tsx'),turnedStyle);
    const turnedScan=scanSources([['client/src/Tone.tsx',turnedStyle]]);
    assert.throws(()=>refreshClassification(rcLedger,[rcLedger.entries[0].fingerprint],{reason:'mutation',head:'baseline'},turnedScan,root),/absent from current scan/);
    // 变异②:accepted-literal(真颜色保留债)借道刷新→必须拒绝
    const colorDebtDisguise=structuredClone(rcLedger);
    Object.assign(colorDebtDisguise.entries[0],{kind:'consumer',decision:'accepted-literal'});
    assert.throws(()=>refreshClassification(colorDebtDisguise,[colorDebtDisguise.entries[0].fingerprint],{reason:'mutation',head:'baseline'},rcScan,root),/only non-color not-debt/);
    // 变异③:count 漂移(同指纹增长)→身份不一致,必须拒绝走重分类
    const drifted=structuredClone(rcLedger);
    drifted.entries[0].count=99;
    assert.throws(()=>refreshClassification(drifted,[drifted.entries[0].fingerprint],{reason:'mutation',head:'baseline'},rcScan,root),/identity drift/);
    // 变异④:缺 reason→直接拒
    assert.throws(()=>refreshClassification(structuredClone(rcLedger),[rcLedger.entries[0].fingerprint],{head:'baseline'},rcScan,root),/requires a reason/);
    // ── refreshUnused(2026-11-21):retained-unused 的官方重验入口——文件级 hash
    // 证明"不可达",同文件被后续批次编辑(颜色字面量身份未变)即陈旧,此前无通道
    //(--refresh-classification 只认 non-color;--resolve-orphan 拒绝仍在源码中的
    // 指纹)。准入=身份逐位一致 + 不可达重新推导成立;重新可达=活债,必须拒绝。
    // 任何拒绝整批失败,不部分落账。
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "./active.css";');
    const ruLedger=structuredClone(inactive);
    const ruFps=ruLedger.entries.filter(e=>e.decision==='retained-unused').map(e=>e.fingerprint);
    const ruFile=path.join(root,ruLedger.entries.find(e=>e.fingerprint===ruFps[0]).file);
    fs.appendFileSync(ruFile,'\n// edited by a later batch; color literals untouched');
    assert(checkLedger(scan,ruLedger,old,root).some(x=>x.startsWith('Invalid/stale unused')));
    const {refreshed:ruRefreshed}=refreshUnused(ruLedger,ruFps,{reason:'same file edited by a later batch; literals identical and still unreachable',head:'baseline'},scan,root);
    assert.equal(ruRefreshed.length,ruFps.length);
    assert(ruLedger.entries.filter(e=>e.decision==='retained-unused').every(e=>e.unusedEvidence.fileHash===sourceHash(fs.readFileSync(ruFile,'utf8'))));
    assert.deepEqual(checkLedger(scan,ruLedger,old,root),[]);
    assert.equal(ruLedger.unusedRefreshes.length,ruFps.length);
    // 变异①:文件重新可达→活债,必须拒绝(不许吸收)
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "./View";');
    assert.throws(()=>refreshUnused(structuredClone(ruLedger),ruFps,{reason:'mutation',head:'baseline'},scan,root),/now reachable/);
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "./active.css";');
    // 变异②:身份漂移→必须拒绝走重分类
    const ruDrifted=structuredClone(ruLedger);ruDrifted.entries.find(e=>e.fingerprint===ruFps[0]).count=99;
    assert.throws(()=>refreshUnused(ruDrifted,ruFps,{reason:'mutation',head:'baseline'},scan,root),/identity drift/);
    // 变异③:指纹已不在当前扫描→孤儿走 --resolve-orphan
    assert.throws(()=>refreshUnused(structuredClone(ruLedger),[ruFps[0]],{reason:'mutation',head:'baseline'},scanSources([['client/src/a.css',source]]),root),/absent from current scan/);
    // 变异④:非 retained-unused 借道刷新→必须拒绝
    const ruDisguise=structuredClone(ruLedger);Object.assign(ruDisguise.entries.find(e=>e.fingerprint===ruFps[0]),{decision:'not-debt'});
    assert.throws(()=>refreshUnused(ruDisguise,[ruFps[0]],{reason:'mutation',head:'baseline'},scan,root),/only retained-unused/);
    // 变异⑤:可达性分析自身出错→不猜,拒绝
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "@new-alias/legacy";');
    assert.throws(()=>refreshUnused(structuredClone(ruLedger),ruFps,{reason:'mutation',head:'baseline'},scan,root),/reachability analysis failed/);
    fs.writeFileSync(path.join(root,'client/src/main.tsx'),'import "./active.css";');
    // 变异⑥:缺 reason / hash 已是最新→都拒(不制造空刷新记录)
    assert.throws(()=>refreshUnused(structuredClone(ruLedger),ruFps,{head:'baseline'},scan,root),/requires a reason/);
    assert.throws(()=>refreshUnused(structuredClone(ruLedger),ruFps,{reason:'mutation',head:'baseline'},scan,root),/hash already current/);
    console.log('color-debt SELFTEST PASS: parsing, definitions, original locations, exclusions, new/duplicate/orphan gates, rename/retirement, stale evidence, corrupt totals, parse failure, classification refresh and unused-proof refresh');
  } finally {fs.rmSync(root,{recursive:true,force:true});}
}
