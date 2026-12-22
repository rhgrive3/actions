import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const publicRoot = path.join(root, 'inkwave-public');
const context = vm.createContext({ console }), cache = new Map();
function load(file) {
  if (file.startsWith(path.join(root, 'src') + path.sep)) file = path.join(publicRoot, path.relative(root, file));
  if (cache.has(file)) return cache.get(file);
  const m = new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { context, identifier: file }); cache.set(file, m); return m;
}
const entry = new vm.SourceTextModule(`export * as THREE from 'three'; export {Level} from './src/world/level.js'; export * from './src/world/stages/map3-art.js'; export * from './src/world/stages/map3-layout.js'; export { KELPLINE_QUAY_FRAME_DEPTH, drawKelplineQuayDeck } from './src/world/stages/map3-kelpline-life.js'; export { kelplineSite, openEdges } from './src/world/stages/kelpline/map3-structure.js'; export { drawWaterfrontRow } from './src/world/stages/map3-waterfront-row.js'; export { washstandPlanter } from './src/world/stages/tidewater/map3-civic-fronts.js'; export { MARKET_COFFER_DEPTH, bridgeTransferFrame } from './src/world/stages/tidewater/map3-gallery-frame.js';`, { context, identifier: path.join(publicRoot, 'map3-art-entry.js') });
await entry.link((specifier, importer) => load(specifier === 'three' ? path.join(publicRoot, 'vendor/three/build/three.module.js') : specifier.startsWith('three/addons/') ? path.join(publicRoot, 'vendor/three/jsm', specifier.slice('three/addons/'.length)) : path.resolve(path.dirname(importer.identifier), specifier).replace('/inkwave-public/patches/', '/patches/')));
await entry.evaluate();
const { THREE, Level, MAP3_LAYOUTS, MAP3_ART_SKIN_EPSILON, MARKET_COFFER_DEPTH, KELPLINE_QUAY_FRAME_DEPTH, createMap3Art, map3ArtColliders, drawWaterfrontRow, kelplineSite, openEdges, MAP3_ART_PALETTES } = entry.namespace;
const tolerance = MAP3_ART_SKIN_EPSILON + 2e-5;
function inside(record, min, max) {
  for (let axis = 0; axis < 3; axis++) {
    assert.ok(record.min[axis] >= min[axis] - tolerance, `${record.id}: min axis ${axis}: ${record.min[axis]} < ${min[axis]}`);
    assert.ok(record.max[axis] <= max[axis] + tolerance, `${record.id}: max axis ${axis}: ${record.max[axis]} > ${max[axis]}`);
  }
}
for (const id of ['tidewater', 'kelpline']) {
  test(`${id}: every structural skin stays within a real volume, exterior art stays beyond arena`, () => {
    const layout = MAP3_LAYOUTS[id], snapshot = JSON.stringify(layout), scene = new THREE.Scene();
    const art = createMap3Art(scene, { layout });
    assert.equal(JSON.stringify(layout), snapshot, 'dressing must not change terrain/colliders');
    for (const r of art.group.userData.map3Art.records) {
      if (r.constraint === 'exterior') {
        assert.ok((r.id === 'north-fish-auction-quay' && id === 'tidewater' ? r.min[2] > layout.bounds.maxZ + 14 : /^kelpline-feeder-/.test(r.id) ? Math.min(Math.abs(r.min[2]), Math.abs(r.max[2])) > layout.bounds.maxZ + 14 && r.min[2] * r.max[2] > 0 : r.max[0] < layout.bounds.minX - 0.5 || r.min[0] > layout.bounds.maxX + 0.5), `${r.id}: exterior geometry entered playable bounds`);
      } else if (r.constraint === 'tidewater-underdeck-rig') {
        assert.equal(id,'tidewater');
        const f=layout.map3Floors.find(f=>r.id===f.id+':power'&&/_market_bridge$/.test(f.id));
        assert.ok(f,r.id);
        // The wiring follows the physically open central passage between the
        // two wall solids; no wire belongs in a grate, a wall or a head path.
        const sign=f.id.startsWith('A_')?1:-1, z0=sign>0?-4.09:1.91, z1=sign>0?-1.91:4.09;
        inside(r,[f.rect[0],f.bottom-.84,z0],[f.rect[1],f.bottom,z1]);
        const level=new Level(layout,map3ArtColliders(layout));
        for(let x=r.min[0];x<=r.max[0];x+=.20)for(const z of [r.min[2],(r.min[2]+r.max[2])*.5,r.max[2]]){
          const below=level.groundHeight(x,z,f.bottom-.08);
          assert.ok(Number.isFinite(below)&&r.min[1]-below>=3.37,'real underdeck floor headroom: '+r.id);
        }
      } else if (r.constraint === 'tidewater-channel-fittings') {
        assert.equal(id, 'tidewater');
        assert.match(r.id, /^[AB]_market_channel:fittings$/);
        const sign = r.id.startsWith('A_') ? 1 : -1;
        inside(r, sign > 0 ? [-21.83,-1.56,-6.43] : [16.30,-1.56,5.96],
          sign > 0 ? [-16.30,-1.015,-5.96] : [21.83,-1.015,6.43]);
        assert.ok(r.max[1] < -1.02 && r.min[1] > layout.map3.waterY);
        const level = new Level(layout,map3ArtColliders(layout));
        for (const x of [-21.65,-20,-18.8,-17,-16.4]) {
          assert.equal(level.groundHeight(sign*x,sign*-5.95,-.9),-1,'bearing wall is real');
          assert.ok(level.groundHeight(sign*x,sign*-6.14,-.9) < layout.map3.waterY,
            'wire hangs into the existing open water recess, not across a lane');
        }
      } else if (r.constraint === 'tidewater-grate-frame') {
        assert.equal(id, 'tidewater');
        const floor = layout.map3Floors.find(f => f.id+':brace' === r.id && f.material === 'grate');
        assert.ok(floor, r.id);
        inside(r, [floor.rect[0],floor.bottom,floor.rect[2]], [floor.rect[1],floor.bottom+.11,floor.rect[3]]);
      } else if (r.constraint === 'tidewater-gallery-frame') {
        assert.equal(id, 'tidewater');
        const key = r.id.match(/^([AB]_market_(?:bridge|hall)):(transfer-frame|coffer-frame)$/);
        assert.ok(key && key[1].endsWith(key[2] === 'transfer-frame' ? 'bridge' : 'hall'), r.id);
        const deck = layout.map3Floors.find(f => f.id === key[1]);
        assert.ok(deck, r.id);
        const [x0,x1,z0,z1] = deck.rect;
        inside(r, [x0,deck.bottom-.84,z0], [x1,deck.bottom,z1]);
        // Review 4872105535: the market coffers hang over a walkway where the
        // follow camera reaches the ceiling. They stay in the band its centre
        // ray never enters, so they cannot hide the aim point on the floor.
        if (key[2] === 'coffer-frame') assert.ok(r.min[1] >= deck.bottom - MARKET_COFFER_DEPTH - tolerance,
          r.id + ': coffer depth ' + (deck.bottom - r.min[1]).toFixed(3));
        const level = new Level(layout, map3ArtColliders(layout));
        const probe = new THREE.Vector3(), minClear = key[2] === 'transfer-frame' ? 2.9 : 3.35;
        let open = 0;
        // The AABB spans both the true bearing piers and the open passage.
        // Skip masonry already sealed before the art pass, not raised ground.
        for (let x=r.min[0]; x<=r.max[0]; x+=.20) for (let z=r.min[2]; z<=r.max[2]; z+=.20) {
          if (level.pointInside(probe.set(x,deck.bottom-.04,z))) continue;
          const ground = level.groundHeight(x,z,deck.bottom-.04);
          assert.ok(Number.isFinite(ground) && r.min[1]-ground >= minClear, r.id + ': headroom at ' + x + ',' + z);
          open++;
        }
        assert.ok(open > 100, r.id + ': check the real open underside');
      } else if (r.constraint === 'kelpline-overhead-rig') {
        assert.equal(id, 'kelpline');
        const envelopes = {
          'transfer-hoist:bridge': [[-9.17, 11.40, -1.72], [9.17, 15.80, 1.72]],
          'transfer-hoist:cradle': [[-2.16, 11.38, -1.74], [2.16, 14.18, 1.74]],
        };
        assert.ok(envelopes[r.id], r.id);
        inside(r, ...envelopes[r.id]);
        const supports = map3ArtColliders(layout), level = new Level(layout, supports);
        // Inspect the top playable floor under the full overhead footprint,
        // rather than trusting assumed floor heights or only the center lane.
        for (let x = r.min[0]; x <= r.max[0] + .12; x += .12) {
          for (let z = r.min[2]; z <= r.max[2] + .12; z += .12) {
            const ground = level.groundHeight(Math.min(x, r.max[0]), Math.min(z, r.max[2]), 11.3);
            assert.ok(Number.isFinite(ground) && r.min[1] - ground >= 6.4, r.id + ': ground clearance at ' + x + ',' + z);
          }
        }
        if (r.id === 'transfer-hoist:bridge') {
          for (const x of [-9,9]) for (const z of [-1.5,1.5]) {
            const seat = [x,13,z];
            assert.ok(supports.some(s => seat.every((v,i) => s.min[i]-.01 <= v && v <= s.max[i]+.01)), 'real crane support at ' + seat);
            assert.ok(seat.every((v,i) => r.min[i] <= v && v <= r.max[i]), 'bridge reaches support at ' + seat);
          }
        }
      } else if (r.constraint === 'kelpline-relief' || r.constraint === 'kelpline-quay-relief') {
        assert.equal(id, 'kelpline');
        const key = r.id.replace(/:(structure|quay-fittings)$/, ''), quay = r.constraint === 'kelpline-quay-relief';
        const play = layout.map3Playable, reach = quay ? .30 : .16;
        const o = [...play.floors, ...play.ramps, ...layout.map3Architecture.walls, ...layout.map3Obstacles].find(o => o.id === key);
        assert.ok(o, r.id);
        // Proud of a face by far less than an actor's radius, and never above
        // the surface people stand on: structure cannot act as fake cover.
        const top = o.y1 !== undefined ? Math.max(o.y0, o.y1) : o.y;
        if (o.y !== undefined && o.bottom > 0 && !/signal_walk|terrace/.test(o.id)) assert.ok(r.min[1] >= o.bottom - .101, `${r.id}: headroom`);
        // Ends of the island ramp's rotated bars and mitred octagon corners.
        const slack = o.shape ? .12 : 0;
        for (const [lo, hi, k] of [[o.rect[0], o.rect[1], 0], [o.rect[2], o.rect[3], 2]])
          assert.ok(r.min[k] >= lo - reach - slack && r.max[k] <= hi + reach + slack, `${r.id}: relief ${r.min} ${r.max}`);
        assert.ok(r.max[1] <= top + .035 + (o.shape?.kind === 'octramp' ? .11 : 0), `${r.id}: top ${r.max[1]} > ${top}`);
      } else if (r.constraint === 'tidewater-high-rig') {
        assert.equal(id,'tidewater'); assert.equal(r.id,'market-festoon');
        inside(r,[-16.15,6.52,-1.20],[16.15,7.98,1.20]);
        // The string meets the two existing 180-degree-opposed arch crowns.
        const solids=map3ArtColliders(layout), level=new Level(layout,solids);
        for(const sign of [-1,1]){
          const crown=[sign*16,7.8,sign*.30];
          assert.ok(solids.some(c=>c.map3ArtKind==='market-bridge' && crown.every((v,i)=>c.min[i]-.01<=v&&v<=c.max[i]+.01)));
          assert.ok(r.min[0]<=crown[0]&&r.max[0]>=crown[0]&&r.max[1]>=crown[1]);
        }
        // Entire width of the folded flags, at each point on the actual chord,
        // not a basin-centre-only sample. Outriggers move cloth off high decks.
        for(let x=-15.5;x<=15.5;x+=.11)for(const dz of [-.10,0,.35]){
          const below=level.groundHeight(x,-x*.93/16+dz,6.50);
          assert.ok(r.min[1]-below>=3.12,'flag string crosses playable headroom at '+x+','+dz);
        }
      } else if (r.constraint === 'obstacle-skin') {
        const o = layout.map3Obstacles.find(o => o.id === r.id); assert.ok(o, r.id);
        inside(r, [o.rect[0], o.y0, o.rect[2]], [o.rect[1], o.y1, o.rect[3]]);
      } else if (r.constraint === 'civic-terrace-skin') {
        assert.equal(id, 'tidewater');
        assert.match(r.id, /^[AB]_court_(east|west)_terrace$/);
        const f = layout.map3Architecture.floors.find(f => f.id === r.id);
        const z = f.rect[r.id.startsWith('A_') ? 3 : 2];
        inside(r, [f.rect[0],f.bottom,z], [f.rect[1],f.y,z]);
      } else if (r.constraint === 'floor-skin') {
        const f = (layout.map3Playable?.floors || layout.map3Floors).find(f => f.id === r.id); assert.ok(f, r.id);
        inside(r, [f.rect[0], f.bottom, f.rect[2]], [f.rect[1], f.y, f.rect[3]]);
      } else if (r.constraint === 'architecture-skin') {
        const wall = layout.map3Architecture.walls.find(wall => wall.id === r.id); assert.ok(wall, r.id);
        inside(r, [wall.rect[0], wall.y0, wall.rect[2]], [wall.rect[1], wall.y1, wall.rect[3]]);
      } else {
        const c = map3ArtColliders(layout).find(c => c.map3ArtSupport === r.id); assert.ok(c, r.id); inside(r, c.min, c.max);
      }
    }
    if (id==='tidewater') {
      const recs=art.group.userData.map3Art.records;
      assert.deepEqual(Array.from(recs.filter(r => r.constraint === 'civic-terrace-skin'), r => r.id).sort(),
        ['A_court_east_terrace','A_court_west_terrace','B_court_east_terrace','B_court_west_terrace']);
      assert.deepEqual(Array.from(recs.filter(r=>r.constraint==='tidewater-high-rig'),r=>r.id),['market-festoon']);
      assert.deepEqual(Array.from(recs.filter(r=>r.constraint==='tidewater-underdeck-rig'),r=>r.id).sort(),
        ['A_market_bridge:power','B_market_bridge:power']);
      assert.deepEqual(Array.from(recs.filter(r=>r.constraint==='tidewater-channel-fittings'),r=>r.id).sort(),
        ['A_market_channel:fittings','B_market_channel:fittings']);
      assert.deepEqual(Array.from(recs.filter(r=>r.constraint==='tidewater-grate-frame'),r=>r.id).sort(),
        ['A_market_grate:brace','B_market_grate:brace']);
      // Both side hatches of every market stall need depth, without adding
      // a ledge. Probe the assembled colour mesh, not just its aggregate AABB.
      const cloth = art.group.getObjectByName('map3:tidewater:canopy');
      const shops = layout.map3Obstacles.filter(o => /_(market|arrival|civic)_screen$/.test(o.id));
      assert.equal(shops.length, 6);
      for (const o of shops) for (const sign of [-1, 1]) {
        const [x0,x1,z0,z1] = o.rect, x = sign > 0 ? x1 : x0;
        const z = (z0+z1)/2 + (o.id.startsWith('A_') ? -.37 : .37);
        const depth = y => {
          const from = new THREE.Vector3(x + sign*.05, o.y0+(o.y1-o.y0)*.625+y, z);
          const ray = new THREE.Raycaster(from, new THREE.Vector3(-sign,0,0), 0, .05);
          return .05 - (ray.intersectObject(cloth, false)[0]?.distance ?? .05);
        };
        const top = depth(.29), lip = depth(.21), gap = depth(.17);
        assert.ok(gap > 0 && top > gap && lip > top+.004 && lip <= tolerance,
          o.id + ': shutter must slope out from its backing inside the skin');
        assert.equal(depth(-.86), 0, o.id + ': open wall area below pickup window');
      }
      // Ray-probe the merged steelwork on both faces of all four bridge
      // piers. A rotated casting, a filled aperture or a false facade must
      // fail even if the aggregate AABB fits its original wall.
      const pierLevel = new Level(layout, map3ArtColliders(layout));
      const piers = pierLevel.faces.filter(f => f.wall &&
        /_bridge_street_wall_(front|rear)$/.test(pierLevel.blocks[f.block].tag));
      assert.equal(piers.length, 16);
      const reliefFaces = piers.filter(f => f.su >= 3);
      assert.equal(reliefFaces.length, 8, 'two broad relief faces on each of four piers');
      for (const f of piers) assert.ok(f.paintable);
      for (const f of reliefFaces) {
        for (const end of [0,1]) {
          const relief = (inset, drop) => {
            const from = f.origin.clone().addScaledVector(f.u, end ? f.su-inset : inset)
              .addScaledVector(f.v, f.sv-drop).addScaledVector(f.n, .05);
            const ray = new THREE.Raycaster(from, f.n.clone().negate(), 0, .05);
            return .05 - (ray.intersectObjects(art.group.children, false)[0]?.distance ?? .05);
          };
          const casting = relief(.15, .42);
          assert.ok(casting > .02 && casting <= tolerance, 'raised steel bearing');
          assert.equal(relief(.27, .42), 0, 'hole exposes underlying brick');
          assert.equal(relief(1.31, 2.40), 0, 'inkable panel stays open');
        }
      }
      // Near-plane centre -> pivot-depth samples from CameraRig at 60 Hz,
      // yaw=(frame-10)*pi/60, jump on frame 30. A .70-deep haunch clips
      // the first view; closing its web aperture clips the second. Probe
      // both ways since the near plane itself can start inside the steel.
      const steel = art.group.getObjectByName('map3:tidewater:metal');
      for (const sign of [-1, 1]) for (const [a,b] of [
        // (21.7,-1,5), pitch -0.90, frame 91
        [[23.63592,3.55952,5.67360],[21.75440,.89848,4.71492]],
        // (26,-1,4), pitch -0.65, frame 49
        [[23.23016,3.98825,5.72556],[26.19937,1.45493,4.21267]],
      ]) {
        const point = ([x,y,z]) => new THREE.Vector3(x*sign,y,z*sign);
        for (const [from,to] of [[a,b],[b,a]]) {
          const delta = point(to).sub(point(from)), distance = delta.length();
          const ray = new THREE.Raycaster(point(from),delta.normalize(),0,distance);
          assert.equal(ray.intersectObject(steel,false).length,0,'underpass: clear camera centre at '+from);
        }
      }
      const galleries = recs.filter(r => r.constraint === 'tidewater-gallery-frame');
      assert.deepEqual(Array.from(galleries,r=>r.id).sort(),
        ['A_market_bridge:transfer-frame','A_market_hall:coffer-frame','B_market_bridge:transfer-frame','B_market_hall:coffer-frame']);
      for (const record of galleries) {
        assert.ok(record.parts >= 24, record.id + ': joined construction, not a decal');
        if (!record.id.startsWith('A_')) continue;
        const opposite = galleries.find(r => r.id === 'B_' + record.id.slice(2));
        assert.equal(opposite.parts, record.parts);
        for (const axis of [0, 2]) {
          assert.ok(Math.abs(opposite.min[axis] + record.max[axis]) < 1e-4);
          assert.ok(Math.abs(opposite.max[axis] + record.min[axis]) < 1e-4);
        }
        assert.ok(Math.abs(opposite.min[1]-record.min[1]) < 1e-4);
        assert.ok(Math.abs(opposite.max[1]-record.max[1]) < 1e-4);
      }
    } else {
      const overhead = art.group.userData.map3Art.records.filter(r => r.constraint === 'kelpline-overhead-rig');
      assert.deepEqual(Array.from(overhead, r => r.id).sort(), ['transfer-hoist:bridge', 'transfer-hoist:cradle']);
      for (const r of overhead) assert.ok(r.parts >= 20, r.id + ': joined volumes, not a single plate');
      const steel = art.group.getObjectByName('map3:kelpline:metal');
      const rayDepth = (from,dir,max) =>
        new THREE.Raycaster(new THREE.Vector3(...from),new THREE.Vector3(...dir),0,max)
          .intersectObject(steel,false)[0]?.distance ?? max;
      for (const s of [-1,1]) {
        for (const x of [-1.9,1.9]) {
          assert.ok(rayDepth([x,14.421,s*2.0],[0,0,-s],.85) < .85,
            'modelled diagonal stands in front of the open hoist bay');
          assert.equal(rayDepth([x,15.0,s*2.0],[0,0,-s],1),1,
            'unfilled aperture passes daylight');
        }
        assert.ok(rayDepth([0,13.86,s*1.38],[0,0,-s],.6) < .55,
          'raised cover houses the winch motor on both faces');
        const face = art.group.userData.map3Art.records.find(r =>
          r.id === (s > 0 ? 'A' : 'B') + '_high_gantry' && r.constraint === 'floor-skin');
        assert.ok(face.min[1] >= 5.4-KELPLINE_QUAY_FRAME_DEPTH-1e-5);
        // Baffle relief and the shallower field are distinct in the merged
        // mesh. Both probe points are underneath unsunk real deck bounds.
        const rib = rayDepth([s*-23.78,5.28,s*-47],[0,1,0],.15);
        const field = rayDepth([s*-25.10,5.28,s*-47],[0,1,0],.15);
        assert.ok(rib < field-.015 && rib >= .12-KELPLINE_QUAY_FRAME_DEPTH-1e-5);
        assert.equal(rayDepth([s*-19.95,5.78,s*-40],[-s,0,0],.06),.06,
          'gantry fascia must not cross the landward ramp seam');
      }

    }
    assert.ok(art.stats.draws <= 8, `material batching budget: ${art.stats.draws}`);
    assert.ok(art.stats.triangles < 150000, `triangle budget: ${art.stats.triangles}`);
    const dressed = new Set(art.group.userData.map3Art.records.filter(r => r.constraint === 'obstacle-skin').map(r => r.id));
    // Owner-removed source obstacles (spawn-front screens) are not built, so they get no skin.
    assert.equal(dressed.size, layout.map3Obstacles.length, 'every gameplay cover must receive its authored skin');
    for (const id of layout.map3Architecture.removedObstacles) assert.ok(!dressed.has(id), `${id}: removed cover must not be dressed`);
    for (const mesh of art.group.children) {
      assert.ok(mesh.geometry.boundingSphere.radius > 0);
      for (const key of ['position', 'normal', 'uv', 'color']) for (const value of mesh.geometry.attributes[key].array) assert.ok(Number.isFinite(value), `${mesh.name}: finite ${key}`);
    }
    art.dispose(); assert.equal(scene.children.length, 0); art.dispose();
  });
  test(`${id}: supports never overlap lower floors or route bodies`, () => {
    const layout = MAP3_LAYOUTS[id], supports = map3ArtColliders(layout);
    assert.equal(supports.filter(c => !c.map3ArtKind).length, id === 'tidewater' ? 4 : 0);
    assert.ok(supports.some(c => c.map3ArtKind), 'recognizable cover assemblies need real colliders');
    for (const c of supports) {
      if (c.map3ArtKind) {
        const owner = layout.map3Obstacles.find(o => o.id === c.map3ArtOwner) || layout.map3Floors.find(f => f.id === c.map3ArtOwner); assert.ok(owner);
        assert.ok(c.min[0] >= owner.rect[0] - tolerance && c.max[0] <= owner.rect[1] + tolerance && c.min[2] >= owner.rect[2] - tolerance && c.max[2] <= owner.rect[3] + tolerance, `${c.map3ArtSupport}: new footprint escaped its owning solid`);
        assert.ok(c.min[1] >= (owner.y1 ?? owner.y) - tolerance, 'new art must sit above its owning solid');
        if (c.obox && c.map3ArtKind === 'terminal-portal') assert.ok(c.min[1] >= 11.6, 'central portal crossmembers must clear deck by at least 8 WU');
      }
      for (const f of c.map3ArtKind ? [] : layout.map3.floors) {
        const overlapsXZ = c.min[0] < f.rect[1] && c.max[0] > f.rect[0] && c.min[2] < f.rect[3] && c.max[2] > f.rect[2];
        assert.ok(!overlapsXZ || f.y >= c.max[1] - 1e-8, `${c.map3ArtSupport} obstructs ${f.id}`);
      }
      for (const ramp of c.map3ArtKind ? [] : layout.map3.ramps) {
        const overlapsXZ = c.min[0] < ramp.rect[1] && c.max[0] > ramp.rect[0] && c.min[2] < ramp.rect[3] && c.max[2] > ramp.rect[2];
        assert.ok(!overlapsXZ || Math.min(ramp.y0, ramp.y1) >= c.max[1] - 1e-8, `${c.map3ArtSupport} obstructs ramp ${ramp.id}`);
      }
      for (const route of layout.map3Playable.routes) for (let i = 1; i < route.points.length; i++) {
        const a = route.points[i - 1], end = route.points[i];
        const count = Math.max(1, Math.ceil(Math.hypot(...end.map((v, k) => v - a[k])) / 0.25));
        for (let j = 0; j <= count; j++) {
          const p = a.map((v, k) => v + (end[k] - v) * j / count);
          const horizontalGap = Math.hypot(Math.max(c.min[0] - p[0], 0, p[0] - c.max[0]), Math.max(c.min[2] - p[2], 0, p[2] - c.max[2]));
          assert.ok(horizontalGap >= 0.675 || p[1] >= c.max[1] - 1e-8 || p[1] + 1.6 <= c.min[1], `${c.map3ArtSupport} obstructs route ${route.id}`);
        }
      }
    }
  });
}
test('Tidewater: colour-coded approach materials remain inkable; underpass chevrons guide both teams toward mid', () => {
  const layout = MAP3_LAYOUTS.tidewater, level = new Level(layout, map3ArtColliders(layout));
  const faces = tag => level.faces.filter(f => level.blocks[f.block].tag === tag);
  const top = tag => {
    const f = faces(tag).find(f => f.n.y > .7 && f.n.y < 1);
    assert.ok(f?.paintable && f.turf, tag + ': dressing must not turn the playable slope into a prop');
    return f.pattern;
  };
  const approaches = ['main_descent', 'market_return', 'low_street_entry'];
  const shared = approaches.map(id => top('A_' + id));
  assert.equal(new Set(shared).size, 3, 'promenade, market and lower street should be distinguishable by their base surfaces');
  assert.deepEqual(approaches.map(id => top('B_' + id)), shared, 'neither team gets different route cues');
  for (const team of ['A','B']) {
    const printed = faces(team + '_inner_market_party_wall').filter(f => f.mural >= 0);
    assert.equal(printed.length, 1);
    const sign = printed[0], center = sign.origin.clone().addScaledVector(sign.u, sign.su / 2);
    assert.ok(sign.paintable && sign.wall, 'shot ink must still cover the printed direction');
    assert.ok(center.z * sign.u.z < 0, 'the printed chevrons must point out toward the basin, not into the dead end');
  }
});

