import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateCoverPeek } from '../runtime/bot-cover-peek.mjs';
import { applyAntiJitterDamping, deriveCombatBallistics } from '../runtime/bot-cover-ballistics.mjs';
import { botCoverPostCombat, botCoverTailFireGuard } from '../runtime/bot-cover-combat.mjs';
import { stabilizeBotForm, BOT_FORM_BYPASS_COOLDOWN, BOT_FORM_HOLD } from '../runtime/bot-form-stability.mjs';
import { adaptBotCoverCombat } from '../bot-cover-combat-adapter.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { sourceLoadedActorFixture } from './source-loaded-actor-fixture.mjs';

const WALL_BLOCK = {
  solid: true, grate: false, rail: false,
  center: { x: 0, y: 1.25, z: 5 },
  half: { x: 1.5, y: 1.25, z: 0.5 },
  axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
  aabbMin: { x: -1.5, y: 0, z: 4.5 },
  aabbMax: { x: 1.5, y: 2.5, z: 5.5 },
};

function makeCoverWorld() {
  return {
    PLAYER: { hp: 100, inkMax: 100, fallDeathY: -1.5 },
    level: { blocks: [WALL_BLOCK], groundHeight: () => 0, queryBlocks: () => [0] },
    physics: { bodyFits: () => true, los: (a) => Math.abs(a.x) > 1.55 },
    paint: {
      regionStats: (_x, _y, _z, _r, _t, out) => {
        out.own = 1; out.enemy = 0; out.empty = 0; out.n = 1;
        return out;
      },
    },
  };
}

