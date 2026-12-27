import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { installTwoPassPrograms } from '../two-pass-programs.mjs';
import { canvasStandIn, quiet, webglStandIn } from './webgl-stand-in.fixture.mjs';

function world(patched) {
  const { gl, log } = webglStandIn();
  const renderer = new THREE.WebGLRenderer({ canvas: canvasStandIn(), context: gl });
  const installed = patched ? installTwoPassPrograms(renderer) : null;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.z = 5;
  const sun = new THREE.DirectionalLight(); scene.add(sun);
  const geometry = new THREE.BoxGeometry();
  const mesh = (options, x) => {
    const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial(options)); m.position.x = x; scene.add(m);
    return m;
  };
  const glass = mesh({ transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.4 }, -0.5);
  const pane = mesh({ transparent: true, side: THREE.DoubleSide, opacity: 0.6, roughness: 0.2 }, 0.5);
  const wall = mesh({ color: 0x336699 }, 1), film = mesh({ transparent: true, opacity: 0.5 }, 1.5);
  const second = new THREE.Mesh(geometry, glass.material); second.position.x = -1; scene.add(second);
  for (const m of [glass, pane]) {
    const own = m.material.customProgramCacheKey; m.material.tint = 0;
    m.material.customProgramCacheKey = function () { return own.call(this) + this.tint; };
    m.material.onBeforeCompile = s => { s.fragmentShader += '\n// tint ' + m.material.tint; };
  }
  const frame = () => { log.length = 0; renderer.render(scene, camera); return log.slice(); };
  return { renderer, installed, scene, camera, sun, glass, pane, wall, film, second, geometry, frame, log };
}

test('the halves of a glass draw reach WebGL exactly as before', () => quiet(() => {
  const a = world(false), b = world(true);
  for (let i = 0; i < 6; i++) {
    const before = b.installed.stats.reused;
    assert.deepEqual(b.frame(), a.frame(), 'frame ' + i);
    // Three draws of glass, two halves each; the first two frames learn them.
    if (i > 1) assert.equal(b.installed.stats.reused - before, 6);
  }
  assert(a.log.some(l => l.startsWith('useProgram')) && a.log.filter(l => l.startsWith('draw')).length === 8);
  assert.equal(b.glass.material.side, THREE.DoubleSide);
}));

test('whatever selects another program still does, for both halves', () => quiet(() => {
  const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1); texture.needsUpdate = true;
  const changes = {
    map: w => { w.glass.material.map = texture; w.glass.material.needsUpdate = true; },
    mapUnmarked: w => { w.pane.material.map = texture; },
    alphaTest: w => { w.glass.material.alphaTest = 0.5; },
    color: w => { w.glass.material.color.set(0x123456); },
    opacity: w => { w.pane.material.opacity = 0.9; },
    key: w => { w.glass.material.tint = 7; },
    defines: w => { w.pane.material.defines.EXTRA = 1; },
    light: w => { w.scene.add(new THREE.PointLight()); },
    fog: w => { w.scene.fog = new THREE.Fog(0xffffff, 1, 10); },
    fogOff: w => { w.scene.fog = null; },
    toneMapping: w => { w.renderer.toneMapping = THREE.ACESFilmicToneMapping; },
    single: w => { w.glass.material.forceSinglePass = true; w.glass.material.needsUpdate = true; },
    twice: w => { w.glass.material.forceSinglePass = false; w.glass.material.needsUpdate = true; },
    front: w => { w.pane.material.side = THREE.FrontSide; w.pane.material.needsUpdate = true; },
    frontAgain: w => { w.pane.material.dithering = true; w.pane.material.needsUpdate = true; },
    back: w => { w.pane.material.side = THREE.BackSide; w.pane.material.dithering = false; w.pane.material.needsUpdate = true; },
    double: w => { w.pane.material.side = THREE.DoubleSide; w.pane.material.needsUpdate = true; },
    opaque: w => { w.glass.material.transparent = false; w.glass.material.needsUpdate = true; },
    glass: w => { w.glass.material.transparent = true; w.glass.material.needsUpdate = true; },
    shadow: w => { w.renderer.shadowMap.enabled = true; w.sun.castShadow = true; w.wall.castShadow = true; w.pane.receiveShadow = true; },
    hidden: w => { w.glass.visible = false; },
  };
  const a = world(false), b = world(true);
  for (let i = 0; i < 3; i++) assert.deepEqual(b.frame(), a.frame());
  for (const [name, change] of Object.entries(changes)) {
    change(a); change(b);
    for (let i = 0; i < 4; i++) assert.deepEqual(b.frame(), a.frame(), name + ' ' + i);
  }
  assert(b.installed.stats.reused > 100);
}));

test('one glass material shared by ordinary, instanced and skinned meshes', () => quiet(() => {
  const a = world(false), b = world(true);
  for (const w of [a, b]) {
    const instanced = new THREE.InstancedMesh(w.geometry, w.glass.material, 2);
    for (let i = 0; i < 2; i++) instanced.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i, 0, -1));
    const skin = w.geometry.clone(), n = skin.attributes.position.count;
    skin.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
    skin.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => +(i % 4 === 0)), 4));
    const skinned = new THREE.SkinnedMesh(skin, w.glass.material), bone = new THREE.Bone();
    skinned.add(bone); skinned.bind(new THREE.Skeleton([bone])); skinned.frustumCulled = instanced.frustumCulled = false;
    w.scene.add(instanced, skinned);
    Object.assign(w, { instanced, skinned });
  }
  const changes = {
    all: () => {},
    onlyInstanced: w => { w.glass.visible = w.second.visible = w.skinned.visible = false; },
    onlyOrdinary: w => { w.glass.visible = true; w.instanced.visible = false; },
    onlySkinned: w => { w.glass.visible = false; w.skinned.visible = true; },
    instancedAgain: w => { w.skinned.visible = false; w.instanced.visible = true; },
    instanceColor: w => { w.instanced.setColorAt(0, new THREE.Color(1, 0, 0)); },
    reordered: w => { w.glass.visible = w.skinned.visible = true; w.instanced.renderOrder = -1; },
  };
  for (const [name, change] of Object.entries(changes)) {
    change(a); change(b);
    for (let i = 0; i < 4; i++) assert.deepEqual(b.frame(), a.frame(), name + ' ' + i);
  }
  assert(b.installed.stats.reused > 0);
}));

