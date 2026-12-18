import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MAIN_WEAPON_CATALOG } from '../runtime/main-weapon-catalog-data.mjs';
import {
  CHARGER_PREBUILT_CLIPS,
  chargerClipSpec,
  chargerClipCached,
  chargerClipPreload,
  disposeChargerClips,
} from '../runtime/audio/charger-charge-clips.mjs';
import {
  prewarmChargerRise,
  playChargerRise,
  chargerRecordedStatus,
  disposeChargerRise,
} from '../runtime/audio/charger-charge-rise.mjs';
import { playProgressCharge } from '../runtime/audio/progress-charge-playback.mjs';

function makeAudioEnv() {
  const sources = [];
  const gains = [];
  const ctx = {
    state: 'running',
    sampleRate: 44100,
    currentTime: 1,
    async decodeAudioData(bytes) {
      // Decode duration encoded in test payload header or default 2.0s.
      const view = new DataView(bytes);
      const dur = view.byteLength >= 8 && view.getFloat64(0) > 0.2 && view.getFloat64(0) < 4
        ? view.getFloat64(0)
        : 2.0;
      const len = Math.round(dur * 44100);
      const data = new Float32Array(len);
      return {
        duration: dur,
        sampleRate: 44100,
        length: len,
        numberOfChannels: 2,
        getChannelData: () => data,
      };
    },
    createBufferSource() {
      const rate = {
        value: 1,
        calls: [],
        cancelScheduledValues() {},
        setValueAtTime(v) { this.value = v; this.calls.push(v); },
      };
      const s = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: rate,
        connect() {},
        disconnect() {},
        start(when, offset, span) { this.started = { when, offset, span }; },
        stop(when) { this.stopped = when; },
      };
      sources.push(s);
      return s;
    },
    createGain() {
      const g = {
        gain: {
          value: 0,
          setValueAtTime(v) { this.value = v; },
          linearRampToValueAtTime(v) { this.value = v; },
          cancelScheduledValues() {},
        },
        connect() {},
        disconnect() {},
      };
      gains.push(g);
      return g;
    },
  };
  return { ctx, sfxIn: { connect() {} }, sources, gains };
}

test('all 5 pre-built Charger MP3 clips exist on disk as bounded valid MP3 files', () => {
  const entries = Object.values(CHARGER_PREBUILT_CLIPS);
  assert.equal(entries.length, 5);
  for (const spec of entries) {
    const fileUrl = new URL('../runtime/audio/charger-charge-clips/' + spec.file, import.meta.url);
    const bytes = fs.readFileSync(fileUrl);
    assert.ok(bytes.length >= 4000 && bytes.length <= 100 * 1024, `${spec.file} size=${bytes.length}`);
    // Valid MP3 frame sync (0xFF 0xFB / 0xF3 / 0xFA / 0xE0+) or ID3 header.
    const isMp3Sync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    assert.ok(isMp3Sync || isId3, `${spec.file} must start with valid MP3 sync or ID3`);
  }
});

test('every catalog Charger maps either to native 60F source or a pre-built clip', () => {
  const chargers = MAIN_WEAPON_CATALOG.records.filter(r => r.family === 'charger');
  assert.ok(chargers.length >= 8);
  for (const r of chargers) {
    const frames = r.parameters?.WeaponParam?.ChargeFrameFullCharge ?? 60;
    const chargeTime = frames / 60;
    if (frames === 60) {
      assert.equal(chargerClipSpec(chargeTime), null, `${r.id} (60F) uses unmodified native source`);
    } else {
      const spec = chargerClipSpec(chargeTime);
      assert.ok(spec, `${r.id} (${frames}F) must have a pre-built clip`);
      assert.equal(spec.frames, frames);
    }
  }
});

test('prewarmChargerRise loads pre-built clip without spawning a Worker and plays at exact 1x', async () => {
  const env = makeAudioEnv();
  const fetchedUrls = [];
  const makePayload = dur => {
    const buf = new ArrayBuffer(12000);
    new DataView(buf).setFloat64(0, dur);
    return buf;
  };
  const fetcher = async url => {
    fetchedUrls.push(String(url));
    const dur = String(url).includes('eliter') ? 1.90 : String(url).includes('bamboo') ? 0.44 : 0.94;
    return { ok: true, status: 200, arrayBuffer: async () => makePayload(dur) };
  };

  for (const [weaponId, frames] of [['s3-charger-light', 20], ['s3-charger-quick', 45], ['s3-charger-long', 92]]) {
    const chargeTime = frames / 60;
    const ok = await prewarmChargerRise(env, { weaponId, chargeTime, fetcher });
    assert.equal(ok, true, `${weaponId} prewarm succeeds`);
    assert.ok(chargerClipCached(env.ctx, chargeTime), `${weaponId} cached as pre-built clip`);

    const handle = playChargerRise(env, { weaponId, chargeTime, volume: 0.55 });
    assert.ok(handle?.playing, `${weaponId} plays from pre-built clip`);
    const src = env.sources.at(-1);
    assert.equal(src.playbackRate.value, 1, `${weaponId} stays at exact 1x pitch`);
    assert.equal(src.started.offset, 0, `${weaponId} starts at offset 0`);
    assert.ok(Math.abs(src.started.span - 1.215 * chargeTime) < 0.002, `${weaponId} duration matches exact target`);
    handle.stop(0.02);
  }
  assert.equal(fetchedUrls.length, 3, 'each distinct clip fetched once');
  assert.equal(chargerRecordedStatus(env.ctx).prebuilt, 3);

  disposeChargerRise(env.ctx);
  assert.equal(chargerClipCached(env.ctx, 92 / 60), null, 'dispose clears pre-built clip cache');
  disposeChargerClips(env.ctx);
});

test('playProgressCharge stays locked at 1.0x without guard-loop wrap during normal pre-built charge', () => {
  const env = makeAudioEnv();
  const chargeTime = 45 / 60; // Squiffer 0.75s
  const length = 1.215 * chargeTime;
  const buf = {
    duration: length + 0.03,
    sampleRate: 44100,
    length: Math.round((length + 0.03) * 44100),
    numberOfChannels: 2,
    getChannelData: () => new Float32Array(100),
  };
  const h = playProgressCharge(env, buf, { offset: 0, length, chargeTime, progress: 0.016, volume: 0.55 });
  const src = env.sources[0];
  let p = 0.016;
  for (let i = 1; i <= 40; i++) {
    env.ctx.currentTime += 1 / 60;
    p = Math.min(0.95, p + (1 / 60) / chargeTime);
    h.set({ progress: p });
    assert.ok(src.loopEnd <= chargeTime + 1e-6, 'guard loop never crosses into completion tail');
  }
  assert.equal(src.playbackRate.calls.length, 0, 'normal steady charge requires zero realtime rate changes');
  assert.equal(src.playbackRate.value, 1, 'rate remains locked at exact 1.0x');
  h.stop();
});
