import test from 'node:test';
import assert from 'node:assert/strict';
import { convertSource } from '../runtime/source-convert.mjs';
import { nativeFixture } from './fixture.mjs';

// Turf War judge eligibility on source stages (classifyTurfCells). Ink still
// lands on every masked cell; only the judge's area ignores covered, buried,
// duplicated and grazed cells.
let runtime;
const api = () => runtime ||= nativeFixture();
const definition = { id: 'turf-eligibility', bounds: { minX: 0, maxX: 16, minZ: 0, maxZ: 8 },
  spawnPads: [[2, 0, 2], [14, 0, 6]], spawnBarrier: 0 };

function source(objects) {
  let vertices = 0;
  const rows = [];
  // Two triangles (p0,p1,p2), (p2,p1,p3); (p1-p0)x(p2-p0) is the outward normal.
  const quad = (p, n) => {
    for (const q of p) rows.push(`v ${q.join(' ')}`, `vn ${n.join(' ')}`);
    const [a, b, c, d] = [1, 2, 3, 4].map(i => `${vertices + i}//${vertices + i}`);
    rows.push(`f ${a} ${b} ${c}`, `f ${c} ${b} ${d}`);
    vertices += 4;
  };
  for (const o of objects) {
    rows.push(`o ${o.name}`, 'usemtl ' + (o.material ?? 'Concrete00'));
    if (o.floor) { const [x0, x1, z0, z1, y] = o.floor; quad([[x0, y, z0], [x0, y, z1], [x1, y, z0], [x1, y, z1]], [0, 1, 0]); }
    if (o.box) {
      const [x0, x1, y0, y1, z0, z1] = o.box;
      quad([[x0, y1, z0], [x0, y1, z1], [x1, y1, z0], [x1, y1, z1]], [0, 1, 0]);
      quad([[x0, y0, z0], [x1, y0, z0], [x0, y0, z1], [x1, y0, z1]], [0, -1, 0]);
      quad([[x1, y0, z0], [x1, y1, z0], [x1, y0, z1], [x1, y1, z1]], [1, 0, 0]);
      quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z0], [x0, y1, z1]], [-1, 0, 0]);
      quad([[x0, y0, z1], [x1, y0, z1], [x0, y1, z1], [x1, y1, z1]], [0, 0, 1]);
      quad([[x0, y0, z0], [x0, y1, z0], [x1, y0, z0], [x1, y1, z0]], [0, 0, -1]);
    }
  }
  return convertSource(definition, rows.join('\n'), 'newmtl Concrete00\nKd 1 1 1\nnewmtl ConcreteTrim_np\nKd 1 1 1\nnewmtl ClearGlass\nKd 1 1 1\n', {});
}

async function judge(objects) {
  const f = await api(), level = new f.NativeLevel(source(objects));
  f.G.level = level; f.G.physics = new f.NativePhysics(level); f.G.netm = null;
  class CpuPaint extends f.PaintSystem { _initGPU() { this.quads = []; } _pushQuad() {} }
  const paint = new CpuPaint(null, level, { atlasSize: 512, maxDensity: 18 });
  // Judge area (m2 of upward floor) and the cells each face keeps.
  let area = 0;
  const kept = new Map();
  for (const face of paint.paintFaces) {
    if (!face.turf) continue;
    let cells = 0;
    for (let k = face.grid; k < face.grid + face.nu * face.nv; k++) if (!paint.dead[k] && !paint.turfIgnore?.[k]) cells++;
    kept.set(face, cells); area += cells * face.cu * face.cv * face.n.y;
  }
  return { f, level, paint, area, kept };
}
const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

test('an open floor keeps its whole area in the judge', async () => {
  const { area, paint } = await judge([{ name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] }]);
  near(area, 128, 1e-6, 'open floor area');
  assert.ok(paint.turfIgnore, 'native grids publish their judge mask');
});

