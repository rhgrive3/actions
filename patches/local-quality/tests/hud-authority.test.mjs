import { pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource, qualityIdentity } from '../adapter.mjs';
import { adaptHudAuthority, SPECIAL_SEGMENTS, GAUGE_GEN, specialGaugeSVG, touchRingSVG } from '../hud-authority-adapter.mjs';
import { turfExperience } from '../../splatoon3/runtime/results-scoring.mjs';
import { resetTeamWipeHud } from '../team-wipeout.mjs';
import { presentResultPodium } from '../result-continuation.mjs';
import { fixture, readSource } from '../../reliability/tests/hud-fixture.mjs';
const resultPodiumImport=/import\s*\{[^}]*\bpresentResultPodium\b[^}]*\}\s*from\s*['"]\.\.\/patches\/local-quality\/result-continuation\.mjs['"]/;
const root = new URL('../../../', import.meta.url);
const N = SPECIAL_SEGMENTS, at = s => Math.min(N, Math.floor(s * N));
const compose = (rel, input = readSource(rel)) => adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, input))));
const hudCode = compose('src/ui/hud.js'), gameCode = compose('src/main.js');
const fixed = () => fixture({ hudSource: hudCode, gameSource: gameCode, globals:{turfExperience, resetTeamWipeHud, presentResultPodium} });
function specialRig(code = hudCode) {
  const a = code.indexOf('  _updSpecial(f, dt) {'), b = code.indexOf('  // ---------------------------------------------------------------- turf ticker', a);
  const Hud = vm.runInNewContext(`class Hud { ${code.slice(a,b)} }; Hud`, { clamp: v => Math.min(1,Math.max(0,v)) });
  const make = () => ({ attrs:{}, classes:new Set(), classList:{ toggle(n,on){on?this.owner.classes.add(n):this.owner.classes.delete(n);} }, setAttribute(n,v){this.attrs[n]=v;}, animate(){} });
  const node = () => { const n=make();n.classList.owner=n;return n; };
  const h = new Hud(); Object.assign(h,{_L:{},sp:node(),spSegments:Array.from({length:N},node),spLiquid:{style:{}},spPct:{textContent:''},flashes:[],_restart(_el,n){this.flashes.push(n);}});
  return {h, update(s,ready=false,active=false){h._updSpecial({special:s,specialReady:ready,specialActive:active},1/60);return h.spSegments.filter(x=>x.classes.has('is-filled')).length;}};
}

test('#425: native markup has exactly one path per measured Splatoon 3 tooth and no continuous/numeric presentation', () => {
  // 23 teeth measured from Splatoon 3 footage: 11.9 deg pitch, no teeth in the upper-left quarter.
  assert.equal(SPECIAL_SEGMENTS,23);
  assert.equal((specialGaugeSVG().match(/class="iw-sp__segment"/g)||[]).length,N);
  // the module ships the generator once and calls it for the orb markup (same source as specialGaugeSVG)
  assert.equal(hudCode.split(GAUGE_GEN).length,2,'generator shipped once');
  assert.match(hudCode,/html: s3SpecialGaugeSVG\(\) \}/);
  assert.doesNotMatch(hudCode,/spLiquid|spPct|iw-sp__pct|iw-sp__liquid|Math.floor\(s \* 100\)/);
  assert.match(hudCode,new RegExp(`'aria-valuemax': '${N}'`));
  assert.match(compose('styles/hud.css'),/\.iw-sp__segment.is-filled/);
  assert.ok(JSON.stringify(qualityIdentity()).includes('hud-authority-adapter.mjs'));
});

test('#425: every boundary lights monotonically and ignores the old .002 deadband', () => {
  const r=specialRig(); assert.equal(r.update(0),0);
  for(let i=1;i<N;i++){
    assert.equal(r.update(i/N-1e-7),i-1);
    assert.equal(r.update(i/N+1e-7),i);
    assert.equal(r.h.sp.attrs['aria-valuenow'],String(i));
  }
  assert.equal(r.update(.99999),N-1);assert.equal(r.update(1),N);
  assert.equal(r.h.sp.classes.has('is-ready'),false);
});

