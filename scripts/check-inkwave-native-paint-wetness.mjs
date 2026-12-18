#!/usr/bin/env node
// Compare actual WebGL2 paint-atlas texels. Build both variants first:
// INKWAVE_BUILD_UNMINIFIED=1 node scripts/build-inkwave.mjs inkwave-public <out>
// CHROMIUM_PATH=/path/to/chromium node scripts/check-inkwave-native-paint-wetness.mjs <baseline-site> <candidate-site> <result.json>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const roots = process.argv.slice(2, 4).map(x => path.resolve(x));
const output = process.argv[4];
assert(roots.length === 2 && output, 'expected BASELINE_SITE CANDIDATE_SITE RESULT_JSON');
const site = name => fs.readFileSync(path.join(name, 'inkwave-build.json'));
const manifests = roots.map(r => JSON.parse(site(r)));
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const document = '<!doctype html><meta charset="utf-8"><script type="importmap">{"imports":{"three":"./vendor/three/build/three.module.js","three/addons/":"./vendor/three/jsm/"}}</script>';
const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://example.test');
    const [, prefix, ...suffix] = decodeURIComponent(url.pathname).split('/');
    const dir = roots[Number(prefix)];
    if (!dir || (prefix !== '0' && prefix !== '1')) throw Error();
    if (suffix.join('/') === 'wetness.html') return res.writeHead(200, { 'content-type': 'text/html' }).end(document);
    const f = path.resolve(dir, ...suffix);
    if (!f.startsWith(dir + path.sep) || !fs.statSync(f).isFile()) throw Error();
    res.writeHead(200, { 'content-type': mime[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  headless: true,
});
async function collect(side) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/' + side + '/wetness.html');
    const report = await page.evaluate(async () => {
      const THREE = await import('three');
      const { G } = await import('./src/core/ctx.js');
      const { PaintSystem } = await import('./src/world/paint.js');
      const { FixedClock, STEP } = await import('./patches/splatoon3/runtime/clock.mjs');
      const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
      renderer.setSize(16, 16, false);
      renderer.setClearColor(0, 0);
      const gl = renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      if (!(gl instanceof WebGL2RenderingContext)) throw Error('real WebGL2 context required');
      const driver = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const size = 128;
      G.mode = 'match';
      G.game = { s3Clock: null, match: { mode: 'turf', state: 'playing', paused: false } };
      function freshAtlas() {
        const face = { block: 0, paintable: true, turf: true, wall: false, su: 12, sv: 12,
          origin: new THREE.Vector3(), u: new THREE.Vector3(1, 0, 0),
          v: new THREE.Vector3(0, 0, 1), n: new THREE.Vector3(0, 1, 0) };
        const level = { faces: [face], pointInside() { return false; } };
        const p = G.paint = new PaintSystem(renderer, level, { atlasSize: size, maxDensity: 8 });
        G.game.s3Clock = new FixedClock();
        p.useFixedPaintClock();
        if (p.rt.texture.type !== THREE.UnsignedByteType || p.rt.texture.format !== THREE.RGBAFormat ||
            p.dryMesh.material.blendEquation !== THREE.ReverseSubtractEquation || !p._iwPaintDryRegions) {
          throw Error('expected production RGBA8 dry shader and regional masking');
        }
        return { p, face };
      }
      function shot(p, face, u, v, r = 0.82, team = 0) {
        // Queue the real finished-splat quad where projectiles / growth send it,
        // but do not let random impact effects obscure the dry-vs-splat order.
        p._wetUntil = p.clock + 6.475;
        const e = r * 1.75;
        p._pushQuad(face, u-e, u+e, v-e, v+e, u, v, 0, r, team, .23, 0, 0, 0, 0, 3, 1, 0);
      }
      function tile(p, face, bytes, wx, wy) {
        const x = Math.floor(face.atlas.x + face.atlas.pad + wx * face.atlas.ppm);
        const y = Math.floor(face.atlas.y + face.atlas.pad + wy * face.atlas.ppm);
        return [...bytes.slice((y * p.size + x) * 4, (y * p.size + x) * 4 + 4)];
      }
      function save(p) {
        const bytes = new Uint8Array(p.size * p.size * 4);
        renderer.readRenderTargetPixels(p.rt, 0, 0, p.size, p.size, bytes);
        return bytes;
      }
      const cases = {};
      for (const [name, counts] of [
        ['last-tick-fresh-shot', [4]],
        ['two-dry-only-steps', [4]],
        ['paint-between-dry-steps', [4]],
        ['overlap-and-mixed-presentation-cadence', [4, 1, 2, 3, 4, 1, 1, 2, 3, 4, 2]],
        ['sparse-mask-expiry-and-clamp', Array(103).fill(4)],
        ['dense-mask-and-uncovered-edge', [4, 4, 2, 3]],
      ]) {
        const { p, face } = freshAtlas();
        const age = p._iwPaintDryRegions?.counters;
        const events = [];
        const render = renderer.render;
        renderer.render = function (scene, camera) {
          if (scene === p.scene) {
            const dry = p.dryMesh.visible ? 255 * p._dryU.uDry.value : null;
            events.push({ dry, quads: p.quads, mask: dry === null ? null : (p.dryMesh.geometry === p._iwPaintDryRegions.original ? 'full' : 'region') });
          }
          return render.call(this, scene, camera);
        };
        let frames = [], centers = [], tick = 0;
        try {
          if (name === 'dense-mask-and-uncovered-edge') {
            for (let y = .5; y < 12; y++) for (let x = .5; x < 12; x++) shot(p, face, x, y, .66);
          } else {
            shot(p, face, 3, 3);
          }
          p.flush();
          // Position the native k/255 accumulator just before a dry step.
          p._dryAcc = 1 / 30 + 1e-6;
          events.length = 0;
          for (const n of counts) {
            const advanced = G.game.s3Clock.advance(n * STEP, () => {
              const lastShot = name === 'last-tick-fresh-shot' && tick === 3;
              const midShot = name === 'paint-between-dry-steps' && tick === 2;
              const overlaps = name === 'overlap-and-mixed-presentation-cadence' && tick % 3 === 1;
              if (lastShot || midShot) shot(p, face, 8, 8, .82, 1);
              if (overlaps) shot(p, face, 3 + .2 * (tick % 5), 3, .82, tick % 2);
              p.advanceSimulation(STEP);
              tick++;
            });
            if (advanced !== n) throw Error('fixture did not execute exact number of real fixed-clock ticks');
            p.flush();
            const rgba = save(p);
            let map = '';
            for (let at = 0; at < rgba.length; at += 8192) map += String.fromCharCode(...rgba.subarray(at, at + 8192));
            frames.push(btoa(map));
            centers.push([tile(p, face, rgba, 3, 3), tile(p, face, rgba, 8, 8)]);
          }
          if (gl.getError() !== gl.NO_ERROR) throw Error('GPU readback produced WebGL error');
          if (age.dryPasses === 0) throw Error('fixture missed actual dry path');
          if (name === 'dense-mask-and-uncovered-edge' && age.fullPasses === 0) throw Error('fixture missed dense mask');
          if (name !== 'dense-mask-and-uncovered-edge' && age.sparsePasses === 0) throw Error('fixture missed sparse mask');
          if (name === 'sparse-mask-expiry-and-clamp' && (centers.at(-1)[0][1] !== 0 || p._iwPaintDryRegions.tracker.live !== 0)) throw Error('clamp/expiry case did not reach dry zero');
          cases[name] = { tick, frames, centers, events, regions: { ...age } };
        } finally {
          renderer.render = render;
          p.dispose();
        }
      }
      // Exercise all 256 starting G levels under exact production shader,
      // material and blend. Step values k=2..12 include catchup/clamp.
      const matrixPaint = freshAtlas().p;
      const rt = new THREE.WebGLRenderTarget(256, 1, {
        type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
      });
      const plane = new THREE.PlaneGeometry(2, 2), seed = new THREE.ShaderMaterial({
        vertexShader: matrixPaint.dryMesh.material.vertexShader,
        fragmentShader: 'precision highp float; void main() { gl_FragColor = vec4(0.3, floor(gl_FragCoord.x) / 255.0, 0.1, 1.0); }',
        depthTest: false, depthWrite: false, toneMapped: false,
      });
      const seedScene = new THREE.Scene();
      const seedMesh = new THREE.Mesh(plane, seed);
      seedMesh.frustumCulled = false;
      seedScene.add(seedMesh);
      const dryScene = new THREE.Scene();
      const dryMesh = new THREE.Mesh(plane, matrixPaint.dryMesh.material);
      dryMesh.frustumCulled = false;
      dryScene.add(dryMesh);
      function probe(steps) {
        renderer.setRenderTarget(rt);
        renderer.render(seedScene, matrixPaint.cam);
        renderer.autoClear = false;
        for (const k of steps) {
          matrixPaint._dryU.uDry.value = k / 255;
          renderer.render(dryScene, matrixPaint.cam);
        }
        renderer.autoClear = true;
        const bytes = new Uint8Array(256 * 4);
        renderer.readRenderTargetPixels(rt, 0, 0, 256, 1, bytes);
        return bytes;
      }
      const initial = probe([]);
      for (let g = 0; g < 256; g++) if (initial[g * 4 + 1] !== g) throw Error('GPU sweep did not seed the complete UNORM8 Green domain');
      let mismatches = 0, wrongReference = 0;
      for (let a = 2; a <= 12; a++) for (let b = 2; b <= 12; b++) {
        const sequential = probe([a, b]), summed = probe([a + b]);
        for (let i = 0; i < sequential.length; i++) {
          const expected = i % 4 === 1 ? Math.max(0, (i >> 2) - a - b) : initial[i];
          if (sequential[i] !== expected) wrongReference++;
          if (sequential[i] !== summed[i]) mismatches++;
        }
      }
      // A nearest-rounding negative control: fractional, nonproduction
      // uDry magnitudes are NOT in general associative on this same target.
      const fractionsA = probe([.4, .4]), fractionsB = probe([.8]);
      let fractionalGreenMismatches = 0;
      for (let i = 1; i < fractionsA.length; i += 4) if (fractionsA[i] !== fractionsB[i]) fractionalGreenMismatches++;
      renderer.setRenderTarget(null);
      if (gl.getError() !== gl.NO_ERROR) throw Error('GPU matrix produced WebGL error');
      rt.dispose(); plane.dispose(); seed.dispose(); matrixPaint.dispose(); renderer.dispose();
      return { driver, cases, matrix: { texels: 256 * 121, mismatches, wrongReference, fractionalGreenMismatches,
        fractionalExample: { green127: [fractionsA[127 * 4 + 1], fractionsB[127 * 4 + 1]] } } };
    });
    assert.deepEqual(errors, []);
    return report;
  } finally { await page.close(); }
}

