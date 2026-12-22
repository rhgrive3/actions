import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { hudFrameSnapshot, mobileHudSnapshot } from '../hud-snapshots.mjs';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readUpstream = (rel) => fs.readFileSync(path.join(ROOT, 'inkwave-public', rel), 'utf8');

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cs) => cs.forEach((c) => set.add(c)),
    remove: (...cs) => cs.forEach((c) => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    contains: (c) => set.has(c),
  };
}

function makeStyle() {
  const props = new Map();
  return {
    setProperty(k, v) { props.set(k, String(v)); },
    getPropertyValue(k) { return props.get(k) || ''; },
    display: '',
  };
}

function makeButtonEl(id) {
  const ico = { innerHTML: '' };
  const el = {
    dataset: { c: id },
    hidden: id === 'brushFire',
    style: makeStyle(),
    classList: makeClassList(id === 'brushFire' ? ['iwm-b', `iwm-b--${id}`, 'is-hidden'] : ['iwm-b', `iwm-b--${id}`]),
    isConnected: true,
    querySelector: (sel) => (sel === '.iwm-b__ico' ? ico : null),
    querySelectorAll: () => [],
    closest(sel) {
      if (sel === '.iwm-b[data-c]') return el;
      return null;
    },
    setPointerCapture() {},
    offsetParent: {},
  };
  return el;
}

async function loadComposedMobile(viewport = { w: 1024, h: 768 }, storage = null) {
  const composed = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  const doc = {
    documentElement: { lang: 'ja', classList: makeClassList() },
    body: { appendChild() {} },
    querySelector: () => null,
    addEventListener() {},
  };
  const win = {
    innerWidth: viewport.w,
    innerHeight: viewport.h,
    addEventListener() {},
  };
  const context = vm.createContext({
    Math, Number, String, Boolean, Object, Array, Map, Set, Promise, JSON,
    AbortController, setTimeout, clearTimeout, console, structuredClone,
    innerWidth: viewport.w,
    innerHeight: viewport.h,
    window: win,
    document: doc,
    screen: {},
    navigator: {},
    localStorage: storage || { getItem: () => null, setItem() {}, removeItem() {} },
  });
  const mod = new vm.SourceTextModule(composed, { context, identifier: 'composed-mobile-brush.js' });
  const stubExports = {
    '../../patches/local-quality/layout-sample.mjs': { LayoutSample: class {} },
    '../../patches/local-quality/mobile-platform.mjs': { installMobilePlatform() {} },
    '../../patches/local-quality/touch-relayout.mjs': { createTouchRelayout: () => () => {} },
    '../../patches/local-quality/first-touch-adapter.mjs': { adoptCanvasTouch() {}, continueCanvasTouch() {} },
    '../../patches/local-quality/portrait-guard.mjs': { guardPortraitPointer: () => false },
    './gyro.js': {
      Gyro: class { configure() {} stop() {} discard() {} resync() {} },
      touchSensMul: () => 1,
    },
    './device.js': { touchPrimary: false, touchCapable: false },
    '../i18n.js': { t: (s) => s },
    '../ui/ui-icons.js': {
      WEAPON_ICONS: { shooter: '<svg/>', roller: '<svg/>' },
      SUB_ICONS: { bomb: '<svg/>' },
      SQUID: '<svg/>',
      specialIcon: () => '<svg/>',
    },
  };
  await mod.link(async (specifier) => {
    const exp = stubExports[specifier];
    if (!exp) throw new Error(`Unexpected import in mobile.js: ${specifier}`);
    const m = new vm.SyntheticModule(Object.keys(exp), function () {
      for (const [k, v] of Object.entries(exp)) this.setExport(k, v);
    }, { context, identifier: specifier });
    await m.link(() => {});
    await m.evaluate();
    return m;
  });
  await mod.evaluate();
  return { MobileInput: mod.namespace.MobileInput, CONTROLS: mod.namespace.CONTROLS };
}