test('a kitbashed duplicate of the same floor is counted once', async () => {
  const { area, kept, paint } = await judge([
    { name: 'Fld_Base', floor: [0, 16, 0, 8, 0] },
    { name: 'Fld_Copy', floor: [4, 12, 0, 8, 0] }]);
  near(area, 128, 1, 'stacked copies do not add area');
  assert.equal([...kept.values()].filter(cells => cells > 0).length >= 1, true);
  // The copy still takes ink: its cells are not dead.
  const copy = paint.paintFaces.find(face => face.turf && kept.get(face) === 0);
  assert.ok(copy && paint.dead.slice(copy.grid, copy.grid + copy.nu * copy.nv).some(v => !v), 'the duplicate remains paintable');
});

test('floor inside a closed solid and under a 2 cm slab leaves the judge, its top stays', async () => {
  const { area } = await judge([
    { name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] },
    // A 2 x 1 x 2 m box sunk 0.5 m into the floor: the floor inside it is buried.
    { name: 'FldObj_Box', box: [2, 4, -.5, .5, 2, 4] },
    // A 4 x 4 m slab 2 cm over the floor: the floor below is covered.
    { name: 'Fld_Slab', floor: [10, 14, 2, 6, .02] }]);
  // 128 floor - 4 buried - 16 covered + 4 box top + 16 slab top.
  near(area, 128, 1, 'only the reachable surfaces count');
});

test('a closed thin sheet within the existing cover tolerance counts its upper face only', async () => {
  const check = async (low, high) => judge([
    {name:'Fld_Base',floor:[0,16,0,8,0]},
    {name:'Fld_PaintablePlate',box:[4,12,low,high,2,6]},
  ]);
  // Absolute floor footprint 128 m². The same 32 m² of plate should not
  // count twice just because the kitbashed mesh includes a downward underside.
  const over = await check(.02,.06);
  near(over.area,128,1,'closed thin sheet hides the duplicate lower judge area');
  const {f,level,paint}=over;
  const coveredFootprints=new Set();
  let coveredArea=0,probe=null;
  for(const face of paint.paintFaces)if(face.turf && Math.abs(face.origin.y)<1e-7){
    for(let j=0;j<face.nv;j++)for(let i=0;i<face.nu;i++){
      const k=face.grid+j*face.nu+i,u=(i+.5)*face.cu,v=(j+.5)*face.cv;
      // Two triangular source charts can share a rectangle, but a mapped
      // centre belongs to its actual source triangles, not the other half.
      if(!level.mask[k] || !level.containsFaceUV(face,u,v))continue;
      const p=face.origin.clone().addScaledVector(face.u,u).addScaledVector(face.v,v);
      if(!(p.x>4 && p.x<12 && p.z>2 && p.z<6))continue;
      assert.equal(paint.dead[k],0,'floor directly under the plate still accepts ink');
      assert.equal(paint.turfIgnore[k],1,'the same cell is excluded from the judge');
      const footprint=p.x.toFixed(8)+','+p.z.toFixed(8);
      if(!coveredFootprints.has(footprint))coveredArea+=face.cu*face.cv*face.n.y;
      coveredFootprints.add(footprint);
      const distance=(p.x-8)**2+(p.z-3.5)**2;
      if(!probe || distance<probe.distance)probe={face,k,p,distance};
    }
  }
  near(coveredArea,32,1e-7,'checks the full 32 m² underneath the plate, not the exposed floor');
  assert.ok(probe);
  // Paint the same exposed section via actual splats. An equivalent sheet with
  // only its upward surface has identical playable topography and score.
  const openTop = await judge([
    {name:'Fld_Base',floor:[0,16,0,8,0]},
    {name:'Fld_PaintablePlate',floor:[4,12,2,6,.06]},
  ]);
  const exposedShare = ({f,level,paint}) => {
    f.G.level = level; f.G.physics = new f.NativePhysics(level); f.G.paint = paint;
    for(let x=.5; x<3; x+=.5)for(let z=.5; z<8; z+=.5)
      paint.splat(new f.THREE.Vector3(x,.025,z),.55,0,{kind:'source-splash',seed:.217,instant:true});
    return paint.coverage()[0];
  };
  const a=exposedShare(over),b=exposedShare(openTop);
  assert.ok(a>.1 && a<.3); near(a,b,.000001,'an unpainted hidden face does not dilute the painted percentage');
  // A small ray inside the gap reaches the lower chart, not the plate above.
  // Test the selected cell separately; nearby splashes can also reach the cap.
  f.G.level=level; f.G.physics=new f.NativePhysics(level); f.G.paint=paint;
  const {face,k,p}=probe;
  const origin=p.clone().addScaledVector(face.n,.01),down=face.n.clone().negate();
  const hit=level.triangleWorld.ray(origin,down,.015,{},
    {point:new f.THREE.Vector3(),normal:new f.THREE.Vector3()});
  assert.ok(hit);
  assert.equal(level.data.triangleFace[hit.triangle],face.id);
  assert.equal(paint.grid[k],0);
  assert.ok(paint.splat(hit.point.clone().addScaledVector(face.n,.01),.45,0,
    {face:face.id,kind:'source-splash',seed:.217,instant:true})>0);
  assert.equal(paint.grid[k],1,'the real impact changes ownership on the ignored cell');
  const scored=[...paint.coverage()];
  paint.grid[k]=0;
  paint.version++;
  assert.deepEqual([...paint.coverage()],scored,'the same painted cell contributes nothing to the judge');
  paint.grid[k]=1;
  paint.version++;
  // Independent rectangular-area oracle. Ink exactly the open 96 m²; the
  // 32 m² plate stays neutral. The old denominator would report only 60%.
  for(const face of over.paint.paintFaces)if(face.turf){
    for(let j=0;j<face.nv;j++)for(let i=0;i<face.nu;i++){
      const p=face.origin.clone().addScaledVector(face.u,(i+.5)*face.cu).addScaledVector(face.v,(j+.5)*face.cv);
      over.paint.grid[face.grid+j*face.nu+i]=(p.x<4||p.x>12||p.z<2||p.z>6)?1:0;
    }
  }
  over.paint.version++;near(over.paint.coverage()[0],.75,1e-8,'96 of 128 m² is 75 percent');
  const open = await check(2,2.04);
  near(open.area,160,1,'well-separated lower floor remains judge-eligible');
});

