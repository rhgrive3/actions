import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const apiPromise = sourceLoadedActorFixture({
  sourceOnly: true,
  extraExports: `export {getHairStyle, BONE_INDEX} from './src/game/character-geo.js';
    export {hairDetail} from './src/game/character-hair.js';`,
});

test('Tide only opens gaps where the inner lining exists; closed roots stay pinned to the head', async () => {
  const { G, THREE, BONE_INDEX, getHairStyle, hairDetail } = await apiPromise;
  const sectors = [[0, 11], [11, 21], [21, 32], [64, 75], [75, 85], [85, 96]];
  const joins = [[0, 1], [1, 2], [3, 4], [4, 5], [5, 0]];
  for (const quality of ['low', 'high', 'ultra']) {
    G.settings.quality = quality;
    for (const lod of ['hero', 'game']) {
      const { geo } = getHairStyle({ hair: 0, hat: 0, brows: 0 }, lod);
      const { position, normal, skinIndex, skinWeight } = geo.attributes;
      const used = new Set(geo.index.array);
      // No hat: crown rows + top pole, then 21 dual-surface rings and one tip per panel.
      let base = 96 * (5 + hairDetail(lod).cap[1]) + 1;
      const rings = sectors.map(([a, b]) => {
        const num = b - a + 1;
        const panelBase = base;
        base += 21 * 2 * num + 1;
        return (row, last, inner) => panelBase + (row - 1) * 2 * num + 2 * (last ? num - 1 : 0) + inner;
      });
      const dist = (a, b) => new THREE.Vector3().fromBufferAttribute(position, a)
        .distanceTo(new THREE.Vector3().fromBufferAttribute(position, b));
      for (const [left, right] of joins) {
        for (let row = 1; row <= 4; row++) {
          const a = rings[left](row, true, 0), b = rings[right](row, false, 0);
          assert.ok(used.has(a) && used.has(b), `${quality}/${lod}: seam endpoints are rendered`);
          assert.ok(dist(a, b) < 1e-6, `${quality}/${lod}: crown gap at panel ${left} row ${row}`);
          assert.deepEqual([normal.getX(a), normal.getY(a), normal.getZ(a)],
            [normal.getX(b), normal.getY(b), normal.getZ(b)], 'closed root is smooth across panel boundaries');
          for (const id of [a, b]) {
            assert.equal(skinIndex.getX(id), BONE_INDEX.head, 'root pinned on both sides of each seam');
            assert.equal(skinWeight.getX(id), 1);
          }
        }
        // The compact nape stays tighter at the top than the long temple locks.
        // Evaluate separation down in the free tips, not in the crown transition.
        assert.ok(dist(rings[left](13, true, 0), rings[right](13, false, 0)) > 0.020,
          'tips are still clearly separate tentacles');
        for (let row = 5; row <= 21; row++) {
          const a = rings[left](row, true, 0), b = rings[right](row, false, 0);
          if (dist(a, b) <= 1e-6) continue;
          assert.ok(used.has(rings[left](row, true, 1)) && used.has(rings[right](row, false, 1)),
            'the open section has a rendered underside on both panels');
        }
      }
    }
  }
});

