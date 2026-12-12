// DUEL-20261211-BRUSH-EFFREACH regression (Octobrush-scoped).
// Scoped decision (orchestrator, from all evidence sets): Octobrush
// (s3-brush-normal) keeps the 8.6m combat-flick threshold (+0.171 K/D on
// seeds 13101..13808, +0.201 on 101..808, held-out gate +0.106, +0.263 vs
// s3-shooter-long in the rejected all-brush variant), Inkbrush (s3-brush-mini) does NOT
// (+0.048 / -0.143 / gate -0.06 / +0.284 — sign-unstable) and Painbrush
// (s3-brush-heavy) already equalled its cap under the legacy formula, so
// mini/heavy keep the legacy Math.max(arch.maxReach, weapon.range*1.04)
// exactly (fingerprints vs 8f1c018 on 13101..13808 recorded in reports/inkwave-bot-weapon-duel-20261211.md).
//
// Honest justification (review M1): 8.6m is NOT catalog physics. Brush
// weapon.range derives from MainEffectiveRangeUpParam.BaseDistance, swing
// packets fly range=Infinity, and catalog damage falls off smoothly past
// 8.6m (normal 40dmg@3.3m -> 20dmg@14.3m), so a landed 9-10m flick still
// deals ~30dmg. 8.6m is the pre-existing archetype maxReach (33531def6b,
// 2026-11-26) reused as a Bot decision threshold, supported only by
// measured Bot hit rates in logic-only duels at base 8f1c018 (seeds
// 13101..13808, harness combat volleys: LOS and dist<=range*1.35+2):
// Octobrush 8-9m 11/24=46% (11.8 dmg/volley), 9-10m 10/30=33% (9.9),
// 10-11m 7/33=21% (4.8), 9-12m band 20/81=25% (6.0/volley) vs 7-8m
// 17/27=63% (21.6). Counter-evidence recorded: on 101..808 the reviewer
// re-parsed base 9-10m Octobrush flicks at 59% hit, so this is a
// probability/exposure trade-off that happened to net positive for
// Octobrush in the duels above, not a universal reach cliff.
// Failing inputs: on 8f1c018 Octobrush at 9.8m (own ink, aimed) fires
// (legacy reach 10.92m); expected: no combat flick, swim-close. On
// The rejected all-brush variant: Inkbrush at 10.5m does not fire and its roll/low-HP windows
// shrink; expected (Octobrush-only scoping): legacy behaviour restored.
// Enemy-ink section 8 (M2): the foot-clearing paint flick on enemy ink is
// deliberately not gated by the combat threshold (the brush cannot swim on
// enemy ink; flicking paints its own footing). Suppressing it beyond 8.6m
// for Octobrush was tested (Variant B) and rejected: exploration ΔK/D
// -0.014 vs keeping it, hit% 66.6->62.7, 9-12m band damage 483->92
// (seeds 13101..13808, logic-only; see reports/inkwave-bot-weapon-duel-20261211.md). All threshold claims
// here therefore say "combat flick" (section 7), never "no flick".
// The composed dispatcher path is pinned below (review M4).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRUSH_ARCHETYPES,
  resolveBrushCombatRange,
  applyBrushCombat,
} from '../runtime/bot-ai-brush.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';

function makeMove(x = 0, z = 1) {
  return {
    x, y: 0, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
  };
}

// Duel catalog ranges (weaponInfo.X.range in explore-head events, base 8f1c018).
function makeRealWeapon(kind, rangeOverride) {
  const base = {
    mini: { id: 's3-brush-mini', sourceMainActor: 'WeaponBrushMini', range: 12.5 },
    normal: { id: 's3-brush-normal', sourceMainActor: 'WeaponBrushNormal', range: 10.5 },
    heavy: { id: 's3-brush-heavy', sourceMainActor: 'WeaponBrushHeavy', range: 10.5 },
  }[kind];
  return Object.freeze({
    ...base,
    range: rangeOverride ?? base.range,
    catalogRecord: Object.freeze({
      family: 'brush',
      sourceActor: base.sourceMainActor,
      parameters: Object.freeze({
        WeaponSwingParam: Object.freeze({ SwingFrame: kind === 'heavy' ? 23 : 1 }),
        WeaponRollParam: Object.freeze({ NoOpInkEffect: kind === 'mini' }),
      }),
    }),
  });
}