test('Tidewater market washstands use real inkable terrain faces, not substitute colliders', () => {
  const layout = MAP3_LAYOUTS.tidewater, level = new Level(layout, map3ArtColliders(layout));
  for (const side of ['A', 'B']) {
    const id = side + '_mid_screen';
    const source = layout.map3Obstacles.find(o => o.id === id);
    const definition = layout.single.find(o => o.tag === id);
    assert.deepEqual(Array.from(definition.min), [source.rect[0], source.y0, source.rect[2]]);
    assert.deepEqual(Array.from(definition.max), [source.rect[1], source.y1, source.rect[3]]);
    assert.notEqual(definition.pattern, layout.single.find(o => o.tag === side + '_civic_screen').pattern);
    const index = level.blocks.findIndex(b => b.tag === id);
    assert.equal(level.blocks.filter(b => b.tag === id).length, 1);
    assert.equal(level.faces.filter(f => f.block === index && f.wall && f.paintable).length, 4);
  }
});

test('Tidewater: transverse bridge ties stay flush above the underpass camera', () => {
  const { bridgeTransferFrame } = entry.namespace;
  const layout = MAP3_LAYOUTS.tidewater;
  const bridges = layout.map3Floors.filter(f => /^[AB]_market_bridge$/.test(f.id));
  assert.equal(bridges.length, 2);
  for (const floor of bridges) {
    const ties = [];
    const width = floor.rect[3] - floor.rect[2];
    bridgeTransferFrame({
      scope(_id, _constraint, draw) { draw(); },
      add() {},
      box(_mat, _color, _x, y, _z, _w, height, depth) {
        if (depth > width / 2) ties.push(floor.bottom - (y - height / 2));
      },
    }, floor);
    assert.equal(ties.length, 12);
    for (const drop of ties) assert.ok(drop > 0 && drop <= .06, floor.id + ': a cross-tie projects into the lens corridor');
  }
});