try {
  const [base, candidate] = await Promise.all([collect(0), collect(1)]);
  const cases = {};
  for (const [name, a] of Object.entries(base.cases)) {
    const b = candidate.cases[name];
    assert.equal(a.frames.length, b.frames.length);
    let changed = 0, changedGreen = 0, maxGreen = 0, firstDifference = null;
    const hashes = [];
    for (let frame = 0; frame < a.frames.length; frame++) {
      const A = Buffer.from(a.frames[frame], 'base64'), B = Buffer.from(b.frames[frame], 'base64');
      const hash = data => createHash('sha256').update(data).digest('hex');
      hashes.push([hash(A), hash(B)]);
      for (let k = 0; k < A.length; k += 4) {
        if (!(A[k] === B[k] && A[k+1] === B[k+1] && A[k+2] === B[k+2] && A[k+3] === B[k+3])) {
          changed++;
          const d = Math.abs(A[k+1] - B[k+1]);
          if (d) changedGreen++;
          maxGreen = Math.max(maxGreen,d);
          firstDifference ??= { frame, pixel: k/4, reference: [...A.subarray(k,k+4)], candidate: [...B.subarray(k,k+4)] };
        }
      }
    }
    cases[name] = { ticks: a.tick, frames: hashes.length, texels: hashes.length * 128 * 128, changed, changedGreen, maxGreen, firstDifference,
      referenceFirst: a.centers[0], candidateFirst: b.centers[0], referenceLast: a.centers.at(-1), candidateLast: b.centers.at(-1),
      referenceRegions: a.regions, candidateRegions: b.regions,
      referenceFirstDraws: a.events.slice(0, 6), candidateFirstDraws: b.events.slice(0, 6), hashes };
  }
  const result = { driver: base.driver, candidateDriver: candidate.driver, build: manifests.map(m => m.build?.revision ?? null),
    referenceMatrix: base.matrix, candidateMatrix: candidate.matrix, cases };
  fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
  for (const view of [base,candidate]) {
    assert.equal(view.matrix.wrongReference, 0, 'integer k/255 native dry does not match exact sequential arithmetic');
    assert.equal(view.matrix.mismatches, 0, 'integer k/255 dry-only arithmetic matrix differs in this backend');
    assert(view.matrix.fractionalGreenMismatches > 0, 'nonproduction fractional negative control failed to differ');
  }
  assert.equal(cases['last-tick-fresh-shot'].referenceFirst[1][1], 255, 'scene did not actually paint the late-splat core');
  const differing = Object.entries(cases).filter(([,c])=>c.changed > 0).map(([name,c])=>[name,c.changed,c.changedGreen,c.maxGreen]);
  assert.deepEqual(differing, [], 'candidate must preserve all atlas texels at every tested frame');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
