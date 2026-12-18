// Regression tests for the 2026-12-11 weak-weapon engagement work.
// Evidence for every rule lives next to the rule (bot-ai-charger.mjs ANCHOR_CHARGER_IDS,
// bot-engagement.mjs) and in
// reports/inkwave-bot-weapon-duel-20261211.md (1v1 duel measurements, depot).
// Each case below fails on main 7a502bf and passes with the change; the controls
// pin the behavior that must stay as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat, chargerAnchorHoldWanted, ANCHOR_CHARGER_IDS } from '../runtime/bot-ai-charger.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botNoteThreat, botThreatReach, weaponThreatReach, DEFAULT_THREAT_REACH } from '../runtime/bot-engagement.mjs';

const SHOOTER = Object.freeze({ id: 'shooter', kind: 'shooter', family: 'shooter', range: 12.9 });
const ROLLER = Object.freeze({ id: 'roller', kind: 'roller', family: 'roller', range: 6.0 });
const ELITER = Object.freeze({ id: 's3-charger-long', sourceMainActor: 'WeaponChargerLong', kind: 'charger', rangeMax: 29.05, chargeTime: 92 / 60 });

function makeMove(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; },
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; },
    length() { return Math.hypot(this.x, this.y, this.z); },
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; },
  };
}

// A target whose live state must not be read while it is hidden.
function watchedTarget(weapon) {
  const reads = [];
  const live = { weapon, pos: { x: 0, y: 0, z: 30 }, vel: { x: 0, y: 0, z: 0 }, form: 'kid', hp: 100, alive: true };
  const proxy = new Proxy(live, { get(t, k) { if (typeof k === 'string') reads.push(k); return t[k]; } });
  return { proxy, reads };
}

function charger(overrides = {}) {
  return {
    id: 7, alive: true, hp: 100, groundTeam: 1, grounded: true, pos: { x: 0, y: 0, z: 0 },
    weapon: ELITER,
    weaponRunner: { charging: false, charge: 0, cooldown: 0, catalogState: null },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    _prevIntent: { fire: false },
    ...overrides,
  };
}

function ctxAt(dist, extra = {}) {
  return {
    family: 'charger', dist, range: 26.145, dx: 0, dz: dist, dy: 0,
    enemyVisible: true, aimed: true, off: 0.005, inkFrac: 0.8,
    idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0, ...extra,
  };
}

test('threat reach: remembered only from a confirmed sighting, never read while hidden', () => {
  assert.ok(Math.abs(weaponThreatReach(SHOOTER) - 12.9 * 0.72) < 1e-9);
  assert.equal(weaponThreatReach(null), DEFAULT_THREAT_REACH);
  const { proxy, reads } = watchedTarget(SHOOTER);
  const brain = { target: proxy, seeTimer: 1.2 };
  assert.ok(Math.abs(botNoteThreat(brain) - 9.288) < 1e-3);
  assert.deepEqual(reads, ['weapon']);
  reads.length = 0;
  brain.seeTimer = 0.8;            // hidden: perception did not confirm LOS
  assert.ok(Math.abs(botNoteThreat(brain) - 9.288) < 1e-3);
  assert.ok(Math.abs(botThreatReach(brain) - 9.288) < 1e-3);
  assert.deepEqual(reads, [], 'hidden target must not be read');
  // A different target never inherits the remembered reach.
  brain.target = watchedTarget(ROLLER).proxy;
  assert.equal(botThreatReach(brain), DEFAULT_THREAT_REACH);
});