test('#425: actual ready/consume/refill transitions flare once and never retain stale segments', () => {
  const r=specialRig(); r.update(.98);
  assert.equal(r.update(1,true),N);assert.equal(r.update(1,true),N);
  assert.equal(r.h.flashes.filter(x=>x==='is-flare').length,1);
  assert.equal(r.update(1,false,true),N);assert(!r.h.sp.classes.has('is-ready'));
  assert.equal(r.update(0,false,true),0);assert(r.h.sp.classes.has('is-active'));assert(!r.h.sp.classes.has('is-ready'));
  assert.equal(r.update(.5,false,false),at(.5));assert(!r.h.sp.classes.has('is-active'));
  assert.equal(r.update(1,true),N);assert.equal(r.h.flashes.filter(x=>x==='is-flare').length,2);
  assert.equal(r.update(NaN),0);assert.equal(r.update(-1),0);assert.equal(r.update(100),N);
});

test('#425: normalized costs and 30/60/120Hz samples preserve the same display', () => {
  for(const cost of [160,180,200,220]){
    const r=specialRig();for(let i=0;i<N;i++)assert.equal(r.update((cost*(i+.1)/N)/cost),i);
  }
  const traces=[];
  for(const hz of [30,60,120]){const r=specialRig(),rows=[];for(let tick=0;tick<=120;tick++){for(let f=0;f<hz/30;f++)r.update(tick/120,tick===120);rows.push(r.h._L.spSegments);}traces.push(rows);}
  assert.deepEqual(traces[0],traces[1]);assert.deepEqual(traces[1],traces[2]);
});

test('#425 negative control: old native update exposes exact percentage and has no segment state', () => {
  const r=specialRig(readSource('src/ui/hud.js'));r.update(.47);assert.equal(r.h.spPct.textContent,'47%');assert.equal(r.h._L.spSegments,undefined);
});

test('#381 negative control: raw native Judd calls a nonzero 0.04-point lead a tie', async () => {
  const r=await fixture(); const p=r.hud.judge({percents:[40,39.96],winner:0});await r.advance(5300);assert.equal((await p).winner,-1);
});

test('#381: complete native judge honors both authoritative teams across threshold/rounded/exact ties', async () => {
  for(const winner of [0,1])for(const diff of [0,.000001,.04,.049,.05,.051]){
    const r=await fixed(),percents=winner===0?[40,40-diff]:[40-diff,40];
    const p=r.hud.judge({percents,winner}); await r.advance(3900);
    assert(r.judges()[0].classList.contains(winner===0?'is-win-a':'is-win-b'));
    assert(!r.judges()[0].textContent.includes("IT'S A TIE!"));
    await r.advance(1500);assert.equal((await p).winner,winner);await r.advance(1000);assert.equal(r.judges().length,0);
  }
});

test('#381: supplied winner overrides percentages; standalone and existing S3 fallbacks stay separate', async () => {
  for(const standalone of [false,true])for(const winner of [0,1,undefined]){
    const r=standalone?await fixture({hudSource:adaptHudAuthority('src/ui/hud.js',readSource('src/ui/hud.js'))}):await fixed();
    const p=r.hud.judge({percents:[60,40],winner});await r.advance(5300);
    // Quality alone has no inferred authority; an existing S3 owner explicitly retains native fallback.
    assert.equal((await p).winner,winner??(standalone?-1:0));
  }
});

test('#381: actual Game result flows into Judd and existing results/fanfare consistently', async () => {
  assert.match(gameCode,resultPodiumImport,'production imports the binding used by the extracted judge');
  for(const winner of [0,1]){
    const r=await fixed();r.match.result={coverage:[.4,.3996],winner};
    const p=r.game._judge();await r.advance(3900);assert(r.judges()[0].classList.contains(winner===0?'is-win-a':'is-win-b'));
    await r.advance(2500);await p;assert.equal(r.game.profile.wins,winner===0?1:0);assert.equal(r.game.profile.matches,1);
    assert(r.calls.some(x=>x.includes(winner===0?'victory_fanfare':'defeat_jingle')));
  }
});

test('#381: reliability cancellation/replacement cannot show an old authoritative winner', async () => {
  const r=await fixed();const first=r.hud.judge({winner:0});await r.advance(200);const second=r.hud.judge({winner:1});
  assert.equal((await first).cancelled,true);assert.equal(r.judges().length,1);await r.advance(5300);assert.equal((await second).winner,1);
  const pending=r.game._judge();await r.advance(200);await r.game.quitToMenu();await r.advance(6000);await pending;assert.equal(r.count('results'),0);assert.equal(r.judges().length,0);
});

