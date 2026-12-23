#!/usr/bin/env node
// Generate the small weapon-list PNGs from the same studio as the large live art.
// Normal builds copy these assets and don't need a browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createResponsiveAssetServer } from './lib/inkwave-responsive-server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const option = (key, fallback) => {
  const i = process.argv.indexOf(key);
  if (i === -1) return fallback;
  assert(process.argv[i + 1] && !process.argv[i + 1].startsWith('--'), 'Missing value for ' + key);
  return process.argv[i + 1];
};
const source = path.resolve(option('--site', path.join(root, '_site')));
const target = path.resolve(option('--output', path.join(root, 'patches/local-quality/assets/weapon-thumbnails')));
const verify = process.argv.includes('--verify');
const scale = Number(option('--scale', 1));
assert([1, 1.5, 2].includes(scale), 'Expected thumbnail scale 1, 1.5 or 2');
const sample = option('--sample', '').split(',').filter(Boolean);
assert(!sample.length || process.argv.includes('--output'), 'A sample must have a separate output folder');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const html = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
const server = createResponsiveAssetServer({ source, html });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
let browser;
try {
  const args = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  browser = await chromium.launch({ headless: true, args, executablePath: option('--browser', undefined) });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    // A fresh profile with a pinned render quality and no user kit preferences.
    localStorage.setItem('inkwave.settings', JSON.stringify({ quality: 'high', fovMode: 'h' }));
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/__menus?netmock=1&mockauto=0&news=0', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__G?.renderer && !!window.__G?.env?.envMap && !!window.__inkwave, null, { timeout: 180000 });
  const { ids, aliases } = await page.evaluate(async () => {
    window.__inkwave.debug.freeze();
    const { WEAPONS } = await import(new URL('src/config.js', document.baseURI));
    const { createStockWeaponThumbnailBaker, stockWeaponThumbnailId } = await import(new URL('patches/local-quality/menu-weapon-art.mjs', document.baseURI));
    globalThis.weaponThumbnailBaker = createStockWeaponThumbnailBaker();
    const tiles = Object.keys(WEAPONS);
    const ids = [...new Set(tiles.map(stockWeaponThumbnailId))].sort();
    return { ids, aliases: Object.fromEntries(tiles.map(id => [id, stockWeaponThumbnailId(id)]).filter(([id, model]) => model !== id)) };
  });
  assert(ids.length >= 160, 'Expected composed game catalog, not legacy-only stock');
  assert.equal(aliases.charger_scope, 's3-charger-normalscope');
  for (const id of sample) assert(ids.includes(id), 'Unknown sample: ' + id);
  const selected = sample.length ? sample : ids;
  const captures = new Map();
  for (const id of selected) {
    assert(/^[a-z0-9_-]+$/.test(id), 'Unsafe generated thumbnail key: ' + id);
    const png = await page.evaluate(async ({ id, scale }) => {
      const blob = await weaponThumbnailBaker.png(id, scale);
      if (!blob || blob.type !== 'image/png') throw new Error('Cannot capture ' + id);
      const bitmap = await createImageBitmap(blob);
      const cv = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = cv.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let clear = 0, solid = 0, partial = 0, edge = 0;
      for (let i = 3, pixel = 0; i < data.length; i += 4, pixel++) {
        const a = data[i];
        if (a === 0) clear++;
        else if (a === 255) solid++;
        else partial++;
        if (a && (pixel % cv.width === 0 || pixel % cv.width === cv.width - 1 ||
          pixel < cv.width || pixel >= cv.width * (cv.height - 1))) edge++;
      }
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(blob);
      });
      return { base64, clear, solid, partial, edge, width: cv.width, height: cv.height };
    }, { id, scale });
    assert.equal(png.width, 192 * scale);
    assert.equal(png.height, 128 * scale);
    assert(png.clear && png.solid && png.partial && !png.edge, 'Empty, opaque, clipped or un-antialiased art: ' + id);
    captures.set(id, Buffer.from(png.base64, 'base64'));
    if (captures.size % 20 === 0) console.log(`Captured ${captures.size}/${selected.length}`);
  }
  await page.evaluate(() => weaponThumbnailBaker.dispose());
  assert.deepEqual(errors, [], 'Production game page errors');
  const optimized = JSON.parse(execFileSync(process.env.PYTHON ?? 'python3',
    [path.join(root, 'scripts/inkwave-weapon-thumbnail-optimize.py')], {
      input: JSON.stringify(Object.fromEntries([...captures].map(([id, bytes]) => [id, bytes.toString('base64')]))),
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    }));
  if (!verify) fs.mkdirSync(target, { recursive: true });
  if (!sample.length && verify) {
    assert.deepEqual(fs.readdirSync(target).filter(name => name.endsWith('.png')).sort(), selected.map(id => id + '.png').sort(), 'PNG catalog differs from composed menu');
  }
  let bytes = 0;
  for (const [id, encoded] of Object.entries(optimized)) {
    const png = Buffer.from(encoded, 'base64');
    bytes += png.length;
    const file = path.join(target, id + '.png');
    if (verify) assert(fs.readFileSync(file).equals(png), 'PNG changed: ' + id);
    else fs.writeFileSync(file, png);
  }
  console.log(JSON.stringify({ browser: browser.version(), mode: verify ? 'verify' : 'bake', pngs: captures.size,
    aliases, width: 192 * scale, height: 128 * scale, bytes }));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
