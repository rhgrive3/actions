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
