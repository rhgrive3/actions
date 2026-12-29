// What this device's lost WebGL contexts left behind: the step-down for native
// stages and the record of the last losses. Its own module, because the page owner
// needs it from startup, long before the native stage bundle is loaded.
import { getPlatformLifecycle } from './platform-lifecycle.mjs';
import { buildRevision, createFlightLog, FLIGHT_COLUMNS } from './flight-log.mjs';
import { estimateGpuMemory } from './gpu-memory-estimate.mjs';

const STORAGE_KEY = 'inkwave.nativeGpuSafety';
const RESUMED_KEY = STORAGE_KEY + '.resumed.';
const RESUMED_ID = /^[a-f0-9]{32}$/;
const MAX_RESUMED_RECORDS = 32;
const RESUMED_RECORD = 1;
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

function tierRecord(raw, now) {
  try {
    if (!raw) return null;
    const value = JSON.parse(raw), tier = Math.trunc(Number(value?.tier));
    if (!Number.isFinite(tier) || tier <= 0 || value.v !== TIER_RECORD) return null;
    if (!Number.isFinite(value.at) || now - value.at > TIER_TTL_MS) return null;
    return { tier: Math.min(NATIVE_GPU_MAX_TIER, tier), at: value.at, id: typeof value.id === 'string' && RESUMED_ID.test(value.id) ? value.id : null };
  } catch { return null; }
}

const timestamp = value => Number.isSafeInteger(value) && value >= 0;

function recoveryPredecessor(raw, loss, now) {
  try {
    const receipt = JSON.parse(raw);
    if (!timestamp(now) || receipt?.v !== RESUMED_RECORD || !timestamp(receipt.at) || receipt.at !== loss.at ||
        !timestamp(receipt.resumedAt) || receipt.resumedAt < receipt.at || receipt.resumedAt > now) return undefined;
    const { previous } = receipt;
    if (previous === null) return loss.tier === 1 ? null : undefined;
    if (typeof previous !== 'string') return undefined;
    const prior = JSON.parse(previous);
    // Validate format independently of TTL: a real predecessor can naturally
    // expire before the newer loss it preceded.
    if (prior?.v !== TIER_RECORD || !Number.isInteger(prior.tier) || prior.tier < 1 || prior.tier > NATIVE_GPU_MAX_TIER ||
        Math.min(NATIVE_GPU_MAX_TIER, prior.tier + 1) !== loss.tier || !timestamp(prior.at) || prior.at > receipt.at ||
        receipt.at - prior.at > TIER_TTL_MS ||
        ('id' in prior && (typeof prior.id !== 'string' || !RESUMED_ID.test(prior.id) || prior.id === loss.id))) return undefined;
    return previous;
  } catch { return undefined; }
}

function newTierId() {
  try {
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  } catch { return null; } // If ownership cannot be identified, leave the safe tier in place.
}

function readTierEvidence(store, now) {
  if (!store) return null;
  try {
    const first = store.getItem(STORAGE_KEY);
    let raw = first;
    for (let depth = 0; depth < MAX_RESUMED_RECORDS; depth++) {
      const record = tierRecord(raw, now);
      const tier = record?.tier ?? 0;
      if (!record?.id) return { raw, tier };
      let resumed;
      try { resumed = store.getItem(RESUMED_KEY + record.id); }
      catch { return { raw, tier }; } // unreadable recovery is not evidence for a lower tier
      if (resumed === null) return { raw, tier };
      // Only a receipt written by this exact loss can cancel its tier. A missing
      // or malformed receipt must not be treated as a return to default quality.
      const previous = recoveryPredecessor(resumed, record, now);
      if (previous === undefined) return { raw, tier };
      raw = previous;
    }
    return { raw: first, tier: tierRecord(first, now)?.tier ?? 0 };
  } catch { return null; }
}

/** 0 = default native budget, 1/2 = stepped down after a context loss here. */
export function nativeGpuTier(store = storage(), now = Date.now()) {
  return readTierEvidence(store, now)?.tier ?? 0;
}

function pruneResumed(store, keep, now) {
  // Only runs on loss recovery, never on a draw. Preserve the current loss's
  // receipt and the newly written one. Evicting history can only retain a safe tier.
  try {
    const current = tierRecord(store.getItem(STORAGE_KEY), now)?.id;
    const records = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(RESUMED_KEY)) continue;
      const id = key.slice(RESUMED_KEY.length);
      if (!RESUMED_ID.test(id) || id === keep || id === current) continue;
      try {
        const { at } = JSON.parse(store.getItem(key));
        if (Number.isFinite(at)) records.push({ key, at });
      } catch { /* foreign or corrupt value */ }
    }
    records.sort((a, b) => b.at - a.at);
    for (let i = 0; i < records.length; i++)
      if (i >= MAX_RESUMED_RECORDS - 2 || now - records[i].at > TIER_TTL_MS) store.removeItem(records[i].key);
  } catch { /* bookkeeping is best effort */ }
}

