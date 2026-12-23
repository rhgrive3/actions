import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { captureTurfFinish } from '../../splatoon3/runtime/turf-finish.mjs';
import { judgePose, judgeShares, turfFootprint, turfJudging } from '../judge-stage-layout.mjs';
import { adaptJudgeStage } from '../judge-stage-adapter.mjs';

const read = p => readFileSync(new URL('../../../' + p, import.meta.url), 'utf8');
const built = rel => adaptBuildSource(rel, read('inkwave-public/' + rel));

test('judge stage: own base on the left, bases level, the whole floor in the picture and clear of the tank', () => {
  const box = [-30, -60, -30, 60, 30, -60, 30, 60];
  const pairs = [[[0, -50], [0, 50]], [[0, 50], [0, -50]], [[-50, 4], [50, -4]], [[50, 0], [-50, 0]], [[-25, -36], [25, 36]], [[25, 36], [-25, -36]]];
  for (const aspect of [16 / 9, 844 / 390, 4 / 3, 9 / 16]) for (const [o, e] of pairs) {
    const own = { x: o[0], z: o[1] }, other = { x: e[0], z: e[1] }, p = judgePose(box, own, other, aspect, 16);
    const sx = (x, z) => ((x - p.x) * p.right.x + (z - p.z) * p.right.z) / (p.view * aspect);
    const sy = (x, z) => ((x - p.x) * p.right.z - (z - p.z) * p.right.x) / p.view;       // up is positive
    assert.ok(sx(own.x, own.z) < 0 && sx(other.x, other.z) > 0);
    assert.ok(Math.abs(sy(own.x, own.z) - sy(other.x, other.z)) < .1, 'the bases are level');
    for (let i = 0; i < box.length; i += 2) {
      assert.ok(Math.abs(sx(box[i], box[i + 1])) <= .5 + 1e-9, 'inside the sides');
      const y = sy(box[i], box[i + 1]);
      assert.ok(y <= .5 && y >= -.3, 'clear of the tank');
    }
    assert.ok(Math.abs(p.height - p.view / (2 * Math.tan(8 * Math.PI / 180))) < 1e-9);
  }
});

test('judge stage: the picture is fitted to the scoring floor, not to scenery or walls', () => {
  const v3 = (x, z) => ({ x, y: 0, z }), bounds = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 };
  const floor = { turf: true, origin: v3(-10, -20), u: v3(1, 0), v: v3(0, 1), su: 20, sv: 40 };
  const pts = turfFootprint({ bounds, faces: [floor, { ...floor, turf: false, su: 90 }] });
  assert.deepEqual([Math.min(...pts), Math.max(...pts), pts.length], [-20, 20, 8]);
  assert.equal(turfFootprint({ bounds, faces: [] }).length, 8);
});

test('judge stage: the tank is shared out by the painted area, the numbers keep the real share', () => {
  const [own, other] = judgeShares([52.7, 45.2], 0);
  assert.ok(Math.abs(own + other - 1) < 1e-12 && own > other);
  assert.deepEqual(judgeShares([52.7, 45.2], 1), [other, own]);
  assert.deepEqual(judgeShares([0, 0], 0), [.5, .5]);
});

test('judge stage: only a Turf War judgement takes the camera', () => {
  assert.equal(turfJudging({ state: 'judge', mode: 'turf' }), true);
  for (const m of [null, { state: 'finish', mode: 'turf' }, { state: 'judge', mode: 'turf', attract: true }, { state: 'judge', mode: 'boss', bossMode: {} }, { state: 'judge', mode: 'zones' }]) assert.equal(turfJudging(m), false);
});

test('judge stage: the floor on show is sealed at the deadline for this match only', () => {
  const paint = { coverage: () => [.5, .4] }, match = { state: 'playing', mode: 'turf', actors: [] };
  captureTurfFinish(match, 'finish', paint);
  assert.equal(paint.s3Sealed, match);
  captureTurfFinish(match, 'intro', paint);
  assert.equal(paint.s3Sealed, null);
  const guest = { state: 'playing', mode: 'turf', actors: [], follower: true };
  captureTurfFinish(guest, 'finish', paint);
  assert.equal(paint.s3Sealed, null, 'splats of the host may still arrive');
  captureTurfFinish({ ...guest, state: 'finish' }, 'judge', paint);
  assert.ok(paint.s3Sealed);
  assert.match(built('src/world/paint.js'), /if \(this\.s3Sealed && this\.s3Sealed === G\.match\) return 0;/);
});

test('judge stage: connected once, and every picture is in the repository', () => {
  assert.match(built('src/main.js'), /installJudgeStage\(this\.hud, CameraRig\?\.prototype\)/);
  assert.match(built('src/game/cameraRig.js'), /if \(this\.judgeView\?\.\(dt\)\) return;/);
  assert.match(built('src/ui/hud.js'), /this\._judgeStage\?\.\(\{ el, winner/);
  for (const who of ['big', 'small']) for (const pose of ['wait', 'win', 'lose']) assert.ok(existsSync(new URL(`../assets/judge/${who}-${pose}.webp`, import.meta.url)));
  const once = (code, a, b) => { if (code.split(a).length !== 2) throw new Error('conflict'); return code.replace(a, () => b); };
  for (const rel of ['src/main.js', 'src/game/cameraRig.js', 'src/ui/hud.js', 'src/world/paint.js']) assert.throws(() => adaptJudgeStage(rel, 'nothing here', once), /conflict/);
});