test('both presets keep the brush swing button beside the firing hand and clear of every control', async () => {
  for (const vp of [{w:1024,h:768}, {w:1180,h:820}, {w:844,h:390}, {w:667,h:375}, {w:568,h:320}]) {
    const { MobileInput, CONTROLS } = await loadComposedMobile(vp);
    assert.equal(CONTROLS.brushFire.hold,true);
    assert.equal(CONTROLS.brushFire.aim,true);
    const mob = new MobileInput({}, {lastDevice:'touch'});
    mob._safeBox = {l:8,r:8,t:6,b:6};
    for (const preset of ['two','three']) {
      mob.layout = {preset};
      for (const key of ['fire','brushFire']) {
        const c = mob._cfg(key), b = mob._box(key);
        assert.equal(c.ax,preset==='two'?'r':'l');
        assert.equal(c.ay,preset==='two'?'b':'t');
        assert.equal(c.s,1);
        assert.equal(b.x<vp.w/2,preset==='three');
        assert.equal(b.y<vp.h/2,preset==='three');
        assert.ok(b.x-b.d/2>=8 && b.y-b.d/2>=6 && b.x+b.d/2<=vp.w-8 && b.y+b.d/2<=vp.h-6);
        for (const id of Object.keys(CONTROLS)) {
          if (key===id) continue;
          const other=mob._box(id);
          assert.ok(Math.hypot(b.x-other.x,b.y-other.y)>(b.d+other.d)/2, vp.w+' '+preset+' '+key+' overlaps '+id);
        }
      }
    }
    mob.layout.fire={ax:'r',ay:'t',dx:.6,dy:.2,s:1.25};
    assert.equal(mob._cfg('fire').ax,'r');
    assert.equal(mob._cfg('fire').s,1.25);
  }
});

test('corner map and brush taps stay distinct across the button size slider', async () => {
  for (const vp of [
    {w:1024,h:768}, {w:1180,h:820}, {w:600,h:450}, {w:400,h:300},
    {w:720,h:460}, {w:844,h:390,l:47}, {w:667,h:375}, {w:568,h:320},
  ]) {
    const {MobileInput, CONTROLS} = await loadComposedMobile(vp);
    const mob = new MobileInput({}, {lastDevice:'touch'});
    const left = vp.l ?? 8;
    mob._safeBox = {l:left,r:left,t:6,b:6};
    mob.visible = true;
    mob.root = {classList:makeClassList(['is-active'])};
    mob.els = Object.fromEntries(Object.keys(CONTROLS).map(id=>[id,makeButtonEl(id)]));
    mob.els.brushFire.hidden = false;
    mob.els.brushFire.classList.remove('is-hidden');
    const u = Math.min(vp.w, vp.h * 1.7778) / 100;
    const rightEdge = Math.max(2.2*u,left+4) + 14.5*u;
    for (let pct=70; pct<=140; pct+=5) {
      mob.s.touchScale = pct/100;
      for (const preset of ['two','three']) {
        mob.layout = {preset};
        const fire = mob._box('fire'), brush = mob._box('brushFire');
        const label = [vp.w,preset,pct].join(' ');
        for (const id of ['stick','special','jump','squid','sub','map','cameraReset','gyro','pause']) {
          const b = mob._box(id);
          assert.ok(Math.hypot(b.x-brush.x,b.y-brush.y) > (b.d+brush.d)*.5, label+' '+id);
          assert.equal(mob._hitButton(b.x,b.y), id==='stick' ? null : id, label+' '+id);
        }
        const distance = Math.hypot(fire.x-brush.x, fire.y-brush.y);
        assert.ok(distance > (fire.d+brush.d)*.57, label);
        if (preset==='three') {
          for (const b of [fire,brush]) {
            assert.ok(b.y-b.d/2-7>5.5*u, label+' roster');
            assert.ok(Math.hypot(b.x-vp.w/2,b.y-vp.h/2)>b.d*.57, label+' aim');
          }
          assert.ok(fire.x-fire.d*.57 > rightEdge, label);
          assert.ok(brush.x-brush.d*.57 > rightEdge, label);
          assert.equal(mob._hitButton(rightEdge-1,Math.max(1.6*u,10)+7.25*u),null,label);
        }
        // Sample the entire visible rim, including the edge nearest Fire.
        for (let i=0; i<32; i++) {
          const angle=i*Math.PI/16;
          assert.equal(mob._hitButton(brush.x+brush.d*.5*Math.cos(angle),brush.y+brush.d*.5*Math.sin(angle)), 'brushFire', label);
        }
      }
    }
  }
});

