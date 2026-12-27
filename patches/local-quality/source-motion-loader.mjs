// source-bank.js keeps owning sampling and FK and is not rewritten; only its
// download half is replaced here (see source-motion-transport.mjs), with the same checks: gzip SHA-256, declared
// sizes, and the catalog's SHA-256 of the rebuilt bank.
import { SourceBank } from '../../src/game/motion/source-bank.js';
import { restoreSourceMotion } from './source-motion-transport.mjs';

const ASSETS = () => new URL('../../assets/source-motion/', import.meta.url);
const sha256 = async bytes => globalThis.crypto?.subtle
  ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('') : null;
// These buffers are private to this module and large. Give them back now: waiting
// for the collector keeps 20 MB of them alive while the match is being built.
const free = buffer => { if (buffer?.byteLength) buffer.transfer?.(0); };
async function inflateParts({ parts, gzipSha256, compressedBytes }) {
  if (!Array.isArray(parts) || !parts.length || parts.some(name => !/^[A-Za-z0-9_.-]+$/.test(name))) throw new Error('Malformed motion pack part manifest');
  const abort = typeof AbortController === 'function' ? new AbortController() : null, chunks = [];
  const get = async name => {
    const response = await fetch(new URL(name, ASSETS()), { signal: abort?.signal });
    if (!response.ok) throw new Error(`Motion asset ${name}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  // Two ordered parts at a time, as before, so the menu keeps its bandwidth.
  try { for (let at = 0; at < parts.length; at += 2) chunks.push(...await Promise.all(parts.slice(at, at + 2).map(get))); }
  catch (error) { abort?.abort(); throw error; }
  const length = chunks.reduce((n, chunk) => n + chunk.length, 0);
  if (compressedBytes !== undefined && length !== compressedBytes) throw new Error('Compressed motion asset length mismatch');
  const merged = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks.splice(0)) { merged.set(chunk, offset); offset += chunk.length; free(chunk.buffer); }
  const digest = await sha256(merged);
  if (digest && digest !== gzipSha256) throw new Error('Motion gzip hash mismatch');
  if (typeof DecompressionStream !== 'function') throw new Error('Browser does not support DecompressionStream(gzip)');
  const packed = new Blob([merged]); free(merged.buffer);
  return new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
// The match Worker takes the joints it never reads out of a verified bank
// (unseen-source-bones.mjs). Set before the first load; the page keeps every joint.
let prepareBank = null;
export const prepareSourceBanks = (prepare) => { prepareBank = prepare; };
let catalogPromise;
const pending = new Map(), weak = typeof WeakRef === 'function' ? new Map() : null;
const loadCatalog = () => catalogPromise ||= (async () => {
  const response = await fetch(new URL('manifest.json', ASSETS()));
  if (!response.ok) throw new Error(`Motion manifest HTTP ${response.status}`);
  const manifest = await response.json();
  if (manifest.schema !== 'inkwave-source-motion-gzip-parts-v1') throw new Error('Unsupported source motion pack manifest');
  const catalog = JSON.parse(new TextDecoder().decode(await inflateParts(manifest.catalog)));
  if (catalog.format !== 'INKWAVE-BFRES-1') throw new Error('Unsupported source motion catalog');
  return { manifest, catalog };
})().catch(error => { catalogPromise = undefined; throw error; });
/** Same contract as source-bank.js: concurrent callers share one load, an idle bank can be collected, a failure can retry. */
export function loadSourceBank(variant = 'Player00') {
  const live = weak?.get(variant)?.deref();
  if (live) return Promise.resolve(live);
  if (!pending.has(variant)) pending.set(variant, (async () => {
    const { manifest, catalog } = await loadCatalog();
    const meta = Object.hasOwn(catalog.variants, variant) && catalog.variants[variant], entry = manifest.variants[variant];
    if (!meta || !entry) throw new Error(`Unknown source variant ${variant}`);
    let data = await inflateParts(entry);
    if (entry.transport !== undefined) {
      if (entry.transport !== 'curves-v1') throw new Error('Unsupported source motion transport');
      const transport = data;
      data = await restoreSourceMotion(meta, transport);
      free(transport);
    }
    if (data.byteLength !== meta.byteLength) throw new Error('Source motion binary size mismatch');
    const digest = await sha256(data);
    if (digest && digest !== meta.sha256) throw new Error('Motion binary SHA-256 mismatch');
    const ready = prepareBank ? prepareBank(meta, data) : { meta, data };
    if (ready.data !== data && ready.data?.buffer !== data) free(data);
    const bank = new SourceBank(ready.meta, ready.data);
    if (weak) { weak.set(variant, new WeakRef(bank)); pending.delete(variant); }
    return bank;
  })().catch(error => { pending.delete(variant); throw error; }));
  return pending.get(variant);
}