function saveTierAfterLoss(store, now) {
  const before = readTierEvidence(store, now);
  const tierBefore = before?.tier ?? null;
  const requestedTier = Math.min(NATIVE_GPU_MAX_TIER, (tierBefore ?? 0) + 1);
  let tierStatus = store ? 'unconfirmed' : 'storage-unavailable';
  let after = null, rollback = null;
  if (store) {
    const id = newTierId();
    const raw = JSON.stringify({ v: TIER_RECORD, tier: requestedTier, at: now, ...(id ? { id } : {}) });
    try { store.setItem(STORAGE_KEY, raw); }
    catch { tierStatus = 'write-denied'; }
    after = readTierEvidence(store, now);
    if (tierStatus === 'unconfirmed' && after?.raw === raw && after.tier === requestedTier) {
      tierStatus = tierBefore === NATIVE_GPU_MAX_TIER ? 'already-max' : 'saved';
      const prior = before?.tier ? tierRecord(before.raw, now) : null;
      const previous = prior ? JSON.stringify({ v: TIER_RECORD, tier: prior.tier, at: prior.at, ...(prior.id ? { id: prior.id } : {}) }) : null;
      if (before && id && timestamp(now) && (!prior || (timestamp(prior.at) && prior.at <= now))) rollback = resumedAt => {
        if (!timestamp(resumedAt) || resumedAt < now || resumedAt - now > TIER_TTL_MS) return;
        // Do not read/modify/write the shared tier key here: another tab may
        // publish a newer loss between the read and write. Cancel only our ID.
        try {
          store.setItem(RESUMED_KEY + id, JSON.stringify({ v: RESUMED_RECORD, at: now, resumedAt, previous }));
          pruneResumed(store, id, resumedAt);
        } catch { /* private mode */ }
      };
    }
  }
  return { safety: { tier: after?.tier ?? null, requestedTier, tierBefore, tierStatus }, rollback };
}

export function recordNativeContextLoss(store = storage(), now = Date.now()) {
  // Preserve the requested-tier return value for callers of this helper.
  return saveTierAfterLoss(store, now).safety.requestedTier;
}

const NOTE_CLASS = 'iw-native-gpu-note';

