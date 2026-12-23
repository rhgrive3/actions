#!/usr/bin/env node
// Real built game renderer and Menus loadout entry. Software Chromium timings
// describe this harness, not a phone or a live match.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createResponsiveAssetServer } from './lib/inkwave-responsive-server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const opt = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};
const target = path.resolve(opt('--site', path.join(root, '_site')));
const evidence = path.resolve(opt('--evidence-dir', path.join(root, '.ci-scratch/stock-thumbnail-browser')));
const baseline = opt('--baseline', '');
const selected = opt('--case', '');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const configs = [
  ['desktop', { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }],
  ['phone-landscape', { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
].filter(([name]) => !selected || name === selected);
assert(configs.length, 'Unknown viewport case');
fs.mkdirSync(evidence, { recursive: true });
const args = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ headless: true, args, executablePath: opt('--browser', undefined) });

async function run(source, label, config, stock) {
  const html = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
  const server = createResponsiveAssetServer({ source, html });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const context = await browser.newContext({ ...config, serviceWorkers: 'block', reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    const errors = [], responses = [], bootThumbRequests = [];
    let opened = false;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (!opened && request.url().includes('/assets/weapon-thumbnails/')) bootThumbRequests.push(request.url());
    });
    page.on('response', response => {
      if (response.url().includes('/assets/weapon-thumbnails/')) responses.push(response);
    });
    await page.addInitScript(() => {
      localStorage.setItem('inkwave.settings', JSON.stringify({ quality: 'low', shadows: false, bloom: false, minimap: false }));
      const old = HTMLCanvasElement.prototype.toBlob;
      window.thumbJobs = [];
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        if ((this.width === 192 && this.height === 128) || (this.width === 384 && this.height === 256)) {
          window.thumbJobs.push([this.width, performance.now()]);
        }
        return Reflect.apply(old, this, args);
      };
    });
    await page.goto('http://127.0.0.1:' + server.address().port + '/__menus?netmock=1&mockauto=0&news=0', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.__inkwave?.debug, null, { timeout: 180000 });
    assert.deepEqual(bootThumbRequests, [], 'PNG must not add title startup requests');
    opened = true;
    await page.evaluate(async () => {
      const { G } = await import(new URL('src/core/ctx.js', document.baseURI));
      G.game.debug.freeze();
      G.settings.quality = 'high'; // compare to the same high quality material as the bake
      G.teamColors[0].setHex(0xff8a14);
      const menus = G.game.menus;
      menus.wipe.cancel();
      window.thumbnailObservation = { start: performance.now(), first: null, all: null, count: 0 };
      const check = () => {
        const active = document.querySelector('.iw-loadout.has-board:not(.is-leaving)');
        if (!active) return;
        const cards = [...active.querySelectorAll('.s3-wgrid .iw-wcard:not(.is-offpage):not([hidden])')].filter(card => card.getBoundingClientRect().width > 0);
        const done = cards.filter(card => card.querySelector('.iw-wcard__icon.has-thumb img')?.naturalWidth);
        const rec = window.thumbnailObservation;
        if (done.length && rec.first === null) rec.first = performance.now() - rec.start;
        if (cards.length && cards.length === done.length && rec.all === null) {
          rec.all = performance.now() - rec.start;
          rec.count = done.length;
        }
      };
      const capture = new MutationObserver(check);
      capture.observe(menus.el, { attributes: true, subtree: true, attributeFilter: ['class'], childList: true });
      menus.show('loadout', { force: true, wipe: false, light: false });
      for (let i = 0; i < 90; i++) menus.update(1 / 60);
    });
    await page.waitForFunction(() => window.thumbnailObservation.all !== null, null, { timeout: 90000 });
    const measures = await page.evaluate(() => {
      const o = window.thumbnailObservation;
      const sample = document.querySelector('.iw-loadout.has-board:not(.is-leaving) .iw-wcard:not(.is-offpage) .iw-wthumb');
      const b = sample.getBoundingClientRect();
      return { count: o.count, firstMs: o.first, pageMs: o.all, scale1PngEncodes: thumbJobs.filter(([w, t]) => w === 192 && t >= o.start).length,
        sampleTile: { width: b.width, height: b.height, dpr: devicePixelRatio } };
    });
    assert.equal(measures.count, 12);
    if (stock) {
      assert.equal(measures.scale1PngEncodes, 0, 'No size 1 GPU tile encoding');
      assert.equal(responses.length, 12, 'Fetch only first active page, not hidden cards');
      assert.equal(new Set(responses.map(r => r.url())).size, 12);
      assert(responses.every(r => r.ok() && /\/_versions\/[\da-f]{64}\//.test(r.url())), 'PNG shares immutable game revision path');
      measures.pngResponseBytes = (await Promise.all(responses.map(r => r.body()))).reduce((n, b) => n + b.length, 0);
      const oldIds = await page.evaluate(() => [...document.querySelectorAll('.iw-loadout.has-board:not(.is-leaving) .iw-wcard:not(.is-offpage):not([hidden])')].map(c => c._wid));
      await page.screenshot({ path: path.join(evidence, label + '.png') });
      // Use actual desktop click/mobile tap, not a synthetic .click().
      const flip = async dir => {
        const control = page.locator('.iw-loadout.has-board:not(.is-leaving) .iw-wboard__flip.is-' + dir);
        if (config.hasTouch) await control.tap();
        else await control.click();
      };
      await flip('next');
      await page.waitForFunction(oldIds => {
        const cards = [...document.querySelectorAll('.iw-loadout.has-board:not(.is-leaving) .iw-wcard:not(.is-offpage):not([hidden])')];
        return cards.length === 12 && cards.every(c => !oldIds.includes(c._wid) && c.querySelector('.iw-wcard__icon.has-thumb img')?.naturalWidth);
      }, oldIds, { timeout: 20000 }).catch(async error => {
        const current = await page.evaluate(() => ({
          focus: __inkwave.menus._focus?._wid ?? __inkwave.menus._focus?.dataset.id,
          dots: [...document.querySelectorAll('.iw-loadout.has-board:not(.is-leaving) .iw-wboard__dots > i')].findIndex(c => c.classList.contains('is-on')),
          cards: [...document.querySelectorAll('.iw-loadout.has-board:not(.is-leaving) .iw-wcard:not(.is-offpage):not([hidden])')]
            .map(c => [c._wid, c.querySelector('.iw-wthumb')?.naturalWidth ?? 0, c.getBoundingClientRect().width]),
        }));
        console.error(JSON.stringify({ error: String(error), label, current, oldIds }));
        throw error;
      });
      assert.equal(responses.length, 24, 'Fetch the other 12 only after page turn');
      await flip('prev');
      const selection = await page.evaluate(async () => {
        const ap = await import(new URL('patches/splatoon3/runtime/weapon-appearance.mjs', document.baseURI));
        const art = await import(new URL('patches/local-quality/menu-weapon-art.mjs', document.baseURI));
        const id = 'shooter';
        const standard = art.stockWeaponThumbnailId(id);
        const chosen = ap.weaponAppearanceOptions(id).at(-1).id;
        ap.setWeaponAppearance(id, chosen);
        const alternate = art.stockWeaponThumbnailId(id);
        ap.setWeaponAppearance(id, '');
        return { id, standard, chosen, alternate };
      });
      assert.notEqual(selection.standard, selection.alternate);
      await page.evaluate(async ({ id, chosen }) => {
        const ap = await import(new URL('patches/splatoon3/runtime/weapon-appearance.mjs', document.baseURI));
        const art = await import(new URL('patches/local-quality/menu-weapon-art.mjs', document.baseURI));
        ap.setWeaponAppearance(id, chosen);
        art.refreshWeaponArt(__inkwave.menus, id);
      }, selection);
      await page.waitForFunction(({ id, alternate }) => {
        const img = [...document.querySelectorAll('.iw-loadout.has-board:not(.is-leaving) .iw-wcard')].find(c => c._wid === id)
          ?.querySelector('.iw-wcard__icon.has-thumb img');
        return img?.naturalWidth && img.src.endsWith('/' + alternate + '.png');
      }, selection, { timeout: 20000 });
      await page.route('**/assets/weapon-thumbnails/' + selection.standard + '.png', route => route.fulfill({ status: 404, body: '' }));
      await page.evaluate(async ({ id }) => {
        const ap = await import(new URL('patches/splatoon3/runtime/weapon-appearance.mjs', document.baseURI));
        const art = await import(new URL('patches/local-quality/menu-weapon-art.mjs', document.baseURI));
        ap.setWeaponAppearance(id, '');
        art.refreshWeaponArt(__inkwave.menus, id);
      }, selection);
      await page.waitForFunction(({ id, standard }) => {
        const slot = [...document.querySelectorAll('.iw-loadout.has-board:not(.is-leaving) .iw-wcard')].find(c => c._wid === id)?.querySelector('.iw-wcard__icon');
        const img = slot?.querySelector('img');
        return img?.src.endsWith('/' + standard + '.png') && img.complete && !img.naturalWidth &&
          !slot.classList.contains('has-thumb') && getComputedStyle(slot.querySelector('svg')).visibility !== 'hidden';
      }, selection, { timeout: 20000 });
      assert.equal(await page.evaluate(() => thumbJobs.filter(([w]) => w === 192).length), 0, 'Failure must not start a GPU tile bake');
      measures.appearanceAndMissing = 'pass';
    } else {
      assert(measures.scale1PngEncodes >= 12);
      await page.screenshot({ path: path.join(evidence, label + '.png') });
    }
    assert.deepEqual(errors, []);
    return measures;
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

try {
  for (const [name, config] of configs) {
    if (baseline) console.log(JSON.stringify({ kind: 'old-dynamic', name, ...await run(path.resolve(baseline), 'old-' + name, config, false) }));
    console.log(JSON.stringify({ kind: 'new-png', name, ...await run(target, 'png-' + name, config, true) }));
  }
} finally {
  await browser.close();
}
