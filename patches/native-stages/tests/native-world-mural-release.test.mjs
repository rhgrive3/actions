import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';

const source = fs.readFileSync(new URL('../runtime/native-world.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function disposeOldWorld('), end = source.indexOf('\n}\n', start) + 2;
assert.ok(start > 0 && end > start);
const disposeOldWorld = Function('G', source.slice(start, end) + '\nreturn disposeOldWorld;')({ scene: { remove() {} } });

function fixture() {
  const image = { width: 2048, height: 1280 }, murals = new THREE.Texture(image);
  murals.needsUpdate = true;
  let released = 0, disposeCalls = 0;
  murals.addEventListener('dispose', () => released++);
  // murals.js drops a pending late-font repaint from its own dispose().
  murals.dispose = () => { disposeCalls++; };
  return { image, murals, counts: () => ({ released, disposeCalls }) };
}

test('leaving a legacy stage for a native one frees only the GPU copy of the mural atlas', () => {
  const f = fixture(), version = f.murals.version;
  disposeOldWorld({ murals: f.murals }, { levelMesh: { geometry: { dispose() {} } } });
  assert.deepEqual(f.counts(), { released: 1, disposeCalls: 0 });
  assert.equal(f.murals.image, f.image);
  assert.equal(f.murals.version, version);
  assert.ok(version > 0, 'Three uploads it again on its next use');
});

test('native to native has nothing to free, and a direct native start has no atlas', () => {
  const f = fixture();
  disposeOldWorld({ murals: f.murals }, { nativeWorld: { dispose() {} } });
  assert.deepEqual(f.counts(), { released: 0, disposeCalls: 0 });
  assert.doesNotThrow(() => disposeOldWorld({ murals: null }, { levelMesh: { geometry: { dispose() {} } } }));
});
