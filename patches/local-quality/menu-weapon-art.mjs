// Weapon screen art (design refresh 2026-12-21).
//
// 1. Small weapon grid tiles use pre-rendered transparent PNGs of the selected
//    appearance. The large equipped/home images still use the live ink color
//    and the original asynchronous offscreen studio.
// 2. Hero portrait: the right side of the weapon screen shows the player's own squidkid
//    holding the weapon under focus, through the existing showcase portrait queue.
import * as THREE from 'three';
import { G, on } from '../../src/core/ctx.js';
import { LANG } from '../../src/i18n.js';
import { hasLocalReferenceHeadInstaller } from '../../src/game/octoling-local-model.js';
import { getWeaponDef } from '../../src/game/character-weapons.js';
import { installWeaponSort } from './weapon-sort.mjs';
import { installClassPictures, installWeaponBoard } from './weapon-board.mjs';
import { ALTERNATE_WEAPON_KITS } from '../splatoon3/runtime/alternate-weapon-kits-data.mjs';
import { selectedWeaponAppearance } from '../splatoon3/runtime/weapon-appearance.mjs';
import { weaponBaseModelId, weaponDefaultAppearance } from '../splatoon3/runtime/weapon-models/registry.mjs';
import { getPlasticMaterial, getInkMaterial } from '../../src/game/character-mats.js';

const W = 192, H = 128;       // studio reference; the equipped-weapon card asks for twice this
const STOCK_INK = 0xff8a14;
// Retain the eight most recently used Home/Loadout pairs at most, and
// bound their actual encoded payload. Displayed/decoding images lease
// their URL independently of the idle budget.
const WARM_THUMB_LIMIT = 16, WARM_THUMB_BYTES = 4 * 1024 * 1024;
const thumbnails = new Map();
const waiting = new Map();    // key -> queued or in-flight job
const pending = [];           // jobs, next one first
let studio = null, frame = 0, inFlight = null, idleTimer = 0;

const keyOf = (id, hex, scale) => id + '|' + hex + '|' + scale;
// The weapon whose stock model looks like this one with the player's appearance choice applied.
function shownModelId(id) {
  const chosen = selectedWeaponAppearance(id);
  if (chosen === weaponDefaultAppearance(id)) return id;
  const kit = ALTERNATE_WEAPON_KITS.find((k) => k.main === chosen);
  return kit ? kit.id : chosen === weaponBaseModelId(id) ? chosen : id;
}
const figureKind = (id) => (/^(s3-)?roller(-|$)/.test(id) ? 'heroRoller' : 'hero');   // wide camera for the shoulder carry

function inkColor() {
  const c = G.teamColors && G.teamColors[0];
  return c && c.isColor ? c : new THREE.Color(STOCK_INK);
}

