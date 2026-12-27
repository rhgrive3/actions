import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptQueueNetworkUi } from '../../reliability/queue-network-ui-adapter.mjs';
import { installMatchRecordings, loadMatchRecording, MATCH_RECORDINGS } from '../runtime/audio/match-recordings.mjs';
import { installOwnerSfxRecordings, loadOwnerSfx, OWNER_SFX, prefetchOwnerSfx } from '../runtime/audio/owner-sfx-recordings.mjs';

// Use the actual written engine methods and disposal adapter; don't import,
// obtain, or play audio. Only the AudioContext / fetch boundaries are fakes.
const audio = adaptQueueNetworkUi('src/audio/audio.js',
  readFileSync(new URL('../../../inkwave-public/src/audio/audio.js', import.meta.url), 'utf8'));
const engineSource = audio.slice(audio.indexOf('export class AudioEngine'), audio.indexOf('export const SFX ='));
const Engine = Function('DEFAULT_SETTINGS', 'musicSingleton', 'taper', 'makeImpulse',
  engineSource.replace('export class', 'return class'))({}, {}, n => n, () => null);
installMatchRecordings(Engine);
installOwnerSfxRecordings(Engine, {});

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

const fixtures = [
  { stateKey: '_ownerSfx', doneKey: '_ownerSfxDoneCtx', load: loadOwnerSfx, key: 'swim', seconds: OWNER_SFX.swim.seconds },
  { stateKey: '_matchRecordings', doneKey: '_matchRecordingsDoneCtx', load: loadMatchRecording, key: 'judge_drumroll', seconds: MATCH_RECORDINGS.judge_drumroll.seconds },
];
const url = 'https://audio-fixture.invalid/zeros';

function jobAt(f, boundary, { borrowed = false } = {}) {
  const reach = deferred(), gate = deferred(), seen = [];
  let signal, closes = 0;
  const phase = async name => {
    seen.push(name);
    if (name === boundary) { reach.resolve(); await gate.promise; }
  };
  const buffer = { duration: f.seconds, sampleRate: 100, numberOfChannels: 1, length: 2000,
    getChannelData: () => new Float32Array(2000) };
  const ctx = {
    state: 'running', currentTime: 1,
    async decodeAudioData() { await phase('decode'); return buffer; },
    createBuffer(channels, length, sampleRate) {
      seen.push('crossfade');
      return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
        getChannelData: () => new Float32Array(length) };
    },
    close() { closes++; this.state = 'closed'; return Promise.resolve(); },
  };
  const engine = new Engine(borrowed ? { context: ctx } : {});
  engine.ctx = ctx;
  const fetcher = async (href, options) => {
    assert.equal(href, url);
    signal = options.signal;
    await phase('fetch');
    return { ok: true, async arrayBuffer() { await phase('body'); return new ArrayBuffer(1024); } };
  };
  const load = () => f.load(engine, f.key, { url, fetcher });
  return { engine, ctx, load, reach, gate, seen, get signal() { return signal; }, get closes() { return closes; } };
}

for (const f of fixtures) {
  for (const [boundary, calls] of [['fetch', ['fetch']], ['body', ['fetch', 'body']], ['decode', ['fetch', 'body', 'decode']]]) {
    test(f.stateKey + ' disposal during ' + boundary + ' aborts stale work on the real engine path', async t => {
      const h = jobAt(f, boundary);
      t.after(h.gate.resolve);
      const pending = h.load();
      assert.equal(h.load(), pending, 'same-context load remains single-flight');
      await h.reach.promise;
      const state = h.engine[f.stateKey];
      h.engine[f.doneKey] = h.ctx;
      h.engine.dispose();
      h.engine.dispose();
      assert.equal(h.closes, 1);
      assert.equal(h.signal.aborted, true);
      assert.equal(h.engine.ctx, null);
      assert.equal(h.engine[f.doneKey], null);
      assert.equal(h.engine.init().ctx, null, 'disposed engine cannot reinit');
      assert.equal(state.ctx, null);
      assert.equal(state.loading.size, 0);
      assert.equal(state.buffers.size, 0);
      h.gate.resolve();
      assert.equal(await pending, null);
      assert.deepEqual(h.seen, calls, 'no body/decode/crossfade once owner retires');
      assert.equal(state.buffers.size, 0);
      assert.equal(state.failed.size, 0);
      assert.equal(state.cancels.size, 0);
      assert.equal(await h.load(), null, 'no new request after dispose');
    });
  }

  test(f.stateKey + ' disposal of borrowed context discards late rejection without closing it', async () => {
    const h = jobAt(f, 'decode', { borrowed: true });
    const pending = h.load();
    await h.reach.promise;
    const state = h.engine[f.stateKey];
    const priorWarn = console.warn, warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
      h.engine.dispose();
      h.gate.reject(new Error('late decode rejection'));
      assert.equal(await pending, null);
      assert.equal(h.ctx.state, 'running');
      assert.equal(h.closes, 0);
      assert.equal(h.signal.aborted, true);
      assert.equal(state.failed.size, 0, 'stale failure must not poison retry state');
      assert.equal(warnings.length, 0);
    } finally {
      console.warn = priorWarn;
    }
  });

  test(f.stateKey + ' stopAll preserves an in-flight load and an independent new engine remains usable', async () => {
    const old = jobAt(f, 'decode');
    const pending = old.load();
    await old.reach.promise;
    old.engine.stopAll(0);
    assert.equal(old.signal.aborted, false);
    old.gate.resolve();
    assert.notEqual(await pending, null);
    assert.equal(old.engine[f.stateKey].buffers.has(f.key), true);
    const state = old.engine[f.stateKey];
    old.engine.dispose();
    assert.equal(state.buffers.size, 0, 'release already cached buffers too');
    const current = jobAt(f, null);
    const result = await current.load();
    assert.ok(result);
    assert.equal(current.engine[f.stateKey].buffers.get(f.key), result);
    current.engine.dispose();
  });
}