test('touch preset choice survives a reload and never replaces a saved layout', async () => {
  let stored = null;
  const {MobileInput} = await loadComposedMobile(undefined, {
    getItem: key => key==='inkwave.touchLayout' ? stored : null,
    setItem(key,value) { assert.equal(key,'inkwave.touchLayout'); stored=value; },
  });
  const make=()=>new MobileInput({}, {lastDevice:'touch'});
  const menu = {
    _openModal(opts) { this.choices=opts.buttons; },
    _closeModal() { this.choices=null; },
  };
  for (const [i,preset] of ['two','three'].entries()) {
    stored=null;
    const m=make();
    m.offerLayout(menu);
    assert.deepEqual(Array.from(menu.choices,b=>b.label),['2本指　右下','3本指　左上']);
    menu.choices[i].accept();
    assert.equal(JSON.parse(stored).preset,preset);
    const next=make();
    next.offerLayout(menu);
    assert.equal(menu.choices,null);
    assert.equal(next._cfg('fire').ax,i?'l':'r');
  }
  stored=JSON.stringify({fire:{ax:'l',ay:'b',dx:.61,dy:.2,s:1.2}});
  const legacy=make();
  legacy.offerLayout(menu);
  assert.equal(menu.choices,null);
  assert.equal(legacy._cfg('fire').dx,.61);
});

test('brushFire button visibility tracks equipped brush weapon, layout editor, ink ring, and releases cleanly on weapon switch', async () => {
  const { MobileInput } = await loadComposedMobile({ w: 1024, h: 768 });
  const owner = { lastDevice: 'touch' };
  const mob = new MobileInput({}, owner);
  const els = {};
  for (const id of ['fire', 'brushFire', 'squid', 'jump', 'sub', 'special', 'map', 'cameraReset', 'gyro', 'pause']) {
    els[id] = makeButtonEl(id);
  }
  const root = {
    classList: makeClassList(['is-active']),
    contains: (t) => Object.values(els).includes(t),
    setPointerCapture() {},
    querySelectorAll: () => [],
  };
  mob.root = root;
  mob.els = els;
  mob.visible = true;
  mob._safeBox = { l: 8, r: 8, t: 6, b: 6 };
  mob._hitBoxes = {
    brushFire: mob._box('brushFire'),
    fire: mob._box('fire'),
  };

  // Non-brush weapon: brushFire stays hidden and cannot be hit.
  mob.setHud({ weapon: 'shooter', brush: false, ink: 0.6, inkLow: false });
  assert.equal(els.brushFire.hidden, true);
  assert.equal(els.brushFire.classList.contains('is-hidden'), true);
  assert.equal(mob._hitButton(mob._hitBoxes.brushFire.x, mob._hitBoxes.brushFire.y), null);
  assert.equal(mob._hitButtonTarget(els.brushFire), null);

  // Brush weapon equipped: brushFire becomes visible, mirrors ink/low-ink, and accepts hold + aim drag.
  mob.setHud({ weapon: 'catalog', brush: true, ink: 0.4, inkLow: true });
  assert.equal(els.brushFire.hidden, false);
  assert.equal(els.brushFire.classList.contains('is-hidden'), false);
  assert.equal(els.brushFire.style.getPropertyValue('--ink'), '0.40');
  assert.equal(els.brushFire.classList.contains('is-low'), true);

  const b = mob._hitBoxes.brushFire;
  mob._down({ pointerId: 7, pointerType: 'touch', clientX: b.x, clientY: b.y, target: els.brushFire, cancelable: false, stopPropagation() {} });
  assert.equal(mob.down('brushFire'), true);
  assert.equal(mob.down('fire'), false);

  // Dragging while holding brushFire steers aim (aim: true).
  mob._move({ pointerId: 7, pointerType: 'touch', clientX: b.x + 24, clientY: b.y - 10, cancelable: false, stopPropagation() {} });
  assert.ok(mob.lookDX !== 0 || mob.lookDY !== 0, 'dragging brushFire should update look aim');

  // Switching away from brush while holding releases brushFire cleanly.
  mob.setHud({ weapon: 'shooter', brush: false, ink: 1, inkLow: false });
  assert.equal(els.brushFire.hidden, true);
  assert.equal(mob.down('brushFire'), false);
  assert.equal(els.brushFire.classList.contains('is-down'), false);
  assert.equal(mob._ptr.has(7), false);

  // Layout editor makes brushFire visible even when a non-brush weapon is equipped.
  mob.editing = true;
  mob._syncVisible();
  assert.equal(els.brushFire.hidden, false);
  assert.equal(els.brushFire.classList.contains('is-hidden'), false);

  mob.editing = false;
  mob._syncVisible();
  assert.equal(els.brushFire.hidden, true);
});

