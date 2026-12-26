// GPU budget for native (source-mesh) stages. Source stages draw 0.25-1M
// display vertices in ~250-400 draws. GTAO's normal/depth override pass draws
// that whole scene a second time each frame, and MSAA HalfFloat targets scale
// with the screen. Together they caused WebGL context loss on ordinary GPUs.
// Only visual GPU representations change here; CPU paint, physics, nav and
// actors are untouched.

import { getPlatformLifecycle } from '../../local-quality/platform-lifecycle.mjs';
import { createFlightLog, FLIGHT_COLUMNS } from '../../local-quality/flight-log.mjs';
import { estimateGpuMemory } from '../../local-quality/gpu-memory-estimate.mjs';

const STORAGE_KEY = 'inkwave.nativeGpuSafety';
const LOSS_KEY = 'inkwave.nativeGpuLoss';
const TIER_TTL_MS = 14 * 24 * 3600 * 1000;
// iOS/iPadOS ends the WebGL context of a page that is in the background; the
// page learns of it when it runs again. That is no sign of an overloaded GPU.
const BACKGROUND_GRACE_MS = 10000;
// 2: only losses with the game on screen are counted. Older records mixed both
// kinds and cannot be told apart, so they are ignored.
const TIER_RECORD = 2;
export const NATIVE_GPU_MAX_TIER = 2;

function storage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function tierFromRecord(raw, now) {
  try {
    if (!raw) return 0;
    const value = JSON.parse(raw), tier = Math.trunc(Number(value?.tier));
    if (!Number.isFinite(tier) || tier <= 0 || value.v !== TIER_RECORD) return 0;
    if (!Number.isFinite(value.at) || now - value.at > TIER_TTL_MS) return 0;
    return Math.min(NATIVE_GPU_MAX_TIER, tier);
  } catch { return 0; }
}

/** 0 = default native budget, 1/2 = stepped down after a context loss here. */
export function nativeGpuTier(store = storage(), now = Date.now()) {
  try { return tierFromRecord(store?.getItem(STORAGE_KEY), now); } catch { return 0; }
}

function readTierEvidence(store, now) {
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEY);
    return { raw, tier: tierFromRecord(raw, now) };
  } catch { return null; }
}

function saveTierAfterLoss(store, now) {
  const before = readTierEvidence(store, now);
  const tierBefore = before?.tier ?? null;
  const requestedTier = Math.min(NATIVE_GPU_MAX_TIER, (tierBefore ?? 0) + 1);
  let tierStatus = store ? 'unconfirmed' : 'storage-unavailable';
  let after = null;
  if (store) {
    const raw = JSON.stringify({ v: TIER_RECORD, tier: requestedTier, at: now });
    try { store.setItem(STORAGE_KEY, raw); }
    catch { tierStatus = 'write-denied'; }
    after = readTierEvidence(store, now);
    if (tierStatus === 'unconfirmed' && after?.raw === raw && after.tier === requestedTier) {
      tierStatus = tierBefore === NATIVE_GPU_MAX_TIER ? 'already-max' : 'saved';
    }
  }
  return { tier: after?.tier ?? null, requestedTier, tierBefore, tierStatus };
}

export function recordNativeContextLoss(store = storage(), now = Date.now()) {
  // Preserve the requested-tier return value for callers of this helper.
  return saveTierAfterLoss(store, now).requestedTier;
}

/** Native-stage bounds applied on top of the user's effective preset. */
export function nativeRenderCaps({ mobile = false, tier = 0 } = {}) {
  const caps = { ao: false, msaa: 2 };
  if (mobile) {
    // Source meshes remain much denser than the authored lightweight arenas.
    // One physical render pixel per CSS pixel avoids 1.2^2 (iOS) / 1.35^2
    // (other touch) full-scene shading. Shadow size and water-reflection work
    // are also bounded from the first match, before a context loss is needed.
    Object.assign(caps, { pixelRatio: 1, msaa: 0, bloom: false, shadowSize: 1024,
      paintAtlas: 2048, reflectionScale: 0.1, reflectionInterval: 4, reflectionActors: false });
  } else caps.pixelRatio = 1.25;
  if (tier >= 1) Object.assign(caps, { msaa: 0, bloom: false, pixelRatio: 1, shadowSize: mobile ? 1024 : 2048, paintAtlas: 2048 });
  if (tier >= 2) Object.assign(caps, { pixelRatio: 0.75, shadowSize: 1024 });
  return Object.freeze(caps);
}

