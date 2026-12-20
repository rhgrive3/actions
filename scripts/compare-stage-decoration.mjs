// Compare actual built stage modules in isolation. No live match, HUD or FPS sampling.
// node scripts/compare-stage-decoration.mjs <baseline-site> <candidate-site> <output>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const [before, after, output] = process.argv.slice(2);
assert(before && after && output, 'Supply two built sites and an output directory');
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

async function measure(root, label) {
  const page = await browser.newPage();
  const site = path.resolve(root);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/jsm/"}}</script>' });
    const file = path.resolve(site, '.' + pathname);
    if (!file.startsWith(site + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.goto('http://localhost/');
  const results = [];
  for (const id of ['halyard', 'cargo', 'tidewater', 'kelpline']) {
    for (const quality of ['low', 'medium', 'high']) {
      const { frames, ...row } = await page.evaluate(async ({ id, quality }) => {
        const T = await import('three');
        const { G } = await import('/src/core/ctx.js');
        G.settings = { quality };
        const { PropKit } = await import('/src/world/props.js');
        const { dressingFor } = await import('/src/world/dressing.js');
        const { createMap3Art, map3ArtColliders } = await import('/src/world/stages/map3-art.js');
        const { Level } = await import('/src/world/level.js');
        const { MAP_LAYOUTS } = await import('/src/world/maps.js');
        const scene = new T.Scene(), kit = new PropKit(scene, { quality });
        const cols = dressingFor(id).flatMap(p => kit.add(p.type, p).colliders);
        cols.push(...map3ArtColliders(MAP_LAYOUTS[id]));
        kit.build();
        const level = new Level(MAP_LAYOUTS[id], cols);
        const art = createMap3Art(scene, level, { quality });
        const bytes = new TextEncoder().encode(JSON.stringify([cols, level.faces, art?.group.userData.map3Art.records]));
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
          b => b.toString(16).padStart(2, '0')).join('');
        const { triangles, meshes, draws } = art?.stats || kit.stats();
        const frames = [];
        if (quality === 'high') {
          const renderer = new T.WebGLRenderer({ antialias: true });
          renderer.setSize(960, 540);
          renderer.setClearColor(0xadcfe0);
          const sun = new T.DirectionalLight(0xfff5df, 2);
          sun.position.set(12, 22, -5);
          const terrain = new T.Mesh(level.buildGeometry(1024), new T.MeshStandardMaterial({ color: 0xbbbfbc }));
          scene.add(terrain, sun, new T.HemisphereLight(0xf2f6ff, 0x998877, 1.8));
          const camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 350);
          await document.fonts.ready;
          for (const [x, y, z, tx, ty, tz] of [
            [0, 62, -15, 0, 0, 0], [0, 5, -30, 0, 1, 0], [8, 14, -25, 0, 2, 0],
            [12, 3, -15, 18, 2, -19], [-6, 2, -15, -14, 0, -18],
          ]) {
            camera.position.set(x, y, z);
            camera.lookAt(tx, ty, tz);
            renderer.render(scene, camera);
            if (!renderer.info.render.triangles || renderer.getContext().isContextLost()) throw Error('Invalid frame');
            frames.push(renderer.domElement.toDataURL().split(',')[1]);
          }
          terrain.geometry.dispose();
          terrain.material.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
        }
        kit.dispose();
        art?.dispose();
        return { id, quality, triangles, meshes: draws ?? meshes, colliders: cols.length, hash, frames };
      }, { id, quality });
      frames.forEach((data, i) => fs.writeFileSync(path.join(output, id + '-' + label + '-' + i + '.png'), Buffer.from(data, 'base64')));
      results.push(row);
      console.log(label, row.id, row.quality, row.triangles, row.meshes);
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
  return results;
}

try {
  const baseline = await measure(before, 'before');
  const candidate = await measure(after, 'after');
  const findings = [];
  const validCount = n => Number.isSafeInteger(n) && n > 0;
  for (const [i, { id, quality, triangles }] of candidate.entries()) {
    const prior = baseline[i]?.triangles;
    if (validCount(prior) && validCount(triangles) && triangles >= prior) {
      findings.push({ id, quality, baselineTriangles: prior, candidateTriangles: triangles,
        delta: triangles - prior, status: triangles === prior ? 'unchanged' : 'increased' });
    }
  }
  fs.writeFileSync(path.join(output, 'comparison.json'), JSON.stringify({ baseline, candidate, findings }, null, 2));
  for (const { id, quality, status, baselineTriangles, candidateTriangles } of findings) {
    console.warn(`Triangle count ${status}: ${id} ${quality} (${baselineTriangles} → ${candidateTriangles})`);
  }
  assert.equal(candidate.length, baseline.length, 'Comparison row count');
  for (const [i, { triangles, ...rest }] of candidate.entries()) {
    const { triangles: prior, ...expected } = baseline[i];
    assert.deepEqual(rest, expected);
    assert(validCount(prior) && validCount(triangles), `Invalid triangle count: ${rest.id} ${rest.quality}`);
  }
  if (findings.some(row => row.status === 'increased')) process.exitCode = 1;
} finally {
  await browser.close();
}