test('hudFrameSnapshot and mobileHudSnapshot propagate brush flag accurately', () => {
  const game = { settings: { showFps: false }, _lowInkFlash: 0, minimap: { canvas: null } };
  const m = { time: 100, teamSummary: () => [], controller: { onTarget: null, inRange: true } };
  const a = { team: 0, ink: 100, hp: 100, weaponId: 'inkbrush', specialFrac: () => 0, specialReady: () => false, specialActive: null, weaponRunner: { charge: 0 } };
  const P = { inkMax: 100, hp: 100 };
  const SUB = { bomb: { inkCost: 70 } };

  const brushW = { kind: 'catalog', sub: 'splatbomb', special: 'killerwail', catalogRecord: { family: 'brush' } };
  hudFrameSnapshot(game, m, a, brushW, 0, [], [], null, false, P, SUB, 70);
  assert.equal(game._hudTransport.mobile.brush, true);

  const shooterW = { kind: 'shooter', sub: 'bomb', special: 'slam', catalogRecord: { family: 'shooter' } };
  hudFrameSnapshot(game, m, a, shooterW, 0, [], [], null, false, P, SUB, 70);
  assert.equal(game._hudTransport.mobile.brush, false);

  assert.equal(mobileHudSnapshot(game, a, brushW, P, 70).brush, true);
  assert.equal(mobileHudSnapshot(game, a, shooterW, P, 70).brush, false);
});

