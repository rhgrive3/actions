// What this device's lost WebGL contexts left behind: the step-down for native
// stages and the record of the last losses. Its own module, because the page owner
// needs it from startup, long before the native stage bundle is loaded.
import { getPlatformLifecycle } from './platform-lifecycle.mjs';
import { createFlightLog, FLIGHT_COLUMNS } from './flight-log.mjs';
import { estimateGpuMemory } from './gpu-memory-estimate.mjs';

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

/** 0 = default native budget, 1/2 = stepped down after a context loss here. */
export function nativeGpuTier(store = storage(), now = Date.now()) {
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const value = JSON.parse(raw), tier = Math.trunc(Number(value?.tier));
    if (!Number.isFinite(tier) || tier <= 0 || value.v !== TIER_RECORD) return 0;
    if (!Number.isFinite(value.at) || now - value.at > TIER_TTL_MS) return 0;
    return Math.min(NATIVE_GPU_MAX_TIER, tier);
  } catch { return 0; }
}

export function recordNativeContextLoss(store = storage(), now = Date.now()) {
  const tier = Math.min(NATIVE_GPU_MAX_TIER, nativeGpuTier(store, now) + 1);
  try { store?.setItem(STORAGE_KEY, JSON.stringify({ v: TIER_RECORD, tier, at: now })); } catch {}
  return tier;
}

const NOTE_CLASS = 'iw-native-gpu-note';

/** The last loss on this device, for the on-screen note and the debug export. */
export function lastNativeContextLoss(store = storage()) {
  try { return JSON.parse(store?.getItem(LOSS_KEY) || 'null'); } catch { return null; }
}

// Counts only, for a stage that is not a native one.
function describeWorld(G) {
  const info = G?.renderer?.info;
  return { stage: G?.game?.mapDef?.id ?? null, textures: info?.memory?.textures ?? null, geometries: info?.memory?.geometries ?? null, programs: info?.programs?.length ?? null };
}
const describeMoment = (G, silentMs) => ({ silentMs, mode: G?.mode ?? null, weapon: G?.local?.weaponId ?? null, timeLeft: Number.isFinite(G?.match?.time) ? Math.round(G.match.time) : null,
  measuring: !!G?.game?._iwBreakdown, profiler: !!G?.game?.platform?.profilerEnabled, quality: G?.game?.settings?.quality ?? null });
// One short row for each of the last losses: which stage, how much memory, how long it stood still.
export const EARLIER_COLUMNS = Object.freeze(['at', 'stage', 'pageAgeS', 'totalMb', 'silentMs', 'measuring', 'profiler', 'tier', 'background']);
function earlierLosses(last) {
  if (!last) return [];
  const row = EARLIER_COLUMNS.map(key => key === 'totalMb' ? last.memory?.totalMb ?? null : last[key] ?? null);
  return [row, ...(Array.isArray(last.earlier) ? last.earlier : [])].slice(0, 8);
}

/**
 * One listener per canvas, from page start: record every loss, on any stage. On a
 * native stage, also step the budget down for the next native load. The stage loader
 * calls this again with its own checks; they replace the ones the page started with.
 * `shownAt` is when the page last came back from the background (null: never).
 * The page owner tracks it from startup, long before the first native stage.
 */
