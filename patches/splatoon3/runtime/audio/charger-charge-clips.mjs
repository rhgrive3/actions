import { audioLoadScope } from './load-deadline.mjs';
import { readEncodedAudioResponse, EncodedAudioResponseError } from './encoded-response.mjs';
import { hasFiniteAudioBufferPCM } from './finite-pcm.mjs';

const PLAY_RATIO = 1.215;
const MAX_MP3_BYTES = 256 * 1024;
const MIN_MP3_BYTES = 4000;
const RETRY_BACKOFF_MS = 4000;
const MAX_ATTEMPTS = 3;
const LOAD_TIMEOUT_MS = 8000;
const CACHE_LIMIT_BYTES = 3 * 1024 * 1024;

const clipUrl = file => (import.meta.url ? new URL('./charger-charge-clips/' + file, import.meta.url).href : null);

const makeSpec = (key, frames, file) => Object.freeze({
  key,
  frames,
  chargeTime: frames / 60,
  playSeconds: PLAY_RATIO * (frames / 60),
  file,
  url: clipUrl(file),
});

/**
 * Pre-built, pitch-preserved Charger charge-rise MP3 clips keyed by 60 Hz full-charge frame count.
 * 60F (Splat Charger / Splatterscope) uses the unmodified source recording directly.
 */
export const CHARGER_PREBUILT_CLIPS = Object.freeze({
  20: makeSpec('bamboo', 20, 'bamboo.mp3'),
  45: makeSpec('squiffer', 45, 'squiffer.mp3'),
  71: makeSpec('gootuber', 71, 'gootuber.mp3'),
  72: makeSpec('snipewriter', 72, 'snipewriter.mp3'),
  92: makeSpec('eliter', 92, 'eliter.mp3'),
});

export function chargerClipSpec(chargeTime) {
  if (!Number.isFinite(chargeTime) || chargeTime <= 0) return null;
  const frames = Math.round(chargeTime * 60);
  return CHARGER_PREBUILT_CLIPS[frames] || null;
}

const contexts = new WeakMap();
const stateFor = ctx => {
  let s = contexts.get(ctx);
  if (!s) {
    s = {
      buffers: new Map(),
      jobs: new Map(),
      errors: new Map(),
      size: 0,
      generation: 0,
    };
    contexts.set(ctx, s);
  }
  return s;
};

export function chargerClipCached(ctx, chargeTime) {
  if (!ctx || ctx.state === 'closed') return null;
  const spec = chargerClipSpec(chargeTime);
  if (!spec) return null;
  const s = contexts.get(ctx);
  const row = s?.buffers.get(spec.key);
  if (!row) return null;
  s.buffers.delete(spec.key);
  s.buffers.set(spec.key, row);
  return { buffer: row.buffer, playSeconds: Math.min(spec.playSeconds, row.buffer.duration), spec };
}

