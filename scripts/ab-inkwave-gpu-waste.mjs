#!/usr/bin/env node
// In-page paired A/B of the GPU waste removals: one page, one seeded match,
// one frozen simulation state. Each removal can be switched off with
// ?iwGpuWasteDisable=<names>; the same frame is rendered with the removals
// off ("before") and on ("after"), alternating order, and compared for
// pixels and for synchronised render time. Nothing in the simulation advances
// between the two variants, so paint, actors and camera are identical.
//
//   node scripts/ab-inkwave-gpu-waste.mjs --site _site-cand --device ipad --quality high \
//     --stages tidewater,range --disable coveredInk --iterations 5 --out .ci-scratch/gpu-ab
//
// Timing is SwiftShader (software) time on this machine: a paired, same-state
// relative measurement, not a mobile GPU measurement.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import { resolveGpuEvidenceAsset, resumeGpuEvidence } from './lib/inkwave-gpu-evidence.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
const site = option('--site', '_site-cand');
const device = option('--device', 'ipad');
const quality = option('--quality', 'high');
const stageArg = option('--stages', 'tidewater');
const disable = option('--disable', 'coveredInk');
const iterations = Number(option('--iterations', '5'));
const renders = Number(option('--renders', '2'));
const setupFrames = Number(option('--setup-frames', '1500'));
const views = option('--views', 'spawn,mid').split(',').filter(Boolean);
const out = option('--out', '.ci-scratch/gpu-ab');
const label = option('--label', 'ab');
const png = argv.includes('--png');
// --hide a,b: in the "before" variant, also hide scene objects with these names
// (e.g. native-game-ink: the native ink overlay and its stencil mask). Used to
// bound what removing a whole draw layer could save; it changes the image.
const hide = option('--hide', '').split(',').filter(Boolean);
// --flat a,b: in the "before" variant, give objects with these names a minimal
// unlit material with the same blending, depth, polygon-offset and stencil state.
// The difference to the original isolates what their own shading costs.
const flat = option('--flat', '').split(',').filter(Boolean);
// --fs file.mjs: the module exports `targets` (object names) and `transform`
// (fragmentShader, THREE) => fragmentShader. The "after" variant compiles the
// targets' materials with the transformed fragment shader, "before" with the
// original; use with --disable none to compare one candidate shader change.
// --dump-fs: also write the resolved fragment shaders of both variants.
const fsFile = option('--fs', '');
const fsMod = fsFile ? await import(path.resolve(fsFile)) : null;
const fsSpec = fsMod ? { targets: fsMod.targets, transform: fsMod.transform.toString() } : null;
const dumpFs = argv.includes('--dump-fs');
// --ripples N: before timing a view, fill the paint ripple table with N live
// ripples around the actors (seeded, ages 0.2-1.0 s, long life so the frozen
// frame keeps them). Live matches keep up to 24; the frozen setup has none.
const ripples = Number(option('--ripples', '0'));
// --scene-list: also write the visible meshes (name, material, program key, triangles) per view.
const sceneList = argv.includes('--scene-list');
if (/^\/(tmp|var\/tmp|dev\/shm)(\/|$)/.test(path.resolve(out))) throw new Error('evidence must not live in a temporary directory');
fs.mkdirSync(out, { recursive: true });
const NATIVE = ['airport', 'barnacle', 'bluefin', 'brinewater', 'crableg', 'eeltail', 'flounder', 'hagglefish', 'hammerhead', 'humpback', 'inkblot', 'mako', 'manta', 'mincemeat', 'museum', 'robo', 'scorch', 'shipshape', 'sturgeon', 'umami', 'undertow', 'urchin', 'wahoo'];
const LEGACY = ['tidewater', 'kelpline', 'halyard', 'cargo', 'range'];
const stages = stageArg === 'all' ? [...NATIVE, ...LEGACY] : stageArg === 'native' ? NATIVE : stageArg === 'legacy' ? LEGACY : stageArg.split(',').filter(Boolean);