test('#919: Judd lifecycle fixture executes actual team-special cleanup on hide and dispose', async () => {
  for (const retire of [hud => hud.setVisible(false), hud => hud.dispose()]) {
    const r = await fixed();
    const ordinary = r.document.createElement('div');
    r.hud.feedEl.append(ordinary);
    for (const [index, id] of ['storm', 'bubbler'].entries()) {
      const signal = r.document.createElement('div'), timer = 1_000_000 + index;
      signal.dataset.teamSpecial = id;
      signal._t = timer;
      r.timers.set(timer, { due: 4200, ms: 4200, fn() { assert.fail('retired signal timer fired'); } });
      r.hud.feedEl.append(signal);
    }
    assert.equal(r.hud.feedEl.querySelectorAll('[data-team-special]').length, 2);
    retire(r.hud);
    assert.equal(r.hud.feedEl.querySelectorAll('[data-team-special]').length, 0);
    assert.equal(r.timers.has(1_000_000), false);
    assert.equal(r.timers.has(1_000_001), false);
    assert.equal(ordinary.parentNode, r.hud.feedEl, 'special cleanup preserves ordinary feed items');
  }
});

test('HUD adapters compile in production order and preserve an existing authoritative winner owner', () => {
  new vm.SourceTextModule(hudCode);new vm.SourceTextModule(gameCode);
  for(const rel of ['src/ui/hud.js','src/core/mobile.js'])
    for(const input of ['',readSource(rel)+readSource(rel),compose(rel)])
      assert.throws(()=>adaptHudAuthority(rel,input),/HUD patch conflict/);
  // Current Splatoon3 composition already supplies winner: m.result.winner.
  // Reapplying the quality layer must retain that owner instead of demanding a
  // second differently-named authority path.
  assert.equal(adaptHudAuthority('src/main.js',gameCode),gameCode);
  for(const input of ['',readSource('src/main.js')+readSource('src/main.js')])
    assert.throws(()=>adaptHudAuthority('src/main.js',input),/HUD patch conflict/);
  assert.equal(adaptHudAuthority('src/game/actor.js','unchanged'),'unchanged');
});

test('#425: emitted full HUD and touch modules retain quantization and authoritative readiness', {skip:!process.env.INKWAVE_HUD_BUILT_SITE}, async()=>{
  const site=process.env.INKWAVE_HUD_BUILT_SITE;
  const path=await import('node:path');const modules=new Map(),context=vm.createContext({console,performance,URL});
  function load(file){
    if(modules.has(file))return modules.get(file);
    const m=new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context,identifier:file,initializeImportMeta(meta){meta.url=pathToFileURL(file).href;}});modules.set(file,m);return m;
  }
  const resolve=(spec,from)=>spec==='three'?path.join(site,'vendor/three/build/three.module.js')
    :spec.startsWith('three/addons/')?path.join(site,'vendor/three/jsm',spec.slice('three/addons/'.length))
    :path.resolve(path.dirname(from.identifier),spec);
  const root=load(path.join(site,'src/ui/hud.js'));
  await root.link((spec,from)=>load(resolve(spec,from)));
  await root.evaluate();
  const r=specialRig();r.h._updSpecial=root.namespace.HUD.prototype._updSpecial;
  for(const [s,count]of [[0,0],[.47,at(.47)],[.99999,N-1],[1,N]])assert.equal(r.update(s),count);
  assert(!r.h.sp.classes.has('is-ready'));r.update(1,true);assert(r.h.sp.classes.has('is-ready'));
  assert.equal(r.update(0,false,true),0);assert.equal(r.h.flashes.filter(x=>x==='is-flare').length,1);
  const mobile=load(path.join(site,'src/core/mobile.js'));
  await mobile.link((spec,from)=>load(resolve(spec,from)));await mobile.evaluate();
  const m=Object.assign(Object.create(mobile.namespace.MobileInput.prototype),{visible:true,owner:{lastDevice:'touch'},els:{special:r.h.sp,fire:r.h.sp,sub:r.h.sp},_buzz(){}});
  r.h.sp.querySelectorAll=()=>r.h.spSegments;r.h.sp.style={setProperty(){}};
  for(const [s,count]of [[0,0],[.47,at(.47)],[.99999,N-1],[1,N],[0,0]]){m.setHud({special:s,ready:s===1});assert.equal(r.h.spSegments.filter(n=>n.classes.has('is-filled')).length,count);}
});

