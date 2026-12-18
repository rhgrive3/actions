import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { botApplyTurfPaintMechanics } from '../runtime/bot-turf-paint.mjs';
import { stabilizeBotForm } from '../runtime/bot-form-stability.mjs';
import { applyChargerCombat, applyChargerTurfPaint } from '../runtime/bot-ai-charger.mjs';
import { REAL_CHARGER_REACH } from '../runtime/bot-charger-targets.mjs';

const f = await fixture({ productionComposition: true, fullRuntime: true, realProjectiles: true });
const dt = 1 / 60;
function scene(id) {
  const actor = f.make(id);
  f.G.actors = [actor];
  Object.assign(actor, { ink: 100, form: 'kid', kidT: 4, aimPitch: 0, groundTeam: 1 });
  actor.aimPoint.set(0, 1.05, 33);
  const brain = {
    t: 2, seeTimer: 1.2, react: 0, _turfPaintNeedPaint: true,
    _turfPaintPitchReady: true, _turfPaintLatch: true, _turfPaintValidated: true,
  };
  return { actor, brain, move: new f.THREE.Vector3(0, 0, 1) };
}

function engage({ actor, brain, move }, ratio, step = dt) {
  const range = REAL_CHARGER_REACH[actor.weapon.id];
  const dist = ratio * range;
  applyChargerCombat(brain, f.G, actor, step, move, {
    dist, range, dx: 0, dz: dist, enemyVisible: true, aimed: true, off: 0,
    inkFrac: actor.ink / 100, idealYaw: 0, idealPitch: 0, wantYaw: 0, wantPitch: 0,
  });
}

// Hold the observed lane and ground constant; exercise actual form transitions,
// native Charge Keep, weapon cooldowns and projectile release rather than
// measuring just one tick's intermediate bot intent.
function trace(id) {
  const s = scene(id);
  const { actor, brain, move } = s;
  const wr = actor.weaponRunner;
  let dips = 0, shots = 0, full = 0, stored = 0, firstDive = 0;
  const off = f.on('weapon:fire', e => { if (e.actor === actor) shots++; });
  try {
    for (let frame = 1; frame <= 220; frame++) {
      brain.paintPause = Math.max(0, (brain.paintPause || 0) - dt);
      brain.t += dt;
      f.G.time += dt;
      move.set(0, 0, 1);
      actor.intent.fire = actor.intent.squid = false;
      const prev = actor.form;
      if (id === 's3-charger-keeper') {
        botApplyTurfPaintMechanics(brain, f.G, actor, dt, move, true, 0, actor.ink / 100);
      } else {
        engage(s, id.includes('long') ? 1.03 : 1.14);
      }
      stabilizeBotForm(actor, dt, false, f.G);
      actor.update(dt);
      if (prev === 'kid' && actor.form === 'squid') {
        dips++;
        firstDive ||= frame;
      }
      if (wr.charging && wr.charge >= 1 - 1e-6) full++;
      if (wr.s3Stored || wr.catalogState?.stored) stored++;
    }
    return { dips, shots, full, stored, firstDive, charging: wr.charging, moveZ: move.z };
  } finally {
    off();
  }
}

for (const id of ['charger', 's3-charger-long', 's3-charger-longscope', 's3-charger-normalscope']) {
  test(id + ': a visible target pacing beyond reach cannot pin a full charge', t => {
    const x = trace(id);
    t.diagnostic(JSON.stringify(x));
    assert.ok(x.full > 0 && x.full <= 32);
    assert.ok(x.firstDive > 0 && x.firstDive < 130);
    assert.equal(x.shots, 0);
    assert.equal(x.stored > 0, !id.includes('scope'));
    assert.equal(x.charging, false);
    assert.equal(x.moveZ, 1);
  });
}

test('Keeper: sustained paint taps avoid short dives without suppressing shots', t => {
  const x = trace('s3-charger-keeper');
  t.diagnostic(JSON.stringify(x));
  assert.equal(x.dips, 0);
  assert.ok(x.shots >= 14);
});

test('Keeper: dry tank, transit and existing dives still allow swimming', () => {
  for (const [ink, paint, form] of [[0.14, true, 'kid'], [0.08, true, 'kid'], [0.8, false, 'kid'], [0.8, true, 'squid']]) {
    const { actor, brain, move } = scene('s3-charger-keeper');
    actor.weaponRunner.cooldown = 0.08;
    actor.form = form;
    actor.ink = ink * 100;
    applyChargerTurfPaint(brain, f.G, actor, dt, move, true, 0, ink, { wantPaintNow: paint, pitchReady: true });
    assert.equal(actor.intent.squid, true);
  }
});

test('out-of-range timeout respects navigation on dry ground and clears on renewed contact', () => {
  for (const hz of [30, 60, 120]) {
    const s = scene('s3-charger-longscope');
    const { actor, brain, move } = s;
    actor.groundTeam = 0;
    const wr = actor.weaponRunner;
    wr.charging = true;
    wr.charge = 1;
    for (let i = 0; i < hz; i++) {
      move.set(0, 0, 1);
      engage(s, 1.03, 1 / hz);
      if (i < hz / 4) assert.equal(actor.intent.fire, true);
    }
    assert.equal(actor.intent.fire, false);
    assert.equal(actor.intent.squid, false);
    assert.equal(move.z, 1);
    wr.charging = false;
    wr.charge = 0;
    wr.cooldown = 0;
    engage(s, 1.03);
    assert.equal(actor.intent.fire, false);
    brain.target = { id: 41 };
    engage(s, 1.03);
    assert.equal(actor.intent.fire, true);
  }
});