test('brush rapid-fire hold matches rapid-tap swing cadence and NEVER enters rolling/ground-paint while normal fire hold still rolls', async () => {
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, extraExports: "export { installMainWeaponCatalogRuntime } from './patches/splatoon3/runtime/main-weapon-catalog.mjs';" });
  f.installMainWeaponCatalogRuntime(f.installedRuntime, f.profile);
  const brushIds = Object.entries(f.WEAPONS)
    .filter(([, w]) => w?.catalogRecord?.family === 'brush')
    .map(([id]) => id);
  assert.ok(brushIds.length >= 3, `expected >= 3 brush weapons in catalog, got ${brushIds.length}`);

  for (const wid of brushIds) {
    // 1. Hold brushRapid continuously for 60 frames (1s) while moving forward on ground.
    const aRapid = f.make(wid);
    aRapid.grounded = true;
    aRapid.form = 'kid';
    aRapid.intent.move.set(0, 0, 1);
    let rapidSwings = 0;
    let rapidEverRolled = false;
    const rapidSwingFrames = [];
    for (let frame = 0; frame < 60; frame++) {
      const inkBefore = aRapid.ink;
      aRapid.weaponRunner.update(1 / 60, { fire: true, firePressed: frame === 0, brushRapid: true, sub: false, subReleased: false });
      if (aRapid.ink < inkBefore - 1e-6) {
        rapidSwings++;
        rapidSwingFrames.push(frame);
      }
      if (aRapid.weaponRunner.rolling) rapidEverRolled = true;
    }

    // 2. Rapid-tap normal fire every frame (equivalent to optimal human/macro rapid tap).
    const aTap = f.make(wid);
    aTap.grounded = true;
    aTap.form = 'kid';
    aTap.intent.move.set(0, 0, 1);
    let tapSwings = 0;
    const tapSwingFrames = [];
    for (let frame = 0; frame < 60; frame++) {
      const inkBefore = aTap.ink;
      aTap.weaponRunner.update(1 / 60, { fire: true, firePressed: true, brushRapid: false, sub: false, subReleased: false });
      if (aTap.ink < inkBefore - 1e-6) {
        tapSwings++;
        tapSwingFrames.push(frame);
      }
    }

    assert.equal(rapidEverRolled, false, `${wid}: brushRapid hold must NEVER enter rolling`);
    assert.ok(rapidSwings >= 3, `${wid}: brushRapid hold must swing repeatedly (got ${rapidSwings})`);
    assert.deepEqual(rapidSwingFrames, tapSwingFrames, `${wid}: brushRapid hold swing cadence must match rapid tapping frame-for-frame`);
    assert.equal(rapidSwings, tapSwings, `${wid}: brushRapid swing count must match rapid tapping`);

    // 3. Normal fire hold (without brushRapid) must STILL enter rolling (no regression).
    const aRoll = f.make(wid);
    aRoll.grounded = true;
    aRoll.form = 'kid';
    aRoll.intent.move.set(0, 0, 1);
    let normalHoldRolled = false;
    for (let frame = 0; frame < 60; frame++) {
      aRoll.weaponRunner.update(1 / 60, { fire: true, firePressed: frame === 0, brushRapid: false, sub: false, subReleased: false });
      if (aRoll.weaponRunner.rolling) normalHoldRolled = true;
    }
    assert.equal(normalHoldRolled, true, `${wid}: normal fire hold must still enter brush rolling`);

    // 4. Out-of-ink brushRapid hold must NEVER enter rolling.
    const aDry = f.make(wid);
    aDry.grounded = true;
    aDry.form = 'kid';
    aDry.ink = 0;
    aDry.intent.move.set(0, 0, 1);
    let dryRolled = false;
    for (let frame = 0; frame < 20; frame++) {
      aDry.weaponRunner.update(1 / 60, { fire: true, firePressed: frame === 0, brushRapid: true, sub: false, subReleased: false });
      if (aDry.weaponRunner.rolling) dryRolled = true;
    }
    assert.equal(dryRolled, false, `${wid}: out-of-ink brushRapid hold must never roll`);
  }
});

test('composed player.js, actor.js, mobile.js, and mobile.css include brushRapid wiring cleanly', () => {
  const player = adaptBuildSource('src/game/player.js', readUpstream('src/game/player.js'));
  const actor = adaptBuildSource('src/game/actor.js', readUpstream('src/game/actor.js'));
  const mobile = adaptBuildSource('src/core/mobile.js', readUpstream('src/core/mobile.js'));
  const css = adaptBuildSource('styles/mobile.css', readUpstream('styles/mobile.css'));

  assert.match(player, /touch\?\.down\('brushFire'\)/);
  assert.match(player, /it\.brushRapid = brushRapid;/);
  assert.match(actor, /this\._weaponInput\.brushRapid = !!\(intent\.brushRapid && !isSquid && this\.kidT >= P\.emergeDelay\)/);
  assert.match(mobile, /brushFire: '筆連打'/);
  assert.match(mobile, /brushFire: 'Brush swing'/);
  assert.match(css, /\.iwm-b--brushFire\.is-hidden,\s*\.iwm-b--brushFire\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});
