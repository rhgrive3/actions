import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { parse } from '../../loading-cache/vendor/acorn.mjs';
import { sourceChargerHitCue } from '../runtime/audio/combat-hit-classifier.mjs';
import { blasterHitCueKind } from '../runtime/audio/blaster-hit.mjs';
import { fixture } from './source-fixture.mjs';

const raw = fs.readFileSync(new URL('../../../inkwave-public/src/main.js', import.meta.url), 'utf8');
const main = adaptBuildSource('src/main.js', raw);
const ast = parse(main, { ecmaVersion: 'latest', sourceType: 'module' });
const game = ast.body.find(n => n.type === 'ClassDeclaration' && n.id.name === 'Game');
const bind = game.body.body.find(n => n.key.name === '_bindEvents').value.body;
const bindGameEvents = new Function('on', 'G', 't', 'sourceChargerHitCue', 'blasterHitCueKind', main.slice(bind.start + 1, bind.end - 1));

function makeContext(state) {
  const sources = [];
  const value = () => ({
    value: 1,
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    cancelScheduledValues() {},
  });
  const node = () => ({
    connected: false,
    connect() { this.connected = true; },
    disconnect() { this.connected = false; },
  });
  const context = {
    state, currentTime: 8, sampleRate: 48000, sources,
    createGain() { return { ...node(), gain: value() }; },
    createOscillator() {
      return { ...this.createBufferSource(), frequency: value(), detune: value() };
    },
    createBufferSource() {
      const source = {
        ...node(), playbackRate: value(), stops: 0, onended: null,
        start(at) { this.startAt = at; },
        stop(at) {
          this.stops++;
          // V.dispose() calls stop() without a future audio-clock offset.
          this.stopAt = at ?? context.currentTime;
        },
      };
      sources.push(source);
      return source;
    },
    resumeAt(now) {
      this.state = 'running';
      this.currentTime = now;
      return sources.filter(s => s.connected && s.startAt <= now && !(s.stopAt <= now));
    },
  };
  return context;
}

async function setup(state) {
  const f = await fixture({
    productionComposition: true,
    extraExports: `
      export { AudioEngine } from './inkwave-public/src/audio/audio.js';
      export { Match } from './inkwave-public/src/game/match.js';
    `,
  });
  const { G } = f, ctx = makeContext(state);
  const audio = new f.AudioEngine({ seed: 2, music: false });
  audio.ctx = ctx;
  audio.sfxIn = audio.revSend = ctx.createGain();
  G.audio = audio;
  for (const id of ['combat:damage', 'combat:critical', 'combat:splat']) {
    const record = { id, event: 'fire', gain: 1, buffer: { duration: .35, id } };
    // Inject only an already-decoded AudioBuffer stand-in. Keep the real
    // installed sound bank, playback, priority and Voice disposal functions.
    audio.weaponBank().authorized.byEvent.set(id + ':fire', [record]);
  }
  const mkMatch = () => ({ mode: 'turf', attract: false, actors: [], events: [], unsubs: [] });
  const old = mkMatch(), next = mkMatch();
  const owner = { match: old };
  const unsubs = [];
  bindGameEvents.call(owner, (event, fn) => unsubs.push(f.on(event, fn)), G, s => s, sourceChargerHitCue, blasterHitCueKind);
  const attack = (match, gameTime) => {
    owner.match = G.match = match;
    G.time = gameTime;
    const attacker = { isLocal: true, weapon: { id: 'shooter' } };
    const victim = { name: 'opponent' };
    f.emit('hit', { attacker, victim, damage: 35, killed: false, weaponId: 'shooter' });
    f.emit('splatted', { attacker, victim });
  };
  return { f, ctx, audio, old, next, attack, dispose: m => f.Match.prototype.dispose.call(m), close() { for (const un of unsubs) un(); } };
}

for (const state of ['suspended', 'interrupted', 'running']) {
  test(`${state}: Match.dispose stops only the retired match's combat one-shots`, async () => {
    const h = await setup(state);
    try {
      h.attack(h.old, 1);
      assert.deepEqual(h.ctx.sources.map(s => s.buffer?.id), ['combat:damage', 'combat:splat']);
      const retired = h.ctx.sources.slice();
      assert.ok(retired.every(s => s.startAt === 8 && s.connected));
      // Neither unowned/UI feedback nor a new match belongs to the retiring one.
      h.audio.playWeapon('combat:critical', 'fire', { priority: 95 });
      h.attack(h.next, 2);
      const [unowned, ...current] = h.ctx.sources.slice(2);
      assert.equal(current.length, 2);
      h.dispose(h.old);
      h.dispose(h.old); // late duplicate retirement must not touch the new match
      const audible = h.ctx.resumeAt(8.02);
      assert.ok(retired.every(s => s.stops === 1 && !s.connected), 'retired sources stop and disconnect without clock advancement');
      assert.deepEqual(audible, [unowned, ...current]);
      h.attack(h.next, 3);
      assert.equal(h.audio.stats().voices, 5, 'new feedback is still admitted after resume');
      h.dispose(h.next);
      assert.deepEqual(h.ctx.resumeAt(8.03), [unowned], 'new match has its own independent retirement');
    } finally { h.close(); }
  });
}

test('a naturally finished scoped cue is removed from retirement; stopAll still owns unscoped audio', async () => {
  const h = await setup('suspended');
  try {
    h.attack(h.old, 1);
    const [ended, pending] = h.ctx.sources;
    assert.equal(typeof ended.onended, 'function');
    ended.onended();
    assert.equal(ended.stops, 1, 'the mixer finished the first voice naturally');
    h.dispose(h.old);
    assert.equal(ended.stops, 1);
    assert.equal(pending.stops, 1);
    h.audio.playWeapon('combat:critical', 'fire', { priority: 95 });
    h.audio.stopAll();
    assert.equal(h.ctx.resumeAt(8.02).length, 0);
  } finally { h.close(); }
});