export function watchNativeContextLoss(canvas, isNative, { env = globalThis, describe = () => null, world = null, shownAt = () => getPlatformLifecycle().shownAt, now = () => Date.now() } = {}) {
  if (!canvas) return;
  if (canvas.__nativeGpuWatch) { Object.assign(canvas.__nativeGpuWatch, { isNative, describe }); return; }
  const watch = canvas.__nativeGpuWatch = { isNative, describe }, clock = () => env.performance?.now?.() ?? 0;
  // Kept from the start, so the record shows what led up to a loss.
  const flight = world ? createFlightLog({ world, env }).start() : null, game = world?.()?.game;
  if (game && flight) game.flightLog = flight;
  const lost = event => {
    const native = !!watch.isNative();
    const doc = env.document, at = now(), shown = shownAt(), back = Number.isFinite(shown) ? at - shown : null;
    const background = !!doc?.hidden || (back !== null && back < BACKGROUND_GRACE_MS);
    let earlier = null;
    try { earlier = storage()?.getItem(STORAGE_KEY) ?? null; } catch { /* private mode */ }
    const tier = background || !native ? nativeGpuTier(storage(), at) : recordNativeContextLoss(storage(), at);
    // For a match that went on after this loss: the next one keeps its picture.
    canvas.__nativeGpuResumed = !native ? null : () => {
      try { if (earlier === null) storage()?.removeItem(STORAGE_KEY); else storage()?.setItem(STORAGE_KEY, earlier); } catch { /* private mode */ }
    };
    let detail = null;
    try { detail = watch.describe() ?? describeWorld(world?.()); } catch { /* the renderer is already gone */ }
    let before = null, circumstances = null;
    if (flight) {
      // The log runs once a second. A longer gap means that the page itself stood still:
      // it was waiting for the browser's graphics process.
      const last = flight.lastAt();
      circumstances = describeMoment(world?.(), last === null ? null : Math.round(clock() - last));
      flight.sample(); before = { columns: FLIGHT_COLUMNS, log: flight.rows() };
      try { const G = world(); before.memory = estimateGpuMemory(G, G.game?.R); } catch { /* the stage is half built */ }
    }
    const loss = { at, background, hidden: !!doc?.hidden, sinceShownS: back === null ? null : Math.round(back / 1000), pageAgeS: Math.round((env.performance?.now?.() ?? 0) / 1000), tier, native, message: event?.statusMessage || null, ...detail, ...circumstances, ...before };
    loss.earlier = earlierLosses(lastNativeContextLoss());
    try { storage()?.setItem(LOSS_KEY, JSON.stringify(loss)); } catch { /* private mode */ }
    // Renderer's own listener (registered first) has already built the
    // reload dialog. Explain what the reload changes, if anything. A match that
    // first tries to go on builds that dialog later and asks for the note then.
    const explain = canvas.__nativeGpuNote = () => {
      const overlay = doc?.querySelector?.('.iw-webgl-recovery');
      if (!overlay || overlay.querySelector('.' + NOTE_CLASS)) return;
      const line = (text, opacity) => {
        const note = doc.createElement('p');
        note.className = NOTE_CLASS;
        note.style.cssText = 'margin:0;font-weight:400;font-size:14px;opacity:' + opacity;
        note.textContent = text;
        overlay.insertBefore(note, overlay.querySelector('button'));
      };
      line(background ? '別の画面に切り替えている間に、端末がゲームの描画を終了したようです。画質は下げません。' : !native ? '端末がゲームの描画を終了しました。画質の設定は変えていません。' :
        `原典ステージの描画負荷が端末の上限を超えた可能性があります。次回の読み込みから描画負荷を下げます（段階 ${tier}/${NATIVE_GPU_MAX_TIER}）。`, .85);
      line('記録: ' + [`起動から${loss.pageAgeS}秒`, back === null ? '画面の切り替えなし' : `画面に戻って${loss.sinceShownS}秒`,
        ...(detail ? [detail.stage, detail.stageLoads === undefined ? null : `ステージの読み込み${detail.stageLoads}回`, `画像${detail.textures}`, `形${detail.geometries}`, `シェーダー${detail.programs}`] : [])].filter(Boolean).join(' / '), .6);
      const copy = doc.createElement('button');
      copy.type = 'button'; copy.className = NOTE_CLASS; copy.textContent = '切れる直前の記録をコピー';
      copy.style.cssText = 'font:14px sans-serif;padding:9px 14px;background:#2b323a;color:#fff;border:1px solid #bbc1c8;border-radius:6px';
      copy.addEventListener?.('click', async () => {
        try { await env.navigator.clipboard.writeText(JSON.stringify(loss)); copy.textContent = 'コピーしました'; }
        catch { copy.textContent = 'コピーできませんでした。再読み込み後の計測結果に入ります'; }
      });
      overlay.insertBefore(copy, overlay.querySelector('button'));
    };
    explain();
  };
  canvas.addEventListener('webglcontextlost', lost, false);
  return () => { canvas.removeEventListener('webglcontextlost', lost, false); flight?.stop(); canvas.__nativeGpuWatch = null; };
}