const profiles = {
  desktop: { viewport: { width: 960, height: 540 } },
  ipad: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
  android: { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' },
};
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };
const root = fs.realpathSync(site);
const { contentHash } = JSON.parse(fs.readFileSync(path.join(root, 'inkwave-build.json'), 'utf8'));
if (!/^[a-f0-9]{64}$/.test(contentHash || '')) throw new Error('Missing build content hash');
const file = path.join(out, `${label}-${device}-${quality}.json`);
const redo = argv.includes('--redo');
const conditions = { contentHash, device, quality, disable, iterations, renders, setupFrames, views, png, hide, flat, fs: fsSpec, ripples };
const report = resumeGpuEvidence(file, conditions, redo) ||
  { site: root, device, quality, disable, iterations, renders, setupFrames, conditions, results: {} };
const server = http.createServer((req, res) => {
  try {
    const file = resolveGpuEvidenceAsset(root, req.url);
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
function writePng(file, rgba, w, h) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, (h - 1 - y) * w * 4, (h - y) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  for (const stage of stages) {
    if (report.results[stage] && !redo) continue;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const context = await browser.newContext({ ...profiles[device], ...(fsSpec ? { bypassCSP: true } : {}) }); // --fs evaluates the transform in the page
      const page = await context.newPage(); page.setDefaultTimeout(1800000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 300)));
      page.on('console', (m) => { if (m.type() === 'error' && /WebGLProgram|GL_INVALID|VALIDATE_STATUS|shader error/i.test(m.text())) errors.push(m.text().slice(0, 300)); });
      try {
        await page.addInitScript(({ quality, device, dumpFs }) => {
          if (device !== 'desktop') Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
          if (device === 'ipad') Object.defineProperty(navigator, 'deviceMemory', { get: () => undefined });
          localStorage.setItem('inkwave.settings', JSON.stringify({ quality, shadows: true, bloom: true, minimap: true, master: 0, music: 0, sfx: 0, frameRate: 60 }));
          let seed = 24680; window.gwSeed = (step) => { seed = (24680 + Math.imul(step, 2654435761)) >>> 0; };
          Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
          // The build frees both shader objects once a program has linked, so keep the source from the link itself.
          if (!dumpFs) return;
          const P = WebGL2RenderingContext.prototype, link = P.linkProgram; window.gwFsSource = new WeakMap();
          P.linkProgram = function (program) {
            for (const x of this.getAttachedShaders(program) || []) if (this.getShaderParameter(x, this.SHADER_TYPE) === this.FRAGMENT_SHADER) window.gwFsSource.set(program, this.getShaderSource(x));
            return link.call(this, program);
          };
        }, { quality, device, dumpFs });
        await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__G?.game?.menus && __G.mode !== 'boot', null, { timeout: 900000 });
        const setup = await page.evaluate(async ({ stage, setupFrames }) => {
          const G = __G, g = G.game; g.debug.freeze(); g._skipRender = true; g.menus.wipe?.cancel?.();
          const proto = Object.getPrototypeOf(G.match || {});
          if (proto?.setup && !proto._gwSeeded) { const s = proto.setup; proto.setup = function (...a) { gwSeed(0); return s.apply(this, a); }; proto._gwSeeded = true; }
          if (stage === 'range') await g.startRange(); else await g.startMatch({ mapId: stage, mode: 'turf', difficulty: 'normal', duration: 180 });
          G.time = 0; if (g.rig) { g.rig.time = 0; g.rig.shakeSeed = 37.5; } if (G.paint) G.paint.clock = 0; g.s3Clock?.reset();
          const pads = G.level?.spawnPads || [];
          if (pads.length >= 2) { g.rig.yaw = Math.atan2(pads[1].x - pads[0].x, pads[1].z - pads[0].z); g.rig.pitch = .2; }
          const intro = G.match.turfIntroFrames ?? 253, fireAt = intro + 40, total = Math.max(setupFrames, fireAt + 220);
          for (let i = 0; i < total; i++) {
            if (i === fireAt) { g.debug.key('KeyW', true); g.debug.fire(true); }
            if (i === fireAt + 150) g.debug.key('KeyW', false);
            gwSeed(i); g._frame(1 / 60);
          }
          g.debug.freezeBots(); g._skipRender = false; g.R.setDynamicScale?.(1); window.gwStep = total;
          const gl = G.renderer.getContext();
          return { state: G.match.state, native: !!G.level?.native, q: g.R.q, drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight] };
        }, { stage, setupFrames });
        const rows = {};
        for (const view of views) {
          await page.evaluate((view) => {
            const G = __G, g = G.game;
            if (view === 'mid' && g.rig) g.rig.yaw += Math.PI / 2;
            g._skipRender = true; for (let i = 0; i < 2; i++) { gwSeed(gwStep++); g._frame(1 / 60); } g._skipRender = false;
            gwSeed(gwStep++); G.renderer.shadowMap.needsUpdate = true; g._frame(1 / 60);
          }, view);
          // Let asynchronous resources settle (no simulation steps).
          let last = -1;
          for (let i = 0; i < 30; i++) {
            const n = await page.evaluate(() => { __G.game.R.render(); return performance.getEntriesByType('resource').length; });
            if (n === last && i >= 3) break; last = n; await page.waitForTimeout(500);
          }
          const row = await page.evaluate(async ({ disable, iterations, renders, png, hide, flat, fsSpec, dumpFs, ripples, sceneList }) => {
            const THREE = flat.length || fsSpec ? await import('three') : null;
            const fsT = fsSpec ? (0, eval)('(' + fsSpec.transform + ')') : null;
            if (fsSpec) {
              const seen = new Set();
              __G.scene.traverse((o) => {
                if (!fsSpec.targets.includes(o.name)) return;
                for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
                  if (seen.has(m) || m._gwFs) continue; seen.add(m); m._gwFs = true;
                  const ob = m.onBeforeCompile, ck = m.customProgramCacheKey;
                  m.onBeforeCompile = function (sh, r) { ob?.call(this, sh, r); if (window.gwFsOn) sh.fragmentShader = fsT(sh.fragmentShader, THREE); };
                  m.customProgramCacheKey = function () { return (ck ? ck.call(this) : '') + (window.gwFsOn ? '-gwfs' : ''); };
                }
              });
              window.gwFsCount = seen.size;
            }
            const G = __G, g = G.game, r = G.renderer, gl = r.getContext();
            const base = location.pathname;
            if (ripples > 0 && G.paint?.rip && G.paint?.ripP) {
              const P = G.paint, actors = (G.actors || []).filter((a) => a.pos);
              let s = 97531; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
              P.rip.fill(0); P.ripP.fill(0);
              for (let i = 0; i < Math.min(ripples, P.rip.length / 4); i++) {
                const a = actors[i % Math.max(1, actors.length)], o = i * 4;
                P.rip[o] = (a?.pos.x ?? 0) + (rnd() - 0.5) * 8; P.rip[o + 1] = a?.pos.y ?? 0; P.rip[o + 2] = (a?.pos.z ?? 0) + (rnd() - 0.5) * 8;
                P.rip[o + 3] = (P.clock || 0) - (0.2 + 0.8 * rnd());
                P.ripP[o] = 0.006; P.ripP[o + 1] = 0.15; P.ripP[o + 2] = 1.3; P.ripP[o + 3] = 1000;
              }
            }
            const mode = (off) => {
              // dryCoat is a candidate, never on in regular play.
              const candidate = disable.split(',').includes('dryCoat') ? '?iwTestDryCoat=1' : '';
              history.replaceState(null, '', base + (off ? (disable !== 'none' ? '?iwGpuWasteDisable=' + disable : '') : candidate));
              window.gwFsOn = !!fsSpec && !off;
              G.scene.traverse((o) => { const m = o.material; for (const x of Array.isArray(m) ? m : m ? [m] : []) x.needsUpdate = true; });
              window.dispatchEvent(new Event('iw-gpu-waste-switch'));
              if (flat.length) G.scene.traverse((o) => {
                if (!flat.includes(o.name) || !o.material || Array.isArray(o.material)) return;
                if (!o._gwMaterial) {
                  const m = o.material, b = new THREE.MeshBasicMaterial({ color: 0x808080, transparent: m.transparent, opacity: 0.5, side: m.side,
                    depthWrite: m.depthWrite, depthTest: m.depthTest, polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits });
                  for (const k of ['stencilWrite', 'stencilWriteMask', 'stencilFunc', 'stencilRef', 'stencilFuncMask', 'stencilFail', 'stencilZFail', 'stencilZPass', 'blending', 'colorWrite']) b[k] = m[k];
                  b.userData = m.userData; o._gwMaterial = m; o._gwFlat = b;
                }
                o.material = off ? o._gwFlat : o._gwMaterial;
              });
              if (hide.length) G.scene.traverse((o) => { if (hide.includes(o.name)) { if (o._gwVisible === undefined) o._gwVisible = o.visible; o.visible = off ? false : o._gwVisible; } });
            };
            if (!window.gwSyncFbo) {
              const f = gl.createFramebuffer(), t = gl.createTexture(), pd = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), pr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), pu = gl.getParameter(gl.ACTIVE_TEXTURE);
              gl.activeTexture(gl.TEXTURE0); const p0 = gl.getParameter(gl.TEXTURE_BINDING_2D); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1); gl.bindTexture(gl.TEXTURE_2D, p0); gl.activeTexture(pu);
              gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pd); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pr); window.gwSyncFbo = f;
            }
            const px1 = new Uint8Array(4);
            const sync = () => { const pr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, window.gwSyncFbo); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pr); };
            const info = () => ({ calls: r.info.render.calls, triangles: r.info.render.triangles, programs: r.info.programs?.length ?? null });
            const render = () => { r.shadowMap.needsUpdate = true; g.R.render(); };
            const capture = () => {
              render(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
              const pr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
              gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, pr); return px;
            };
            const times = { before: [], after: [] }, stats = {};
            for (let k = 0; k < iterations; k++) {
              for (const off of k % 2 ? [false, true] : [true, false]) {
                mode(off); render(); sync();                         // compile / warm this variant
                for (let i = 0; i < renders; i++) { sync(); const s = performance.now(); render(); sync(); times[off ? 'before' : 'after'].push(performance.now() - s); }
                { const ar = r.info.autoReset; r.info.autoReset = false; r.info.reset(); render(); sync(); stats[off ? 'before' : 'after'] = info(); r.info.autoReset = ar; } // one whole frame, all passes
              }
            }
            const meshes = [];
            if (sceneList) {
              const progKey = (m) => { try { return (m.customProgramCacheKey?.() || '').slice(0, 60); } catch { return ''; } };
              G.scene.traverseVisible((o) => {
                if (!o.isMesh && !o.isInstancedMesh && !o.isPoints && !o.isLine) return;
                const geo = o.geometry, idx = geo?.index, pos = geo?.attributes?.position;
                const tris = Math.round(((idx ? idx.count : pos?.count || 0) / 3) * (o.isInstancedMesh ? o.count : 1));
                for (const m of Array.isArray(o.material) ? o.material : [o.material]) meshes.push({ name: o.name || o.parent?.name || '', type: m?.type, key: progKey(m), tris, transparent: !!m?.transparent, side: m?.side });
              });
            }
            const fsSources = {};
            const grabFs = (tag) => {
              if (!dumpFs) return;
              for (const p of r.info.programs || []) {
                if (fsSpec && !/native-ink|inkwave-level/.test(p.cacheKey || '')) continue;
                const source = window.gwFsSource.get(p.program);
                if (!source) throw Error('Missing fragment source: ' + p.name);
                fsSources[tag + ':' + p.name + ':' + (p.cacheKey || '').slice(-60)] = source;
              }
            };
            mode(true); render(); sync(); grabFs('before'); const A = capture();
            mode(false); render(); sync(); grabFs('after'); const B = capture();
            let differing = 0, max = 0; const hist = {};
            for (let i = 0; i < A.length; i += 4) { let m = 0; for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(A[i + c] - B[i + c])); if (m) { differing++; hist[m] = (hist[m] || 0) + 1; if (m > max) max = m; } }
            const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
            const b64 = (p) => { let t = ''; for (let i = 0; i < p.length; i += 0x8000) t += String.fromCharCode.apply(null, p.subarray(i, i + 0x8000)); return btoa(t); };
            const ripActive = []; G.scene.traverse((o) => { const u = o.material?.userData?.uniforms?.uRipActiveCount; if (u && o.visible) ripActive.push([o.name, u.value]); });
            return { ripActive: ripples > 0 ? ripActive : undefined, meshes: sceneList ? meshes : undefined, fsMaterials: window.gwFsCount ?? null, fsSources: dumpFs ? fsSources : undefined, times, median: { before: med(times.before), after: med(times.after) }, stats, pixels: { total: A.length / 4, differing, max, hist }, images: png && differing ? { w: gl.drawingBufferWidth, h: gl.drawingBufferHeight, before: b64(A), after: b64(B) } : null };
          }, { disable, iterations, renders, png, hide, flat, fsSpec, dumpFs, ripples, sceneList });
          if (row.meshes) {
            fs.writeFileSync(path.join(out, `${label}-${stage}-${view}-${device}-${quality}-meshes.json`), JSON.stringify(row.meshes, null, 1));
            delete row.meshes;
          }
          if (row.fsSources) {
            fs.writeFileSync(path.join(out, `${label}-${stage}-${view}-${device}-${quality}-fs.json`), JSON.stringify(row.fsSources, null, 1));
            delete row.fsSources;
          }
          if (row.images) {
            const { w, h } = row.images, A = Buffer.from(row.images.before, 'base64'), B = Buffer.from(row.images.after, 'base64'), D = Buffer.alloc(A.length);
            for (let k = 0; k < A.length; k += 4) { const m = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2])); D[k] = m ? 255 : A[k] >> 2; D[k + 1] = m ? Math.min(255, m * 8) : A[k + 1] >> 2; D[k + 2] = A[k + 2] >> 2; D[k + 3] = 255; }
            for (const [tag, buf] of [['before', A], ['after', B], ['diff', D]]) writePng(path.join(out, `${label}-${stage}-${view}-${device}-${quality}-${tag}.png`), buf, w, h);
            delete row.images;
          }
          rows[view] = row;
          console.log(JSON.stringify({ stage, view, before: +row.median.before.toFixed(1), after: +row.median.after.toFixed(1), change: +((row.median.after / row.median.before - 1) * 100).toFixed(1), differing: row.pixels.differing, max: row.pixels.max }));
        }
        report.results[stage] = { setup, views: rows, errors };
        if (errors.length) console.log(JSON.stringify({ stage, errors }));
        fs.writeFileSync(file, JSON.stringify(report, null, 1));
        break;
      } catch (error) {
        // A page that fails while loading (e.g. an asset fetch under load) is retried once on a fresh page.
        console.log(JSON.stringify({ stage, attempt, failed: String(error.message).slice(0, 300) }));
        if (attempt === 2) { report.results[stage] = { failed: String(error.message).slice(0, 300) }; fs.writeFileSync(file, JSON.stringify(report, null, 1)); }
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); server.close(); }