export async function chargerClipPreload(ctx, chargeTime, {
  fetcher,
  retry = true,
  now = Date.now,
  timeoutMs = LOAD_TIMEOUT_MS,
} = {}) {
  if (!ctx || ctx.state === 'closed' || typeof ctx.decodeAudioData !== 'function') return null;
  const spec = chargerClipSpec(chargeTime);
  if (!spec || !spec.url) return null;
  const cached = chargerClipCached(ctx, chargeTime);
  if (cached) return cached.buffer;
  const s = stateFor(ctx);
  const existing = s.jobs.get(spec.key);
  if (existing) return existing.promise;
  const errState = s.errors.get(spec.key);
  if (errState && (!retry || !errState.retryable || errState.attempts >= MAX_ATTEMPTS || now() < errState.retryAfter)) {
    return null;
  }
  const fetchAudio = fetcher || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!fetchAudio) return null;

  const generation = s.generation;
  const attempts = (errState?.attempts || 0) + 1;
  const scope = audioLoadScope(timeoutMs, 'prebuilt Charger clip load timed out');
  const job = { scope, promise: null };

  job.promise = scope.run(async () => {
    let response;
    try {
      response = await fetchAudio(spec.url, {
        credentials: 'same-origin',
        cache: 'force-cache',
        ...(scope.signal ? { signal: scope.signal } : {}),
      });
    } catch (error) {
      const e = new Error('prebuilt Charger clip network failure: ' + String(error?.message || error));
      e.retryable = true;
      throw e;
    }
    scope.check();
    if (s.generation !== generation || contexts.get(ctx) !== s || ctx.state === 'closed') return null;
    if (!response?.ok) {
      const status = response?.status;
      const e = new Error('prebuilt Charger clip unavailable (' + (status ?? 'network') + ')');
      e.retryable = status === 408 || status === 429 || (status >= 500 && status <= 599);
      throw e;
    }
    let bytes;
    try {
      bytes = await readEncodedAudioResponse(response, MAX_MP3_BYTES, {
        minBytes: MIN_MP3_BYTES,
        scope,
        label: 'invalid prebuilt Charger clip payload',
      });
    } catch (error) {
      const e = new Error(error instanceof EncodedAudioResponseError ? error.message : 'prebuilt Charger clip response failure: ' + String(error?.message || error));
      e.retryable = !(error instanceof EncodedAudioResponseError);
      throw e;
    }
    scope.check();
    if (s.generation !== generation || contexts.get(ctx) !== s || ctx.state === 'closed') return null;
    const buffer = await ctx.decodeAudioData(bytes);
    if (s.generation !== generation || contexts.get(ctx) !== s || ctx.state === 'closed') return null;
    if (!buffer || !Number.isFinite(buffer.duration) ||
        buffer.duration < spec.playSeconds * 0.9 || buffer.duration > 4 ||
        !Number.isFinite(buffer.sampleRate) || buffer.sampleRate < 8000 ||
        buffer.numberOfChannels < 1 || buffer.numberOfChannels > 2 ||
        !hasFiniteAudioBufferPCM(buffer)) {
      const e = new Error('prebuilt Charger clip duration/format mismatch');
      e.retryable = false;
      throw e;
    }
    const decodedBytes = buffer.length * buffer.numberOfChannels * 4;
    if (!Number.isSafeInteger(decodedBytes) || decodedBytes <= 0 || decodedBytes > CACHE_LIMIT_BYTES) {
      const e = new Error('prebuilt Charger clip exceeds cache budget');
      e.retryable = false;
      throw e;
    }
    while (s.size + decodedBytes > CACHE_LIMIT_BYTES && s.buffers.size) {
      const oldestKey = s.buffers.keys().next().value;
      const oldest = s.buffers.get(oldestKey);
      s.buffers.delete(oldestKey);
      s.size -= oldest.bytes;
    }
    s.buffers.set(spec.key, { buffer, bytes: decodedBytes });
    s.size += decodedBytes;
    s.errors.delete(spec.key);
    return buffer;
  }).catch(error => {
    if (s.generation === generation && contexts.get(ctx) === s) {
      const msg = String(error?.message || error);
      const retryable = !!error?.retryable || msg === 'prebuilt Charger clip load timed out';
      s.errors.set(spec.key, { error: msg, retryable, attempts, retryAfter: now() + RETRY_BACKOFF_MS });
    }
    return null;
  }).finally(() => {
    scope.finish();
    if (s.jobs.get(spec.key) === job) s.jobs.delete(spec.key);
  });

  s.jobs.set(spec.key, job);
  return job.promise;
}

export function disposeChargerClips(ctx) {
  const s = ctx ? contexts.get(ctx) : null;
  if (!s) return;
  s.generation++;
  contexts.delete(ctx);
  for (const job of s.jobs.values()) job.scope.cancel();
  s.jobs.clear();
  s.buffers.clear();
  s.errors.clear();
  s.size = 0;
}

export function chargerClipStats(ctx) {
  const s = ctx ? contexts.get(ctx) : null;
  return {
    ready: s?.buffers.size || 0,
    pending: s?.jobs.size || 0,
    bytes: s?.size || 0,
  };
}
