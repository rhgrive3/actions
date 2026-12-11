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
  const changes = [
    [/        const depth=0\.00025.*\n/, '        const depth=0;\n'],
    [/      const depth=0\.00035.*\n/, '      const depth=0;\n'],
  ];
  return changes.reduce((text, [pattern, replacement]) => {
    const next = text.replace(pattern, replacement);
    assert.notEqual(next, text, `expected composed crest relief ${pattern}`);
    return next;
  }, s);
};

test('Crest cup relief is shallow and localized to the cap and outer flap without adding geometry', async () => {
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
    let cap = 0, flap = 0;
    const ap = a.attributes.position, bp = b.attributes.position;
    for (let i = 0; i < ap.count; i++) {
      const offset = Math.hypot(ap.getX(i) - bp.getX(i), ap.getY(i) - bp.getY(i), ap.getZ(i) - bp.getZ(i));
      if (offset < 1e-6) continue;
      const u = a.attributes.aHair.getY(i);
      assert.ok(u >= 0, 'never stamp the back of the flap');
      assert.ok(offset <= 0.00121, 'dish height stays within the shallow relief budget');
      if (u === 0) ++cap;
      else { assert.ok(u > 0.33 && u < 0.77, 'cup support stays away from the root and tip'); ++flap; }
    }
    assert.ok(cap && flap, `${lod} resolves both kinds of shallow relief`);
    const hatted = { ...style, hat: 1 };
    const [h1,h2] = [rendered,flat].map(f => f.getHairStyle(hatted,lod).geo);
    assert.deepEqual(bytes(h1.attributes.position), bytes(h2.attributes.position), 'hatted Crest uses its existing model');
  }
});