test('Tidewater: both washstand crowns expose the outside of their closed leaves', () => {
  const { map3ArtAssemblies, washstandPlanter } = entry.namespace;
  const beds = map3ArtAssemblies(MAP3_LAYOUTS.tidewater).filter(a => /_mid_screen$/.test(a.owner));
  assert.equal(beds.length, 2);
  for (const bed of beds) {
    const crown = bed.parts.find(p => p.kind === 'foliage');
    let leaves = 0;
    washstandPlanter({ add(material, geometry) {
      if (material !== 'foliage') return;
      const pos = geometry.attributes.position, indices = geometry.index.array;
      const v = i => new THREE.Vector3().fromBufferAttribute(pos, indices[i]);
      let volume6 = 0;
      for (let i = 0; i < indices.length; i += 3) volume6 += v(i).dot(v(i+1).cross(v(i+2)));
      assert.ok(volume6 > 0, bed.id + ': inward or degenerate leaf on a front-sided material');
      leaves++;
    } }, crown);
    assert.ok(leaves > 0);
  }
});

test('Kelpline: paired circular pump housings have relief below the painted island serial', () => {
  const layout = MAP3_LAYOUTS.kelpline;
  const island = layout.map3Architecture.walls.find(w => w.id === 'central_island');
  const art = createMap3Art(new THREE.Scene(), { layout });
  const metal = art.group.getObjectByName('map3:kelpline:metal');
  const x = island.shape.radius * Math.cos(Math.PI / 8);
  try {
    for (const side of [-1,1]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(-side,0,0), 0, .041);
      const relief = (u,y) => {
        ray.ray.origin.set(side*(x+.041),y,-side*u);
        return .041 - (ray.intersectObject(metal,false)[0]?.distance ?? .041);
      };
      // Five radial ring samples, not just the front facing emblem.
      for (const a of [-.8,.15,.51,1.71,2.28]) {
        assert.ok(relief(-.76+.91*Math.cos(a),1.78+.91*Math.sin(a)) >= .027,
          'the outer collar must remain visible');
      }
      assert.ok(relief(-.76,1.78) >= .030, 'a real raised louver in the sealed port');
      assert.equal(relief(-.76,1.85),0, 'the real inkable wall remains visible between louvers');
      for (const u of [-1.62,-.83,.09,.88,1.71]) {
        for (const y of [2.94,3.33,3.66,4.08]) {
          assert.equal(relief(u,y),0, 'nothing should be in front of the upper island stencil');
        }
      }
    }
  } finally { art.dispose(); }
});