test('thin non-paintable trim which shares the foot ink counts the underlying floor once', async () => {
  for (const [height, material, inherits] of [
    [.02, 'ConcreteTrim_np', true], [.05, 'ConcreteTrim_np', true],
    [.07, 'ConcreteTrim_np', false], [.02, 'ClearGlass', false],
  ]) {
    const { f, level, paint, area } = await judge([
      { name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] },
      { name: 'Fld_Trim', floor: [0, 8, 0, 8, height], material },
    ]);
    const support = f.G.physics.createGroundHit();
    f.G.physics.groundProbe(4.125, .15, 3.125, .15, .3, 0, support);
    assert.ok(support.hit, 'the panel is still a real collision surface');
    near(support.y, height, 1e-6, 'the panel still supports the player');
    assert.equal(support.face >= 0, inherits, 'only the thin trim inherits ink');
    assert.equal(!!level.manifest.objects.find(o => o.name === 'Fld_Trim').inkUnderlayMask, inherits);
    near(area, inherits ? 128 : 64, 1e-6, 'only the foot-ink surface contributes');
    if (inherits) {
      const face = level.faces[support.face], u = Math.floor(support.u / face.cu), v = Math.floor(support.v / face.cv);
      const cell = face.grid + v * face.nu + u;
      assert.equal(level.mask[cell], 1);
      assert.equal(paint.turfIgnore[cell], 0, 'it is the existing lower chart, not a second layer');
      const old = paint.coverage()[0];
      assert.ok(paint.splat(new f.THREE.Vector3(4.125, .01, 3.125), .35, 0,
        { face: face.id, seed: .217, instant: true }) > 0);
      assert.equal(paint.grid[cell], 1);
      assert.ok(paint.coverage()[0] > old, 'a real floor splat changes Turf War coverage');
    }
  }
});