test('real init schedules both recording preloads, disposal cancels them without touching the borrowed context', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const node = () => ({ gain: {}, frequency: {}, Q: {}, connect() {} });
  const ctx = { currentTime: 0, state: 'running', destination: node(),
    createGain: node, createConvolver: node, createBiquadFilter: node, async decodeAudioData() { throw new Error('unexpected decode'); } };
  const engine = new Engine({ context: ctx, music: false, raw: true });
  engine._installUnlock = engine._warm = () => {};
  const pending = [];
  engine._ownerSfxFetcher = (_url, options) => {
    const job = deferred();
    pending.push({ job, signal: options.signal });
    return job.promise;
  };
  engine._matchRecordingsFetcher = async () => { throw new Error('unexpected match preload'); };
  assert.equal(engine.init().ready, true);
  assert.equal(pending.length, 2, 'only the two immediate title requests were issued');
  assert.notEqual(engine._ownerSfxTimer, null);
  assert.notEqual(engine._matchRecordingsTimer, null);
  const aborted = [...engine._ownerSfx.loading.values()];
  engine.dispose();
  t.mock.timers.tick(3000);
  for (const { job, signal } of pending) {
    assert.equal(signal.aborted, true);
    job.resolve({ ok: true, arrayBuffer() { throw new Error('unexpected read'); } });
  }
  assert.deepEqual(await Promise.all(aborted), [null, null]);
  assert.equal(engine._ownerSfxTimer, null);
  assert.equal(engine._matchRecordingsTimer, null);
  assert.equal(engine._matchRecordings, undefined);
  assert.equal(ctx.state, 'running');
  assert.equal(pending.length, 2);
});

const nextTurn = () => new Promise(resolve => setImmediate(resolve, 'still pending'));

for (const [key, rejects] of [['title_press', false], ['title_follow', true]]) {
  test('retiring one owner releases its shared title prefetch waiter; another owner survives ' + (rejects ? 'failure' : 'success'), async t => {
    const shared = deferred(), seen = [];
    const name = OWNER_SFX[key].file;
    let sharedCalls = 0, sharedSignal;
    prefetchOwnerSfx([key], (_url, options) => {
      sharedCalls++;
      sharedSignal = options.signal;
      return shared.promise;
    });
    t.after(() => shared.resolve({ ok: false }));
    const buffer = { duration: OWNER_SFX[key].seconds };
    const engine = label => {
      const e = new Engine();
      e.ctx = { state: 'running', async decodeAudioData(bytes) {
        seen.push(label + ':decode');
        assert.equal(bytes.byteLength, 1024);
        structuredClone(bytes, { transfer: [bytes] }); // Native decode detaches its input.
        return buffer;
      }, async close() { this.state = 'closed'; } };
      return e;
    };
    const a = engine('A'), b = engine('B');
    const fetcher = label => async href => {
      assert.ok(href.endsWith('/' + name));
      seen.push(label + ':own fetch');
      return { ok: true, async arrayBuffer() { return new ArrayBuffer(1024); } };
    };
    const retired = loadOwnerSfx(a, key, { fetcher: fetcher('A') });
    const live = loadOwnerSfx(b, key, { fetcher: fetcher('B') });
    assert.equal(await Promise.race([live, nextTurn()]), 'still pending');
    assert.equal(sharedCalls, 1);
    assert.equal(sharedSignal, undefined, 'borrowing never makes the shared request abortable by an engine');

    a.dispose();
    assert.equal(await Promise.race([retired, nextTurn()]), null, 'do not wait for the shared request or its timeout');
    assert.equal(await Promise.race([live, nextTurn()]), 'still pending', 'do not stop the other owner');
    assert.deepEqual(seen, []);
    assert.equal(a._ownerSfx.loading.size, 0);
    assert.equal(a._ownerSfx.cancels.size, 0);
    assert.equal(a._ownerSfx.buffers.size, 0);

    if (rejects) shared.reject(new Error('synthetic prefetch failure'));
    else shared.resolve({ ok: true, async arrayBuffer() { return new ArrayBuffer(1024); } });
    assert.equal(await live, buffer);
    assert.equal(b._ownerSfx.buffers.get(key), buffer);
    if (!rejects) {
      const c = engine('C');
      assert.equal(await loadOwnerSfx(c, key, { fetcher: fetcher('C') }), buffer, 'later owners also use the completed shared bytes');
      c.dispose();
    }
    assert.deepEqual(seen, rejects ? ['B:own fetch', 'B:decode'] : ['B:decode', 'C:decode']);
    assert.equal(sharedCalls, 1);
    b.dispose();
  });
}
