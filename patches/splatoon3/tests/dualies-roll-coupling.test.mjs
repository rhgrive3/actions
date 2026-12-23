// Dualies roll presentation (2026-11-05, key table 2026-12-22).
// Logic only: the composed startup block, and the catalogue
// facing owner in the production composition. No retail joint data exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dualiesStartupProgress } from '../runtime/dualies-motion.mjs';
import { adaptIssue477Source } from '../issue-477-adapter.mjs';

test('startup coils progressively and the roll follows the slide key table', () => {
  assert.equal(dualiesStartupProgress(null), 1);
  assert.equal(dualiesStartupProgress({ startupDur: 0 }), 1);
  const d = { startupDur: 4 / 60, startup: 4 / 60 };
  const seen = [];
  for (let f = 0; f <= 4; f++) { d.startup = (4 - f) / 60; seen.push(dualiesStartupProgress(d)); }
  assert.deepEqual(seen.map(v => +v.toFixed(3)), [0, .156, .5, .844, 1]);
  const raw = fs.readFileSync(new URL('../runtime/dualies-motion.mjs', import.meta.url), 'utf8');
  const composed = adaptIssue477Source('patches/splatoon3/runtime/dualies-motion.mjs', raw);
  assert.match(composed, /dualiesStartupProgress\(s\.runner\?\.dodge\) \* this\.dodgeDur\);\s+poseCoil\(this, s, P\);/);
  assert.match(composed, /const tucked = motion\?\.startupDur > 0 \? Math\.max\(s\.progress, \.1\) : s\.progress;/);
  assert.match(composed, /sampleSlideRoll\(s\.frame, key\);/);
});

test('catalogue Dualies hold the aiming stance through roll, slide and turret, like legacy Dualies', async () => {
  const { fixture } = await import('./source-fixture.mjs');
  const f = await fixture({ fullRuntime: true, productionComposition: true, realProjectiles: true, vmMathRandom: () => .5 });
  f.G.physics.segment = (_from, _to, hit) => { hit.hit = false; return hit; };
  const rows = {};
  for (const id of ['dualies', 's3-maneuver-short', 's3-maneuver-long']) {
    f.G.projectiles.clear(); f.G.actors.length = 0;
    const a = f.make(id);
    a.form = 'kid'; a.grounded = true; a.ink = 100; a.invuln = 0;
    a.pos.set(0, 5, 0); a.vel.set(0, 0, 0); a.aimYaw = a.yaw = 0; a.aimPitch = 0;
    a.aimDir.set(0, 0, 1); a.aimPoint.set(0, 6.05, 50);
    a.intent.fire = true;
    const r = a.weaponRunner, right = a.vel.clone().set(1, 0, 0);
    assert.equal(r.tryDodge(right), true, id + ' roll admitted');
    // Actor._face turns toward the aim only while firingPose() holds; otherwise
    // it turns toward the stick / velocity (the roll direction). The roll,
    // its slide and the turret must all hold it, from the first frame.
    let posed = 0, frames = 0, first = -1;
    for (; frames < 50; frames++) {
      a.intent.fire = true; a.intent.move.copy(right);   // stick held toward the roll
      f.tick(a);
      if (r.firingPose()) posed++; else if (first < 0) first = frames;
    }
    rows[id] = { posed, firstUnposed: first };
    assert.equal(posed, frames, `${id}: aiming stance held through roll, slide and turret (first unposed frame ${first})`);
  }
  console.log('DUALIES_FACING', JSON.stringify(rows));
});
