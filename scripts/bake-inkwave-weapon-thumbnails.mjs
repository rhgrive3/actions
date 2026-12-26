#!/usr/bin/env node
// Generate the small weapon-list PNGs from the same studio as the large live art.
// Normal builds copy these assets and don't need a browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createResponsiveAssetServer } from './lib/inkwave-responsive-server.mjs';
import { STOCK_PHOTO_MODULE, stockPhotoStudio } from './lib/inkwave-stock-weapon-photo.mjs';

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
const studioOnly = process.argv.includes('--studio-only');
const deep = process.argv.includes('--lossless-recipes');
assert(!deep || (sample.length && scale === 1), 'Lossless recipe repacking requires a targeted --sample at native scale');
const defaultRecipeFile = path.join(root,'scripts/lib/inkwave-stock-weapon-photo-recipes.json');
const recipeFile = option('--photo-recipes', fs.existsSync(defaultRecipeFile) ? defaultRecipeFile : null);
const recipes = recipeFile ? JSON.parse(fs.readFileSync(recipeFile,'utf8')) : {};
assert(!deep || sample.every(id => Object.hasOwn(recipes,id)), 'Only named photo recipes may be losslessly repacked');
let html = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
if (studioOnly) {
  const base = html.match(/<base [^>]*>/)?.[0];
  const imports = html.match(/<script type="importmap">[\s\S]*?<\/script>/)?.[0];
  assert(base && imports, 'Built game base/importmap are required for studio-only mode');
  html = '<!doctype html><meta charset="utf-8">' + base + imports + '<div id="app"></div>';
}
const server = createResponsiveAssetServer({ source, html });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
let browser;
try {
  const args = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  browser = await chromium.launch({ headless: true, args, executablePath: option('--browser', undefined) });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const studio = stockPhotoStudio(fs.readFileSync(path.join(root, 'patches/local-quality/menu-weapon-art.mjs'), 'utf8'), recipes);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || /\.(?:mp3|wav|ogg|opus|m4a|flac)$/i.test(url.pathname)) return route.abort();
    if (url.pathname.endsWith('/patches/local-quality/' + STOCK_PHOTO_MODULE)) {
      return route.fulfill({ contentType: 'text/javascript', body: studio });
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    // A fresh profile with a pinned render quality and no user kit preferences.
    localStorage.setItem('inkwave.settings', JSON.stringify({ quality: 'high', fovMode: 'h' }));
  });
  await page.goto(origin + '/__menus?netmock=1&mockauto=0&news=0', { waitUntil: 'domcontentloaded' });
  if (!studioOnly) {
    await page.waitForFunction(() => !!window.__G?.renderer && !!window.__G?.env?.envMap && !!window.__inkwave ||
      document.getElementById('boot-error')?.style.display === 'block', null, { timeout: 180000 });
    const error = await page.evaluate(() => {
      const el = document.getElementById('boot-error');
      return el?.style.display === 'block' ? el.textContent : '';
    });
    assert(!error, 'Game boot failed: ' + error);
  }
  const { ids, aliases, expectedPairs } = await page.evaluate(async ({ module, studioOnly }) => {
    const { WEAPONS, DEFAULT_SETTINGS } = await import(new URL('src/config.js', document.baseURI));
    const { MAIN_WEAPON_CATALOG } = await import(new URL('patches/splatoon3/runtime/main-weapon-catalog-data.mjs', document.baseURI));
    const { ALTERNATE_WEAPON_KITS } = await import(new URL('patches/splatoon3/runtime/alternate-weapon-kits-data.mjs', document.baseURI));
    const bases = new Set(MAIN_WEAPON_CATALOG.records.filter(k => k.modelKind === 'dualies').map(k => k.id));
    const expectedPairs = [...bases, ...ALTERNATE_WEAPON_KITS.filter(k => bases.has(k.baseId)).map(k => k.id)];
    let tiles = Object.keys(WEAPONS);
    if (studioOnly) {
      // Same composed day environment, material and WebGL renderer as title;
      // skip building a stage, audio, actors and gameplay programs for this still.
      const { G } = await import(new URL('src/core/ctx.js', document.baseURI));
      const { Renderer } = await import(new URL('src/core/renderer.js', document.baseURI));
      const { Environment } = await import(new URL('src/world/environment.js', document.baseURI));
      const { Scene } = await import('three');
      tiles = [...new Set([...tiles, ...MAIN_WEAPON_CATALOG.records.map(k => k.id),
        ...ALTERNATE_WEAPON_KITS.map(k => k.id), 'support'])];
      G.settings = { ...DEFAULT_SETTINGS, quality: 'high', fovMode: 'h' };
      G.renderer = new Renderer(document.getElementById('app'), G.settings).renderer;
      const scene = G.scene = new Scene();
      G.env = new Environment(G.renderer, scene, { theme: 'day', shadowSize: 256 });
      G.renderer.toneMappingExposure = .94;
    } else {
      window.__inkwave.debug.freeze();
    }
    const { createStockWeaponThumbnailBaker, stockWeaponThumbnailId } = await import(new URL('patches/local-quality/' + module, document.baseURI));
    globalThis.weaponThumbnailBaker = createStockWeaponThumbnailBaker();
    const ids = [...new Set(tiles.map(stockWeaponThumbnailId))].sort();
    return { ids, expectedPairs,
      aliases: Object.fromEntries(tiles.map(id => [id, stockWeaponThumbnailId(id)]).filter(([id, model]) => model !== id)) };
  }, { module: STOCK_PHOTO_MODULE, studioOnly });
  assert(ids.length >= 160, 'Expected composed game catalog, not legacy-only stock');
  assert.equal(aliases.charger_scope, 's3-charger-normalscope');
  for (const id of sample) assert(ids.includes(id), 'Unknown sample: ' + id);
  const selected = sample.length ? sample : ids;
  const captures = new Map(), pairs = {};
  for (const id of selected) {
    assert(/^[a-z0-9_-]+$/.test(id), 'Unsafe generated thumbnail key: ' + id);
    const png = await page.evaluate(async ({ id, scale }) => {
      const { blob, hands, muzzles, labels } = await weaponThumbnailBaker.png(id, scale);
      if (!blob || blob.type !== 'image/png') throw new Error('Cannot capture ' + id);
      async function rgba(source) {
        const bitmap = await createImageBitmap(source);
        const { width, height } = bitmap;
        const cv = new OffscreenCanvas(width, height);
        const ctx = cv.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        return { data: ctx.getImageData(0, 0, width, height).data, width, height };
      }
      const { data, width, height } = await rgba(blob);
      let clear = 0, solid = 0, partial = 0, edge = 0;
      for (let i = 3, pixel = 0; i < data.length; i += 4, pixel++) {
        const a = data[i];
        if (a === 0) clear++;
        else if (a === 255) solid++;
        else partial++;
        if (a && (pixel % width === 0 || pixel % width === width - 1 ||
          pixel < width || pixel >= width * (height - 1))) edge++;
      }
      let pair;
      if (hands) {
        const a = (await rgba(hands[0])).data, b = (await rgba(hands[1])).data;
        const depth = (await rgba(labels)).data;
        const bounds = ([u, v]) => ({ left: width, right: -1, top: height, bottom: -1, area: 0, visible: 0,
          muzzle: { x: Math.round(u * width), y: Math.round(v * height), area: 0, visible: 0 } });
        pair = muzzles.map(bounds);
        for (let i = 3, pixel = 0; i < data.length; i += 4, pixel++) {
          const x = pixel % width, y = Math.floor(pixel / width);
          for (const [alpha, other, layer, ownChannel, otherChannel] of [
            [a[i], b[i], pair[0], i - 3, i - 1],
            [b[i], a[i], pair[1], i - 1, i - 3],
          ]) {
            if (alpha < 128) continue;
            layer.area++;
            layer.left = Math.min(layer.left, x); layer.right = Math.max(layer.right, x);
            layer.top = Math.min(layer.top, y); layer.bottom = Math.max(layer.bottom, y);
            const visible = data[i] >= 128 && other < 128;
            if (visible) layer.visible++;
            const m = layer.muzzle;
            if ((x - m.x) ** 2 + (y - m.y) ** 2 <= (11 * scale) ** 2) {
              m.area++;
              if (data[i] >= 128 && depth[i] >= 128 && depth[ownChannel] > depth[otherChannel]) m.visible++;
            }
          }
        }
      }
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(blob);
      });
      return { base64, clear, solid, partial, edge, width, height, pair };
    }, { id, scale });
    assert.equal(png.width, 192 * scale);
    assert.equal(png.height, 128 * scale);
    assert(png.clear && png.solid && png.partial && !png.edge, 'Empty, opaque, clipped or un-antialiased art: ' + id);
    assert.equal(!!png.pair, expectedPairs.includes(id), 'Handedness differs from the stock catalog: ' + id);
    if (png.pair) {
      const [rear, front] = png.pair;
      assert(rear.right > front.right && rear.top < front.top, 'Pair is not staggered diagonally: ' + id);
      assert(Math.hypot(rear.muzzle.x - front.muzzle.x, rear.muzzle.y - front.muzzle.y) >= 13 * scale,
        'Both barrels must be separated in the frame: ' + id);
      for (const hand of png.pair) {
        assert(hand.muzzle.area >= 12 * scale ** 2 && hand.muzzle.visible >= hand.muzzle.area * .55,
          'A stock muzzle is unreadable: ' + id + ', ' + JSON.stringify(hand.muzzle));
        assert(hand.right - hand.left + 1 >= 55 * scale && hand.visible >= Math.max(800 * scale ** 2, hand.area * .70),
          'A stock hand shrank or became obscured: ' + id + ', ' + JSON.stringify(hand));
      }
      pairs[id] = png.pair;
    }
    captures.set(id, Buffer.from(png.base64, 'base64'));
    if (captures.size % 20 === 0) console.log(`Captured ${captures.size}/${selected.length}`);
  }
  await page.evaluate(() => weaponThumbnailBaker.dispose());
  assert.deepEqual(errors, [], 'Production game page errors');
  const optimized = JSON.parse(execFileSync(process.env.PYTHON ?? 'python3',
    [path.join(root, 'scripts/inkwave-weapon-thumbnail-optimize.py'), ...(deep ? ['--deep'] : [])], {
      input: JSON.stringify(Object.fromEntries([...captures].map(([id, bytes]) => [id, bytes.toString('base64')]))),
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    }));
  if (!verify) fs.mkdirSync(target, { recursive: true });
  if (!sample.length && verify) {
    assert.deepEqual(fs.readdirSync(target).filter(name => name.endsWith('.png')).sort(), selected.map(id => id + '.png').sort(), 'PNG catalog differs from composed menu');
  }
  let bytes = 0;
  const repacked = {};
  for (const [id, encoded] of Object.entries(optimized)) {
    const png = Buffer.from(encoded, 'base64');
    bytes += png.length;
    const file = path.join(target, id + '.png');
    if (verify) {
      const stored=fs.readFileSync(file);
      if (!stored.equals(png)) {
        assert(!deep && Object.hasOwn(recipes,id), 'PNG changed: ' + id);
        repacked[id]=[encoded,stored.toString('base64')];
      }
    } else fs.writeFileSync(file, png);
  }
  if (Object.keys(repacked).length) {
    const equals = JSON.parse(execFileSync(process.env.PYTHON ?? 'python3',
      [path.join(root,'scripts/inkwave-weapon-thumbnail-optimize.py'),'--equal-pixels'],
      { input:JSON.stringify(repacked),encoding:'utf8',maxBuffer:16*1024*1024 }));
    for (const id of Object.keys(repacked)) assert.equal(equals[id],true,'PNG pixels or metadata changed: '+id);
  }
  console.log(JSON.stringify({ browser: browser.version(), mode: verify ? 'verify' : 'bake', pngs: captures.size,
    repackedValidated:Object.keys(repacked).length,
    aliases, width: 192 * scale, height: 128 * scale, bytes, pairs }));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