test('only display-confirmed trim scores, with identical Worker fallback without display buffers', async () => {
  const objects = [
    { name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] },
    { name: 'Fld_Trim', floor: [0, 8, 0, 8, .05], material: 'ConcreteTrim_np' },
    // The renderer deliberately skips tiny trim triangles. Their footprint
    // stays out of the score even though they can inherit foot ink.
    { name: 'Fld_Bolt', floor: [10, 10.5, 4, 4.5, .05], material: 'ConcreteTrim_np' },
  ];
  const { f, level, area } = await judge(objects);
  assert.ok(level.manifest.objects.find(o => o.name === 'Fld_Trim').inkTrimFootprint.length > 0);
  assert.equal(level.manifest.objects.find(o => o.name === 'Fld_Bolt').inkTrimFootprint, undefined);
  near(area, 127.75, 1e-6, 'the bolt remains excluded, unlike the display underlay trim');
  // The match owner projects the manifest and collision/face arrays, but
  // explicitly does not retain or send display vertex/index data.
  const data = structuredClone({ ...level.data, vertices: null, indices: null });
  const worker = new f.NativeLevel(data);
  assert.deepEqual(worker.turfIgnore, level.turfIgnore);
});

test('floor beneath an open canopy stays in the judge', async () => {
  const { area } = await judge([
    { name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] },
    { name: 'Fld_Canopy', box: [6, 10, 3, 3.2, 2, 6] }]);
  // 128 floor + 16 canopy top; the floor under the canopy is reachable.
  near(area, 144, 1, 'covered but open floor counts');
});

test('the reported coverage divides by the judge area, not every masked cell', async () => {
  const { f, paint } = await judge([
    { name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] },
    { name: 'FldObj_Box', box: [0, 8, -.5, .5, 0, 8] }]);
  // Ink the whole stage for team 0 from above both levels.
  for (let x = .5; x < 16; x += 1) for (let z = .5; z < 8; z += 1)
    paint.splat(new f.THREE.Vector3(x, x < 8 ? .5 : 0, z), .9, 0, { kind: 'test', seed: .1, instant: true });
  const [team0] = paint.coverage();
  // 64 m2 box top + 64 m2 open floor; the 64 m2 inside the box is not turf.
  near(paint._s3CoverageIndex.area, 128, 1, 'judge area');
  near(team0, 1, .02, 'a fully inked stage reads as fully inked');
});

test('whole-object source boxes never reach a block query', async () => {
  const { level } = await judge([
    { name: 'Fld_Floor', floor: [0, 16, 0, 8, 0] },
    { name: 'FldObj_Box', box: [2, 4, 0, 1, 2, 4] }]);
  const objects = level.blocks.filter(block => block.nativeObject !== undefined);
  assert.ok(objects.length >= 2, 'collidable objects keep their block for triangle ownership');
  const ids = level.queryBlocks(-10, -10, 30, 30, []);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.equal(level.blocks[id].nativeObject, undefined, 'object box ' + id + ' in the hash');
  assert.equal(level.blockStamp.length, level.blocks.length);
  // A triangle with no chart still names its object block.
  const wall = level.data.triangleFace.findIndex(face => face < 0);
  if (wall >= 0) assert.equal(level.blocks[level.blockForTriangle(wall)].nativeObject, level.triangleWorld.objectIds[wall]);
});

test('release derived UV indices after setup, then reproduce exact face predicates and paint judge', async () => {
 const f=await api();
 const geometry=[{name:'Fld_Floor',floor:[0,16,0,8,0]},{name:'Fld_Copy',floor:[4,12,0,8,0]},{name:'Fld_Slab',floor:[2,4,1,4,.02]}];
 const baseline=new f.NativeLevel(source(geometry)),candidate=new f.NativeLevel(source(geometry),{optimization:true});
 assert.deepEqual(candidate.turfIgnore,baseline.turfIgnore);
 assert.deepEqual(candidate.data.manifest.objects.map(o=>o.inkUnderlayMask),baseline.data.manifest.objects.map(o=>o.inkUnderlayMask));
 const input=candidate.data.triangles.slice(),mask=candidate.mask.slice();
 const queries=[];
 for(const face of baseline.faces)for(let u=-.125;u<=face.su+.125;u+=.125)for(let v=-.125;v<=face.sv+.125;v+=.25)
  queries.push([face.id,u,v,baseline.containsFaceUV(face,u,v)]);
 const released=candidate.releaseFaceUVIndex();
 assert.ok(released.faces>0&&released.bytes>0);
 assert.ok(candidate.faces.every(face=>!face._uvIndex));
 const empty=candidate.releaseFaceUVIndex();assert.equal(empty.faces,0);assert.equal(empty.bytes,0);
 for(const [id,u,v,expected] of queries)assert.equal(candidate.containsFaceUV(candidate.faces[id],u,v),expected);
 assert.deepEqual(candidate.data.triangles,input);
 assert.deepEqual(candidate.mask,mask);
 assert.deepEqual(candidate.turfIgnore,baseline.turfIgnore);
});