test('anchor charger watches the lane with a building charge instead of walking to the last seen spot', () => {
  const { proxy, reads } = watchedTarget(SHOOTER);
  const brain = { target: proxy, hasLastSeen: true, seeTimer: 0.6, lostTimer: 0.6, react: 0, strafeS: 0.5,
    _threatTarget: proxy, _threatReach: 9.288 };
  const actor = charger();
  const move = makeMove(0, 0, 1);  // navigation wants to walk toward lastSeenPos (+z)
  const ctx = ctxAt(12, { enemyVisible: true, aimed: false });
  assert.equal(chargerAnchorHoldWanted(brain, actor, ctx), true);
  applyChargerCombat(brain, {}, actor, 1 / 60, move, ctx);
  assert.equal(actor.intent.fire, true, 'builds/holds the charge while the target is out of sight');
  assert.equal(actor.intent.squid, false);
  assert.ok(move.z <= 1e-9, `never steps toward the corner (move.z=${move.z})`);
  assert.deepEqual(reads.filter(k => k === 'pos' || k === 'vel' || k === 'form' || k === 'hp'), []);

  // Through the dispatcher a navigation path normally owns movement while the target is
  // hidden (enemyVisible=false). The lane watch must own it instead.
  const actor2 = charger();
  const brain2 = { ...brain, seeTimer: 0, lostTimer: 1.2, path: [1, 2, 3], pi: 0, _combatDirectTarget: null };
  const move2 = makeMove(0, 0, 1);
  botWeakWeaponCombat(brain2, {}, actor2, 1 / 60, move2, ctxAt(12, { enemyVisible: false, aimed: false }));
  assert.equal(actor2.intent.fire, true);
  assert.ok(move2.z <= 1e-9, `dispatcher must let the lane watch own movement (move.z=${move2.z})`);
});

test('lane watch ends with the sighting window, low ink, or a non-anchor charger (controls)', () => {
  const brain = { target: {}, hasLastSeen: true, seeTimer: 0.4, lostTimer: 2.6, react: 0 };
  assert.equal(chargerAnchorHoldWanted(brain, charger(), ctxAt(12)), false, 'past the 2.4 s window');
  brain.lostTimer = 0.4;
  assert.equal(chargerAnchorHoldWanted(brain, charger(), ctxAt(12, { inkFrac: 0.2 })), false, 'not enough ink to start a full charge');
  assert.equal(chargerAnchorHoldWanted({ ...brain, seeTimer: 1.2 }, charger(), ctxAt(12)), false, 'in sight: normal combat');
  const quick = charger({ weapon: { id: 's3-charger-quick', sourceMainActor: 'WeaponChargerQuick', rangeMax: 16.8 } });
  assert.equal(ANCHOR_CHARGER_IDS.has('s3-charger-quick'), false);
  assert.equal(chargerAnchorHoldWanted(brain, quick, ctxAt(12)), false, 'Squiffer keeps its skirmish AI');
});

