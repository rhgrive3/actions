// Regression tests for the 2026-12-11 weak-weapon engagement work.
// Evidence for every rule lives next to the rule (bot-ai-charger.mjs ANCHOR_CHARGER_IDS,
// bot-ai-roller.mjs wide.vertEngageMaxDist, bot-engagement.mjs) and in
// reports/inkwave-bot-weapon-duel-20261211.md (1v1 duel measurements, depot).
// Each case below fails on main 7a502bf and passes with the change; the controls
// pin the behavior that must stay as it was.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChargerCombat, chargerAnchorHoldWanted, ANCHOR_CHARGER_IDS } from '../runtime/bot-ai-charger.mjs';
import { applyRollerCombat } from '../runtime/bot-ai-roller.mjs';
import { botWeakWeaponCombat } from '../runtime/bot-weak-weapon-combat.mjs';
import { botNoteThreat, botThreatReach, weaponThreatReach, DEFAULT_THREAT_REACH, botEvadeSpecialThreat, botSpecialThreatActive } from '../runtime/bot-engagement.mjs';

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

test('anchor charger breaks off inside the enemy reach when its full charge cannot land first', () => {
  const target = { weapon: SHOOTER };
  const brain = { target, seeTimer: 1.2, react: 0, strafeS: 0.5 };
  const actor = charger();
  const move = makeMove(0, 0, 1);
  applyChargerCombat(brain, {}, actor, 1 / 60, move, ctxAt(7.5));
  assert.equal(actor.intent.fire, false, 'does not start a 1.5 s charge 7.5 m from a Splattershot');
  assert.equal(actor.intent.squid, true, 'swims out of sight on own ink');
  assert.ok(move.z < 0, 'moves away from the threat');

  // Control: outside the remembered reach it opens with a charge as before.
  const far = charger();
  applyChargerCombat({ target, seeTimer: 1.2, react: 0, strafeS: 0.5 }, {}, far, 1 / 60, makeMove(), ctxAt(11.5));
  assert.equal(far.intent.fire, true);
  assert.equal(far.intent.squid, false);

  // Control: a nearly full charge is finished, not abandoned.
  const ready = charger({ weaponRunner: { charging: true, charge: 0.8, cooldown: 0, catalogState: null } });
  applyChargerCombat({ target, seeTimer: 1.2, react: 0, strafeS: 0.5 }, {}, ready, 1 / 60, makeMove(), ctxAt(7.5, { aimed: false, off: 0.3 }));
  assert.equal(ready.intent.fire, true, 'keeps charging (0.31 s left < enemy kill time)');
  assert.equal(ready.intent.squid, false);
});

test('anchor charger no longer releases partial (max 80 dmg) charges at mid range', () => {
  // Remembered target is a short-range roller, so no break-off: only the release target matters.
  const target = { weapon: ROLLER };
  const actor = charger({ weaponRunner: { charging: true, charge: 0.58, cooldown: 0, catalogState: null } });
  applyChargerCombat({ target, seeTimer: 1.2, react: 0, strafeS: 0.5 }, {}, actor, 1 / 60, makeMove(), ctxAt(8.0));
  assert.equal(actor.intent.fire, true, 'keeps charging to full (main released at 0.56 = 61 dmg)');
});

test('anchor charger does not dive during the reaction window before its first charge', () => {
  const target = { weapon: SHOOTER };
  const actor = charger();
  applyChargerCombat({ target, seeTimer: 1.2, react: 0.3, strafeS: 0.5 }, {}, actor, 1 / 60, makeMove(), ctxAt(12));
  assert.equal(actor.intent.squid, false, 'stays surfaced so the charge starts when the reaction ends');
  // Control: after a shot (cooldown) it still swims back to restore range.
  const post = charger({ weaponRunner: { charging: false, charge: 0, cooldown: 0.2, catalogState: null } });
  applyChargerCombat({ target, seeTimer: 1.2, react: 0, strafeS: 0.5 }, {}, post, 1 / 60, makeMove(), ctxAt(12));
  assert.equal(post.intent.squid, true);
});