test('supported tiles above water still take ink and score below the airborne death threshold', async () => {
  const { f, area, paint, kept } = await judge([
    { name: 'Fld_DryTile', floor: [0, 8, 0, 8, -1.5] },
    { name: 'Fld_Submerged', floor: [8, 16, 0, 8, -1.625] },
  ]);
  assert.ok(f.PLAYER.waterY < -1.5 && -1.5 < f.PLAYER.fallDeathY);
  const dry = [...kept.keys()].find(face => face.origin.y === -1.5);
  const wet = [...kept.keys()].find(face => face.origin.y === -1.625);
  assert.ok(dry.atlas && !dry.nativeEmpty);
  assert.ok(!wet.atlas && wet.nativeEmpty);
  near(area, 64, 1e-6, 'only the tile above water counts');
  const p = new f.THREE.Vector3(4, -1.46, 4);
  const hit = f.G.physics.raycast(p, new f.THREE.Vector3(0, -1, 0), .1);
  assert.equal(hit.face, dry.id);
  for (const team of [1, 0]) {
    paint.splat(p, 1, team, { seed: .123, instant: true });
    assert.equal(paint.sample(hit.face, hit.u, hit.v), team + 1);
  }
});

test('preparing a Splashdown stamp preserves live ownership, coverage and growth on native floors and walls', async () => {
  async function exercise(prepare) {
    const { f, level, paint } = await judge([
      { name: 'Fld_Base', floor: [0, 16, 0, 8, 0] },
      { name: 'Fld_Step', box: [6, 9, 0, 2.5, 2, 6] },
    ]);
    const point = (x, y, z) => new f.THREE.Vector3(x, y, z);
    let queries = 0;
    const query = level.queryBlocksBand;
    level.queryBlocksBand = function (...args) { queries++; return query.apply(this, args); };
    paint.splat(point(4, .1, 4), 1, 0, {seed:.1});
    const areas = [];
    const snapshot = () => ({
      grid: [...paint.grid], order: [...paint._paintOwnershipOrder],
      counts: [...paint.counts], dirty: {...paint.inkDirty}, areas: [...areas],
      entries: Array.from(paint.growing, g => [g.paintOrder, g.dripDur,
        ...Array.from(g.entries, (v, i) => i % 8 ? v : v.id)]),
    });
    for (let i = 0; i < 12; i++) {
      const center = point(3+i*.5, i % 2 ? .12 : 2.62, 3);
      let seed = i/12;
      const before = snapshot();
      if (prepare) paint._prepareSlamStamp(center, seed);
      assert.deepEqual(snapshot(), before, 'no early ink, area or growth');
      // The opponent paints after preparation, before impact.
      paint.splat(point(4, .12, 3), 1, 1, {seed:.5});
      if (i === 1) center.x += .01;
      if (i === 2) seed += .02;
      if (i === 3) paint._layoutVersion++;
      if (i === 4) level.hash = level.hash.slice();
      if (i === 5) level.blocks.push({});
      const prior = queries;
      areas.push(paint.splat(center, 3.74, 0, {seed,claimMode:'no-special'}));
      assert.equal(queries - prior, prepare && (i === 0 || i > 5) ? 0 : 1, 'fallback at step '+i);
      if (i === 5) level.blocks.pop();
    }
    const instant = snapshot();
    for (const g of paint.growing) paint._advanceSplatOwnership(g, .12, .04);
    return [instant, snapshot()];
  }
  assert.deepEqual(await exercise(true), await exercise(false));
});