// Touch devices start one texture step lower: High loads ~520 source maps
// (~320 MB with mips) on a single stage, and iPad Safari lost the context at
// match start. Their render targets are already small, so textures dominate.
const textureTier = (tier, mobile) => tier + (mobile ? 1 : 0);

/** Texture representation for the stage: the user's choice, lowered by tier. */
export function nativeTextureQuality(settingsQuality, tier = 0, mobile = false) {
  const base = ['high', 'ultra'].includes(settingsQuality) ? 'high' : settingsQuality === 'low' ? 'low' : 'balanced';
  const order = ['low', 'balanced', 'high'], t = textureTier(tier, mobile);
  const ceiling = t >= 2 ? 'low' : t >= 1 ? 'balanced' : 'high';
  return order[Math.min(order.indexOf(base), order.indexOf(ceiling))];
}

/** Lower steps also bound individual maps; source maps are mostly <= 512px. */
export function nativeTierTextureCaps(caps, tier = 0, mobile = false) {
  const t = textureTier(tier, mobile);
  if (t < 2) return caps;
  return { ...caps, maxDimension: Math.min(caps.maxDimension, t >= 3 ? 128 : 256) };
}

// UASTC transcodes to one of these without an uncompressed RGBA32 fallback
// (KTX2Loader: ASTC, BC7, BC1/BC3 and ETC2 all cover opaque and alpha maps).
const UASTC_TARGETS = ['WEBGL_compressed_texture_astc', 'EXT_texture_compression_bptc', 'WEBGL_compressed_texture_s3tc', 'WEBGL_compressed_texture_etc'];
export function nativeCompressedTextureSupport(renderer) {
  const extensions = renderer?.extensions;
  return typeof extensions?.has === 'function' && UASTC_TARGETS.some(name => extensions.has(name));
}

/**
 * Texture quality and caps for one native load. GPU compression reduces
 * storage, not the per-fragment cost of normal/roughness/emissive maps. Keep
 * ordinary touch High on the albedo/opacity profile; explicit Ultra can opt
 * back into compressed detail maps. A compressed touch load always retains
 * the PNG fallback budget and its idle-decoder retirement lifecycle.
 */
export function nativeTextureProfile({ settingsQuality, tier = 0, touch = false, ios = false, compressed = false, stageCaps }) {
  const relief = touch && compressed;
  const textureTouch = touch && !(relief && settingsQuality === 'ultra');
  const quality = nativeTextureQuality(settingsQuality, tier, textureTouch);
  const extra = { ios: !!ios };
  const caps = nativeTierTextureCaps(stageCaps(quality, extra), tier, textureTouch);
  if (!relief) return { quality, caps, textureTouch: touch };
  const fallbackQuality = nativeTextureQuality(settingsQuality, tier, true);
  const fallback = { quality: fallbackQuality, ...nativeTierTextureCaps(stageCaps(fallbackQuality, extra), tier, true) };
  return { quality, caps: { ...caps, fallback }, textureTouch: false };
}

// Renderer.q is read on frame paths. Native caps are immutable, so build their
// canonical key once instead of allocating/sorting an array on every read.
// Ad-hoc mutable caps retain their existing value-based behaviour.
const frozenCapKeys = new WeakMap();
const capKey = caps => {
  let key = frozenCapKeys.get(caps);
  if (key !== undefined) return key;
  key = Object.keys(caps).sort().map(k => k + '=' + caps[k]).join(',');
  if (Object.isFrozen(caps)) frozenCapKeys.set(caps, key);
  return key;
};
const capped = new WeakMap();

