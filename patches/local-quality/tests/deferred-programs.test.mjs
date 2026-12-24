import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDeferredPrograms, PROGRAM_WAIT_MS } from '../deferred-programs.mjs';
import { adaptResourceSource } from '../resource-adapter.mjs';

function setup() {
  let clock = 0;
  const scene = {}, root = { parent: scene }, renderer = {};
  const G = { scene, match: { state: 'playing' }, actors: [{ character: { root } }] };
  const pending = installDeferredPrograms(renderer, G, () => clock);
  return { G, scene, root, renderer, pending, program: { ready: false, isReady() { return this.ready; } }, tick: ms => { clock += ms; } };
}

test('an effect waits for its program without blocking, then is drawn', () => {
  const s = setup(), fx = { parent: s.scene };
  assert.equal(s.renderer._iwProgramPending, s.pending);
  assert.equal(s.pending(s.program, s.scene, fx), true);
  s.tick(100);
  assert.equal(s.pending(s.program, s.scene, fx), true);
  s.program.ready = true;
  assert.equal(s.pending(s.program, s.scene, fx), false);
  assert.deepEqual(s.pending.stats, { programs: 1, draws: 2 });
});

test('what must not be lost is drawn at once: other scenes, loading, the stage and characters', () => {
  const s = setup(), fx = { parent: s.scene };
  assert.equal(s.pending(s.program, {}, fx), false, 'paint splats, shadow maps and full-screen passes');
  assert.equal(s.pending(s.program, s.scene, { parent: { name: 'native-source-display' } }), false, 'stage');
  assert.equal(s.pending(s.program, s.scene, { parent: { parent: s.root } }), false, 'character part');
  s.G.match.state = 'intro';
  assert.equal(s.pending(s.program, s.scene, fx), false, 'not playing');
  s.G.match = null;
  assert.equal(s.pending(s.program, s.scene, fx), false, 'no match');
});

test('a program that never reports completion is drawn after the bound', () => {
  const s = setup(), fx = { parent: s.scene };
  assert.equal(s.pending(s.program, s.scene, fx), true);
  s.tick(PROGRAM_WAIT_MS + 1);
  assert.equal(s.pending(s.program, s.scene, fx), false);
});

test('installing twice keeps one decision, and no renderer is not an error', () => {
  const s = setup();
  assert.equal(installDeferredPrograms(s.renderer, s.G), s.pending);
  assert.equal(installDeferredPrograms(null, s.G), null);
});

test('the bundled Three.js asks before it waits for the uniforms, and skips the whole draw', () => {
  const rel = 'vendor/three/build/three.module.js';
  const source = fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
  const code = adaptResourceSource(rel, source, (text, from, to, label) => {
    assert.equal(text.split(from).length, 2, label);
    return text.replace(from, () => to);
  });
  const ask = code.indexOf('_this._iwProgramPending( program, scene, object ) === true ) return null;');
  const wait = code.indexOf('const p_uniforms = program.getUniforms()');
  assert.ok(ask > 0 && ask < wait);
  assert.equal(code.slice(ask, wait).includes('useProgram'), false);
  const draw = code.slice(code.indexOf('const program = setProgram( camera, scene, geometry, material, object );'));
  assert.match(draw.slice(0, 200), /if \( program === null \) return;\s+state\.setMaterial/);
});