test('a restored context learns its programs again', () => quiet(() => {
  const a = world(false), b = world(true);
  for (const w of [a, b]) {
    for (let i = 0; i < 4; i++) w.frame();
    const before = w.renderer.properties;
    w.renderer.domElement.send('webglcontextlost'); w.renderer.domElement.send('webglcontextrestored');
    assert.notEqual(w.renderer.properties, before);
  }
  const { reused } = b.installed.stats;
  for (let i = 0; i < 4; i++) assert.deepEqual(b.frame(), a.frame(), 'frame ' + i);
  assert(b.installed.stats.reused > reused);
}));

test('one renderer is wrapped once', () => quiet(() => {
  const w = world(true), wrapped = w.renderer.renderBufferDirect;
  assert.equal(installTwoPassPrograms(w.renderer), w.installed);
  assert.equal(w.renderer.renderBufferDirect, wrapped);
  assert.equal(installTwoPassPrograms(null), null);
  assert.equal(installTwoPassPrograms({}), null);
}));

// Shadows and lights as in a match: a skinned and a rigid caster, one light.
function shadows(patched) {
  const { gl, log } = webglStandIn([['directionalShadowMatrix[0]', 0x8B5C], ['bindMatrix', 0x8B5C]]);
  const renderer = new THREE.WebGLRenderer({ canvas: canvasStandIn(), context: gl });
  const installed = patched ? installTwoPassPrograms(renderer) : null;
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100), sun = new THREE.DirectionalLight();
  camera.position.z = 5; sun.position.set(1, 3, 2); sun.castShadow = true; scene.add(sun);
  const geometry = new THREE.BoxGeometry(), skin = geometry.clone(), n = skin.attributes.position.count;
  skin.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  skin.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => +(i % 4 === 0)), 4));
  const materials = [0, 1, 2].map(i => new THREE.MeshStandardMaterial({ roughness: 0.2 + i / 10, dithering: i === 2 }));
  const actors = [0, 1, 2].map(i => {
    const body = new THREE.SkinnedMesh(skin, materials[i]), bone = new THREE.Bone(), weapon = new THREE.Mesh(geometry, materials[(i + 1) % 3]);
    body.add(bone); body.bind(new THREE.Skeleton([bone])); body.frustumCulled = false; body.position.x = i - 1; weapon.position.y = i / 4;
    for (const o of [body, weapon]) o.castShadow = o.receiveShadow = true;
    scene.add(body, weapon);
    return { body, weapon };
  });
  // What the program sees at each draw, whether or not the value was sent again.
  const seenAtDraws = () => {
    const values = new Map(), rows = []; let program = '';
    for (const line of [...history, ...log]) {
      const [, call, args] = /^(\w+)\((.*)\)$/s.exec(line);
      if (call === 'useProgram') program = args;
      else if (call.startsWith('uniform')) values.set(program + args.split('|')[0], line);
      else rows.push(call.startsWith('draw') ? [line, program, ...[...values].filter(([k]) => k.startsWith(program)).map(([, v]) => v).sort()].join() : line);
    }
    return rows;
  };
  const history = [];
  const frame = () => { history.push(...log.splice(0)); renderer.render(scene, camera); return log.slice(); };
  return { renderer, installed, scene, camera, sun, actors, geometry, frame, seenAtDraws };
}
const matrices = lines => lines.filter(l => l.includes('directionalShadowMatrix'));

test('casters of both kinds and unchanged shadow matrices draw the same picture', () => quiet(() => {
  const a = shadows(false), b = shadows(true);
  let was = 0, now = 0;
  const frames = {
    still: () => {},
    sun: w => { w.sun.position.x += 1; },
    casters: w => { w.actors[0].weapon.castShadow = w.actors[1].body.castShadow = false; },
    depthSide: w => { w.actors[2].weapon.material.side = THREE.DoubleSide; w.actors[2].weapon.material.needsUpdate = true; },
    light: w => { const l = new THREE.DirectionalLight(); l.castShadow = true; w.scene.add(l); },
    unlit: w => { w.sun.castShadow = false; },
    lit: w => { w.sun.castShadow = true; w.sun.position.y = 5; },
    clipping: w => { w.renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 9)]; },
    alphaMap: w => { const t = new THREE.DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true;
      const m = w.actors[1].weapon.material; m.alphaMap = t; m.alphaTest = 0.5; m.needsUpdate = true; },
  };
  for (const [name, change] of Object.entries(frames)) {
    change(a); change(b);
    for (let i = 0; i < 3; i++) {
      const x = a.frame(), y = b.frame();
      assert.deepEqual(b.seenAtDraws(), a.seenAtDraws(), name + ' ' + i);
      was += matrices(x).length; now += matrices(y).length;
    }
  }
  assert(now > 0 && now < was / 2, now + ' of ' + was);
  assert(b.installed.stats.reused > 20, 'reused ' + b.installed.stats.reused);
}));
