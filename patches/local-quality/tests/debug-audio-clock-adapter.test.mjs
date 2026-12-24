import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptWeaponAudio} from '../../splatoon3/audio-adapter.mjs';

const raw="      this.worker.onerror = () => {\n        const dead = this.worker; this.worker = null;";
const composed="      startedWorker.onerror = () => {\n        if (this.worker !== startedWorker) return;";
const finish="        trace?.finish('worker-error');";
const rel='src/audio/music.js';

// Source tokens only. No source/asset reads, Workers, audio or eval.
function fixture(handlers,streamed=true){
  const grid=streamed
    ? 'if (cur && !element && !(cur instanceof StreamedTrack) && fade > 0 && cur.song.bpm === song.bpm)'
    : 'if (cur && fade > 0 && cur.song.bpm === song.bpm)';
  return [
    "      const src = 'let id=0;onmessage=(e)=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}';",
    '      this.worker.onmessage = tick;',
    '      this.worker.postMessage(0);',
    ...handlers.map(h=>h+'\n        dead?.terminate();\n      };'),
    '  play(track, opts = {}) {',
    'const fade = Math.max(0, opts.fade ?? 1.0);',
    grid,
    'let t0 = now + 0.06, sync = false;',
    'export function noiseBuffer(',
    'const w = new Float32Array(len);',
    "if (kind === 'white') d.set(w);",
    'const tmp = new Float32Array(len);',
    '// Stereo reverb impulse:',
    'export function makeImpulse(',
    '// tanh drive curve',
    'conv.buffer = makeImpulse(ctx, 2.2, 2.4, { seed: 5, bright: 0.7, dark: 0.08 });',
    'const compiled = new Map();',
  ].join('\n');
}

test('raw and composed clock handlers are instrumented once and keep their previous control order',()=>{
  for(const handler of [raw,composed]){
    for(const streamed of [true,false]){
      const out=adaptWeaponAudio(rel,fixture([handler],streamed));
      assert.equal(out.split(finish).length-1,1);
      assert.ok(out.includes(handler+'\n'+finish+'\n        dead?.terminate();'));
      assert.ok(out.includes('else this.worker.postMessage(0);'),'debug-off keeps original message');
      assert.equal(out.split("opts.sync !== false && track !== 'battle_final'").length-1,1);
    }
  }
});

test('missing, duplicated and mixed raw/composed clock owners still fail closed',()=>{
  for(const handlers of [[],[raw,raw],[composed,composed],[raw,composed]]){
    assert.throws(()=>adaptWeaponAudio(rel,fixture(handlers)),/audio adapter anchor: clock failure classification/);
  }
});