function makeActor(weapon, overrides = {}) {
  return {
    id: 1, team: 0, hp: 100, pos: { x: 0, y: 0, z: 0 }, grounded: true,
    groundTeam: 1, form: 'kid',
    weapon,
    weaponRunner: { rolling: false, cooldown: 0, catalogState: null },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    _prevIntent: { fire: false },
    ...overrides,
  };
}

function combatCtx(dist, overrides = {}) {
  return {
    dist, dx: 0, dz: dist, dy: 0, enemyVisible: true, aimed: true, off: 0.05,
    inkFrac: 0.8, wantYaw: 0, wantPitch: 0, ...overrides,
  };
}

test('DUEL-20261211-BRUSH-EFFREACH: scoped reach — Octobrush threshold 8.6, mini/heavy legacy formula', () => {
  // Octobrush: pre-existing archetype maxReach as decision threshold (not legacy 10.92).
  assert.equal(resolveBrushCombatRange(makeRealWeapon('normal')), BRUSH_ARCHETYPES.normal.maxReach);
  assert.equal(BRUSH_ARCHETYPES.normal.maxReach, 8.6);
  // Inkbrush: legacy Math.max(7.0, 12.5*1.04) = 13.0, restored by the Octobrush-only scoping.
  assert.equal(resolveBrushCombatRange(makeRealWeapon('mini')), Math.max(7.0, 12.5 * 1.04));
  // Inkbrush with a small fixture range still floors at the archetype cap (pre-existing contract).
  assert.equal(resolveBrushCombatRange(makeRealWeapon('mini', 6.6)), BRUSH_ARCHETYPES.mini.maxReach);
  // Painbrush: legacy max(11.4, 10.5*1.04) = 11.4 — unchanged by construction.
  assert.equal(resolveBrushCombatRange(makeRealWeapon('heavy')), Math.max(11.4, 10.5 * 1.04));
});

test('DUEL-20261211-BRUSH-EFFREACH: Inkbrush legacy — still flicks at 10.5m on own ink (all-brush variant regression pin)', () => {
  const G = { time: 20 };
  const actor = makeActor(makeRealWeapon('mini'));
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, actor, 1 / 60, makeMove(0, 1), combatCtx(10.5));
  assert.equal(actor.intent.fire, true, 'Inkbrush keeps legacy reach 13.0m: flicks at 10.5m (Octobrush-only scoping)');
  assert.equal(actor.intent.squid, false);

  const near = makeActor(makeRealWeapon('mini'));
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, near, 1 / 60, makeMove(0, 1), combatCtx(6.5));
  assert.equal(near.intent.fire, true, 'Inkbrush still flicks inside legacy reach');
});

test('DUEL-20261211-BRUSH-EFFREACH: Inkbrush legacy roll windows + low-HP gate restored (M3)', () => {
  const G = { time: 20 };
  // Section 3b flank-roll initiation at 15m on enemy ink requires the legacy
  // window dist < maxReach+6.5 = 19.5m (the all-brush variant shrank it to 13.5m and lifted the roll).
  const flank = makeActor(makeRealWeapon('mini'), { groundTeam: 2 });
  const flankMove = makeMove(0, 1);
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, flank, 1 / 60, flankMove, combatCtx(15));
  assert.equal(flank.intent.fire, true, 'Inkbrush initiates enemy-ink flank roll at 15m under legacy window');
  assert.equal(flank.intent.squid, false);
  assert.ok(Math.abs(flankMove.x) > 0.5, 'flank roll commits to a lateral roll vector');

  // Section 3 roll-continue at 15m (legacy window dist < 13.0+7.5 = 20.5m).
  const rolling = makeActor(makeRealWeapon('mini'), {
    groundTeam: 2,
    weaponRunner: { rolling: true, cooldown: 0, catalogState: null },
  });
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, rolling, 1 / 60, makeMove(0, 1), combatCtx(15));
  assert.equal(rolling.intent.fire, true, 'Inkbrush keeps rolling at 15m under legacy window');

  // Section 2 low-HP gate: at 48% HP and 9.5m the legacy mini threshold is
  // retreatHpFrac 0.34 (dist <= legacy maxReach+0.5), so it does NOT disengage
  // — paired replacement for the all-brush variant assertion (9.5m retreat at 48%),
  // intentionally reverted with the mini scoping to match 8f1c018 exactly.
  const hurt = makeActor(makeRealWeapon('mini'), { hp: 48 });
  const hurtMove = makeMove(0, 1);
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, hurt, 1 / 60, hurtMove, combatCtx(9.5));
  assert.equal(hurt.intent.fire, true, 'legacy Inkbrush at 48% HP / 9.5m stays in the fight (8f1c018 behaviour)');
  assert.ok(hurtMove.z > 0.3, 'no low-HP retreat vector under legacy reach');
});