// Safari keeps the pixels of ordinary 2D canvases in the same graphics process as
// WebGL. A small painted canvas that comes back empty means that the whole process
// went away; one that is still painted means that only this game's context was lost.
// It is read only after a loss, and each read needs its own canvas: a browser may
// answer a second read from a copy.
function paintedMarker(doc) {
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = 4;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 4, 4);
    return () => { try { return g.getImageData(1, 1, 1, 1).data[3] ? 'kept' : 'cleared'; } catch { return null; } };
  } catch { return () => null; }
}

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
export function watchNativeContextLoss(canvas, isNative, { env = globalThis, describe = () => null, world = null, on = null, shownAt = () => getPlatformLifecycle().shownAt, now = () => Date.now() } = {}) {
  if (!canvas) return;
  if (canvas.__nativeGpuWatch) { Object.assign(canvas.__nativeGpuWatch, { isNative, describe }); return; }
  const watch = canvas.__nativeGpuWatch = { isNative, describe }, clock = () => env.performance?.now?.() ?? 0;
  // Kept from the start, so the record shows what led up to a loss.
  const flight = world ? createFlightLog({ world, env }).start() : null, game = world?.()?.game;
  if (game && flight) game.flightLog = flight;
  const trace = watch.trace = flight?.trace;
  const atLoss = trace && paintedMarker(env.document), atReady = trace && paintedMarker(env.document);
  const off = trace && on ? [
    on('splatted', e => trace.event('splatted', e?.victim, e?.attacker, world()?.match)),
    on('respawn', e => trace.event('respawn', e?.actor, null, world()?.match)),
  ] : [];
  const lost = event => {
    const atMs = clock();
    const native = !!watch.isNative();
    const doc = env.document, at = now(), shown = shownAt(), back = Number.isFinite(shown) ? at - shown : null;
    const background = !!doc?.hidden || (back !== null && back < BACKGROUND_GRACE_MS);
    const store = storage(), saved = !background && native ? saveTierAfterLoss(store, at) : null;
    const existing = saved ? null : readTierEvidence(store, at)?.tier ?? null;
    const safety = saved?.safety ?? { tier: existing, tierBefore: existing, requestedTier: null, tierStatus: background ? 'skipped-background' : 'skipped-not-native' };
    // A match that went on can cancel just the step-down that this loss saved.
    const resume = saved?.rollback ? () => {
      if (canvas.__nativeGpuResumed !== resume) return;
      canvas.__nativeGpuResumed = null;
      saved.rollback(now());
    } : null;
    canvas.__nativeGpuResumed = resume;
    let detail = null;
    try { detail = watch.describe() ?? describeWorld(world?.()); } catch { /* the renderer is already gone */ }
    let before = null, circumstances = null;
    if (flight) {
      // The log runs once a second. A longer gap means that the page itself stood still:
      // it was waiting for the browser's graphics process.
      const last = flight.lastAt();
      circumstances = describeMoment(world?.(), last === null ? null : Math.round(clock() - last));
      flight.sample(); before = { columns: FLIGHT_COLUMNS, log: flight.rows(), recentFrames: flight.recentFrames() };
      try { const G = world(); before.memory = estimateGpuMemory(G, G.game?.R); } catch { /* the stage is half built */ }
    }
    const loss = { at, revision: buildRevision(doc), background, hidden: !!doc?.hidden, sinceShownS: back === null ? null : Math.round(back / 1000), pageAgeS: Math.round((env.performance?.now?.() ?? 0) / 1000), native, message: event?.statusMessage || null, ...detail, ...circumstances, ...before, ...safety };
    if (trace) {
      const renderer = game?.R;
      loss.telemetry = { ...flight.telemetry(), atMs, otherCanvas: atLoss(), event: event?.type ?? 'webglcontextlost',
        eventTimeStamp: event?.timeStamp ?? null, visibility: doc?.visibilityState ?? null,
        renderer: renderer?._contextResuming ? 'resuming' : renderer?._contextLostInMatch ? 'stopped' : 'waiting' };
      watch.ready = () => {
        if (loss.telemetry.readyMs != null) return;
        loss.telemetry.readyMs = clock();
        loss.telemetry.otherCanvasReady = atReady();
        // Another tab or another loss may now own the saved record.
        const saved = lastNativeContextLoss(store);
        if (saved?.at === at && saved.telemetry?.atMs === atMs) {
          try { store?.setItem(LOSS_KEY, JSON.stringify(loss)); } catch { /* private mode */ }
        }
      };
    }
    // What the practice range noted in the last seconds: which knockouts, and when.
    const events = world?.()?.game?.practiceGraphics?.events?.();
    if (events) loss.events = events;
    loss.earlier = earlierLosses(lastNativeContextLoss());
    try { store?.setItem(LOSS_KEY, JSON.stringify(loss)); } catch { /* private mode */ }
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
      const { tier, tierStatus } = safety;
      const stage = tier === null ? '' : `（段階 ${tier}/${NATIVE_GPU_MAX_TIER}）`;
      line(background ? '別の画面に切り替えている間に、端末がゲームの描画を終了したようです。画質は下げません。'
        : !native ? '端末がゲームの描画を終了しました。画質の設定は変えていません。'
        : tierStatus === 'already-max' ? `描画負荷を抑える設定は、すでに最も軽い安全段階です${stage}。`
        : tierStatus === 'saved' ? `次回の読み込み用に、描画負荷を抑える設定を保存しました${stage}。`
        : '描画負荷を下げる設定の保存を確認できませんでした。次回の自動引き下げは未確認です。', .85);
      line('記録: ' + [`起動から${loss.pageAgeS}秒`, back === null ? '画面の切り替えなし' : `画面に戻って${loss.sinceShownS}秒`,
        ...(detail ? [detail.pendingStage && `読み込み中: ${detail.pendingStage}`, detail.publishedStage ? `表示中: ${detail.publishedStage}` : detail.stage, detail.stageLoads === undefined ? null : `ステージの読み込み${detail.stageLoads}回`, `画像${detail.textures}`, `形${detail.geometries}`, `シェーダー${detail.programs}`] : [])].filter(Boolean).join(' / '), .6);
      const copy = doc.createElement('button');
      copy.type = 'button'; copy.className = NOTE_CLASS; copy.textContent = '切れる直前の記録をコピー';
      copy.style.cssText = 'font:14px sans-serif;padding:9px 14px;background:#2b323a;color:#fff;border:1px solid #bbc1c8;border-radius:6px';
      copy.addEventListener?.('click', async () => {
        // The practice listener runs after this one. Include its timing
        // in the shared copy without altering the saved native report.
        const practice = copy._iwPracticeLoss;
        const report = practice ? { ...loss, lossId: practice.lossId, restoredMs: practice.restoredMs } : loss;
        try { await env.navigator.clipboard.writeText(JSON.stringify(report)); copy.textContent = 'コピーしました'; }
        catch { copy.textContent = 'コピーできませんでした。再読み込み後の計測結果に入ります'; }
      });
      overlay.insertBefore(copy, overlay.querySelector('button'));
    };
    explain();
  };
  canvas.addEventListener('webglcontextlost', lost, false);
  return () => { canvas.removeEventListener('webglcontextlost', lost, false); flight?.stop(); canvas.__nativeGpuWatch = canvas.__nativeGpuResumed = null; for (const unsubscribe of off) unsubscribe?.(); };
}
