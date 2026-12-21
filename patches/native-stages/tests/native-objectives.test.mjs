import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { objectiveLayouts } from '../runtime/objective-layouts.mjs';
import { referenceRail, referenceZones } from '../runtime/native-objectives.mjs';
import { TowerRule, towerCheckpointPosition } from '../../splatoon3/runtime/ranked/tower.mjs';

test('ユノハナのエリアと両方向のカンモン、二面のエリアを保持する', () => {
  assert.deepEqual(referenceZones('scorch'), [{ center: [0,3,0], size: [28,19], heightTolerance: .85 }]);
  const rail = referenceRail(objectiveLayouts.scorch);
  for (const list of rail.checkpoints) {
    assert.deepEqual(list.map(s => Math.round(s.count / .6)), [12,10,6]);
    assert.deepEqual(list.map(s => s.travelCount), [21,35,66]);
  }
  assert.deepEqual(Object.keys(objectiveLayouts).filter(id => referenceZones(id).length === 2),
    ['undertow', 'flounder', 'manta', 'umami', 'lemuria']);
  assert.equal(referenceZones('custom'), undefined);
});

test('25面の両方向で途中の停止位置、到達カウントとゴールを照合する', () => {
  assert.equal(Object.keys(objectiveLayouts).length, 25);
  for (const [id, layout] of Object.entries(objectiveLayouts)) {
    const tower = referenceRail(layout);
    assert.ok(tower.pedestalHeight >= 1);
    for (const team of [0,1]) {
      const rule = new TowerRule({ counts: [100,100] }, { tower });
      const actors = [{ team, alive: true, onTower: true }];
      let hp = 0;
      assert.ok(layout.stops[team].length >= 2, id);
      for (const [i, [vertex, cost, travel]] of layout.stops[team].entries()) {
        const stop = tower.checkpoints[team][i];
        const coord = towerCheckpointPosition({ tower }, team, stop.progress);
        coord.forEach((x, k) => assert.ok(Math.abs(x - tower.path[vertex][k]) < 1e-6, id));
        for (let f = 0; f < 3600 && !rule.state.checkpointProgress[team][i]; f++)
          rule.update(1/60, { actors });
        assert.ok(rule.state.checkpointProgress[team][i] > 0, id);
        assert.equal(Math.floor(rule.state.countProgress[team]), hp + travel, id);
        hp += cost;
      }
      for (let f = 0; f < 3600 && rule.state.countProgress[team] < 100; f++)
        rule.update(1/60, { actors });
      assert.equal(rule.state.countProgress[team], 100, id);
    }
  }
});

test('全ステージで昼・夕方の写真と縮小版が WebP の実寸を満たす', () => {
  for (const id of Object.keys(objectiveLayouts)) {
    const dir = id === 'scorch' ? 'splatoon3/assets/stages' : 'local-quality/assets/stage-photos';
    for (const time of ['day','dusk']) for (const suffix of ['', '-sm']) {
      const file = new URL('../../' + dir + '/' + id + '-' + time + suffix + '.webp', import.meta.url);
      const bytes = readFileSync(file);
      assert.equal(bytes.toString('ascii', 8, 15), 'WEBPVP8', id);
      const extended = bytes[15] === 88; // VP8X includes a 24-bit canvas size minus one.
      const width = extended ? bytes.readUIntLE(24, 3) + 1 : bytes.readUInt16LE(26) & 16383;
      const height = extended ? bytes.readUIntLE(27, 3) + 1 : bytes.readUInt16LE(28) & 16383;
      assert.ok(width >= (suffix ? 480 : 1440) && width * 9 === height * 16, id);
    }
  }
});
