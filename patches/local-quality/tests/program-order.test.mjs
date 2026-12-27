import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installProgramOrder } from '../program-order.mjs';
import { canvasStandIn, quiet, webglStandIn } from './webgl-stand-in.fixture.mjs';

// Players made of three parts, each part with a program of its own.
function world(patched) {
  const { gl, log } = webglStandIn();
  const renderer = new THREE.WebGLRenderer({ canvas: canvasStandIn(), context: gl });
  const installed = patched ? installProgramOrder(renderer) : null;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100), geometry = new THREE.BoxGeometry();
  camera.position.z = 5; scene.add(new THREE.DirectionalLight());
  const stage = new THREE.Group(); stage.name = 'native-source-display'; scene.add(stage);
  const drawn = [];
  const add = (name, part, options = {}, parent = scene) => {
    const material = new THREE.MeshStandardMaterial(options);
    material.customProgramCacheKey = () => part;
    material.onBeforeCompile = s => { s.fragmentShader += '\n// ' + part; };
    const mesh = new THREE.Mesh(geometry, material); mesh.name = name; mesh.onBeforeRender = () => drawn.push(name);
    parent.add(mesh);
    return mesh;
  };
  const player = i => ['skin', 'cloth', 'hair'].map(part => add(part + i, part));
  const frame = () => { drawn.length = log.length = 0; renderer.render(scene, camera); return drawn.join(' '); };
  const switches = () => log.filter(l => l.startsWith('useProgram')).length;
  return { renderer, installed, scene, stage, add, player, frame, switches, log, drawn };
}
const both = build => { const a = world(false), b = world(true); build(a); build(b); for (const w of [a, b]) { w.frame(); w.frame(); } return [a, b]; };

test('players share each program once and keep the order of their parts', () => quiet(() => {
  const [a, b] = both(w => { for (let i = 0; i < 3; i++) w.player(i); });
  assert.equal(a.frame(), 'skin0 cloth0 hair0 skin1 cloth1 hair1 skin2 cloth2 hair2');
  assert.equal(b.frame(), 'skin0 skin1 skin2 cloth0 cloth1 cloth2 hair0 hair1 hair2');
  assert.deepEqual([a.switches(), b.switches()], [9, 3]);
  b.installed.setEnabled(false);
  assert.equal(b.frame(), a.frame());
}));

test('draws whose place matters stay put and nothing crosses them', () => quiet(() => {
  const special = {
    ghost: { depthWrite: false, depthFunc: THREE.GreaterDepth, blending: THREE.CustomBlending }, offset: { polygonOffset: true },
    stencil: { stencilWrite: true }, test: { depthTest: false }, additive: { blending: THREE.AdditiveBlending }, colorless: { colorWrite: false },
    coverage: { alphaToCoverage: true },
  };
  for (const [name, options] of Object.entries(special)) {
    const [a, b] = both(w => { w.player(0); w.player(1); w.add(name, 'skin', options); w.player(2); w.player(3); });
    assert.equal(b.frame(), 'skin0 skin1 cloth0 cloth1 hair0 hair1 ' + name + ' skin2 skin3 cloth2 cloth3 hair2 hair3', name);
    assert.equal(a.frame().split(' ')[6], name);
  }
  const [, stage] = both(w => { w.player(0); w.player(1); w.add('wall0', 'skin', {}, w.stage); w.add('wall1', 'cloth', {}, w.stage); w.add('wall2', 'skin', {}, w.stage); w.player(2); });
  assert.equal(stage.frame(), 'skin0 skin1 cloth0 cloth1 hair0 hair1 wall0 wall1 wall2 skin2 cloth2 hair2');
  const [, ordered] = both(w => { w.player(0); w.player(1); for (const m of w.player(2)) m.renderOrder = 1; for (const m of w.player(3)) m.renderOrder = -1; });
  assert.equal(ordered.frame(), 'skin3 cloth3 hair3 skin0 skin1 cloth0 cloth1 hair0 hair1 skin2 cloth2 hair2');
  const [glass, sorted] = both(w => { w.player(0); w.player(1); for (let i = 0; i < 4; i++) w.add('glass' + i, i % 2 ? 'skin' : 'cloth', { transparent: true }).position.z = i / 8; });
  assert.equal(sorted.frame().split(' ').slice(6).join(), glass.frame().split(' ').slice(6).join());
}));

test('the same draws are made, whichever players come and go', () => quiet(() => {
  const [a, b] = both(w => { for (let i = 0; i < 4; i++) w.players = [...w.players || [], w.player(i)]; });
  for (let i = 0; i < 12; i++) {
    for (const w of [a, b]) { w.players[i % 4].forEach(m => { m.visible = !m.visible; }); if (i === 5) w.players.push(w.player(4)); }
    assert.deepEqual(b.frame().split(' ').sort(), a.frame().split(' ').sort());
    assert.equal(new Set(b.drawn).size, b.drawn.length);
  }
}));

test('a restored context is ordered again, and one renderer is wrapped once', () => quiet(() => {
  const [, w] = both(x => { x.player(0); x.player(1); });
  const { render } = w.renderer;
  assert.equal(installProgramOrder(w.renderer), w.installed); assert.equal(w.renderer.render, render);
  const before = w.renderer.renderLists;
  w.renderer.domElement.send('webglcontextlost'); w.renderer.domElement.send('webglcontextrestored');
  assert.notEqual(w.renderer.renderLists, before);
  w.frame(); // compiles the programs again
  assert.equal(w.frame(), 'skin0 skin1 cloth0 cloth1 hair0 hair1');
  assert.equal(installProgramOrder(null), null); assert.equal(installProgramOrder({}), null);
}));