/** Same object for the same input: Renderer compares quality by identity. */
export function capQuality(q, caps) {
  if (!q || !caps) return q;
  const key = capKey(caps);
  let byCaps = capped.get(q);
  if (!byCaps) capped.set(q, byCaps = new Map());
  let out = byCaps.get(key);
  if (!out) {
    out = { ...q };
    for (const [name, limit] of Object.entries(caps)) {
      if (!(name in out)) continue;
      // A reflection interval is a minimum frame gap; sizes/density are maxima.
      out[name] = typeof limit === 'boolean' ? out[name] && limit :
        name === 'reflectionInterval' ? Math.max(out[name], limit) : Math.min(out[name], limit);
    }
    byCaps.set(key, out = Object.freeze(out));
  }
  return out;
}

/**
 * Cap the Renderer's quality while a native stage is published. Renderer
 * assigns `this.q = effectiveQuality(...)` on settings changes; an instance
 * accessor keeps that assignment raw and every read capped, so later setting
 * changes inside the stage stay bounded without a second composer rebuild.
 */
export function setNativeRenderBudget(R, caps) {
  if (!R) return false;
  let state = R.__nativeGpuBudget;
  if (!state) {
    if (!caps) return false;
    state = R.__nativeGpuBudget = { raw: R.q, caps: null };
    Object.defineProperty(R, 'q', {
      configurable: true, enumerable: true,
      get() { return capQuality(state.raw, state.caps); },
      set(value) { state.raw = value; },
    });
  }
  const before = R.q;
  state.caps = caps || null;
  const after = R.q;
  const changed = before !== after && Object.keys(after).some(k => before[k] !== after[k]);
  if (changed && R.scene && typeof R._buildComposer === 'function') {
    R.dynScale = 1;
    R._buildComposer();
    if (before.ao !== after.ao || before.msaa !== after.msaa) {
      // ao (GTAOPass) and msaa (composer RT samples) do not alter scene material shader defines.
      // Skip Three.js Materials (isMaterial) to avoid full-scene shader recompilation;
      // retain property assignment only for minimal non-Material test stubs.
      R.scene.traverse?.(o => {
        if (!o.material) return;
        for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
          if (m && !m.isMaterial) m.needsUpdate = true;
        }
      });
    }
  }
  return changed;
}

const NOTE_CLASS = 'iw-native-gpu-note';

/** The last loss on this device, for the on-screen note and the debug export. */
export function lastNativeContextLoss(store = storage()) {
  try { return JSON.parse(store?.getItem(LOSS_KEY) || 'null'); } catch { return null; }
}

/**
 * One listener per canvas: step the budget down for the next native load.
 * `shownAt` is when the page last came back from the background (null: never).
 * The page owner tracks it from startup, long before the first native stage.
 */