test('low-HP retreat is taken only when the escape can work (a ready Bot inside the visible enemy reach fights on)', async () => {
  const { shouldAllowCommonRetreat } = await import('../runtime/bot-weak-weapon-combat.mjs');
  const { botLowHpRetreatWorthwhile } = await import('../runtime/bot-engagement.mjs');
  const STRINGER = { id: 's3-stringer-normal', kind: 'stringer', family: 'stringer', catalogRecord: { family: 'stringer' }, range: 22 };
  const READY = { charging: true, charge: 0.6 };
  const UNREADY = { charging: false, charge: 0 };
  const mk = (weapon, hp, runner = READY, ink = 60) => ({ alive: true, hp, ink, pos: { x: 0, y: 0, z: 0 }, weapon, weaponRunner: { ...runner } });
  const enemyAt = (z) => ({ weapon: SHOOTER, pos: { x: 0, y: 0, z }, alive: true });
  // 7 m from a visible Splattershot (reach 9.3 m) with a drawn bow: turning away only
  // hands over free hits, so the Bot releases instead.
  let brain = { target: enemyAt(7), seeTimer: 1.2 };
  assert.equal(botLowHpRetreatWorthwhile(brain, mk(STRINGER, 30)), false);
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30)), false, 'main 7a502bf returned true here');
  assert.equal(botLowHpRetreatWorthwhile(brain, mk(STRINGER, 15)), false, 'critical HP path too');
  // Controls: no hit ready (it would need a fresh draw under fire) -> retreat stays allowed.
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30, UNREADY)), true, 'bow not drawn');
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30, { charging: true, charge: 0.3 })), true, 'draw too short');
  // Controls: escape is feasible -> retreat stays allowed.
  brain = { target: enemyAt(14), seeTimer: 1.2 };
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30)), true, 'outside the enemy reach');
  brain = { target: enemyAt(7), seeTimer: 0.8, _threatTarget: null };
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30)), true, 'enemy not confirmed in sight');
  brain = { target: enemyAt(7), seeTimer: 1.2 };
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30, READY, 5)), true, 'no ink to fight back');
  // Reference families keep the original retreat.
  assert.equal(botLowHpRetreatWorthwhile({ target: enemyAt(7), seeTimer: 1.2 }, mk(SHOOTER, 15)), true);
  // DUEL-20261211-RETREAT-ROLLER-BLASTER: rollers and blasters measured worse fighting on
  // (bot-engagement.mjs RETREAT_UNCHANGED_FAMILIES); d124d8f returned false for both here.
  const WIDE = { id: 's3-roller-wide', kind: 'roller', family: 'roller', catalogRecord: { family: 'roller' }, range: 6.0 };
  const RAPID_PRO = { id: 's3-blaster-precision', kind: 'blaster', family: 'blaster', catalogRecord: { family: 'blaster' }, range: 13 };
  const nearBrain = { target: enemyAt(4), seeTimer: 1.2 };
  assert.equal(botLowHpRetreatWorthwhile(nearBrain, mk(WIDE, 15, { cooldown: 0 })), true, 'roller keeps the original retreat');
  assert.equal(botLowHpRetreatWorthwhile(nearBrain, mk(RAPID_PRO, 15, { cooldown: 0 })), true, 'blaster keeps the original retreat');
  // DUEL-20261211-RETREAT-BRELLA: in 'retreat' bots.js swims away through own ink while keeping the aim
  // on the threat (bots.js:251-252). Fighting on measured worse for the Splat Brella
  // (7a502bf vs 39823b0c3, N-ZAP85 without subs/specials, seeds 101..808 + 21101..21909 both sides:
  // 1.198 -> 1.042 [-0.317, +0.003]; CI 48735810729 dev -0.283 [-0.491, -0.077]). 39823b0c3 returned false here.
  const SPLAT_BRELLA = { id: 's3-shelter-normal', kind: 'brella', family: 'brella', catalogRecord: { family: 'brella' }, range: 10 };
  assert.equal(botLowHpRetreatWorthwhile(nearBrain, mk(SPLAT_BRELLA, 15, { cooldown: 0 })), true, 'brella keeps the original retreat');
  // A hidden target is never read.
  const { proxy, reads } = watchedTarget(SHOOTER);
  assert.equal(botLowHpRetreatWorthwhile({ target: proxy, seeTimer: 0.8 }, mk(STRINGER, 15)), true);
  assert.deepEqual(reads.filter((k) => k !== 'weapon' && k !== 'alive'), []);
});

test('next-hit readiness follows each weapon\'s own firing model', async () => {
  const { botNextHitReady } = await import('../runtime/bot-engagement.mjs');
  const a = (runner) => ({ weaponRunner: runner });
  // Chargers: a loaded R-PEN round, a stored charge, or >= 75% charge.
  assert.equal(botNextHitReady(a({ charging: false, charge: 0, catalogState: { rounds: 2 } }), 'charger'), true);
  assert.equal(botNextHitReady(a({ charging: true, charge: 0.8 }), 'charger'), true);
  assert.equal(botNextHitReady(a({ charging: true, charge: 0.5 }), 'charger'), false);
  assert.equal(botNextHitReady(a({ charging: false, charge: 0, catalogState: { stored: true } }), 'charger'), true);
  // Stringer: drawn at least half.
  assert.equal(botNextHitReady(a({ charging: true, charge: 0.5 }), 'stringer'), true);
  assert.equal(botNextHitReady(a({ charging: false, charge: 0 }), 'stringer'), false);
  // Splatling: already firing, or >= 60% charge.
  assert.equal(botNextHitReady(a({ streaming: true }), 'splatling'), true);
  assert.equal(botNextHitReady(a({ charging: true, charge: 0.4 }), 'splatling'), false);
  // Swing / shot weapons: next action within 0.25 s.
  assert.equal(botNextHitReady(a({ cooldown: 0.1 }), 'brush'), true);
  assert.equal(botNextHitReady(a({ cooldown: 0.5 }), 'blaster'), false);
  assert.equal(botNextHitReady(a({}), 'slosher'), true, 'no cooldown pending');
  assert.equal(botNextHitReady({}, 'slosher'), false, 'no runner: unknown, never assumed ready');
});