for (const hz of [30, 60, 120]) {
  test(`HIDE -> PEEK_OUT at minHold (0.25s) is not pushed back by Anti-Jitter (${hz} Hz)`, () => {
    const dt = 1 / hz;
    const G = makeCoverWorld();
    const actor = {
      alive: true, grounded: true, groundTeam: 1, hp: 30, ink: 80, lastDamage: 0.1,
      pos: { x: -1.8, y: 0, z: 3.78 },
      weapon: { id: 'shooter', kind: 'shooter', range: 12 },
      weaponRunner: { charging: false, streaming: false },
    };
    const brain = { mode: 'fight', noProg: 0 };
    const profile = deriveCombatBallistics(actor.weapon);
    const snap = {
      hasTarget: true, visible: true, hidden: false,
      pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
      lastSeenAge: 0, muzzleClear: true, occluderBlock: 0, aimRayClipsWall: false,
    };
    const move = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const it = { fire: false, squid: false, jump: false };

    let sawPeek = false;
    let reachedShoot = false;
    let timedOutToOpen = false;
    let reversedDuringPeek = 0;
    for (let i = 0; i < Math.round(1.0 * hz); i++) {
      const t = i * dt;
      if (i > 0) actor.lastDamage = 1.0;
      if (t >= 0.25) actor.hp = 90;
      move.set(0, 0, 0);
      evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, { isRanked: true });
      const wantX = move.x;
      const damped = applyAntiJitterDamping(brain, dt, move, snap, actor, false);
      if (brain._coverState.state === 'PEEK_OUT') {
        sawPeek = true;
        if (damped && wantX !== 0 && Math.sign(move.x) !== Math.sign(wantX)) reversedDuringPeek++;
      }
      if (sawPeek && brain._coverState.state === 'SHOOT') { reachedShoot = true; break; }
      if (sawPeek && brain._coverState.state === 'OPEN') { timedOutToOpen = true; break; }
      actor.pos.x += move.x * 4.5 * dt;
      actor.pos.z += move.z * 4.5 * dt;
      snap.muzzleClear = Math.abs(actor.pos.x) > 1.85;
      snap.visible = snap.muzzleClear;
    }
    assert.equal(sawPeek, true, 'must enter PEEK_OUT after HIDE recovery');
    assert.equal(reversedDuringPeek, 0, 'Anti-Jitter must not reverse PEEK_OUT steering');
    assert.equal(timedOutToOpen, false, 'PEEK_OUT must not time out back to OPEN due to pushback');
    assert.equal(reachedShoot, true, 'bot must complete PEEK_OUT into SHOOT');
  });

  test(`HIDE damaged opposite-edge flip is not pushed back by Anti-Jitter (${hz} Hz)`, () => {
    const dt = 1 / hz;
    const G = makeCoverWorld();
    const actor = {
      alive: true, grounded: true, groundTeam: 1, hp: 30, ink: 80, lastDamage: 0.1,
      pos: { x: 0.0, y: 0, z: 3.78 },
      weapon: { id: 'shooter', kind: 'shooter', range: 12 },
      weaponRunner: { charging: false, streaming: false },
    };
    const brain = { mode: 'fight', noProg: 0 };
    const profile = deriveCombatBallistics(actor.weapon);
    const snap = {
      hasTarget: true, visible: true, hidden: false,
      pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
      lastSeenAge: 0, muzzleClear: true, occluderBlock: 0, aimRayClipsWall: false,
    };
    const move = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    const it = { fire: false, squid: false, jump: false };

    // Enter HIDE on right edge (-X)
    evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, { isRanked: true });
    applyAntiJitterDamping(brain, dt, move, snap, actor, false);
    assert.equal(brain._coverState.state, 'HIDE');
    assert.equal(brain._coverState.edgeSide, 1);

    // Move toward hideX (-X) for 0.08s
    snap.muzzleClear = false;
    snap.visible = false;
    actor.lastDamage = 1.0;
    for (let i = 0; i < Math.round(0.08 * hz); i++) {
      move.set(0, 0, 0);
      evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, { isRanked: true });
      applyAntiJitterDamping(brain, dt, move, snap, actor, false);
    }

    // Take damage in HIDE -> flips edgeSide to -1 (wants +X)
    actor.lastDamage = 0.05;
    let pushedBackFrames = 0;
    for (let i = 0; i < Math.round(0.30 * hz); i++) {
      move.set(0, 0, 0);
      evaluateCoverPeek(brain, G, actor, dt, move, it, snap, profile, { isRanked: true });
      const wantX = move.x;
      const damped = applyAntiJitterDamping(brain, dt, move, snap, actor, false);
      if (brain._coverState.state === 'HIDE' && damped && wantX > 0.1 && move.x < -0.1) {
        pushedBackFrames++;
      }
    }
    assert.equal(brain._coverState.edgeSide, -1, 'damaged HIDE flips to opposite edge');
    assert.equal(pushedBackFrames, 0, 'Anti-Jitter must not push bot back toward damaged edge');
  });

  test(`Control: normal OPEN rapid strafe reversal (<0.70s) stays damped (${hz} Hz)`, () => {
    const dt = 1 / hz;
    const brain = { _coverState: { state: 'OPEN', stateT: 1.0, justTransitioned: false } };
    const snap = { hasTarget: true, pos: { x: 0, y: 0, z: 10 } };
    const actor = { pos: { x: 0, y: 0, z: 0 }, weapon: { id: 'shooter', kind: 'shooter' } };
    const mv = { x: 1, y: 0, z: 0 };
    assert.equal(applyAntiJitterDamping(brain, dt, mv, snap, actor, false), false);
    let damped = 0;
    const steps = Math.round(0.40 * hz);
    for (let i = 0; i < steps; i++) {
      mv.x = -1; mv.z = 0;
      if (applyAntiJitterDamping(brain, dt, mv, snap, actor, false)) damped++;
      assert.ok(mv.x > 0.9, 'normal OPEN oscillation must remain damped');
    }
    assert.equal(damped, steps);
  });

  test(`HIDE and retreat own-ink squid obey BOT_FORM_BYPASS_COOLDOWN (0.08s) without 0.30s stall (${hz} Hz)`, () => {
    const dt = 1 / hz;
    const G = makeCoverWorld();
    const actor = {
      alive: true, grounded: true, groundTeam: 1, hp: 30, ink: 80, lastDamage: 0.1,
      pos: { x: -1.8, y: 0, z: 3.78 },
      weapon: { id: 'shooter', kind: 'shooter', range: 12 },
      weaponRunner: { charging: false, streaming: false },
      intent: { fire: false, squid: true, sub: false, special: false, jump: false },
    };
    // Start in squid, then fire pops out to human (s.t = 0)
    stabilizeBotForm(actor, 1.0, false, G);
    actor.intent.squid = false; actor.intent.fire = true;
    stabilizeBotForm(actor, dt, false, G);
    assert.equal(actor.intent.squid, false);

    // Advance just past BOT_FORM_BYPASS_COOLDOWN (0.08s) but well below BOT_FORM_HOLD (0.30s)
    const stepsToBypass = Math.ceil((BOT_FORM_BYPASS_COOLDOWN + 0.01) / dt);
    const brain = { mode: 'fight', noProg: 0 };
    const profile = deriveCombatBallistics(actor.weapon);
    const snap = {
      hasTarget: true, visible: true, hidden: false,
      pos: { x: 0, y: 0, z: 12 }, lastSeenPos: { x: 0, y: 0, z: 12 },
      lastSeenAge: 0, muzzleClear: true, occluderBlock: 0, aimRayClipsWall: false,
    };
    const move = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    let divedAtT = Infinity;
    for (let i = 1; i <= stepsToBypass + 2; i++) {
      actor.intent.fire = false; actor.intent.squid = false;
      evaluateCoverPeek(brain, G, actor, dt, move, actor.intent, snap, profile, { isRanked: true });
      stabilizeBotForm(actor, dt, false, G);
      if (actor.intent.squid) { divedAtT = i * dt; break; }
    }
    assert.ok(divedAtT >= BOT_FORM_BYPASS_COOLDOWN - 1e-6, 'must still respect 0.08s bypass cooldown');
    assert.ok(divedAtT < BOT_FORM_HOLD - 0.10, `HIDE dive must not stall for 0.30s (dived at ${divedAtT.toFixed(3)}s)`);
  });
}