test('DUEL-20261211-BRUSH-EFFREACH: Octobrush does not combat-flick at 9.8m on own ink; swim-closes, still flicks at 7.8m', () => {
  const G = { time: 20 };
  const actor = makeActor(makeRealWeapon('normal'));
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, actor, 1 / 60, makeMove(0, 1), combatCtx(9.8));
  assert.equal(actor.intent.fire, false, 'Octobrush must not whiff a combat flick at 9.8m (base measured 33% hit at 9-10m, 21% at 10-11m)');
  assert.equal(actor.intent.squid, true, 'Octobrush swim-closes on own ink beyond the 8.6m threshold');

  const near = makeActor(makeRealWeapon('normal'));
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, near, 1 / 60, makeMove(0, 1), combatCtx(7.8));
  assert.equal(near.intent.fire, true, 'Octobrush still flicks inside the 8.6m threshold');
  assert.equal(near.intent.squid, false);

  // Uninked ground: no flick beyond the threshold either (walks in kid form — pre-existing section 8 gap, pinned honestly).
  const uninked = makeActor(makeRealWeapon('normal'), { groundTeam: 0 });
  const uninkedMove = makeMove(0, 1);
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, uninked, 1 / 60, uninkedMove, combatCtx(9.8));
  assert.equal(uninked.intent.fire, false, 'Octobrush does not flick at 9.8m on uninked ground');
  assert.equal(uninked.intent.squid, false, 'cannot swim-close off own ink (pre-existing behaviour, unchanged)');
  assert.ok(uninkedMove.z > 0.3, 'still closes on foot toward the visible enemy');
});

test('DUEL-20261211-BRUSH-EFFREACH: Octobrush enemy-ink section 8 paint flick is not threshold-gated (M2 decision)', () => {
  const G = { time: 20 };
  // Section 8 is a foot-clearing paint flick on enemy ink (cannot swim there),
  // distinct from the section 7 combat flick gated at 8.6m. Variant B (suppress
  // beyond 8.6m) was benched and rejected — see the header and the duel report for numbers.
  const actor = makeActor(makeRealWeapon('normal'), { groundTeam: 2 });
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, actor, 1 / 60, makeMove(0, 1), combatCtx(9.8));
  assert.equal(actor.intent.fire, true, 'enemy-ink foot-clearing paint flick at 9.8m (section 8, kept per Variant B rejection)');
  assert.equal(actor.intent.squid, false);

  // In-reach but unaimed on enemy ink: section 8 re-acquire flick also fires.
  const unaimed = makeActor(makeRealWeapon('normal'), { groundTeam: 2 });
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, unaimed, 1 / 60, makeMove(0, 1), combatCtx(7.8, { aimed: false, off: 0.9 }));
  assert.equal(unaimed.intent.fire, true, 'enemy-ink flick while re-acquiring aim inside threshold');
});

test('DUEL-20261211-BRUSH-EFFREACH: Painbrush guard (legacy unchanged) — no 23F whiff beyond 11.4m, still commits at 10.2m', () => {
  const G = { time: 20 };
  const far = makeActor(makeRealWeapon('heavy'));
  applyBrushCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, far, 1 / 60, makeMove(0, 1), combatCtx(12.5));
  assert.equal(far.intent.fire, false, 'Painbrush must not start 23F windup at 12.5m');
  assert.equal(far.intent.squid, true);

  const near = makeActor(makeRealWeapon('heavy'));
  near.weaponRunner.cooldown = 0.07;
  applyBrushCombat({ react: 0, strafeS: 0.5, t: 1.0, ph1: 0.2 }, G, near, 1 / 60, makeMove(0, 1), combatCtx(10.2));
  assert.equal(near.intent.fire, true, 'Painbrush still pre-buffers at 10.2m inside effective reach (W3-2)');
});