test('material textures are shared by live stages and are released once after last dispose', () => {
  const scene = new THREE.Scene(), a = createMap3Art(scene, { layout: MAP3_LAYOUTS.tidewater }), b = createMap3Art(scene, { layout: MAP3_LAYOUTS.kelpline });
  const textures = new Map(a.group.children.filter(m => m.material.map).map(m => [m.material.map.name, m.material.map]));
  assert.ok(textures.has('map3-shared-print-atlas'), 'both stage owners must share the print artwork');
  const disposals = new Map();
  for (const [name, texture] of textures) {
    assert.equal(texture, b.group.children.find(m => m.material.map?.name === name).material.map);
    disposals.set(texture, 0); texture.addEventListener('dispose', () => disposals.set(texture, disposals.get(texture) + 1));
  }
  a.dispose(); for (const count of disposals.values()) assert.equal(count, 0);
  b.dispose(); for (const count of disposals.values()) assert.equal(count, 1);
  a.dispose(); b.dispose(); for (const count of disposals.values()) assert.equal(count, 1);
  const rebuilt = createMap3Art(scene, { layout: MAP3_LAYOUTS.tidewater });
  const next = rebuilt.group.children.find(m => m.material.map?.name === 'map3-shared-print-atlas').material.map;
  assert.notEqual(next, textures.get('map3-shared-print-atlas'), 're-entering after disposal rebuilds a live atlas');
  assert.equal(next.image.width, 512); assert.equal(next.image.height, 512);
  assert.equal(next.image.data.length, 512 * 512 * 4); rebuilt.dispose();
});
for (const id of ['tidewater', 'kelpline']) test(`${id}: waterfront row is lean, outward-facing and point-symmetric`, async () => {
  const layout = MAP3_LAYOUTS[id], art = createMap3Art(new THREE.Scene(), { layout });
  const total = id === 'tidewater' ? 128000 : 139000;
  assert.ok(art.stats.triangles < total, `lighter than the previous office row: ${art.stats.triangles}`);
  // Straight down over each building: the first surface must be a front face
  // that sheds rain, so reversed roof windings cannot vanish or shade inside out.
  const front = id === 'tidewater' ? 67 : 70, ray = new THREE.Raycaster();
  for (const sign of [-1, 1]) for (let i = 0; i < 6; i++) for (const dx of [.6, 2.2, 3.9, 8.5]) for (const dz of [-6, -2.1, 0, 3.3, 5.5, 7]) {
    const at = s => { ray.set(new THREE.Vector3(s * (front + dx), 60, s * (-65 + i * 25 + dz)), new THREE.Vector3(0, -1, 0));
      return ray.intersectObjects(art.group.children, false)[0]; };
    const hit = at(sign);
    assert.ok(hit && hit.face.normal.y > .1, `roof at ${sign}/${i}/${dx}/${dz}`);
    // A culled shed roof would expose the flat box top at the eaves (9.7).
    if (id === 'kelpline' && i % 3 === 0) assert.ok(60 - hit.distance > 9.8, `pitched shed roof ${i}/${dz}`);
    assert.ok(Math.abs(hit.distance - at(-sign).distance) < 1e-3, 'opposite banks match');
  }
  art.dispose();
});
test('waterfront row is built per building, never as one quay-long part', () => {
  for (const id of ['tidewater', 'kelpline']) for (const sign of [-1, 1]) {
    const spans = [], b = { palette: MAP3_ART_PALETTES[id], stage: { id },
      add(material, g) { g.computeBoundingBox(); spans.push(g.boundingBox.max.z - g.boundingBox.min.z); },
      box(...a) { spans.push(a[7]); }, cylinder(...a) { spans.push(a[5] * 2); } };
    drawWaterfrontRow(b, sign, 67, 1.4);
    assert.ok(spans.length > 50 && Math.max(...spans) < 22, `${id}: longest part ${Math.max(...spans)}`);
  }
});
test('Kelpline decks carry real edge beams, only on open edges, and the same ones for both teams', () => {
  const layout = MAP3_LAYOUTS.kelpline, art = createMap3Art(new THREE.Scene(), { layout }), ray = new THREE.Raycaster();
  // Depth of the structure standing proud of a face, seen from outside it.
  const proud = (at, n) => {
    ray.set(new THREE.Vector3(...at).addScaledVector(n, .5), n.clone().negate()); ray.far = .6;
    return .5 - (ray.intersectObjects(art.group.children, false)[0]?.distance ?? .5);
  };
  const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
  for (const s of [1, -1]) {
    // Boarding deck over the central plaza: flange, recessed web, flange.
    const edge = y => proud([-9.35 * s, y, -10 * s], Z.clone().multiplyScalar(s));
    assert.ok(Math.abs(edge(3.55) - .14) < .01 && Math.abs(edge(3.05) - .14) < .01, 'flanges');
    assert.ok(edge(3.3) > .02 && edge(3.3) < .06, 'web sits back between them');
    // The bay piers leave the warehouse sign whole on both teams' sides.
    for (let u = -1.1; u <= 1.11; u += .2)
      assert.ok(proud([-36.6 * s, 8.3, (-44.7 + u) * s], X.clone().multiplyScalar(s)) < .035, 'pier over the sign at ' + u);
    // Joined decks of one height keep a clean floor line.
    assert.ok(proud([-3 * s, 3.55, -32 * s], Z.clone().multiplyScalar(s)) < .01, 'no beam across a joined deck');
    // Brick warehouse: coping overhangs the wall, whose middle stays open to ink.
    assert.ok(proud([-36.6 * s, 9.5, -43 * s], X.clone().multiplyScalar(s)) > .12, 'coping');
    assert.ok(proud([-36.6 * s, 8.2, -43 * s], X.clone().multiplyScalar(s)) < .035, 'open wall');
  }
  art.dispose();
});
test('Kelpline open edges are found identically for both teams', () => {
  const layout = MAP3_LAYOUTS.kelpline, site = kelplineSite(layout), n = v => (Math.round(v * 1000) / 1000 + 0).toFixed(3);
  const list = (floor, s) => openEdges(site, floor).map(e => {
    const [a, c] = s > 0 ? [e.u0, e.u1] : [-e.u1, -e.u0];
    return [e.alongX, e.n * s, n(e.plane * s), n(a), n(c), n(e.low), n(e.high)].join();
  }).sort();
  let count = 0;
  for (const a of site.floors.filter(f => f.id.startsWith('A_'))) {
    const mine = list(a, 1); count += mine.length;
    assert.deepEqual(mine, list(site.floors.find(f => f.id === a.id.replace('A_', 'B_')), -1), a.id);
  }
  assert.ok(count > 20);
});
test('Kelpline freight stays outside the arena, clear of the older quay buildings, and mirrors by a half-turn', () => {
  const art = createMap3Art(new THREE.Scene(), { layout: MAP3_LAYOUTS.kelpline }), ray = new THREE.Raycaster();
  const records = art.group.userData.map3Art.records.filter(r => /^kelpline-(container-yard|feeder)-/.test(r.id));
  assert.equal(records.length, 4);
  assert.ok(records.every(r => r.constraint === 'exterior'));
  const top = (x, z) => { ray.set(new THREE.Vector3(x, 60, z), new THREE.Vector3(0, -1, 0));
    return 60 - (ray.intersectObjects(art.group.children, false)[0]?.distance ?? 99); };
  for (const [x, z, y] of [[61.8, -70.5, 10.27], [59.5, -1.3, 10.27], [61.4, 32, 10.27], [58.6, 39, 5.07], [-9.6, 99.35, 12.5]]) {
    assert.ok(Math.abs(top(x, z) - y) < .06, `${x},${z}: ${top(x, z)}`);
    assert.ok(Math.abs(top(-x, -z) - top(x, z)) < .06, `half-turn ${x},${z}`);
  }
  art.dispose();
});
test('rounded walls: coping faces outward and the arc joints are closed', () => {
  for (const id of ['tidewater', 'kelpline']) {
    const layout = MAP3_LAYOUTS[id], art = createMap3Art(new THREE.Scene(), { layout }), ray = new THREE.Raycaster();
    const hit = (from, to) => { const a = new THREE.Vector3(...from), d = new THREE.Vector3(...to).sub(a);
      ray.set(a, d.clone().normalize()); ray.far = d.length(); return ray.intersectObjects(art.group.children, false).length; };
    for (const w of layout.map3Architecture.walls.filter(w => w.style === 'round')) {
      const { kind, center: [x, z], radius, r, t, a0, a1, n } = w.shape, y = w.y1 - (kind === 'octagon' ? .18 : .13);
      const ringY = kind === 'octagon' ? w.y0 + .1 : y;
      const count = kind === 'octagon' ? 8 : n;
      for (let i = 0; i < count; i++) {
        const a = kind === 'octagon' ? i * Math.PI / 4 : (a0 + (i + .5) * (a1 - a0) / n) * Math.PI / 180;
        const at = (q, yy, b = a) => [x + q * Math.cos(b), yy, z + q * Math.sin(b)];
        const R = kind === 'octagon' ? radius * Math.cos(Math.PI / 8) : r + t / 2;
        assert.ok(hit(at(R + .05, ringY), at(R - .02, ringY)), `${w.id}: outer course ${i}`);
        if (kind !== 'arc') continue;
        assert.ok(hit(at(r - t / 2 - .05, y), at(r - t / 2 + .02, y)), `${w.id}: inner course ${i}`);
        if (i === n - 1) continue;
        const joint = a + (a1 - a0) / n * Math.PI / 360, mid = (w.y0 + w.y1) / 2;
        assert.ok(hit(at(R + .1, mid, joint), at(r, mid, joint)), `${w.id}: open joint ${i}`);
        assert.ok(hit(at(R - .08, w.y1 + .1, joint), at(R - .08, w.y1 - .05, joint)), `${w.id}: open cap ${i}`);
      }
    }
    art.dispose();
  }
});
test('unrelated stages receive neither colliders nor a visual root', () => {
  const scene = new THREE.Scene(); assert.equal(createMap3Art(scene, { layout: { id: 'halyard' } }), null);
  assert.equal(map3ArtColliders({ id: 'halyard' }).length, 0); assert.equal(scene.children.length, 0);
});

