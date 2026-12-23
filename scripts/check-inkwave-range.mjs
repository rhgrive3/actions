#!/usr/bin/env node
// Practice Range browser check (built site). Boots the real build in Chromium and WebKit at desktop, phone and tablet
// sizes and drives the range through its own UI and debug hooks:
//   stage + every asset loads (no 404, lightmap applied) · targets / pads / signage present · the HUD roster is replaced
//   by the range read-outs, and none of them covers a touch control · a target hit lands in the read-outs with the
//   real distance · the paint-test read-out counts real ink and RESET PAINT clears it · a weapon pad switches weapon
//   · the range pause screen opens and its travel button moves you to the zone's stand.
// Isolation (Chromium desktop): leaving the range and starting a Turf War leaves no range session, target, signage or
// HUD class behind, the match has its 8 kids and its intro, and no stage list contains the range.
//
//   node scripts/check-inkwave-range.mjs --site <built site> --evidence-dir <dir> --profile-dir <dir> [--quick]
//   (RANGE_BROWSERS=chromium limits the browsers for a local run; CI runs all of them)
import fs from 'node:fs';
import {enterRangeFromMenu} from './lib/inkwave-range-menu-entry.mjs';
import {waitForPauseEntrance,collectPauseEntranceEvidence} from './inkwave-range-pause-readiness.mjs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { profileRangeAcceptanceSnapshot } from './inkwave-range-profile-acceptance.mjs';
import { runProfilerLifecycleBrowserChecks } from './lib/inkwave-profiler-lifecycle-browser.mjs';
import { pathToFileURL } from 'node:url';

const option = (name) => { const i = process.argv.indexOf(name); if (i < 0 || !process.argv[i + 1]) throw new Error('Required ' + name); return path.resolve(process.argv[i + 1]); };
const site = option('--site'), evidence = option('--evidence-dir'), profile = option('--profile-dir');
const quick = process.argv.includes('--quick');
const signageOnly = process.argv.includes('--signage-only');
const physical = (p) => (fs.existsSync(p) ? fs.realpathSync(p) : path.join(physical(path.dirname(p)), path.basename(p)));
for (const d of [evidence, profile]) {
  const r = physical(d);
  if (['/tmp', '/var/tmp', '/dev/shm'].some((root) => r === root || r.startsWith(root + '/'))) throw new Error('Use workspace-owned persistent storage: ' + r);
  fs.mkdirSync(d, { recursive: true });
}
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json'), 'utf8'));
if (hash(JSON.stringify(manifest.artifacts)) !== manifest.contentHash) throw new Error('Build identity mismatch');
if (!Object.keys(manifest.files).some((k) => k.startsWith('practice-range/'))) throw new Error('Build does not include the practice range layer');
// The normal Practice Range build includes its baked AO pair. The completed
// artifact inventory and emitted runtime index must agree before browser checks.
const rangeLightmapFiles=['assets/lightmaps/range.json','assets/lightmaps/range.png'];
const rangeLightmapCount=rangeLightmapFiles.filter(f=>Object.hasOwn(manifest.artifacts,f)).length;
if (rangeLightmapCount===1) throw new Error('Incomplete baked range AO pair');
// Game._loadLightmap only loads registered assets; neither a missing pair nor
// a packaged but unregistered pair may silently disable Range AO acceptance.
const emittedLightmaps=(await import(pathToFileURL(path.join(site,'src/world/lightmap-assets.js')).href)).LIGHTMAP_LAYOUTS;
if (!Array.isArray(emittedLightmaps) || emittedLightmaps.some(id=>typeof id!=='string')) throw new Error('Invalid emitted lightmap index');
const rangeLightmapAvailable=emittedLightmaps.includes('range');
if (rangeLightmapAvailable !== (rangeLightmapCount===2)) throw new Error('Range lightmap asset pair and emitted index disagree');
if (!rangeLightmapAvailable) throw new Error('Practice Range is missing required baked AO assets and registration');

const pw = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((q, r) => {
  try {
    const p = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.resolve(site, '.' + (p === '/' ? '/index.html' : p));
    if (!f.startsWith(site + path.sep) || !fs.statSync(f).isFile()) throw 0;
    r.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(r);
  } catch { r.writeHead(404); r.end('Not found'); }
});
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const base = `http://127.0.0.1:${server.address().port}/`;