test('DUEL-20261211-BRUSH-EFFREACH: composed dispatcher path + multi-tick swim-close (M4)', () => {
  // Production-shaped path: adapter ctx -> botWeakWeaponCombat -> applyBrushCombat.
  // Multi-tick: tick 1 beyond threshold swim-closes; tick 2 emerges inside
  // threshold (emerge frame, no fire); tick 3 fires. Never fires beyond 8.6m.
  const G = { time: 20 };
  const actor = makeActor(makeRealWeapon('normal'));
  const brain = { react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 };
  const firedAt = [];
  const tick = (dist, form) => {
    actor.form = form;
    actor._prevIntent.fire = firedAt.length ? firedAt[firedAt.length - 1].fire : false;
    actor.intent.fire = false; actor.intent.squid = false;
    const move = makeMove(0, 1);
    const ctx = { family: 'brush', range: 10.5, ...combatCtx(dist) };
    botWeakWeaponCombat(brain, G, actor, 1 / 60, move, ctx);
    firedAt.push({ dist, fire: actor.intent.fire, squid: actor.intent.squid });
    return move;
  };
  tick(9.8, 'kid');
  assert.equal(actor.intent.fire, false, 'composed: no flick at 9.8m through dispatcher');
  assert.equal(actor.intent.squid, true, 'composed: swim-close on own ink at 9.8m');
  tick(8.0, 'squid'); // swim closed to inside threshold; emerge frame
  assert.equal(actor.intent.fire, false, 'composed: emerge frame does not fire early');
  tick(7.8, 'kid');
  assert.equal(actor.intent.fire, true, 'composed: fires once emerged inside threshold');
  assert.ok(firedAt.filter((r) => r.fire).every((r) => r.dist <= 8.6), 'never fired beyond the 8.6m threshold across ticks');

  // Composed legacy check: Inkbrush through the same dispatcher still flicks at 10.5m.
  const mini = makeActor(makeRealWeapon('mini'));
  botWeakWeaponCombat({ react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2 }, G, mini, 1 / 60, makeMove(0, 1),
    { family: 'brush', range: 12.5, ...combatCtx(10.5) });
  assert.equal(mini.intent.fire, true, 'composed: Inkbrush legacy flick at 10.5m through dispatcher');
});

test('DUEL-20261211-BRUSH-EFFREACH: hidden enemy state is never read (Proxy throws on live pos/vel/form/hp/ink)', () => {
  const G = { time: 20 };
  const hiddenTarget = new Proxy({}, {
    get(_t, prop) {
      throw new Error(`hidden-truth: read of target.${String(prop)} while enemy not visible`);
    },
  });
  const brain = {
    react: 0, strafeS: 0.8, t: 1.0, ph1: 0.2,
    seeTimer: 0, target: hiddenTarget, hasLastSeen: false, lastSeenPos: null,
    _trackedTarget: () => ({ pos: { x: 0, y: 0, z: 9.5 } }),
  };
  const actor = makeActor(makeRealWeapon('mini'), { hp: 48 });
  assert.doesNotThrow(() => {
    applyBrushCombat(brain, G, actor, 1 / 60, makeMove(0, 1), combatCtx(9.5, { enemyVisible: false, aimed: false }));
  }, 'brush combat must decide from ctx + own state only, never the hidden live target');
  assert.equal(actor.intent.fire, false, 'never fires blind at a hidden target');

  // Same guarantee through the composed dispatcher (ctx.dy finite, as the adapter supplies).
  const actor2 = makeActor(makeRealWeapon('normal'), { hp: 48 });
  assert.doesNotThrow(() => {
    botWeakWeaponCombat(brain, G, actor2, 1 / 60, makeMove(0, 1),
      { family: 'brush', range: 10.5, ...combatCtx(9.5, { enemyVisible: false, aimed: false }) });
  }, 'dispatcher path must not read the hidden live target');
  assert.equal(actor2.intent.fire, false, 'dispatcher: never fires blind at a hidden target');
});