test('#425: touch SP replacement uses the measured tooth steps while preserving readiness/buzz and other controls',()=>{
  const code=compose('src/core/mobile.js');
  assert.equal(code.split(GAUGE_GEN).length,2,'generator shipped once');
  assert.match(code,/' \+ s3SpRingSVG\(\) \+ '/);
  assert.equal((touchRingSVG().match(/class="iwm-sp-segment"/g)||[]).length,N);
  assert.doesNotMatch(code,/E.special.style.setProperty\('--g'/);
  const start=code.indexOf('  setHud('),end=code.indexOf('\n  endFrame()',start);
  const Mobile=vm.runInNewContext(`class Mobile {${code.slice(start,end)}};Mobile`,{clamp:(v,a,b)=>Math.max(a,Math.min(b,v))});
  const r=specialRig(),m=new Mobile();m.els={special:r.h.sp,fire:r.h.sp,sub:r.h.sp};m.els.special.querySelectorAll=()=>r.h.spSegments;m.els.fire.style={setProperty(){}};
  let buzzes=0;m._buzz=()=>buzzes++;
  for(let i=0;i<N;i++)for(const delta of [1e-7,2e-7]){m.setHud({special:i/N+delta});assert.equal(r.h.spSegments.filter(n=>n.classes.has('is-filled')).length,i);}
  m.setHud({special:1});assert(!r.h.sp.classes.has('is-ready'));assert.equal(m._hud.sp,N);
  m.setHud({special:1,ready:true});m.setHud({special:1,ready:true});assert.equal(buzzes,1);
  m.setHud({special:0,activeSp:true});assert.equal(m._hud.sp,0);assert(r.h.sp.classes.has('is-active'));assert(!r.h.sp.classes.has('is-ready'));
  m.setHud({special:.5});assert.equal(m._hud.sp,at(.5));assert.equal(buzzes,1);
  new vm.SourceTextModule(code);
});

test('touch sub button follows the equipped sub and updates on a kit change',()=>{
  const code=compose('src/core/mobile.js');
  const start=code.indexOf('  setHud('),end=code.indexOf('\n  endFrame()',start);
  const icons={bomb:'bomb artwork',torpedo:'torpedo artwork',beakon:'beakon artwork'};
  const Mobile=vm.runInNewContext(`class Mobile {${code.slice(start,end)}};Mobile`,{
    clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),SUB_ICONS:icons
  });
  const r=specialRig(),m=new Mobile(),icon={innerHTML:''};
  m.els={special:r.h.sp,fire:r.h.sp,sub:r.h.sp};m.els.special.querySelectorAll=()=>r.h.spSegments;
  m.els.fire.style={setProperty(){}};m.els.sub.querySelector=()=>icon;m._buzz=()=>{};
  for(const id of ['bomb','torpedo','beakon','bomb']){m.setHud({subId:id});assert.equal(icon.innerHTML,icons[id]);}
});