for (const id of ['tidewater', 'kelpline']) test(`${id}: every art collider has a 180-degree counterpart with the same roof/rail behavior`, () => {
  const colliders = map3ArtColliders(MAP3_LAYOUTS[id]);
  const key = c => JSON.stringify([...c.min, ...c.max].map(v => Math.round(v * 1000000) / 1000000).concat([!!c.roof, !!c.rail, !!c.obox], c.obox ? [...c.size.map(v => Math.round(v * 1000000) / 1000000), Math.round(((c.rotY % 180 + 180) % 180) * 1000000) / 1000000] : []));
  const counts = new Map();
  for (const c of colliders) { const k = key(c); counts.set(k, (counts.get(k) || 0) + 1); }
  const rotated = new Map();
  for (const c of colliders) {
    const k = key({ min: [-c.max[0], c.min[1], -c.max[2]], max: [-c.min[0], c.max[1], -c.min[2]], roof: c.roof, rail: c.rail, obox: c.obox, size: c.size, rotY: c.rotY == null ? undefined : c.rotY + 180 });
    rotated.set(k, (rotated.get(k) || 0) + 1);
  }
  assert.deepEqual(rotated, counts, 'asymmetric art collision must not create unequal cover height or route clearance');
});

test('baked AO agrees with real face layout, every hidden art collider and exact PNG bytes', () => {
  for (const id of ['tidewater', 'kelpline']) {
    const layout = MAP3_LAYOUTS[id], level = new Level(layout, map3ArtColliders(layout));
    const meta = JSON.parse(fs.readFileSync(path.join(publicRoot, 'assets/lightmaps', `${id}.json`), 'utf8'));
    const png = fs.readFileSync(path.join(publicRoot, 'assets/lightmaps', `${id}.png`));
    assert.ok(level.layoutLightmap(meta.ppm, meta.size));
    assert.equal(meta.hash, level.layoutHash, `${id}: stale face atlas`);
    const digest = crypto.createHash('sha256').update(JSON.stringify(level.blocks.map(b => [b.center.toArray(), b.half.toArray(), b.axes.map(a => a.toArray()), b.solid, b.grate]))).digest('hex');
    assert.equal(meta.colliderHash, digest, `${id}: stale hidden structural/cover collider bake`);
    assert.equal(meta.pngSha256, crypto.createHash('sha256').update(png).digest('hex'));
    assert.equal(png.readUInt32BE(16), meta.size); assert.equal(png.readUInt32BE(20), meta.size);
    assert.equal(meta.structuralColliders, map3ArtColliders(layout).length);
  }
});


test('Kelpline gantry keeps a shallow safety lip on both transverse ledge edges', () => {
  const gantries = MAP3_LAYOUTS.kelpline.map3Floors.filter(f => /_high_gantry$/.test(f.id));
  assert.deepEqual(Array.from(gantries, f => f.id).sort(), ['A_high_gantry', 'B_high_gantry']);
  for (const floor of gantries) {
    const boxes=[], trim='#f5c22b';
    entry.namespace.drawKelplineQuayDeck({palette:{trim},scope(_id,_kind,fn){fn();},box(...args){boxes.push(args);}},floor);
    const [x0,x1,z0,z1]=floor.rect;
    const lips=boxes.filter(row=>row[1]===trim);
    assert.equal(lips.length,2);
    assert.deepEqual(lips.map(row=>row[4]),[z0-.012,z1+.012]);
    for(const row of lips){assert.equal(row[2],(x0+x1)/2);assert.equal(row[3],floor.y-.085);assert.ok(row[3]+row[6]/2<floor.y);assert.equal(row[5],x1-x0-.12);assert.equal(row[7],.022);}
  }
});