test('bots.js critical-HP retreat no longer bypasses the escape check (composed source)', async () => {
  const fs = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { adaptBuildSource } = await import('../../../scripts/inkwave-source-composition.mjs');
  const src = fs.readFileSync(fileURLToPath(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url)), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', src);
  const out = typeof composed === 'string' ? composed : composed.code;
  assert.match(out, /\|\| \(hpFrac < 0\.2 && botLowHpRetreatWorthwhile\(this, a\)\)\) && Math\.random\(\)/);
  assert.doesNotMatch(out, /\|\| hpFrac < 0\.2\) && Math\.random\(\)/);
});

test('close-range Tri-Stringer direct-lane readiness accounts for cooldown plus minimum 9F charge time', async () => {
  const { botNextHitReady, botLowHpRetreatWorthwhile } = await import('../runtime/bot-engagement.mjs');
  const TRI = {
    id: 's3-stringer-normal',
    sourceMainActor: 'WeaponStringerNormal',
    kind: 'stringer',
    family: 'stringer',
    range: 25,
    chargeTime: 72 / 60,
    firstChargeTime: 30 / 60,
    catalogRecord: {
      family: 'stringer',
      parameters: {
        spl__WeaponStringerParam: {
          ChargeParam: { ChargeFrameMinCharge: 9, ChargeFrameMidCharge: 30, ChargeFrameFullCharge: 72 },
        },
      },
    },
  };
  const enemy = { weapon: SHOOTER, pos: { x: 0, y: 0, z: 7 }, alive: true };
  const brain = { target: enemy, seeTimer: 1.2, _perception: { visible: true, muzzleClear: true, pos: { x: 0, y: 0, z: 7 } } };
  const mkTri = (runner, grounded = true) => ({
    alive: true, hp: 18, ink: 60, grounded, pos: { x: 0, y: 0, z: 0 }, weapon: TRI, weaponRunner: runner,
  });

  // 1. Recovery cooldown 12F (0.20s) + 9F min charge (0.15s) = 0.35s > 0.25s -> NOT ready, allow retreat
  const cooling = mkTri({ charging: false, charge: 0, cooldown: 12 / 60 });
  assert.equal(botNextHitReady(cooling, 'stringer', 7, brain), false, '12F recovery + 9F draw exceeds 0.25s');
  assert.equal(botLowHpRetreatWorthwhile(brain, cooling), true, 'allows retreat while locked in recovery');

  // 2. Grounded uncharged with cooldown 0 (0.15s <= 0.25s) -> ready, suppress close-range retreat
  const readyTap = mkTri({ charging: false, charge: 0, cooldown: 0 }, true);
  assert.equal(botNextHitReady(readyTap, 'stringer', 7, brain), true, 'grounded 9F tap fits within 0.25s');
  assert.equal(botLowHpRetreatWorthwhile(brain, readyTap), false, 'suppresses retreat when 9F tap can fire immediately');

  // 3. Mid-charge while airborne (3x air penalty: remaining 0.09s * 3 = 0.27s > 0.25s) -> NOT ready, allow retreat
  const airMid = mkTri({ charging: true, charge: 0.05, cooldown: 0 }, false);
  assert.equal(botNextHitReady(airMid, 'stringer', 7, brain), false, 'airborne partial draw exceeds 0.25s');
  assert.equal(botLowHpRetreatWorthwhile(brain, airMid), true, 'allows retreat during slow airborne draw');

  // 4. Minimum 9F charge already reached (0.125) -> ready even airborne, suppress retreat
  const minReached = mkTri({ charging: true, charge: 9 / 72, cooldown: 0 }, false);
  assert.equal(botNextHitReady(minReached, 'stringer', 7, brain), true, 'minimum 9F charge is immediately releasable');
  assert.equal(botLowHpRetreatWorthwhile(brain, minReached), false, 'suppresses retreat once 9F tap charge is reached');
});
