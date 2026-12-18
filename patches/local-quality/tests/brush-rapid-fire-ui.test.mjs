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

async function loadComposedMobile(viewport = { w: 1024, h: 768 }) {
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
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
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

test('brushFire defaults to top-left at 160% scale with zero overlap across iPad and phone viewports', async () => {
  for (const vp of [{ w: 1024, h: 768 }, { w: 1180, h: 820 }, { w: 844, h: 390 }, { w: 667, h: 375 }]) {
    const { MobileInput, CONTROLS } = await loadComposedMobile(vp);
    assert.ok(CONTROLS.brushFire, 'CONTROLS.brushFire should exist');
    assert.equal(CONTROLS.brushFire.ax, 'l');
    assert.equal(CONTROLS.brushFire.ay, 't');
    assert.equal(CONTROLS.brushFire.s, 1.6);
    assert.equal(CONTROLS.brushFire.hold, true);
    assert.equal(CONTROLS.brushFire.aim, true);
    const mob = new MobileInput({}, { lastDevice: 'touch' });
    mob._safeBox = { l: 8, r: 8, t: 6, b: 6 };
    assert.equal(mob._cfg('brushFire').s, 1.6, 'default scale in _cfg should be 160% (1.6)');
    const brushBox = mob._box('brushFire');
    assert.ok(brushBox.x < vp.w / 2 && brushBox.y < vp.h / 2, `${vp.w}x${vp.h}: brushFire should sit in top-left quadrant`);
    assert.ok(brushBox.x - brushBox.d / 2 >= mob._safeBox.l, `${vp.w}x${vp.h}: brushFire should stay inside left safe edge`);
    assert.ok(brushBox.y - brushBox.d / 2 >= mob._safeBox.t, `${vp.w}x${vp.h}: brushFire should stay inside top safe edge`);
    for (const id of Object.keys(CONTROLS)) {
      if (id === 'brushFire') continue;
      const other = mob._box(id);
      const dist = Math.hypot(brushBox.x - other.x, brushBox.y - other.y);
      const minDist = (brushBox.d + other.d) / 2;
      assert.ok(dist > minDist, `${vp.w}x${vp.h}: brushFire overlaps ${id} (dist=${dist.toFixed(1)}, min=${minDist.toFixed(1)})`);
    }
  }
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