function buildStudio() {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a2f4a, 1.35));
  const key = new THREE.DirectionalLight(0xffffff, 2.1); key.position.set(-0.6, 1.2, 0.9); scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 1.1); rim.position.set(0.8, 0.5, -1); scene.add(rim);
  const group = new THREE.Group(); scene.add(group);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
  const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
  const rt8 = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false });
  const pres = new THREE.ShaderMaterial({
    uniforms: { tMap: { value: null }, uExposure: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tMap; uniform float uExposure; varying vec2 vUv;
      vec3 neutral(vec3 color) {
        const float S0 = 0.8 - 0.04; const float D = 0.15;
        color *= uExposure;
        float x = min(color.r, min(color.g, color.b));
        float off = x < 0.08 ? x - 6.25 * x * x : 0.04;
        color -= off;
        float peak = max(color.r, max(color.g, color.b));
        if (peak < S0) return color;
        float d = 1. - S0;
        float np = 1. - d * d / (peak + d - S0);
        color *= np / peak;
        float g = 1. - 1. / (D * (peak - np) + 1.);
        return mix(color, vec3(np), g);
      }
      vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec4 t = texture2D(tMap, vUv);
        float a = clamp(t.a, 0.0, 1.0);
        vec3 c = max(t.rgb, 0.0) / max(t.a, 1e-4);
        gl_FragColor = vec4(clamp(srgb(neutral(c)), 0.0, 1.0), a);
      }`,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  });
  const presScene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pres); quad.frustumCulled = false; presScene.add(quad);
  const presCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return { scene, group, cam, rt, rt8, pres, presScene, presCam, quad, box: new THREE.Box3(), b: new THREE.Box3(), v: new THREE.Vector3(), p: new THREE.Vector3(), m: new THREE.Matrix4(), clr: new THREE.Color() };
}

function releaseStudio(S) {
  S.rt.dispose(); S.rt8.dispose(); S.pres.dispose(); S.quad.geometry.dispose();
}

function disposeStudio() {
  if (!studio) return;
  releaseStudio(studio);
  studio = null;
}

// Everything the held weapon is built from (character.js _weaponInstance): shell and ink, plus the
// roller's separate spinning drum and the charger's coil.
function weaponPieces(d) {
  return [
    { geo: d.body }, { geo: d.ink, ink: true }, { geo: d.glow, ink: true },
    { geo: d.drum, ink: true, at: d.drumAt }, { geo: d.drumCaps, at: d.drumAt },
  ].filter((x) => x.geo);
}

// Fit the model into the W x H frame. Long weapons (chargers, rollers, brushes) may tilt up to
// the right instead of shrinking to a thin line, the way weapon icons are usually drawn.
function frameWeapon(S, d) {
  const box = S.box.makeEmpty(), pieces = weaponPieces(d);
  for (const { geo: g, at } of pieces) {
    if (!g.boundingBox) g.computeBoundingBox();
    const b = S.b.copy(g.boundingBox);
    box.union(at ? b.translate(at) : b);
  }
  if (box.isEmpty()) return false;
  const c = box.getCenter(S.v);
  // Viewed from -x, a little above and toward the muzzle: the muzzle points to the screen's right,
  // like the class glyphs it replaces.
  const cam = S.cam;
  // A roller is seen from nearer its front, so the drum shows its width and not just its end cap.
  if (d.drum) cam.position.set(c.x - 2.2, c.y + 1.3, c.z + 2);
  else cam.position.set(c.x - 3, c.y + 0.9, c.z + 0.55);
  cam.up.set(0, 1, 0);
  cam.lookAt(c);
  cam.updateMatrixWorld(true);
  const inv = S.m.copy(cam.matrixWorld).invert(), p = S.p, xy = [];
  for (const { geo: g, at } of pieces) {
    const pos = g.attributes && g.attributes.position;
    if (!pos) continue;
    const step = Math.max(1, Math.floor(pos.count / 2500));
    for (let i = 0; i < pos.count; i += step) { p.fromBufferAttribute(pos, i); if (at) p.add(at); p.applyMatrix4(inv); xy.push(p.x, p.y); }
  }
  if (!xy.length) return false;
  let best = null;
  for (const deg of [0, 14, 24, 34]) {
    const a = (deg * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < xy.length; i += 2) {
      const rx = xy[i] * cs - xy[i + 1] * sn, ry = xy[i] * sn + xy[i + 1] * cs;
      if (rx < x0) x0 = rx; if (rx > x1) x1 = rx; if (ry < y0) y0 = ry; if (ry > y1) y1 = ry;
    }
    const scale = Math.max((x1 - x0) / W, (y1 - y0) / H);
    const score = scale * (deg ? 1.15 : 1);   // tilt only when it clearly enlarges the weapon
    if (!best || score < best.score) best = { a, scale, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, score };
  }
  cam.rotateZ(-best.a);
  const hw = (best.scale * W) / 2 * 1.08 + 0.003, hh = (best.scale * H) / 2 * 1.08 + 0.003;
  cam.left = best.cx - hw; cam.right = best.cx + hw; cam.top = best.cy + hh; cam.bottom = best.cy - hh;
  cam.near = 0.01; cam.far = 8; cam.updateProjectionMatrix();
  return true;
}

function trimWeaponThumbnails(maxIdle = WARM_THUMB_LIMIT, maxBytes = WARM_THUMB_BYTES) {
  const idle = [...thumbnails].filter(([, entry]) => entry.users === 0);
  let count = idle.length, bytes = idle.reduce((sum, [, entry]) => sum + entry.bytes, 0);
  for (const [key, entry] of idle) {
    if (count <= maxIdle && bytes <= maxBytes) break;
    if (entry.url) URL.revokeObjectURL(entry.url);
    thumbnails.delete(key);
    count--; bytes -= entry.bytes;
  }
}

function deliverThumbnail(entry, cb) {
  let lease = null;
  if (entry.url) {
    entry.users++;
    lease = { url: entry.url, release() {
      if (lease === null) return;
      lease = null;
      if (--entry.users === 0) trimWeaponThumbnails();
    } };
  }
  try { cb(lease); }
  catch (error) { lease?.release(); console.error('[weapon art] callback', error); }
}

function finish(job, blob) {
  waiting.delete(job.key);
  if (!job.cbs.size && !job.keepWarm) return; // screen left while the pixels or PNG were pending
  let url = '';
  if (blob) {
    try { url = URL.createObjectURL(blob); } catch (error) { console.warn('[weapon art] URL', error); }
  }
  // A callback may release synchronously or request this key again. Keep
  // the entry leased until the entire delivery batch has had its turn.
  const entry = { url, bytes: url ? blob.size : 0, users: 1 };
  if (url) thumbnails.set(job.key, entry);
  try {
    for (const cb of job.cbs) deliverThumbnail(entry, cb);
  } finally {
    job.cbs.clear();
    entry.users--;
    trimWeaponThumbnails();
  }
}

function renderWeaponPng(S, r, id, scale, color, environment) {
  const w = W * scale, h = H * scale;
  if (S.rt.width !== w) { S.rt.setSize(w, h); S.rt8.setSize(w, h); }
  let d;
  try { d = getWeaponDef(id); } catch (e) { console.warn('[weapon art] model', id, e); return null; }
  if (!d || !frameWeapon(S, d)) return null;
  const meshes = weaponPieces(d).map(({ geo, ink, at }) => {
    const m = new THREE.Mesh(geo, ink ? getInkMaterial(color) : getPlasticMaterial());
    if (at) m.position.copy(at);
    return m;
  });
  S.group.add(...meshes);
  S.scene.environment = environment;
  const prevRT = r.getRenderTarget(), prevAuto = r.autoClear, prevAlpha = r.getClearAlpha();
  r.getClearColor(S.clr);
  let read = null;
  try {
    r.autoClear = false;
    r.setRenderTarget(S.rt);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(S.scene, S.cam);
    S.pres.uniforms.tMap.value = S.rt.texture;
    S.pres.uniforms.uExposure.value = r.toneMappingExposure;
    r.setRenderTarget(S.rt8);
    r.render(S.presScene, S.presCam);
    const buf = new Uint8Array(w * h * 4);
    read = r.readRenderTargetPixelsAsync(S.rt8, 0, 0, w, h, buf);
  } finally {
    S.pres.uniforms.tMap.value = null;
    r.setRenderTarget(prevRT);
    r.setClearColor(S.clr, prevAlpha);
    r.autoClear = prevAuto;
    S.group.remove(...meshes);
  }
  return read.then((buf) => buf && !r.getContext?.()?.isContextLost?.() ? new Promise((resolve) => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(w, h);
    const row = w * 4;
    for (let y = 0; y < h; y++) img.data.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    ctx.putImageData(img, 0, 0);
    cv.toBlob((blob) => { cv.width = cv.height = 0; resolve(blob); }, 'image/png');
  }) : null);
}

// Used only by the offline bake script, against the composed browser build.
// A private studio leaves the live equipped/home queue and cache untouched.
export function createStockWeaponThumbnailBaker() {
  const renderer = G.renderer;
  const environment = G.env?.envMap;
  if (!renderer?.readRenderTargetPixelsAsync || !environment) throw new Error('Weapon thumbnail studio needs the initialized game renderer');
  const S = buildStudio();
  const color = new THREE.Color(STOCK_INK);
  return {
    png: (id, scale = 2) => renderWeaponPng(S, renderer, id, scale, color, environment),
    dispose: () => releaseStudio(S),
  };
}

function renderOne(job) {
  const r = G.renderer;
  if (!r?.readRenderTargetPixelsAsync || r.getContext?.()?.isContextLost?.()) return null;
  if (!studio) studio = buildStudio();
  return renderWeaponPng(studio, r, job.id, job.scale, job.color, G.env?.envMap || null);
}

function schedulePump() {
  if (inFlight !== null || frame) return;
  if (pending.length) {
    clearTimeout(idleTimer); idleTimer = 0;
    frame = requestAnimationFrame(pump);
  } else if (studio && !idleTimer) {
    idleTimer = setTimeout(() => { idleTimer = 0; disposeStudio(); }, 4000);
  }
}

function pump() {
  frame = 0;
  while (pending.length && !pending[0].cbs.size && !pending[0].keepWarm) waiting.delete(pending.shift().key);
  const job = pending.shift();
  if (!job) { schedulePump(); return; }
  inFlight = job;
  const done = blob => {
    inFlight = null;
    try { finish(job, blob); } finally { schedulePump(); }
  };
  // Schedule from settlement, not once every display refresh while the
  // driver/PNG encoder is already doing the asynchronous work.
  try {
    const work = renderOne(job);
    if (work) work.then(done, e => { console.warn('[weapon art] read', e); done(null); });
    else done(null);
  } catch (e) { console.warn('[weapon art] render', e); done(null); }
}

// A hit can deliver synchronously. Cancel undelivered work with the returned
// function; the receiver owns and must release any lease it accepts.
export function requestWeaponThumb(id, cb, scale = 1) {
  id = shownModelId(id);
  const color = inkColor(), key = keyOf(id, '#' + color.getHexString(), scale);
  const hit = thumbnails.get(key);
  if (hit) {
    thumbnails.delete(key); thumbnails.set(key, hit);
    deliverThumbnail(hit, cb);
    return () => {};
  }
  let job = waiting.get(key);
  if (!job) {
    job = { key, id, scale, color: color.clone(), cbs: new Set() };
    waiting.set(key, job);
    pending.unshift(job);
  }
  // Each request owns a distinct subscription even if callbacks match.
  const deliver = lease => cb(lease);
  job.cbs.add(deliver);
  schedulePump();
  return (keepSubmitted = false, warmQueued = false) => {
    // A replacement can reuse the PNG already in flight. Never keep the
    // outgoing screen's callback alive just to populate the cache.
    if (job.cbs.delete(deliver) && (warmQueued || (keepSubmitted && inFlight === job))) job.keepWarm = true;
  };
}

// The original scoped Charger remains a separate catalog tile but has no
// standalone legacy geometry; use the existing matching scoped model here only.
export function stockWeaponThumbnailId(id) {
  const model = shownModelId(id);
  return model === 'charger_scope' ? 's3-charger-normalscope' : model;
}

// The board requests the active page even if a mobile scroll/clip hides part
// of that page. A stale, missing or corrupt image never hides the class glyph.
function refreshTileThumb(card, lazy = false) {
  const slot = card.querySelector('.iw-wcard__icon');
  const id = stockWeaponThumbnailId(card._wid);
  if (!slot || !/^[a-z0-9_-]+$/.test(id ?? '')) return;
  const url = new URL(`../../assets/wp/${id}.png`, import.meta.url).href;
  const old = slot.querySelector('.iw-wthumb');
  if (old?.src === url) return;
  old?.remove();
  slot.classList.remove('has-thumb');
  const img = new Image();
  img.className = 'iw-wthumb';
  img.alt = '';
  img.decoding = 'async';
  if (lazy) img.loading = 'lazy';
  img.onload = () => { if (img.parentNode === slot) slot.classList.add('has-thumb'); };
  // Do not replace a failed PNG with a GPU bake or let it hide the glyph.
  img.onerror = () => { if (img.parentNode === slot) slot.classList.remove('has-thumb'); };
  slot.appendChild(img);
  img.src = url;
}

/** Weapon screen mounted: tile pictures, sort order, board layout and the figure. The screen's own destroy also ends them. */
export function mountWeaponScreen(menus, cards, weapons, id) {
  const scr = menus._scr, destroy = scr.destroy;
  installClassPictures(scr.el, weapons);
  installWeaponSort(menus, scr, weapons);
  const unboard = installWeaponBoard(menus, scr, weapons, {
    makeThumb: target => trackWeaponThumbnail(scr.el, target, { scale: 2, replace: true }),
    refreshHero: id => showLoadoutHero(menus, id), showTile: refreshTileThumb,
  });
  if (!unboard) for (const card of cards || []) refreshTileThumb(card, true);
  const game = G.game, surface = game?.showcase?.r?.domElement ?? game?.R?.renderer?.domElement;
  let contextLost = game?.R?._contextLost === true;
  const loseHeroContext = () => { contextLost = true; };
  const restoreHero = () => {
    if (!contextLost) return;
    contextLost = false;
    if (G.game !== game || menus._scr !== scr || menus.current !== 'loadout') return;
    scr.el.querySelector('.iw-loadout__hero')?._heroRestore?.();
  };
  surface?.addEventListener?.('webglcontextlost', loseHeroContext);
  surface?.addEventListener?.('webglcontextrestored', restoreHero);
  scr.destroy = (...args) => {
    surface?.removeEventListener?.('webglcontextlost', loseHeroContext);
    surface?.removeEventListener?.('webglcontextrestored', restoreHero);
    unboard?.(); clearTimeout(menus._heroTimer); menus._heroCancel?.cancel?.();
    if (isTouch(menus)) {
      const host = scr.el.querySelector('.iw-loadout__hero');
      if (host) {
        host._heroRequest = (host._heroRequest || 0) + 1;
        // The portrait API returns an independent canvas copy. Keep the
        // outgoing animation intact, then explicitly free its pixel buffer.
        setTimeout(() => { for (const cv of host.querySelectorAll('canvas')) cv.width = cv.height = 0; }, 400);
      }
    }
    return destroy?.apply(scr, args);
  };
  scr._zevantEquipped = unboard?.showEquipped;
  showLoadoutHero(menus, id);
}

/** The player changed how a weapon looks: redraw its pictures and the figure. */
export function refreshWeaponArt(menus, id) {
  const base = weaponBaseModelId(id), scr = menus._scr;
  for (const c of scr?.el.querySelectorAll('.iw-wcard') || []) {
    if (c._wid && !c.hidden && !c.classList.contains('is-offpage') && weaponBaseModelId(c._wid) === base &&
        c.querySelector('.iw-wthumb')) refreshTileThumb(c);
  }
  scr?._zevantEquipped?.(true);
  showLoadoutHero(menus, id);
}

// Startup bounds its wait for this optional module. A loadout request can finish
// that same setup on demand, but it must never substitute the stock portrait.
let loadoutPack;
function ensureLoadoutPack(species) {
  if (hasLocalReferenceHeadInstaller(species)) return Promise.resolve(true);
  loadoutPack ??= import('../../local-hair/game-models.mjs').then(pack => {
    if (!hasLocalReferenceHeadInstaller(species)) pack.installGameModelPack();
  }).catch(() => {});
  return loadoutPack.then(() => hasLocalReferenceHeadInstaller(species));
}

/** Only the player's mounted reference model may appear on the weapon sheet. */
export function showLoadoutHero(menus, id) {
  const screen = menus._scr?.el?.matches?.('.iw-loadout') ? menus._scr.el : null;
  if (!screen || screen.classList.contains('is-gear-board')) return;
  const sc = G.game?.showcase;
  if (!sc?.portrait) return;
  const touch = isTouch(menus);
  let host = screen.querySelector('.iw-loadout__hero');
  if (!host) {
    host = document.createElement('div');
    host.className = 'iw-loadout__hero';
    host.setAttribute('aria-hidden', 'true');
    screen.insertBefore(host, screen.querySelector('.iw-loadout__body'));
  }
  let style;
  try { style = menus._style(); } catch {}
  const [color] = menus._accent();
  const model = shownModelId(id), kind = figureKind(id);
  const key = style ? JSON.stringify([model, kind, color, touch, Object.entries(style).sort()]) : null;
  if (key && host._heroKey === key && host.dataset.weapon === model) return;
  const generation = host._heroRequest = (host._heroRequest || 0) + 1;
  host._heroKey = key;
  host._heroRestore = null;
  if (model) host.dataset.weapon = model;
  host.classList.remove('has-hero');
  host.classList.toggle('is-wide', kind === 'heroRoller');
  for (const stale of host.querySelectorAll('canvas')) {
    stale.remove(); stale.width = stale.height = 0;
  }
  clearTimeout(menus._heroTimer);
  menus._heroCancel?.cancel?.();
  if (!model || (style?.species !== 'inkling' && style?.species !== 'octoling')) return;
  const isCurrent = () => host.isConnected && menus._scr?.el === screen && G.game?.showcase === sc
    && host._heroRequest === generation && !screen.classList.contains('is-gear-board');
  let reading = true, restoredWhileReading = false;
  const retryRestoredHero = () => {
    if (menus.current !== 'loadout' || !isCurrent() || host.querySelector('canvas')) return;
    if (reading) {
      // A restored view must not join the lost readback under the same key.
      // Let the portrait queue retire that submission before retrying a failure.
      restoredWhileReading = true;
      return;
    }
    delete host.dataset.weapon;
    showLoadoutHero(menus, id);
  };
  host._heroRestore = retryRestoredHero;
  menus._heroTimer = setTimeout(async () => {
    const supported = await ensureLoadoutPack(style.species);
    if (!isCurrent() || !supported) {
      reading = false;
      if (host._heroRequest === generation) delete host.dataset.weapon;
      return;
    }
    const failed = () => {
      reading = false;
      if (host._heroRequest === generation) delete host.dataset.weapon;
      if (restoredWhileReading) retryRestoredHero();
    };
    const receive = cv => {
      sc._releasePortraitTargets?.(false);
      if (!cv) { failed(); return; }
      queueMicrotask(() => {
        if (!isCurrent()) { cv.width = cv.height = 0; failed(); return; }
        reading = false;
        cv.className = 'iw-loadout__herocv';
        host.appendChild(cv);
        host.classList.add('has-hero');
      });
    };
    receive.profilePortraitCurrent = isCurrent;
    receive.profilePortraitAbandoned = failed;
    menus._heroCancel = sc.portrait({
      style, color, weaponOpponentColor: G.teamColors?.[1], kind, size: touch ? 640 : 1024,
      weapon: model, referenceHead: true,
    }, receive);
  }, menus._heroTimer === undefined ? 0 : 200);
}

const isTouch = (menus) => document.documentElement.classList.contains('iw-touch') || menus.el?.classList.contains('is-touch');

/**
 * Home: keep the selected figure between menu visits. The Online screen
 * owns a separate canvas. Both are released when a match starts.
 */
// Neither screen may borrow or release the other screen's current figure.
let onlineFigure = null;        // { key, canvas }
let selectedHomeFigure = null;  // { key, canvas }
const HOME_RETRIES = 3;
let homePortraitEpoch = 0;
const freeCanvas = cv => { if (cv) cv.width = cv.height = 0; };
export function releaseHomeFigure() {
  for (const kept of [selectedHomeFigure, onlineFigure]) {
    if (kept && !kept.canvas.isConnected) freeCanvas(kept.canvas);
  }
  selectedHomeFigure = onlineFigure = null;
}
on('match:state', ({ match }) => { if (match && !match.attract) releaseHomeFigure(); });   // nothing kept during a match
const homeFigureKey = req => [req.kind, req.size, req.weapon, req.color?.getHexString?.() || req.color,
  req.weaponOpponentColor?.getHexString?.() || '', JSON.stringify(Object.entries(req.style || {}).sort())].join('|');

export function showHomeHero(menus, screen, id, { cls = 'iw-main__hero', before = '.iw-main__menu', touch = true } = {}) {
  if (!touch && isTouch(menus)) return;   // no room for the figure there: do not draw it
  if (cls === 'iw-main__hero') return showSelectedHomeHero(menus, screen, id, before);
  // Keep the separately styled Online figure's existing behavior.
  setTimeout(() => {
    const sc = G.game && G.game.showcase;
    if (!screen.isConnected || !sc || !sc.portrait) return;
    const host = document.createElement('div');
    host.className = cls;
    host.setAttribute('aria-hidden', 'true');
    screen.insertBefore(host, screen.querySelector(before));
    const [a] = menus._accent();
    let style = {};
    try { style = menus._style(); } catch {}
    const model = shownModelId(id);
    const wanted = { style, color: a, weaponOpponentColor: G.teamColors?.[1], kind: figureKind(id), size: isTouch(menus) ? 640 : 1024, weapon: model };
    const key = homeFigureKey(wanted);
    const put = (cv, still) => {
      cv.className = 'iw-main__herocv' + (still ? ' is-kept' : '');
      host.replaceChildren(cv);
    };
    // Same look as last time: done. Another look: the last figure stands in until the new one is ready.
    if (onlineFigure) put(onlineFigure.canvas, true);
    if (onlineFigure?.key === key) return;
    let request = null, timer = 0, tries = 0, over = false;
    const draw = () => {
      let settled = false;
      const attempt = ++tries;
      const again = () => {
        if (over || settled || attempt !== tries) return;
        settled = true; clearTimeout(timer); request?.cancel?.();
        if (tries <= HOME_RETRIES && host.isConnected) timer = setTimeout(draw, 350 * tries);
      };
      timer = setTimeout(again, 15000);   // a queue that never answered
      request = sc.portrait(wanted, (cv) => {
        sc._releasePortraitTargets?.(false);   // do not carry the large targets into a match
        if (over || settled || attempt !== tries) return;
        if (!cv) { again(); return; }
        settled = true; clearTimeout(timer);
        const old = onlineFigure;
        onlineFigure = { key, canvas: cv };
        if (host.isConnected) put(cv, !!old);
        if (old && old.canvas !== cv && ![...(sc._pcache?.values() || [])].includes(old.canvas)) freeCanvas(old.canvas);
      });
    };
    draw();
    const scr = menus._scr, destroy = scr?.el === screen ? scr.destroy : null;
    if (scr?.el === screen) scr.destroy = (...args) => {
      over = true; clearTimeout(timer); request?.cancel?.();
      return destroy?.apply(scr, args);
    };
  }, 0);
}

// Showcase already rejects transparent selected-figure pixels. Its effective
// square target can be smaller than the requested art, without changing its identity.
const selectedHomeCanvas = (canvas, maxSize) => Number.isInteger(canvas?.width)
  && canvas.width > 0 && canvas.width <= maxSize && canvas.height === canvas.width;

// The large Home figure represents a specific profile, not any pooled
// character of the same species. Resolve the mounted pack just as the weapon
// preview does and never display another selection while it loads or fails.
function showSelectedHomeHero(menus, screen, id, before) {
  // Called by afterMount so a kept canvas is present before the first paint.
  const game = G.game, sc = game?.showcase, scr = menus._scr;
  if (screen.isConnected && scr?.el === screen && sc?.portrait) {
    const host = document.createElement('div');
    host.className = 'iw-main__hero';
    host.setAttribute('aria-hidden', 'true');
    screen.insertBefore(host, screen.querySelector(before));
    let style;
    try { style = { ...menus._style() }; } catch {}
    const [color] = menus._accent(), model = shownModelId(id);
    const unavailable = () => {
      host.dataset.portraitState = 'unavailable';
      menus.toast?.(LANG === 'ja'
        ? '選んだキャラを読み込めませんでした。ホームを開き直し、それでも出ない場合はページを再読み込みしてください。'
        : 'Could not load the selected character. Reopen Home, or reload the page if it still doesn’t appear.',
      { kind: 'error', tag: 'home-character', ms: 5600 });
    };
    if (!model || (style?.species !== 'inkling' && style?.species !== 'octoling')) { unavailable(); return; }
    const opponent = G.teamColors?.[1];
    const wanted = {
      style, color, weaponOpponentColor: opponent?.clone?.() ?? opponent, kind: figureKind(id),
      // Use the existing single-sample touch path. Cap high-density displays
      // independently of DPR so large tablets never allocate desktop targets.
      size: isTouch(menus) ? (globalThis.devicePixelRatio > 1 ? 896 : 640) : 1024,
      weapon: model, referenceHead: true,
    };
    const key = homeFigureKey(wanted);
    const put = (canvas, kept) => {
      canvas.className = 'iw-main__herocv' + (kept ? ' is-kept' : '');
      host.replaceChildren(canvas);
      host.dataset.portraitState = 'ready';
    };
    if (selectedHomeFigure?.key === key && selectedHomeCanvas(selectedHomeFigure.canvas, wanted.size)) {
      put(selectedHomeFigure.canvas, true);
      return;
    }

    const surface = sc.r?.domElement ?? game.R?.renderer?.domElement;
    let request, timer = 0, generation = 0, retries = 0, disposed = false, lost = false, ready = false, waitingForVisible = false;
    const current = () => !disposed && host.isConnected && menus._scr === scr && menus.current === 'main' && G.game === game && game.showcase === sc;
    const cancel = () => {
      ++generation; clearTimeout(timer); timer = 0; waitingForVisible = false;
      if (request) {
        request.cancel?.(); request = null;
        // A canceled readback never calls receive. The shared owner defers
        // disposal until all pending reads and other subscribers finish.
        sc._releasePortraitTargets?.(false);
      }
    };
    const contextUnavailable = () => lost || game.R?._contextLost === true;
    const draw = () => {
      if (!current() || ready) return;
      waitingForVisible = document.hidden === true;
      if (waitingForVisible) return;
      if (contextUnavailable()) { host.dataset.portraitState = 'context-lost'; return; }
      const ticket = ++generation;
      const live = () => current() && generation === ticket && !contextUnavailable();
      const again = () => {
        if (!live()) return;
        cancel();
        if (document.hidden) {
          // Keep the original wall-clock cancellation to retire old resources.
          // Do not enqueue replacement work (or spend retries) until rendering
          // can start again. A late old readback must not satisfy that request.
          ++homePortraitEpoch;
          waitingForVisible = true;
          return;
        }
        if (++retries <= HOME_RETRIES) timer = setTimeout(draw, 350 * retries);
        else unavailable();
      };
      host.dataset.portraitState = 'loading';
      timer = setTimeout(() => {
        // A timed-out readback may still be joinable. Give retries a fresh
        // queue key even if the tab stayed visible the whole time.
        if (live() && !document.hidden) ++homePortraitEpoch;
        again();
      }, 15000);
      ensureLoadoutPack(style.species).then(supported => {
        if (!live()) return;
        if (!supported) { again(); return; }
        const receive = canvas => {
          if (!live()) { freeCanvas(canvas); return; }
          if (!selectedHomeCanvas(canvas, wanted.size)) {
            freeCanvas(canvas); again(); return;
          }
          cancel();
          ready = true;
          const old = selectedHomeFigure;
          selectedHomeFigure = { key, canvas };
          put(canvas, false);
          if (old && old.canvas !== canvas) freeCanvas(old.canvas);
        };
        receive.profilePortraitCurrent = live;
        receive.profilePortraitAbandoned = again;
        const handle = sc.portrait({ ...wanted, homePortraitEpoch }, receive);
        if (live()) request = handle;
        else handle?.cancel?.();
      }).catch(again);
    };
    const onVisibilityChange = () => {
      if (waitingForVisible && !document.hidden) draw();
    };
    const onLost = () => {
      if (!current() || ready) return;
      lost = true; ++homePortraitEpoch; cancel(); host.dataset.portraitState = 'context-lost';
    };
    const onRestored = () => {
      if (!current() || ready) return;
      lost = false;
      // UA restoration may precede application-owned resources while hidden.
      if (game.R?._contextLost === true) return;
      retries = 0; cancel();
      timer = setTimeout(draw, 0);
    };
    const destroy = scr.destroy;
    scr.destroy = (...args) => {
      disposed = true; cancel();
      document.removeEventListener?.('visibilitychange', onVisibilityChange);
      surface?.removeEventListener?.('webglcontextlost', onLost);
      surface?.removeEventListener?.('webglcontextrestored', onRestored);
      surface?.removeEventListener?.('inkwave:webgl-recovery-ready', onRestored);
      return destroy?.apply(scr, args);
    };
    document.addEventListener?.('visibilitychange', onVisibilityChange);
    surface?.addEventListener?.('webglcontextlost', onLost);
    surface?.addEventListener?.('webglcontextrestored', onRestored);
    surface?.addEventListener?.('inkwave:webgl-recovery-ready', onRestored);
    draw();
  }
}

/** Home "current weapon" card: shared equipped-thumbnail owners for menu screens. */
const screenWeaponThumbnails = new WeakMap();

function createWeaponThumbSlot(element, { scale = 1, replace = false } = {}) {
  let pending, candidate, shown, generation = 0, stopped = false;
  const release = entry => {
    if (!entry) return;
    const { img, lease } = entry;
    img.onload = img.onerror = null;
    img.remove();
    // Abort a pending decode. Clearing a loaded detached image instead
    // creates a broken-image subtree retained by Chromium on every return.
    if (!img.complete || !img.naturalWidth) img.removeAttribute('src');
    lease.release();
  };
  const cancel = (keepSubmitted = false) => {
    generation++;
    pending?.(keepSubmitted, replace && stopped);
    pending = null;
    release(candidate);
    candidate = null;
  };
  const clear = () => {
    cancel();
    release(shown);
    shown = null;
    if (!replace) element.classList.remove('has-thumb');
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancel();
    // Navigation may still paint the outgoing screen. The removal hook
    // releases the displayed image rather than its early destroy hook.
  };
  return {
    set(id) {
      if (stopped) return;
      if (!id) { clear(); return; }
      cancel(replace);
      const ticket = generation;
      pending = requestWeaponThumb(id, lease => {
        if (!lease) return; // keep the previous valid image on failure
        if (stopped || ticket !== generation || shown?.lease.url === lease.url) {
          lease.release();
          return;
        }
        const img = new Image();
        const next = { img, lease };
        candidate = next;
        img.alt = '';
        if (!replace) { img.className = 'iw-wthumb'; img.decoding = 'async'; }
        img.onload = () => {
          if (candidate !== next || stopped || ticket !== generation) return;
          candidate = null;
          img.onload = img.onerror = null;
          const old = shown;
          shown = next;
          if (replace) element.replaceChildren(img);
          else { element.appendChild(img); element.classList.add('has-thumb'); }
          release(old);
        };
        img.onerror = () => {
          if (candidate !== next) return;
          candidate = null;
          release(next);
        };
        img.src = lease.url;
      }, scale);
    },
    stop,
    dispose() { stop(); clear(); },
  };
}

function trackWeaponThumbnail(screen, element, opts) {
  const slot = createWeaponThumbSlot(element, opts);
  let slots = screenWeaponThumbnails.get(screen);
  if (!slots) { slots = new Set(); screenWeaponThumbnails.set(screen, slots); }
  slots.add(slot);
  return slot;
}

export function stopScreenWeaponThumbnails(screen) {
  for (const slot of screenWeaponThumbnails.get(screen) || []) slot.stop();
}

export function detachScreenWeaponThumbnails(screen) {
  const slots = screenWeaponThumbnails.get(screen);
  if (!slots) return;
  screenWeaponThumbnails.delete(screen);
  for (const slot of slots) slot.dispose();
}

export function detachMenuWeaponThumbnails(layer) {
  for (const screen of layer?.children || []) detachScreenWeaponThumbnails(screen);
  trimWeaponThumbnails(0, 0);
}

/** Home / Online equipped-weapon card; the screen owns its lease and exit. */
export function kitWeaponThumb(icon, id, screen) {
  if (icon && screen) trackWeaponThumbnail(screen, icon).set(id);
}
