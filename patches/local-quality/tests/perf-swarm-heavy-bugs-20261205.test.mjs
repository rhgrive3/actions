import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { LayoutSample } from '../layout-sample.mjs';
import { createBotSpecialContext } from '../../splatoon3/runtime/bot-special-context.mjs';
import { ClamsRule } from '../../splatoon3/runtime/ranked/clams.mjs';
import { recordDeviceBirth } from '../../network-replication/device-contact-proof.mjs';

const read = relative => fs.readFileSync(fileURLToPath(new URL('../../../' + relative, import.meta.url)), 'utf8');

test('PD-1 + PD-2: composed character.js passes #483 helpers and portrait-work keeps hairKeys483/hairAnatomy483 structural', () => {
  const ch = adaptBuildSource('src/game/character.js', read('inkwave-public/src/game/character.js'));
  assert.ok(ch.includes('getHairAnatomy483, releaseHairAnatomy483, releaseHairKey483'));
  const pw = read('patches/local-quality/portrait-work.mjs');
  assert.ok(pw.includes("'hairKeys483', 'hairAnatomy483'"));
  assert.ok(pw.includes('if (api.getHairAnatomy483 && api.HAIR_NATIVE_483)'));
});

test('PH-1: native-load.mjs releases prebuilt KTX2 mipmap CPU buffers on GPU upload and guards canBorrowTexture', () => {
  const src = read('patches/native-stages/runtime/native-load.mjs');
  assert.ok(src.includes('if(input.closedAfterUpload||texture.image?.width!==input.width||texture.image?.height!==input.height)'));
  assert.ok(src.includes('if(Array.isArray(t.mipmaps))for(const m of t.mipmaps)if(m)m.data=null;'));
});

test('PE-2: composed environment.js guards non-marina sdDeck(p) and sdDeck(q) with tight uDeckBounds AABB', () => {
  const env = adaptBuildSource('src/world/environment.js', read('inkwave-public/src/world/environment.js'));
  assert.ok(env.includes('uniform vec4 uDeckBounds;'));
  assert.ok(env.includes('float dB = sdRect(p, uDeckBounds);\n  float dEdge = dB >= 8.0 ? dB : sdDeck(p);'));
  assert.ok(env.includes('float ash = sdRect(q, uDeckBounds) >= 0.45 ? 1.0 : smoothstep(-0.2, 0.45, sdDeck(q));'));
});

test('PC-1: LayoutSample ignores unrelated infinite decorative animations while tracking finite and target animations', () => {
  let anims = [];
  const docEl = { getAnimations: () => anims };
  const target = { id: 'btn', contains: n => n === target, getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 40 }) };
  const other = { id: 'dot', contains: () => false };
  const root = { ownerDocument: { documentElement: docEl }, getAnimations: () => anims };
  const env = { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 2, MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } }, ResizeObserver: class { observe() {} disconnect() {} } };
  const sample = new LayoutSample(root, null, env);
  sample.target = target;

  // Unrelated infinite decorative animation must NOT defeat cache
  anims = [{ playState: 'running', effect: { target: other, getTiming: () => ({ iterations: Infinity }) } }];
  sample.begin();
  assert.equal(sample.active, false, 'unrelated infinite decorative animation does not force refresh');

  // Infinite animation on target itself (e.g. .iw-btn--ready.is-focus wobble) MUST stay active
  anims = [{ playState: 'running', effect: { target, getTiming: () => ({ iterations: Infinity }) } }];
  sample.begin();
  assert.equal(sample.active, true, 'infinite animation on focused target stays active');

  // Finite animation anywhere MUST stay active
  anims = [{ playState: 'running', effect: { target: other, getTiming: () => ({ iterations: 1 }) } }];
  sample.begin();
  assert.equal(sample.active, true, 'finite animation stays active');

  sample.dispose();

  // Composed menus.js skips menuLayoutSample when cursor is hidden on static/own-ring focus
  const menus = adaptBuildSource('src/ui/menus.js', read('inkwave-public/src/ui/menus.js'));
  assert.ok(menus.includes('if (staticNoWant && (!f || !f.isConnected || C.targetEl === f))'));
});

test('PC-2: composed hud.js routes combat hot-path restarts through reflow-free _restartCssAnimation', () => {
  const hud = adaptBuildSource('src/ui/hud.js', read('inkwave-public/src/ui/hud.js'));
  assert.ok(hud.includes("this._restartCssAnimation(d.el, 'is-hit', d.el.firstElementChild, 'iw-dd-hit')"));
  assert.ok(hud.includes("this._restartCssAnimation(this.sp, 'is-gain', this._spRim, 'iw-s3-sp-gain')"));
  assert.equal(hud.split("this._restartCssAnimation(this.ret, 'is-flash', this.ret, 'iw-charge-flash')").length - 1, 2);
});

test('PB-1: bot-special-context safePath passes a reused scratch Hit to physics.segment()', () => {
  const seenOuts = new Set();
  const actor = {
    alive: true, team: 0, special: 'reefslider', specialActive: true, specialTimer: 1,
    pos: { x: 0, y: 0, z: 0, clone() { return { x: this.x, y: this.y, z: this.z, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }, clone() { return actor.pos.clone(); } }; } },
  };
  const world = {
    level: { groundHeight: () => 0 },
    physics: {
      los: () => true,
      segment(_a, _b, out) {
        assert.ok(out, 'segment() must receive a scratch out Hit object');
        seenOuts.add(out);
        out.hit = false;
        return out;
      },
    },
  };
  const ctx = createBotSpecialContext(actor, { move: { set() {} } }, 1 / 60, null, { world });
  assert.equal(ctx.safePath({ x: 3, y: 0, z: 0 }, 3), true);
  assert.equal(ctx.safePath({ x: 0, y: 0, z: 3 }, 3), true);
  assert.equal(seenOuts.size, 1, 'exact same scratch Hit object reused across all segment() calls');
});

test('PB-2: ClamsRule _botReachCache reuses entry and Map in place across refreshes', () => {
  const rule = new ClamsRule();
  const blocked = () => false;
  const e1 = rule._botReachCache({ id: 1 }, [0, 0, 0], { blocked });
  e1.results.set('k', true);
  const e2 = rule._botReachCache({ id: 1 }, [5, 0, 0], { blocked });
  assert.equal(e2, e1, 'reuses same cache entry object on move refresh');
  assert.equal(e2.results, e1.results, 'reuses same Map instance');
  assert.equal(e2.results.size, 0, 'clears stale results on refresh');
});

test('PI-2: recordDeviceBirth clones wire snapshot without eagerly constructing a discarded probe', () => {
  let probeCalls = 0;
  const nm = {
    byNid: new Map([[1, { nid: 1, owner: 'p1', net: { buf: [{ yaw: 0 }] }, weapon: { kind: 'shooter' } }]]),
    _combatCrabletSystem: { makeCrabletCombatProbe() { probeCalls++; return {}; } },
    s: {}, match: {}, cfg: { id: 'c1' }, peers: new Map([['p1', {}]]),
  };
  const event = [0, 'p', 1, 2, 3, { nested: [4, 5] }];
  recordDeviceBirth(nm, { actor: 1, fireLife: 1 }, event);
  assert.equal(probeCalls, 0, 'does not eagerly construct and discard probe at birth time');
});