test('#381: standalone browser reliability fixture supplies winner without weakening expected outcome',()=>{
  const code=fs.readFileSync(new URL('scripts/check-inkwave-reliability.mjs',root),'utf8');
  assert.match(code,/newer = hud\.judge\(\{ winner: 1, percents: \[40, 60\]/);
  assert.match(code,/winner: 1/);
  assert.match(code,/assert\.deepEqual\(judging, \{ afterCancel: \{ cancelled: true, elements: 0, sounds: \['judge_drumroll'\], voicesStopped: true \}, replaced: true, newerPreserved: true, winner: 1, disposed: true \}\);/);
});


test('browser gauge evidence requires native intro dismissal and visible desktop/touch elements',()=>{
  const browser=fs.readFileSync(new URL('scripts/check-inkwave-browser.mjs',root),'utf8');
  const checks=fs.readFileSync(new URL('scripts/check-inkwave-hud-authority.mjs',root),'utf8');
  assert.match(browser,/waitForFunction\(\(\) => globalThis\.s3ProbeG.game.hud\?\._visible && !document\.querySelector\('\.iw-lineup'\)/);
  const gaugeStart=checks.indexOf('export async function checkHudAuthority');assert.ok(gaugeStart>=0);const gaugeChecks=checks.slice(gaugeStart).split('// Isolated display probe:')[0];
  assert.equal((gaugeChecks.match(/checkVisibility\(\{checkOpacity:true,checkVisibilityCSS:true\}\)/g)||[]).length,3);
});


test('browser fixtures carry helper imports and select native touch ownership before visibility',()=>{
  const identity=fs.readFileSync(new URL('scripts/check-inkwave-touch-layout-identity.mjs',root),'utf8');
  const checks=fs.readFileSync(new URL('scripts/check-inkwave-hud-authority.mjs',root),'utf8');
  assert.match(identity,/'scripts\/check-inkwave-hud-authority\.mjs'/);
  assert.match(checks,/g\.input\.lastDevice='touch';[^\n]*m\.setVisible\(true\)/);
  assert.match(checks,/G\.game\.input\.lastDevice=s\.device/);
  assert.match(identity,/check\.stderr\.includes\('Build input differs from commit: ' \+ relativeInput\)/);
});


test('touch screenshot acceptance checks rendered ownership before and after capture',()=>{
  const code=fs.readFileSync(new URL('scripts/check-inkwave-hud-authority.mjs',root),'utf8');
  assert.match(code,/G\.game\.pause\(\);return true/);
  assert.match(code,/if\(resumeForTouch\)g\.resume\(\)/);
  assert.match(code,/touchBeforeCapture=await touchState\(\);requireTouch\(result\.touchBeforeCapture\)/);
  assert.match(code,/touchAfterCapture=await touchState\(\);requireTouch\(result\.touchAfterCapture\)/);
  assert.match(code,/locator\('\.iwm-b--special'\)\.screenshot/);
});

 test('WIPEOUT browser evidence separately requires both team variants and actual visible labels',()=>{
  const checks=fs.readFileSync(new URL('scripts/check-inkwave-hud-authority.mjs',root),'utf8');
  const start=checks.indexOf('// Isolated display probe:'),end=checks.indexOf('// #508 display-only reticle fixture');assert.ok(start>=0&&end>start);const wipe=checks.slice(start,end);
  assert.equal((wipe.match(/checkVisibility\(\{checkOpacity:true,checkVisibilityCSS:true\}\)/g)||[]).length,1);
  assert.match(wipe,/for\(const own of \[false,true\]\)/);assert.match(wipe,/rgb\(17, 17, 17\)/);assert.match(wipe,/rgb\(255, 255, 255\)/);
  assert.match(wipe,/WIPEOUT visibility\/color\/label regression/);assert.match(wipe,/WIPEOUT probe disappeared during capture/);
 });

 test('staged reticle browser evidence checks rendered ring visibility and progress separately',()=>{
  const checks=fs.readFileSync(new URL('scripts/check-inkwave-hud-authority.mjs',root),'utf8');
  const start=checks.indexOf('// #508 display-only reticle fixture');assert.ok(start>=0);const inspector=checks.slice(checks.indexOf('export function inspectSplatlingStages'),checks.indexOf('export async function checkHudAuthority'));const stages=checks.slice(start)+inspector;
  assert.match(stages,/page.evaluate\(inspectSplatlingStages/);
  assert.match(stages,/splatling-reticle-probe\.json/);
  assert.match(stages,/splatling-reticle-failure\.png/);
  assert.match(stages,/rawCircleVisible/);
  assert.match(stages,/isPointInStroke/);
  assert.match(stages,/checkVisibility\(\{checkOpacity:true,checkVisibilityCSS:true\}\)/);
  assert.match(stages,/Splatling second stage does not share the first-stage ring/);assert.match(stages,/Splatling second stage is not drawn over the first/);
  assert.match(stages,/Splatling rendered ring has not reached expected progress/);
 });

 test('settled reticle stage awaits actual finite native animations, not a fixed delay',()=>{
  const checks=fs.readFileSync(new URL('scripts/check-inkwave-hud-authority.mjs',root),'utf8');
  const start=checks.indexOf('// #508 display-only reticle fixture');assert.ok(start>=0);
  const block=checks.slice(start,checks.indexOf('result.splatlingNegatives=[]'));
  assert.doesNotMatch(block,/waitForTimeout/);
  assert.match(block,/getAnimations\(\{subtree:true\}\)\.filter\(a=>a\.effect\?\.getTiming\(\)\.iterations!==Infinity\)/);
  assert.match(block,/settled:true/);
  const inspector=checks.slice(checks.indexOf('export function inspectSplatlingStages'),checks.indexOf('export async function checkHudAuthority'));
  assert.match(inspector,/\.001/);
  assert.match(inspector,/Splatling rendered ring has not reached expected progress/);
 });