export function watchNativeContextLoss(canvas, isNative, { env = globalThis, describe = () => null, world = null, shownAt = () => getPlatformLifecycle().shownAt, now = () => Date.now() } = {}) {
  if (!canvas || canvas.__nativeGpuWatch) return;
  canvas.__nativeGpuWatch = true;
  // Kept from the first stage on, so the record shows what led up to a loss.
  const flight = world ? createFlightLog({ world, env }).start() : null, game = world?.()?.game;
  if (game && flight) game.flightLog = flight;
  canvas.addEventListener('webglcontextlost', () => {
    if (!isNative()) return;
    const doc = env.document, at = now(), shown = shownAt(), back = Number.isFinite(shown) ? at - shown : null;
    const background = !!doc?.hidden || (back !== null && back < BACKGROUND_GRACE_MS);
    const store = storage();
    const existing = background ? readTierEvidence(store, at)?.tier ?? null : null;
    const safety = background ? { tier: existing, tierBefore: existing, requestedTier: null, tierStatus: 'skipped-background' }
      : saveTierAfterLoss(store, at);
    let detail = null;
    try { detail = describe(); } catch { /* the renderer is already gone */ }
    let before = null;
    if (flight) {
      flight.sample(); before = { columns: FLIGHT_COLUMNS, log: flight.rows() };
      try { const G = world(); before.memory = estimateGpuMemory(G, G.game?.R); } catch { /* the stage is half built */ }
    }
    const loss = { at, background, hidden: !!doc?.hidden, sinceShownS: back === null ? null : Math.round(back / 1000), pageAgeS: Math.round((env.performance?.now?.() ?? 0) / 1000), ...detail, ...before, ...safety };
    try { store?.setItem(LOSS_KEY, JSON.stringify(loss)); } catch { /* private mode */ }
    // Renderer's own listener (registered first) has already built the
    // reload dialog. Explain what the reload changes, if anything.
    const overlay = doc?.querySelector?.('.iw-webgl-recovery');
    if (!overlay || overlay.querySelector('.' + NOTE_CLASS)) return;
    const line = (text, opacity) => {
      const note = doc.createElement('p');
      note.className = NOTE_CLASS;
      note.style.cssText = 'margin:0;font-weight:400;font-size:14px;opacity:' + opacity;
      note.textContent = text;
      overlay.insertBefore(note, overlay.querySelector('button'));
    };
    const { tier, tierStatus } = safety;
    const stage = tier === null ? '' : `（段階 ${tier}/${NATIVE_GPU_MAX_TIER}）`;
    const note = background ? '別の画面に切り替えている間に、端末がゲームの描画を終了したようです。画質は下げません。'
      : tierStatus === 'already-max' ? `描画負荷を抑える設定は、すでに最も軽い安全段階です${stage}。`
      : tierStatus === 'saved' ? `次回の読み込み用に、描画負荷を抑える設定を保存しました${stage}。`
      : '描画負荷を下げる設定の保存を確認できませんでした。次回の自動引き下げは未確認です。';
    line(note, .85);
    line('記録: ' + [`起動から${loss.pageAgeS}秒`, back === null ? '画面の切り替えなし' : `画面に戻って${loss.sinceShownS}秒`,
      ...(detail ? [detail.pendingStage&&`読み込み中: ${detail.pendingStage}`,
        detail.publishedStage?`表示中: ${detail.publishedStage}`:detail.stage, `ステージの読み込み${detail.stageLoads}回`, `画像${detail.textures}`, `形${detail.geometries}`, `シェーダー${detail.programs}`] : [])].filter(Boolean).join(' / '), .6);
    const copy = doc.createElement('button');
    copy.type = 'button'; copy.className = NOTE_CLASS; copy.textContent = '切れる直前の記録をコピー';
    copy.style.cssText = 'font:14px sans-serif;padding:9px 14px;background:#2b323a;color:#fff;border:1px solid #bbc1c8;border-radius:6px';
    copy.addEventListener?.('click', async () => {
      try { await env.navigator.clipboard.writeText(JSON.stringify(loss)); copy.textContent = 'コピーしました'; }
      catch { copy.textContent = 'コピーできませんでした。再読み込み後の計測結果に入ります'; }
    });
    overlay.insertBefore(copy, overlay.querySelector('button'));
  }, false);
}

/** Resize the sun's shadow map (same steps as the runtime quality path). */
export function setNativeShadowSize(env, size, shadowCache = null) {
  const sun = env?.sun;
  if (!sun || !Number.isFinite(size) || env.shadowSize === size) return false;
  env.shadowSize = size;
  sun.shadow.mapSize.set(size, size);
  sun.shadow.radius = 2.2 * (size / 4096) + 0.8;
  if (sun.shadow.map) { sun.shadow.map.dispose?.(); sun.shadow.map = null; }
  env._fitShadowCam?.();
  sun.shadow.needsUpdate = true;
  shadowCache?.invalidate?.();
  return true;
}

/** Publish (caps) or remove (null) the native budget on renderer and world. */
export function applyNativeGpuBudget(game, G, caps) {
  const R = game?.R;
  setNativeRenderBudget(R, caps);
  const shadow = R?.q?.shadowSize;
  if (Number.isFinite(shadow)) setNativeShadowSize(G?.env, shadow, game.shadowCache);
}
