import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';

const GEO = 'src/game/character-geo.js';
const bytes = attr => Buffer.from(attr.array.buffer, attr.array.byteOffset, attr.array.byteLength);

// Counterfactual removes only the Crest dish height; masks, topology, other
// styling, and the skinning all still run the ordinary production builders.
const flatCrest = (rel, raw) => {
  const s = adaptBuildSource(rel, raw);
  if (rel !== GEO) return s;
  const next = s.replace(/^    const relief=k\*\(0\.0065.*\+knob;$/m, '    const relief=0;');
  assert.ok(next.length < s.length, 'expected the localized rolled-Crest terminal relief');
  return next;
};

test('Crest terminal coil relief changes only the joined outer cap, across all LODs', async () => {
  const extraExports = "export {getHairStyle} from './src/game/character-geo.js';";
  const rendered = await sourceLoadedActorFixture({ extraExports, sourceOnly: true });
  const flat = await sourceLoadedActorFixture({ extraExports, transform: flatCrest, sourceOnly: true });
  for (const lod of ['hero', 'game', 'far']) {
    const style = { hair: 5, hat: 0, brows: 3 };
    const [a, b] = [rendered, flat].map(f => f.getHairStyle(style, lod).geo);
    assert.deepEqual(bytes(a.index), bytes(b.index));
    for (const name of ['skinIndex', 'skinWeight', 'uv', 'color', 'aHair', 'aTint']) {
      assert.deepEqual(bytes(a.attributes[name]), bytes(b.attributes[name]), name);
    }
    let relieved = 0;
    const ap = a.attributes.position, bp = b.attributes.position;
    for (let i = 0; i < ap.count; i++) {
      const offset = Math.hypot(ap.getX(i) - bp.getX(i), ap.getY(i) - bp.getY(i), ap.getZ(i) - bp.getZ(i));
      if (offset < 1e-6) continue;
      assert.equal(a.attributes.aHair.getX(i),-1,'terminal belongs to the Crest envelope');
      assert.ok(ap.getZ(i)>0.173 && Math.abs(ap.getX(i)-0.010)<0.070,'relief confined to the front roll');
      assert.ok(offset <= 0.0118, 'terminal depth remains shallow');
      ++relieved;
    }
    assert.ok(relieved, `${lod} resolves the recessed outer roll`);
    const hatted = { ...style, hat: 1 };
    const [h1,h2] = [rendered,flat].map(f => f.getHairStyle(hatted,lod).geo);
    assert.deepEqual(bytes(h1.attributes.position), bytes(h2.attributes.position), 'hatted Crest uses its existing model');
  }
});

const skipNapeShape = source => {
  const comment = '    // Separate the three nape hems by lifting the necks between them, while';
  const i = source.indexOf(comment);
  assert.ok(i >= 0 && source.indexOf(comment, i + comment.length) === -1, 'expected one joined nape patch');
  const last = '\n    }\n';
  const j = source.indexOf(last, i);
  assert.ok(j > i, 'rear hems have a complete closing boundary');
  assert.ok(source.slice(i,j).includes('const napeGate='), 'strip only the bounded nape field');
  return source.slice(0, i) + source.slice(j + last.length);
};
const withoutNapeShape = (rel, raw) => {
  const source = adaptBuildSource(rel, raw);
  return rel === GEO ? skipNapeShape(source) : source;
};

test('Crest rear folds change only the back of the closed cap and preserve rig and hatted profiles', async () => {
  const extraExports = "export {getHairStyle} from './src/game/character-geo.js';";
  const unrepaired = (rel, raw) => {
    const source = withoutNapeShape(rel, raw);
    if (rel !== GEO) return source;
    const relief = '      pz+=rear*(strand+slim-lobes-midSplay);';
    assert.equal(source.split(relief).length, 2, 'expected exactly one authored rear-only crease field');
    return source.replace(relief, '');
  };
  const current = await sourceLoadedActorFixture({ extraExports, sourceOnly: true, transform: withoutNapeShape });
  const without = await sourceLoadedActorFixture({ extraExports, sourceOnly: true, transform: unrepaired });
  for (const lod of ['hero', 'game', 'far']) {
    const style = { hair: 5, hat: 0, brows: 0 };
    const a = current.getHairStyle(style, lod).geo, b = without.getHairStyle(style, lod).geo;
    assert.deepEqual(bytes(a.index), bytes(b.index));
    for (const key of ['skinIndex', 'skinWeight', 'uv', 'color', 'aHair', 'aTint']) {
      assert.deepEqual(bytes(a.attributes[key]), bytes(b.attributes[key]), key);
    }
    const ap = a.attributes.position, bp = b.attributes.position;
    let grooves = 0, folds = 0;
    for (let i = 0; i < ap.count; ++i) {
      const dz = ap.getZ(i)-bp.getZ(i);
      if (Math.abs(dz) < 1e-6) continue;
      assert.equal(a.attributes.aHair.getX(i), -1);
      assert.equal(ap.getX(i), bp.getX(i));
      assert.equal(ap.getY(i), bp.getY(i));
      assert.ok(bp.getZ(i)<-0.079 && Math.abs(bp.getX(i))<0.125, 'front coil and near eyes unchanged');
      assert.ok(Math.abs(dz)<0.060, 'the field is shallow compared to the constant crown width');
      if (dz>0) ++grooves; else ++folds;
    }
    assert.ok(grooves>0 && folds>0, lod+' contains both valleys and raised folds');
    const hat = { ...style, hat: 1 };
    for (const key of ['position', 'normal']) {
      assert.deepEqual(bytes(current.getHairStyle(hat, lod).geo.attributes[key]), bytes(without.getHairStyle(hat, lod).geo.attributes[key]));
    }
  }
});

test('Crest three terminal hems stay low and rearward without moving the front or changing topology', async () => {
  const extraExports = "export {getHairStyle} from './src/game/character-geo.js';";
  const current = await sourceLoadedActorFixture({ extraExports, sourceOnly: true });
  const without = await sourceLoadedActorFixture({ extraExports, sourceOnly: true, transform: withoutNapeShape });
  for (const lod of ['hero', 'game', 'far']) {
    const style = { hair: 5, hat: 0, brows: 2 };
    const a = current.getHairStyle(style, lod).geo, b = without.getHairStyle(style, lod).geo;
    assert.deepEqual(bytes(a.index), bytes(b.index));
    for (const key of ['skinIndex', 'skinWeight', 'uv', 'color', 'aHair', 'aTint']) {
      assert.deepEqual(bytes(a.attributes[key]), bytes(b.attributes[key]), key);
    }
    const ap = a.attributes.position, bp = b.attributes.position;
    const reached = new Set();
    for (let i = 0; i < ap.count; ++i) {
      const offset = Math.hypot(ap.getX(i)-bp.getX(i), ap.getY(i)-bp.getY(i), ap.getZ(i)-bp.getZ(i));
      if (offset < 1e-6) continue;
      assert.equal(a.attributes.aHair.getX(i), -1);
      assert.ok(bp.getY(i)<1.135 && bp.getZ(i)<-0.056 && Math.abs(bp.getX(i))<0.099);
      assert.ok(offset<0.046, 'nape stays within a small shell-local range');
      reached.add(bp.getX(i)<-.030 ? -1 : bp.getX(i)>.030 ? 1 : 0);
    }
    assert.equal(reached.size, 3, lod+' resolves the middle and both lateral hems');
  }
});

test('Crest only rounds the front projection; caps, shadowed nape and far remain intact', async () => {
  const start='    // Round back the projecting lower snout, without moving the coil center';
  const stop='    const ux=(px-0.006)/0.048';
  const extraExports="export {getHairStyle, HEAD_C} from './src/game/character-geo.js';";
  const previous=(rel,raw)=>{
    const s=adaptBuildSource(rel,raw);
    if(rel!==GEO)return s;
    const a=s.indexOf(start),b=s.indexOf(stop,a);
    assert.ok(a>=0&&b>a&&s.indexOf(start,a+1)<0,'expected one measurable tip contour adjustment');
    return s.slice(0,a)+s.slice(b);
  };
  const after=await sourceLoadedActorFixture({extraExports,sourceOnly:true});
  const before=await sourceLoadedActorFixture({extraExports,sourceOnly:true,transform:previous});
  for(const lod of ['hero','game','far'])for(const hat of [0,1]){
    const name=`${lod}/hat${hat}`;
    const a=after.getHairStyle({hair:5,hat,brows:0},lod).geo,b=before.getHairStyle({hair:5,hat,brows:0},lod).geo;
    assert.deepEqual(bytes(a.index),bytes(b.index),name);
    for(const key of ['skinIndex','skinWeight','uv','color','aHair','aTint'])assert.deepEqual(bytes(a.attributes[key]),bytes(b.attributes[key]),name+' '+key);
    const ap=a.attributes.position,bp=b.attributes.position;
    if(lod==='far'||hat){
      for(const key of ['position','normal'])assert.deepEqual(bytes(a.attributes[key]),bytes(b.attributes[key]),name+' '+key);
      continue;
    }
    let maxPre=-Infinity,maxNow=-Infinity,moved=0;
    for(let i=0;i<ap.count;i++){
      if(a.attributes.aHair.getX(i)!==-1)continue;
      maxPre=Math.max(maxPre,bp.getZ(i));maxNow=Math.max(maxNow,ap.getZ(i));
      const dz=ap.getZ(i)-bp.getZ(i),dx=ap.getX(i)-bp.getX(i),dy=ap.getY(i)-bp.getY(i);
      if(Math.hypot(dx,dy,dz)<1e-6)continue;
      assert.ok(bp.getZ(i)>0.215 && bp.getY(i)>after.HEAD_C.y+0.062&&Math.abs(bp.getX(i))<0.128,name+' confines the field to the forward roll');
      assert.ok(Math.abs(dz)<0.026 && Math.abs(dx)<0.002&&Math.abs(dy)<0.002,name+' no unbounded movement or cup relocation');
      moved++;
    }
    assert.ok(moved>35 && maxPre-maxNow>0.017 && maxPre-maxNow<0.027,name+' shortens the physical foremost contour');
  }
});