const RUNS = [
  { name: 'chromium-desktop', browser: 'chromium', viewport: { width: 1280, height: 720 }, touch: false, isolation: true },
  { name: 'chromium-phone', browser: 'chromium', viewport: { width: 844, height: 390 }, touch: true },
  { name: 'webkit-tablet', browser: 'webkit', viewport: { width: 1024, height: 768 }, touch: true },
].filter((r, i) => (!quick || i === 0) && (!process.env.RANGE_BROWSERS || process.env.RANGE_BROWSERS.split(',').includes(r.browser)));

const ARGS = { chromium: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], webkit: [] };
const results = [];
let failed = false;
for (const run of RUNS) {
  const out = { name: run.name, checks: {}, errors: [], missing: [] };
  results.push(out);
  let ctx;
  try {
    const type = pw[run.browser];
    const exe = run.browser === 'chromium' && process.env.RANGE_CHROMIUM ? { executablePath: process.env.RANGE_CHROMIUM } : {};
    ctx = await type.launchPersistentContext(path.join(profile, run.name), { headless: true, viewport: run.viewport, hasTouch: run.touch, isMobile: run.touch && run.browser === 'chromium', args: ARGS[run.browser], ...exe });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => out.errors.push(String(e.message).slice(0, 400)));
    page.on('response', (r) => { if (r.status() >= 400) out.missing.push(r.status() + ' ' + r.url()); });
    await page.addInitScript(() => localStorage.setItem('inkwave.settings', JSON.stringify({ quality: 'low', lang: 'en' })));
    // A returning touch player: the one-time fire-button chooser would otherwise cover the menu this check taps.
    if (run.touch) await page.addInitScript(() => localStorage.setItem('inkwave.touchLayout', JSON.stringify({ preset: 'two' })));
    // Enter through native trusted input so prepareMatch owns audio activation.
    // Retain the original range-playing admission timeout and all checks below.
    const entryConsoleErrors=[];
    page.on('console', message => {
      if(message.type()==='error' && entryConsoleErrors.length<12)
        entryConsoleErrors.push(message.text().slice(0,400));
    });
    try {
      out.checks.entry=await enterRangeFromMenu(page,base.replace(/\/$/,''),{
        touch:run.touch,timeout:420000,onProgress:receipt=>{out.checks.entry=receipt;},
      });
    } catch(error) {
      out.entryFailure={consoleErrors:entryConsoleErrors,state:await page.evaluate(()=>{
        const G=window.__G,g=window.__inkwave,a=G?.audio;
        return {menu:g?.menus?.current??null,mode:g?.mode??null,state:G?.match?.state??null,
          range:!!G?.match?.range,bootError:document.getElementById('boot-error')?.textContent||'',
          audioContext:a?.ctx?.state??null,everActive:navigator.userActivation?.hasBeenActive??null,
          shooterResident:a?._weaponBank?.authorized?.byEvent?.has('shooter:fire')??null};
      }).catch(e=>({evaluationError:String(e.message).slice(0,300)}))};
      throw error;
    }
    await page.waitForTimeout(1500);
    out.checks.stage = await page.evaluate(() => {
      const G = window.__G, g = window.__inkwave, s = G.match.range;
      const hidden = (sel) => { const e = document.querySelector(sel); return !e || getComputedStyle(e).display === 'none'; };
      const weaponPads = s.pads.defs.filter(p => p.kind === 'weapon');
      const separation = Math.min(...weaponPads.flatMap((p, i) => weaponPads.slice(i + 1).map(q => Math.hypot(p.x - q.x, p.z - q.z))));
      return {
        weaponPads: weaponPads.length, separation,
        layout: G.level.layout.id, lightmap: !!g.stageLightmap, signage: !!g.rangeSignage?.mesh?.geometry?.attributes?.position?.count,
        targets: s.targets.length, pads: s.pads.defs.length, bots: G.actors.filter((a) => a.bot).length,
        rosterHidden: hidden('.iw-hud__top'), telemetry: !!document.querySelector('.iwr-tel'),
        drawCalls: g.perf?.calls, triangles: g.perf?.tris,
      };
    });
    const st = out.checks.stage;
    if (st.layout !== 'range' || st.lightmap !== rangeLightmapAvailable || !st.signage || st.targets !== 11 || st.pads !== 18 || st.weaponPads !== 11 || st.separation < 1.9 || st.bots !== 0 || !st.rosterHidden || !st.telemetry) throw new Error('stage check ' + JSON.stringify(st));
    // #589: inspect the real constrained atlas and a separate desktop-HIGH instance.
    const signageEvidence=await page.evaluate(async desktop=>{
      const G=window.__G,g=window.__inkwave;
      await document.fonts.ready;
      const capture=(sign,size)=>{
        const cells=[...sign.cells.values()];
        if(sign.canvas.width!==size||sign.canvas.height!==size||sign.tex.image!==sign.canvas||sign.mat.map!==sign.mat.emissiveMap)throw Error('Range signage backing budget regression');
        if(cells.some(c=>c.x<0||c.y<0||c.x+c.pw>2048||c.y+c.ph>2048))throw Error('Range signage packing overflow');
        return {width:size,height:size,cells:cells.length,positionCount:sign.mesh.geometry.attributes.position.count,png:sign.canvas.toDataURL('image/png')};
      };
      const active=capture(g.rangeSignage,1024),result={active};
      if(desktop){
        const {RangeSignage}=await import(new URL('patches/practice-range/runtime/signage.mjs',document.baseURI).href);
        const scene=new G.scene.constructor(),high=new RangeSignage(scene,{quality:'high'},{touch:false});
        try {result.high=capture(high,2048);let disposed=0;for(const x of [high.tex,high.mat,high.mesh.geometry])x.addEventListener('dispose',()=>disposed++);high.dispose();if(disposed!==3||scene.children.length)throw Error('Range signage HIGH disposal regression');result.high.disposed=disposed;}
        finally {if(!high.disposed)high.dispose();}
      }
      return result;
    },!run.touch);
    for(const [kind,row]of Object.entries(signageEvidence)){
      fs.writeFileSync(path.join(evidence,`${run.name}-signage-${kind}.png`),Buffer.from(row.png.split(',')[1],'base64'));delete row.png;
    }
    out.checks.signageBudget=signageEvidence;
    if (run.touch) {
      out.checks.touchOverlap = await page.evaluate(() => {
        const R = (e) => e.getBoundingClientRect(), hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const ctl = [...document.querySelectorAll('#iw-mobile-controls button, #iw-mobile-controls [class*="stick"]')].filter((e) => R(e).width > 0);
        const mine = [...document.querySelectorAll('.iwr-tel, .iwr-card.is-on, .iwr-prompt.is-on')].filter((e) => R(e).width > 0);
        return { controls: ctl.length, overlaps: mine.flatMap((m) => ctl.filter((c) => hit(R(m), R(c))).map((c) => (m.className + ' × ' + c.className).slice(0, 120))) };
      });
      if (out.checks.touchOverlap.overlaps.length) throw new Error('range HUD covers touch controls ' + JSON.stringify(out.checks.touchOverlap));
    }
    await page.screenshot({ path: path.join(evidence, run.name + '-spawn.png'), timeout: 240000 });
    // Atlas pixels alone cannot prove in-world readability: preserve natural
    // gallery/wall camera views at each real viewport for visual acceptance.
    out.checks.signageViews=[];
    for(const zone of ['gallery','wall']){
      await page.evaluate(zone=>window.__G.match.range.travel(zone),zone);
      await page.waitForTimeout(2500);
      const view=await page.evaluate(zone=>{
        const G=window.__G,g=window.__inkwave,c=g.rig.camera;
        const tiles=[...g.rangeSignage.cells.values()].filter(x=>x.art.kind==='gauge'||x.art.kind==='dist');
        return {zone,canvasWidth:g.rangeSignage.canvas.width,viewport:{width:innerWidth,height:innerHeight},camera:{position:c.position.toArray(),quaternion:c.quaternion.toArray(),fov:c.fov},actor:G.local.pos.toArray(),labels:tiles.map(x=>({art:x.art,logicalWidth:x.pw,logicalHeight:x.ph})),visualReviewRequired:true};
      },zone);
      await page.screenshot({path:path.join(evidence,`${run.name}-signage-world-${zone}.png`),timeout:240000});
      out.checks.signageViews.push(view);
    }
    if (!signageOnly) {
    // a hit on the 10 m gallery target from its stand mark
    out.checks.hit = await page.evaluate(async () => {
      const G = window.__G, g = window.__inkwave, s = G.match.range, a = G.local;
      // Admit through native travel, then use the 10 m column's firing mark.
      // The gallery travel point is x=-6.8 (the 20 m column); aiming diagonally
      // from there makes this shot sqrt(10^2 + 5.2^2) = 11.2712 m.
      s.travel('gallery');
      const target = s.targets.find((x) => x.rangeTarget?.dist === 10);
      if (!target) throw new Error('Missing actual 10 m gallery target');
      // Native spawn/reset also resets fixed-clock interpolation before firing.
      a.spawnAt(a.pos.clone().set(target.pos.x, 0.05, target.pos.z - target.rangeTarget.dist), 0);
      a.intent.move.set(0, 0, 0);
      a.character.root.position.copy(a.pos);
      a.netTp = (a.netTp || 0) + 1;
      g.rig.follow(a, true);
      await new Promise((r) => setTimeout(r, 2500));
      const standDistance = Math.hypot(target.pos.x - a.pos.x, target.pos.z - a.pos.z);
      if (Math.abs(standDistance - 10) > 0.05) throw new Error('10 m firing mark displaced: ' + JSON.stringify({ actor:a.pos.toArray(), target:target.pos.toArray(), standDistance }));
      // Aim through the controller, preserving real spread and ballistics.
      const yaw = Math.atan2(target.pos.x - a.pos.x, target.pos.z - a.pos.z);
      g.rig.yaw = yaw; g.rig.pitch = -0.02;
      a.yaw = a.aimYaw = yaw;
      // PlayerController reads its *rig* each frame (player.js), not a
      // `controller.yaw` field. Aim through that real input owner.
      if (s.m.controller?.rig) { s.m.controller.rig.yaw = yaw; s.m.controller.rig.pitch = -0.02; }
      const births = [];
      const push = G.projectiles?._push;
      if (push) G.projectiles._push = function (p) {
        if (births.length < 12) births.push({
          type: p.type, ghost: !!p.ghost, ownerLocal: !!p.owner?.isLocal,
          pos: p.pos?.toArray?.(), vel: p.vel?.toArray?.(), life: p.life, straight: p.straight,
          damage: p.damage, team: p.team,
        });
        return push.call(this, p);
      };
      const hpBefore = target?.hp;
      s.last = null;
      let hit = null;
      // A slow renderer enters the range with wall time still queued in the fixed clock, and input is held neutral
      // while that queue drains (platform-simulation-debt). Fire once it has: the 30 s limit below times the shot.
      const queued = () => g.s3Clock?.accumulator || 0, debt = { before: queued(), after: 0, waitedMs: 0 }, d0 = performance.now();
      while (queued() > 0.5 && performance.now() - d0 < 240000) await new Promise((r) => setTimeout(r, 250));
      debt.after = queued(); debt.waitedMs = Math.round(performance.now() - d0);
      try {
        g.debug.fire(true); const t0 = performance.now();
        while (performance.now() - t0 < 30000) {
          if (s.last?.target === target && s.last.amount > 0) { hit = s.last; break; }
          await new Promise((r) => setTimeout(r, 250));
        }
        g.debug.fire(false);
      } finally {
        if (push) G.projectiles._push = push;
        g.debug.fire(false);
      }
      if (hit) return { target: hit.target.name, amount: hit.amount, dist: hit.dist, debt, card: document.querySelector('.iwr-card')?.classList.contains('is-on') };
      return {
        miss: true, debt,
        actor: {
          pos: a.pos.toArray(), vel: a.vel.toArray(), yaw: a.yaw, aimYaw: a.aimYaw, aimPitch: a.aimPitch,
          weaponId: a.weaponId, alive: a.alive, ink: a.ink, remote: !!a.remote, isLocal: !!a.isLocal,
          intent: { fire: !!a.intent?.fire, move: a.intent?.move?.toArray?.() },
        },
        target: target && {
          pos: target.pos.toArray(), hpBefore, hpAfter: target.hp, alive: target.alive, team: target.team,
          remote: !!target.remote, isLocal: !!target.isLocal, isBot: !!target.isBot,
        },
        net: { manager: !!G.netm, netState: G.net?.state ?? null },
        births,
        liveProjectiles: (G.projectiles?.list || []).slice(0, 12).map((p) => ({
          type: p.type, ghost: !!p.ghost, pos: p.pos?.toArray?.(), vel: p.vel?.toArray?.(), age: p.age, life: p.life,
        })),
      };
    });
    if (!out.checks.hit || !(out.checks.hit.amount > 0) || Math.abs(out.checks.hit.dist - 10) > 0.6) throw new Error('target hit ' + JSON.stringify(out.checks.hit));
    await page.screenshot({ path: path.join(evidence, run.name + '-hit.png'), timeout: 240000 });
    // paint read-out + reset paint pad + a weapon pad
    out.checks.paint = await page.evaluate(async () => {
      const G = window.__G, g = window.__inkwave, s = G.match.range, a = G.local, wait = (ms) => new Promise((r) => setTimeout(r, ms));
      s.travel('paint'); g.rig.pitch = -0.4; await wait(1500);
      g.debug.fire(true); const t0 = performance.now();
      while (!(s.paintStats()?.own > 0) && performance.now() - t0 < 30000) await wait(250);
      g.debug.fire(false);
      const painted = s.paintStats(), shown = document.querySelector('.iwr-tel__paint')?.textContent || '';
      const pad = (k) => s.pads.defs.find(k);
      const until = async (fn, ms = 30000) => { const t = performance.now(); while (!fn() && performance.now() - t < ms) await wait(150); return fn(); };
      const stand = async (p) => { a.pos.set(0, 0.05, -5); await until(() => s.padOn === null); a.pos.set(p.x, 0.05, p.z); a.vel.set(0, 0, 0); return until(() => s.padOn === p && s.padFired); };
      const reset = await stand(pad((p) => p.kind === 'resetPaint'));
      const after = s.paintStats().own;
      const weaponBefore = a.weaponId;
      const target = s.pads.defs.find((p) => p.kind === 'weapon' && p.weapon !== weaponBefore);
      const switched = await stand(target);
      return { area: painted.area, own: painted.own, shown, reset, after, weaponBefore, weaponAfter: a.weaponId, switched };
    });
    const p = out.checks.paint;
    if (Math.abs(p.area - 400) > 1e-6 || !(p.own > 0) || !p.reset || p.after !== 0 || !p.switched || p.weaponAfter === p.weaponBefore) throw new Error('paint/pads ' + JSON.stringify(p));
    // the range pause screen + travel
    await page.evaluate(() => window.__inkwave.pause());
    let pauseReadinessError;
    try { await waitForPauseEntrance(page); }
    catch (error) { pauseReadinessError = error; }
    out.checks.pauseEntrance = {settled: !pauseReadinessError,
      error: pauseReadinessError ? String(pauseReadinessError) : null};
    out.checks.pauseEntrance.state = await page.evaluate(collectPauseEntranceEvidence);
    fs.writeFileSync(path.join(evidence, run.name + '-pause-readiness.json'),
      JSON.stringify({contentHash:manifest.contentHash,...out.checks.pauseEntrance},null,2));
    await page.screenshot({ path: path.join(evidence, run.name + '-pause.png'), timeout: 240000 });
    if (pauseReadinessError) throw pauseReadinessError;
    // The native WEAPON tab creates its catalogue on first activation. Share
    // the existing 30-second UI budget between the click and lazy construction.
    const pickerDeadline = Date.now() + 30000;
    const pickerRemainingMs = () => Math.max(1, pickerDeadline - Date.now());
    await page.locator('.iwr-pausescr:not(.is-leaving) [data-id="r-tab-weapon"]').click({ timeout: pickerRemainingMs() });
    await page.locator('.iwr-pausescr:not(.is-leaving) .iwr-wchip').first().waitFor({ state: 'attached', timeout: pickerRemainingMs() });
    // The hub ring remains readable. The scrollable picker must expose
    // all 65 original mains plus their 95 non-replica _01/_02 kits, not drop
    // entries when its catalogue grows beyond the former 65-item limit.
    out.checks.weaponPicker = await page.evaluate(() => {
      const chips = [...document.querySelectorAll('.iwr-wchip')];
      const ids = chips.map(c => c.dataset.id);
      const variants = ids.filter(id => /-0[12]$/.test(id || ''));
      const bases = ids.filter(id => !/-0[12]$/.test(id || ''));
      return { count: chips.length, unique: new Set(ids).size, last: ids.at(-1),
        catalog: ids.filter(id => id?.startsWith('w-s3-')).length,
        bases: bases.length, variants: variants.length,
        second: variants.filter(id => id.endsWith('-01')).length,
        third: variants.filter(id => id.endsWith('-02')).length };
    });
    const picker = out.checks.weaponPicker;
    if (picker.count !== 161 || picker.unique !== 161 || picker.bases !== 66 ||
        picker.variants !== 95 || picker.second !== 65 || picker.third !== 30 ||
        picker.catalog !== 142 || !picker.last?.startsWith('w-s3-'))
      throw new Error('range weapon picker ' + JSON.stringify(picker));
    await page.locator('.iwr-pausescr:not(.is-leaving) .iwr-wchip').last().click();
    await page.waitForFunction(id => window.__G.local.weaponId === id && !window.__G.match.paused, picker.last.slice(2), { timeout: 30000 });
    out.checks.weaponPicker.selected = await page.evaluate(() => window.__G.local.weaponId);
    // Resume is asynchronous: the old pause owner can remain current briefly
    // even after the gameplay paused flag clears. Do not toggle pause mid-exit.
    await page.waitForFunction(() => !window.__G.match.paused && !window.__G.menus.current, null, { timeout: 30000 });
    await page.evaluate(() => window.__inkwave.pause());
    await page.waitForFunction(() => window.__G.match.paused && window.__G.menus.current === 'pause', null, { timeout: 30000 });
    // Menus._swap intentionally leaves the prior pause DOM mounted for 340ms
    // while its transition finishes. Scope to the current active screen, not
    // a leaving, still-clickable weapon-picker panel from the previous pause.
    // The panel remembers its last tab (WEAPON after the switch above); open TRAVEL like a player, once the
    // tab is painted (the menu rejects presses on items still in their entrance).
    const travelTab = page.locator('.iwr-pausescr:not(.is-leaving) [data-id="r-tab-travel"]');
    await travelTab.waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForFunction(() => {
      const m=window.__G.menus,root=m._scr?.el,b=root?.querySelector('[data-id="r-tab-travel"]');
      if(!b||m.current!==m._scr.name||root.inert)return false;
      let opacity=1;
      for(let e=b;e&&e!==root.parentNode;e=e.parentElement){const o=+getComputedStyle(e).opacity;if(Number.isFinite(o))opacity*=o;if(e===root)break;}
      return opacity>0.6;
    },null,{timeout:30000});
    await travelTab.click();
    const travelButton = page.locator('.iwr-pausescr:not(.is-leaving) [data-id="z-bomb"]');
    await travelButton.waitFor({ state: 'visible', timeout: 30000 });
    if (await travelButton.count() !== 1) throw new Error('range has duplicate active travel buttons');
    // Playwright's visible state includes opacity:0 entrance frames. The
    // production menu correctly rejects presses on items not yet painted.
    // Wait for the current screen and the native opacity admission threshold,
    // then deliver the same real pointer click and require travel/resume.
    await page.waitForFunction(() => {
      const m=window.__G.menus,root=m._scr?.el;
      const b=root?.querySelector('[data-id="z-bomb"]');
      if(!b||m.current!==m._scr.name||root.inert)return false;
      let opacity=1;
      for(let e=b;e&&e!==root.parentNode;e=e.parentElement){
        const o=+getComputedStyle(e).opacity;if(Number.isFinite(o))opacity*=o;
        if(e===root)break;
      }
      return opacity>0.6;
    },null,{timeout:30000});
    await page.evaluate(() => {
      window.__rangePointerTrace = [];
      for (const type of ['pointerdown','pointerup','click','pointerlockchange']) document.addEventListener(type, e => {
        const target=e.target.closest?.('[data-id]');
        const list=window.__rangePointerTrace;
        if(list.length<30)list.push({type,id:target?.dataset.id,x:e.clientX,y:e.clientY,lock:document.pointerLockElement?.tagName||null});
      },true);
    });
    await travelButton.click();
    try {
      // Verify the real native travel and a fully resumed game, not just DOM.
      await page.waitForFunction(() => window.__G.match?.range?.telemetry()?.zone === 'bomb' && !window.__G.match.paused && !window.__G.menus.current, null, { timeout: 30000 });
    } catch (error) {
      const state = await page.evaluate(() => {
        const G = window.__G, a = G?.local;
        return {
          zone: G?.match?.range?.telemetry()?.zone,
          paused: G?.match?.paused,
          menu: G?.menus?.current,
          alive: a?.alive,
          pos: a?.pos?.toArray?.(),
          weapon: a?.weaponId,
          pointerLock: document.pointerLockElement?.tagName || null,
          inputLocked: G?.input?.locked,
          pointerTrace: window.__rangePointerTrace,
          travelRect: (() => { const r = document.querySelector('.iwr-pausescr:not(.is-leaving) [data-id="z-bomb"]')?.getBoundingClientRect(); return r && {x:r.x,y:r.y,width:r.width,height:r.height}; })(),
          activeTravelButtons: document.querySelectorAll('.iwr-pausescr:not(.is-leaving) [data-id="z-bomb"]').length,
        };
      });
      throw new Error('range native travel/resume acceptance: ' + JSON.stringify(state) + '; ' + error.message);
    }
    out.checks.travel = await page.evaluate(() => ({ screen: window.__G.menus.current, paused: window.__G.match.paused, pos: window.__G.local.pos.toArray(), zone: window.__G.match.range.telemetry().zone }));
    if (out.checks.travel.screen || out.checks.travel.paused || out.checks.travel.zone !== 'bomb') throw new Error('travel ' + JSON.stringify(out.checks.travel));
    if (run.isolation) {
      out.checks.isolation = await page.evaluate(async () => {
        const G = window.__G, g = window.__inkwave;
        await g.api.startMatch({ mapId: 'tidewater', difficulty: 'easy', duration: 180, mode: 'turf' });
        const t0 = performance.now();
        while (G.match?.state === 'init' && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 200));
        return {
          layout: G.level.layout.id, range: !!G.match.range, rangeOpt: !!G.match.opts.range, state: G.match.state, actors: G.actors.length,
          targets: G.actors.filter((a) => a.rangeTarget).length, signage: !!g.rangeSignage, hudClass: G.hud.el.classList.contains('iw-hud--range'),
          rangeDom: !!document.querySelector('.iwr-hud'), maps: g.api.maps.map((m) => m.id), scenePads: !!G.scene.getObjectByName('range:pads'),
        };
      });
      const iso = out.checks.isolation;
      if (iso.layout !== 'tidewater' || iso.range || iso.rangeOpt || iso.actors !== 8 || iso.targets || iso.signage || iso.hudClass || iso.rangeDom || iso.maps.includes('range') || iso.scenePads || !['intro', 'playing'].includes(iso.state)) throw new Error('isolation ' + JSON.stringify(iso));
    }
    }
    // The performance diagnostics use the real built Practice Range and are
    // opt-in only. Exercise them on one browser after all gameplay/isolation
    // checks, so the tracing wrappers never perturb the normal range audit.
    if (run.name === 'chromium-desktop' && !signageOnly) {
      await page.goto(base + '?range&skipTitle&profileRange=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
      // Persistent Chromium contexts can keep the original about:blank tab in front
      // after this second navigation, suspending requestAnimationFrame.
      // Activate the actual game tab; never synthesize frames or skip a trace gate.
      await page.bringToFront();
      // Wait for a complete trace and snapshot it in the SAME evaluation.
      // A Practice Range transition may replace the page's diagnostic global
      // between separate evaluate calls even after the earlier predicate passed.
      // Playwright waitForFunction expects a synchronous predicate. An async
      // predicate returns a truthy Promise before the profiler is ready, then
      // its JSHandle resolves to false and incorrectly fails the browser gate.
      // The helper returns false until a completed trace exists, and supplies
      // the entire snapshot in the one successful poll (no navigation race).
      let profilerHandle;
      try {
        // This navigation boots the whole game again (menu backdrop, then the range).
        // On a software renderer that boot alone can take over 90 s, so admit it with
        // the same limit as the first entry; the tracer keeps its own 90 s below.
        await page.waitForFunction(() => !!window.__G?.match?.range && window.__G.match.state === 'playing', null, { timeout: 420000 });
        profilerHandle = await page.waitForFunction(profileRangeAcceptanceSnapshot, null, { timeout: 90000 });
      } catch (error) {
        // Preserve full acceptance. Diagnose why the real second-session
        // tracer never became ready instead of reporting only a timeout.
        const diagnostic = await page.evaluate(() => {
          const g = window.__inkwave, match = window.__G?.match, probe = window.__inkwaveRangePerf;
          let snap = null;
          try { snap = probe?.snapshot?.() ?? null; } catch (e) { snap = { snapshotError: String(e) }; }
          return {
            lastPredicateObservation: window.__inkwaveRangeAcceptancePoll ?? null,
            diagnosticObservedAt: performance.now(),
            latestFrameId: snap?.trace?.latest?.id ?? null,
            probeMatchesFrameOwner: !!probe && g?._rangeFrameProbe === probe,
            frameOwner: g?.platform?.driver ? 'platform-driver' : 'legacy-loop',
            url: location.search, document: document.readyState,
            hidden: document.hidden,
            hasInstrumentedLoop: !!g?._loop?.toString().includes('_rangeFrameProbe'),
            matchState: match?.state ?? null, range: !!match?.range,
            gameExists: !!g, gameProbe: g?._rangeFrameProbe === undefined ? 'uninitialized' :
              g._rangeFrameProbe === null ? 'loading' : 'installed',
            globalProbe: !!probe, capturedFrames: snap?.trace?.capturedFrames ?? null,
            traceError: snap?.traceError ?? null, mode: snap?.mode ?? null,
            traceLatest: snap?.trace?.latest?.stages ? Object.keys(snap.trace.latest.stages) : null,
          };
        }).catch(e => ({ diagnosticError: String(e) }));
        throw new Error('Practice Range profiler acceptance was not observed before deadline (post-timeout snapshot follows): ' + JSON.stringify(diagnostic) + '; ' + error.message);
      }
      out.checks.profiler = await profilerHandle.jsonValue();
      const perf = out.checks.profiler;
      if (perf.traceError) throw new Error('Practice Range tracer load: ' + perf.traceError);
      if (perf.mode !== 'practice' || perf.collected < 12 ||
          !Array.isArray(perf.stageNames) ||
          !perf.stageNames.includes('paint') || !perf.stageNames.includes('render') ||
          perf.reportSchema !== 'inkwave-v1' || !perf.profileButton ||
          !perf.tracerRuntimeInstalled || perf.gpuStatus === 'error') {
        throw new Error('Practice Range opt-in performance diagnostic: ' + JSON.stringify(perf));
      }
      out.checks.profilerLifecycle = await runProfilerLifecycleBrowserChecks(page, manifest.artifacts);
    }
    if (out.errors.length) throw new Error('page errors: ' + out.errors.join(' | '));
    if (out.missing.length) throw new Error('missing assets: ' + out.missing.join(' | '));
    out.status = 'passed';
  } catch (e) {
    out.status = 'failed'; out.failure = String(e.message || e).slice(0, 2000); failed = true;
  } finally { await ctx?.close().catch(() => {}); }
  console.log(run.name, out.status, out.failure || '');
}
server.close();
const result = { scope: signageOnly ? 'signage-only' : 'full-range', fullAcceptance: !signageOnly, status: failed ? 'failed' : 'passed', contentHash: manifest.contentHash, runs: results };
fs.writeFileSync(path.join(evidence, 'range-result.json'), JSON.stringify(result, null, 2) + '\n');
if (failed) process.exitCode = 1;