test('Tide far mesh retains pre-PR connectivity and skin weights while matching the new low-cost silhouette', async () => {
  const { G, THREE, BONE_INDEX, getHairStyle, hairDetail } = await apiPromise;
  G.settings.quality = 'high';
  const profiles = {};
  for (const lod of ['hero', 'game', 'far']) {
    const { geo } = getHairStyle({ hair: 0, hat: 0, brows: 0 }, lod);
    const { position, skinIndex, skinWeight } = geo.attributes;
    const nA=lod==='far'?36:96, body=lod==='far'?5:16, nL=body+(lod==='far'?2:6);
    if (lod === 'far') {
      const hash = createHash('sha256');
      for (const { array } of [skinIndex, skinWeight, geo.index])
        hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
      // Immutable subset of 6f79388's mesh. The final positions/normals are
      // intentionally different, but not the triangulation, budget or skin weights.
      assert.equal(hash.digest('hex'), '9e7f0f594be534292e785f69c0cf735d6f54afbca021445ab57257cd1d73cfaf');
    }
    let base = nA*(5+hairDetail(lod).cap[1])+1;
    const sectors = [[0,1],[1,2],[2,3],[6,7],[7,8],[8,9]].map(([a,b]) => [Math.round(a*nA/9),Math.round(b*nA/9)]);
    const points = sectors.map(([a,b]) => {
      const cols=b-a+1, first=base;
      const tip=base+(nL-1)*2*cols;
      base=tip+1;
      return {tip, cols, at:(row,col)=>first+(row-1)*2*cols+2*col};
    });
    const p=id=>new THREE.Vector3().fromBufferAttribute(position,id);
    if (lod === 'far') for(const [a,b] of [[0,1],[1,2],[3,4],[4,5],[5,0]]) for(const j of [1,2]){
      const left=points[a].at(j,points[a].cols-1), right=points[b].at(j,0);
      assert.ok(p(left).distanceTo(p(right)) < 1e-6,'coarse tier keeps the nape closed above the lined portion');
      assert.equal(skinIndex.getX(left),BONE_INDEX.head);
      assert.equal(skinIndex.getX(right),BONE_INDEX.head);
      assert.equal(skinWeight.getX(left),1);
      assert.equal(skinWeight.getX(right),1);
    }
    const tips=points.map(({tip})=>p(tip).y);
    const front=Math.max(tips[2],tips[3]), rear=Math.min(tips[0],tips[1],tips[4],tips[5]);
    assert.ok(rear-front>0.14, `${lod}: four nape tips should be clearly shorter than the temple locks`);
    for (const idx of [2,3]) {
      const { cols, at }=points[idx];
      const mid = row => p(at(row, Math.floor(cols/2)));
      const width = row => p(at(row,0)).distanceTo(p(at(row,cols-1)));
      const upper = Math.round(body*0.625), distal = width(body);
      assert.ok(distal > 0.09 && distal > 1.7*width(upper),
        `${lod}: the blade expands from a narrow stem rather than keeping a curtain width`);
      assert.ok(width(nL-1) < 0.69*distal,
        `${lod}: the blade tapers to the round point, not a flat-cut end`);
      // The retail bind silhouette widens mainly in the sagittal plane.
      // Keep a modest shoulder clearance without fanning both locks out.
      const lateralSplay = Math.abs(mid(body).x) - Math.abs(mid(upper).x);
      assert.ok(lateralSplay > 0.022 && lateralSplay < 0.055,
        `${lod}: clearance should come mostly from the forward sweep, not lateral spread`);
      assert.ok(mid(body).z > mid(upper).z + 0.022,
        `${lod}: free side locks clear the arms in front of the upper stalk`);

      const open = Math.round(body*0.81), center = Math.floor(cols/2);
      const inside = col => p(at(open,col)+1);
      const quarter = Math.round((cols-1)*0.24);
      const rimX = 0.5*(inside(quarter).x + inside(cols-1-quarter).x);
      const bowlX = Math.sign(mid(open).x)*(inside(center).x-rimX);
      if (lod === 'far') {
        assert.ok(Math.abs(bowlX) < 0.012, 'coarse LOD does not invent a large creased depression');
      } else {
        assert.ok(bowlX > 0.012 && bowlX < 0.028,
          `${lod}: the central lining recedes behind its two inner lip edges`);
        assert.ok(mid(open).distanceTo(inside(center)) > 0.035,
          `${lod}: the recessed lining must not touch the outer dome`);
      }
      const tip=p(points[idx].tip);
      assert.ok(tip.y < 0.71 && tip.y > 0.63,
        `${lod}: temple lock reaches beyond the waist without hanging below the hands`);
    }
    for (const { cols, at } of points) {
      let prior=Infinity;
      for(let j=1;j<nL;j++){
        const y=p(at(j,Math.floor(cols/2))).y;
        assert.ok(y <= prior+0.0003,`${lod}: a ribbon must not turn back upward at its nape joint`);
        prior=y;
      }
    }
    profiles[lod]=tips;
  }
  for (const i of [0,1,4,5]) {
    assert.ok(Math.abs(profiles.hero[i]-profiles.far[i])<0.012,
      'rear tips stay at the same height at the coarse LOD transition');
  }
});
