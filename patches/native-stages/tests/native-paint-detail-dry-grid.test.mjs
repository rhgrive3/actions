import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeFixture } from './fixture.mjs';
import { convertSource } from '../runtime/source-convert.mjs';

let runtime;
async function makeHarness(search = '') {
  const f = await (runtime ||= nativeFixture({ renderOnly: true }));
  f.context.location = { search };
  const { THREE } = f;
  const rows = [
    'o Fld_Floor0', 'usemtl Concrete00',
    'v 0 0 0', 'vn 0 1 0',
    'v 0 0 8', 'vn 0 1 0',
    'v 8 0 0', 'vn 0 1 0',
    'v 8 0 8', 'vn 0 1 0',
    'f 1//1 2//2 3//3',
    'f 3//3 2//2 4//4',
  ];
  const data = convertSource(
    { id: 'drygrid', bounds: { minX: 0, maxX: 8, minZ: 0, maxZ: 8 }, spawnPads: [[1, 0, 1], [7, 0, 7]], spawnBarrier: 0 },
    rows.join('\n'),
    'newmtl Concrete00\nKd 1 1 1\n',
    {}
  );
  f.G.level = new f.NativeLevel(data);
  f.G.netm = null;
  let lastDryPx = 0, dryDraws = 0, lastQuads = 0;
  let detailRef = null;
  const state = { target: null, autoClear: true, scissorTest: false, color: new THREE.Color(), alpha: 1 };
  const renderer = {
    getContext: () => ({}),
    initRenderTarget() {},
    getRenderTarget: () => state.target,
    setRenderTarget: v => { state.target = v; },
    getClearColor: o => o.copy(state.color),
    getClearAlpha: () => state.alpha,
    setClearColor: (c, a) => { state.color.set(c); state.alpha = a; },
    getViewport: o => o.set(0, 0, 1024, 1024),
    getScissor: o => o.set(0, 0, 1024, 1024),
    setViewport() {}, setScissor() {},
    getScissorTest: () => state.scissorTest,
    setScissorTest: v => { state.scissorTest = v; },
    clear() {},
    state: { setScissorTest() {}, scissor() {} },
    render(scene) {
      if (detailRef && scene === detailRef._dryScene) {
        dryDraws++;
        const nQuads = detailRef._dryGeo.drawRange.count / 6;
        lastQuads = nQuads;
        let px = 0;
        const pos = detailRef._dryPos;
        for (let q = 0; q < nQuads; q++) {
          const b = q * 12;
          px += ((Math.abs(pos[b + 3] - pos[b]) / 2) * 1024) * ((Math.abs(pos[b + 7] - pos[b + 1]) / 2) * 1024);
        }
        lastDryPx = Math.round(px);
      }
    },
  };
  class Paint extends f.PaintSystem {
    _initGPU() {
      this.mat = new THREE.ShaderMaterial({
        vertexShader: 'void main() { gl_Position = vec4(0.0); }',
        fragmentShader: 'precision highp float;\nvoid main() { float team = 0.0; gl_FragColor = vec4(team, 1.0, 0.5, 1.0); }',
      });
      this.texture = new THREE.Texture();
      this.dryMesh = { visible: false };
      this._dryU = { uDry: { value: 0 } };
    }
    _pushQuad() {}
    _drawQuads() {}
    clear() { this.grid.fill(0); this.growing.length = 0; }
    dispose() { this.mat.dispose(); this.texture.dispose(); }
  }
  const paint = f.G.paint = new Paint(renderer, f.G.level, { atlasSize: 1024, maxDensity: 3.2768 });
  const material = f.nativeInkMaterial(paint, null, null);
  const detail = detailRef = paint.nativeDetail;
  paint.setView(new THREE.Vector3(4, 4, 4));
  const face = f.G.level.faces[0];
  const stamp = (x, z, r = 0.4, seed = 0.2) => {
    paint.splat(new THREE.Vector3(x, 0, z), r, 0, { face: face.id, kind: 'ink-contact', seed, instant: true });
  };
  return {
    paint, material, detail, stamp,
    stats: () => ({ dryDraws, lastQuads, lastDryPx }),
    cleanup() { paint.dispose(); material.dispose(); },
  };
}

test('detail dry grid tightens localized splat quad, auto-shrinks after older corner dries, and respects ?nativePerfDisable=detail-dry-grid', async () => {
  // 1. Default ON: single corner splat covers <= 1 subtile (64x64 = 4096 px vs 65536 px full slot)
  const on = await makeHarness('');
  try {
    on.stamp(1.1, 1.1, 0.3, 0.1);
    on.paint.flush(0);
    on.paint.flush(0.1);
    const s1 = on.stats();
    assert.equal(s1.dryDraws, 1);
    assert.equal(s1.lastQuads, 1);
    assert.equal(s1.lastDryPx, 64 * 64, 'single corner splat must tighten dry quad to 1 subtile (64x64)');

    // 2. Second splat at opposite corner expands AABB, then after first dries (>6.5s), AABB shrinks back to 64x64
    on.paint.clock = 5.0;
    on.stamp(6.9, 6.9, 0.3, 0.2);
    on.paint.flush(0.1);
    on.paint.flush(0.1);
    assert.equal(on.stats().lastDryPx, 256 * 256, 'opposite corners wet simultaneously expand dry quad to full slot');

    on.paint.clock = 7.5;
    on.paint.flush(0.1);
    assert.equal(on.stats().lastDryPx, 64 * 64, 'once older corner dries, dry quad must auto-shrink back to 64x64');
  } finally {
    on.cleanup();
  }

  // 3. Rollback flag ?nativePerfDisable=detail-dry-grid restores full 256x256 slot dry quad
  const off = await makeHarness('?nativePerfDisable=detail-dry-grid');
  try {
    off.stamp(1.1, 1.1, 0.3, 0.1);
    off.paint.flush(0);
    off.paint.flush(0.1);
    assert.equal(off.stats().lastDryPx, 256 * 256, '?nativePerfDisable=detail-dry-grid must restore full 256x256 dry quad');
  } finally {
    off.cleanup();
  }
});