test('Stringer wall-clip charge cancel & Splatling stream wall-clip cancel do not fire into wall even below BOT_FORM_HOLD / BOT_FORM_BYPASS_COOLDOWN', async () => {
  const f = await sourceLoadedActorFixture({
    random: () => 0.5,
    sourceOnly: true,
    extraExports: "export { installMainWeaponCatalogRuntime } from './patches/splatoon3/runtime/main-weapon-catalog.mjs';",
  });
  const { G, THREE } = f;
  f.installMainWeaponCatalogRuntime(f, JSON.parse(readFileSync('patches/splatoon3/profile.json', 'utf8')));
  G.camera = { position: new THREE.Vector3(0, 20, 0) };
  const dt = 1 / 60;

  // 1. Stringer wall-clip charge cancel at s.t = 0.233s (< 0.30s) and s.t = 0.033s (< 0.08s)
  for (const preFormT of [0.033, 0.233]) {
    f.reset(); G.time = 1;
    const a = await f.make(0);
    a.isLocal = false; a.isBot = true;
    a.setWeapon('s3-stringer-normal');
    a.pos.set(0, 0, 0); a.character.root.position.set(0, 0, 0);
    a.form = 'kid'; a.grounded = true; a.groundTeam = 1;
    a.aimYaw = a.yaw = 0; a.aimPitch = 0;
    a.aimDir.set(0, 0, 1); a.aimPoint.set(0, 1.0, 10);
    a.ink = 80;
    for (let i = 0; i < 14; i++) {
      a.intent.fire = true; a.intent.squid = false;
      f.tick(a);
    }
    a._s3BotForm = { squid: false, t: preFormT };
    a.hp = 40; a.lastDamage = 0.05;
    const projBefore = G.projectiles.list.length;
    const fakeG = {
      ...G,
      physics: { ...G.physics, los: () => false, segment: () => ({ hit: true, dist: 1, normal: { x: 0, y: 0, z: -1 }, block: 0 }) },
    };
    const brain = {
      mode: 'fight', _footPaint: false, _coverTick: 1, aimPitch: 0, aimYaw: 0,
      _perception: {
        hasTarget: true, visible: false, hidden: true,
        pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
        lastSeenAge: 0.2, muzzleClear: false, canLobOverCover: false, occluderBlock: 0,
      },
    };
    a.intent.fire = true; a.intent.squid = false;
    botCoverPostCombat(brain, fakeG, a, dt, new THREE.Vector3(), a.intent, 0, 0, 10, 16, false);
    stabilizeBotForm(a, dt, false, G);
    assert.equal(a.intent.squid, true, `Stringer charge cancel must survive stabilizeBotForm at s.t=${preFormT}`);
    f.tick(a);
    assert.equal(G.projectiles.list.length - projBefore, 0, `Stringer must fire 0 projectiles into wall at s.t=${preFormT}`);
    assert.equal(a.weaponRunner.charging, false, 'Stringer charge must be cancelled');
  }

  // 2. Splatling streaming wall-clip cancel at s.t = 0.05s (< 0.08s)
  {
    f.reset(); G.time = 1;
    const a = await f.make(0);
    a.isLocal = false; a.isBot = true;
    a.setWeapon('splatling');
    a.pos.set(0, 0, 0); a.character.root.position.set(0, 0, 0);
    a.form = 'kid'; a.grounded = true; a.groundTeam = 1;
    a.aimYaw = a.yaw = 0; a.aimPitch = 0;
    a.aimDir.set(0, 0, 1); a.aimPoint.set(0, 1.0, 10);
    a.ink = 80;
    for (let i = 0; i < 40; i++) { a.intent.fire = true; a.intent.squid = false; f.tick(a); }
    a.intent.fire = false; f.tick(a);
    assert.equal(a.weaponRunner.streaming, true, 'splatling must be streaming');
    a._s3BotForm = { squid: false, t: 0.05 };
    const fakeG = {
      ...G,
      physics: { ...G.physics, los: () => false, segment: () => ({ hit: true, dist: 1, normal: { x: 0, y: 0, z: -1 }, block: 0 }) },
    };
    const brain = {
      mode: 'fight', _footPaint: false, _streamWallClipT: 0.20, aimPitch: 0, aimYaw: 0,
      _perception: {
        hasTarget: true, visible: false, hidden: true,
        pos: { x: 0, y: 0, z: 10 }, lastSeenPos: { x: 0, y: 0, z: 10 },
        lastSeenAge: 0.2, muzzleClear: false, occluderBlock: 0,
      },
    };
    const projBefore = G.projectiles.list.length;
    a.intent.fire = false; a.intent.squid = false;
    botCoverTailFireGuard(brain, fakeG, a, a.intent, 10, dt);
    stabilizeBotForm(a, dt, false, G);
    assert.equal(a.intent.squid, true, 'Splatling stream wall-clip cancel must survive stabilizeBotForm');
    f.tick(a);
    assert.equal(a.weaponRunner.streaming, false, 'Splatling stream must cancel on the first frame');
    assert.equal(G.projectiles.list.length - projBefore, 0, 'Splatling must fire 0 extra wall shots');
  }
});

test('Control: _s3BotChargeCancel respects grate safety and retreat adapter emits form bypass', () => {
  const grateActor = {
    alive: true, grounded: true, ground: { grate: true },
    specialActive: null,
    weaponRunner: { charging: true },
    intent: { squid: false, fire: false, sub: false, special: false },
    _s3BotForm: { squid: false, t: 0.02 },
    _s3BotChargeCancel: true,
  };
  grateActor.intent.squid = true;
  stabilizeBotForm(grateActor, 1 / 60);
  assert.equal(grateActor.intent.squid, false, 'charge cancel must never drop through a grate');
  assert.equal(grateActor._s3BotChargeCancel, false, 'flag is consumed once');

  const src = readFileSync(new URL('../../../inkwave-public/src/game/bots.js', import.meta.url), 'utf8');
  const composed = adaptBuildSource('src/game/bots.js', src);
  assert.match(composed, /it\.squid = a\.groundTeam === 1;[\s\S]{0,260}_s3BotFormIntentBypass/);
  assert.equal(typeof adaptBotCoverCombat, 'function');
});