function wideActor() {
  return {
    id: 9, team: 0, hp: 100, pos: { x: 0, y: 0, z: 0 }, grounded: true, groundTeam: 1,
    weapon: Object.freeze({ sourceMainActor: 'WeaponRollerWide', id: 's3-roller-wide' }),
    weaponRunner: { flick: -1, rolling: false, cooldown: 0, catalogState: null, s3RollStop: null, s3FlickPostSquid: 0 },
    intent: { fire: false, squid: false, jump: false, sub: false, special: false },
    _prevIntent: { fire: false, squid: false, jump: false, sub: false, special: false },
  };
}

test('Big Swig closes in instead of vertical-flicking a ground target beyond 9 m', () => {
  const G = { time: 20 };
  const far = wideActor();
  const move = makeMove(0, 0, 1);
  applyRollerCombat({ react: 0, strafeS: 0.5 }, G, far, 1 / 60, move, {
    dist: 11.0, dx: 0, dz: 11.0, dy: 0, enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.9, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(far.intent.jump, false, 'no jump-vertical flick at 11 m (0 of 18 hit beyond 9 m)');
  assert.equal(far.intent.fire, false);
  assert.ok(move.z > 0, 'closes the distance');
  // Controls: inside the band and against an elevated target the flick is unchanged.
  const near = wideActor();
  applyRollerCombat({ react: 0, strafeS: 0.5 }, G, near, 1 / 60, makeMove(), {
    dist: 6.0, dx: 0, dz: 6.0, dy: 0, enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.9, wantYaw: 0, wantPitch: 0,
  });
  assert.equal(near.intent.jump, true);
  const high = wideActor();
  applyRollerCombat({ react: 0, strafeS: 0.5 }, G, high, 1 / 60, makeMove(), {
    dist: 11.0, dx: 0, dz: 11.0, dy: 1.2, enemyVisible: true, aimed: true, off: 0.03, inkFrac: 0.9, wantYaw: 0, wantPitch: 0.1,
  });
  assert.equal(high.intent.jump, true, 'elevated targets keep the long vertical flick');
});

test('a visible enemy Trizooka makes a standing charger/stringer break the sight line', () => {
  const G = { time: 50 };
  const trizooka = { weapon: SHOOTER, specialActive: { id: 'trizooka', t: 0.2, phase: 'charge' } };
  const brain = { target: trizooka, seeTimer: 1.2, strafeS: 0.6, react: 0 };
  const actor = charger({ weaponRunner: { charging: true, charge: 0.5, cooldown: 0, catalogState: null } });
  const move = makeMove(0, 0, 1);
  assert.equal(botEvadeSpecialThreat(brain, G, actor, 1 / 60, move, ctxAt(12), 'charger'), true);
  assert.equal(actor.intent.squid, true, 'dives on own ink');
  assert.ok(Math.abs(move.x) > 0.8 && move.z < 0, `lateral + away (move=${move.x.toFixed(2)},${move.z.toFixed(2)})`);
  // Through the dispatcher the charger AI does not override the evasion.
  const actor2 = charger({ weaponRunner: { charging: true, charge: 0.5, cooldown: 0, catalogState: null } });
  const brain2 = { target: trizooka, seeTimer: 1.2, strafeS: 0.6, react: 0 };
  botWeakWeaponCombat(brain2, G, actor2, 1 / 60, makeMove(0, 0, 1), ctxAt(12));
  assert.equal(actor2.intent.squid, true);

  // Remembered for one shot interval after LOS breaks, without reading the hidden target.
  const { proxy, reads } = watchedTarget(SHOOTER);
  const b3 = { target: proxy, seeTimer: 1.2 };
  proxy.specialActive = { id: 'trizooka' };
  assert.equal(botSpecialThreatActive(b3, 10), true);
  reads.length = 0;
  b3.seeTimer = 0.8;
  assert.equal(botSpecialThreatActive(b3, 10.5), true);
  assert.equal(botSpecialThreatActive(b3, 11.0), false, 'memory expires after 0.9 s');
  assert.deepEqual(reads, [], 'hidden target not read');
});

test('special evasion controls: no special, point blank, or a held lethal charge keep fighting', () => {
  const G = { time: 5 };
  const plain = { weapon: SHOOTER, specialActive: null };
  assert.equal(botEvadeSpecialThreat({ target: plain, seeTimer: 1.2 }, G, charger(), 1 / 60, makeMove(), ctxAt(12), 'charger'), false);
  const tri = { weapon: SHOOTER, specialActive: { id: 'trizooka' } };
  assert.equal(botEvadeSpecialThreat({ target: tri, seeTimer: 1.2 }, G, charger(), 1 / 60, makeMove(), ctxAt(4), 'charger'), false, 'inside 5 m');
  const full = charger({ weaponRunner: { charging: true, charge: 1, cooldown: 0, catalogState: null } });
  assert.equal(botEvadeSpecialThreat({ target: tri, seeTimer: 1.2 }, G, full, 1 / 60, makeMove(), ctxAt(12), 'charger'), false, 'takes the full-charge shot');
  // Other specials (e.g. Killer Wail) are not in the evade set.
  const wail = { weapon: SHOOTER, specialActive: { id: 'killerWail' } };
  assert.equal(botEvadeSpecialThreat({ target: wail, seeTimer: 1.2 }, G, charger(), 1 / 60, makeMove(), ctxAt(12), 'charger'), false);
});

test('low-HP retreat is taken only when the escape can work (inside the visible enemy reach the Bot fights on)', async () => {
  const { shouldAllowCommonRetreat } = await import('../runtime/bot-weak-weapon-combat.mjs');
  const { botLowHpRetreatWorthwhile } = await import('../runtime/bot-engagement.mjs');
  const STRINGER = { id: 's3-stringer-normal', kind: 'stringer', family: 'stringer', catalogRecord: { family: 'stringer' }, range: 22 };
  const mk = (weapon, hp, ink = 60) => ({ alive: true, hp, ink, pos: { x: 0, y: 0, z: 0 }, weapon, weaponRunner: { charging: false, charge: 0 } });
  const enemyAt = (z) => ({ weapon: SHOOTER, pos: { x: 0, y: 0, z }, alive: true });
  // 7 m from a visible Splattershot (reach 9.3 m): turning away only hands over free hits.
  let brain = { target: enemyAt(7), seeTimer: 1.2 };
  assert.equal(botLowHpRetreatWorthwhile(brain, mk(STRINGER, 30)), false);
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30)), false, 'main 7a502bf returned true here');
  assert.equal(botLowHpRetreatWorthwhile(brain, mk(STRINGER, 15)), false, 'critical HP path too');
  // Controls: escape is feasible -> retreat stays allowed.
  brain = { target: enemyAt(14), seeTimer: 1.2 };
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30)), true, 'outside the enemy reach');
  brain = { target: enemyAt(7), seeTimer: 0.8, _threatTarget: null };
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30)), true, 'enemy not confirmed in sight');
  brain = { target: enemyAt(7), seeTimer: 1.2 };
  assert.equal(shouldAllowCommonRetreat(brain, mk(STRINGER, 30, 5)), true, 'no ink to fight back');
  // Reference families keep the original retreat.
  assert.equal(botLowHpRetreatWorthwhile({ target: enemyAt(7), seeTimer: 1.2 }, mk(SHOOTER, 15)), true);
  // A hidden target is never read.
  const { proxy, reads } = watchedTarget(SHOOTER);
  assert.equal(botLowHpRetreatWorthwhile({ target: proxy, seeTimer: 0.8 }, mk(STRINGER, 15)), true);
  assert.deepEqual(reads.filter((k) => k !== 'weapon' && k !== 'alive'), []);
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
