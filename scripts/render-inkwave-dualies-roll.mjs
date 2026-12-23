#!/usr/bin/env node
// Frame-by-frame contact sheet of the actual Dualies slide on the built site:
// real Actor/WeaponRunner/Physics/Character on a flat floor, fixed 60 Hz ticks.
// Usage: node scripts/render-inkwave-dualies-roll.mjs --site _site --out DIR
//   [--dir right|left|forward|back] [--view side|front|back|three] [--from N] [--count N]
//   [--step N] [--weapon dualies] [--outfit 0] [--no-hold] [--size 300]
// The sheet is INKWAVE evidence only; it does not measure the retail game.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const arg = (key, def) => { const i = process.argv.indexOf('--' + key); return i < 0 ? def : process.argv[i + 1]; };
const site = fs.realpathSync(arg('site', '_site')), out = path.resolve(arg('out', '.ci-scratch/dualies-roll'));
const options = {
  dir: arg('dir', 'right'), view: arg('view', 'side'), from: Number(arg('from', 0)), count: Number(arg('count', 30)),
  step: Number(arg('step', 1)), weapon: arg('weapon', 'dualies'), outfit: Number(arg('outfit', 0)),
  hold: !process.argv.includes('--no-hold'), size: Number(arg('size', 300)), species: arg('species', 'inkling'),
  cols: Number(arg('cols', 6)), hair: Number(arg('hair', 0)), pitch: Number(arg('pitch', 0)), sweep: Number(arg('sweep', 0)),
  repeat: Number(arg('repeat', 0)), release: Number(arg('release', 0)), walk: Number(arg('walk', 0)), fov: Number(arg('fov', 24)),
};
fs.mkdirSync(out, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json')));
const prefix = `/_versions/${manifest.build.revision}/`;
const server = http.createServer((req, res) => {
  if (req.url === '/review') {
    res.setHeader('content-type', 'text/html');
    res.end(`<html><head><link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"${prefix}vendor/three/build/three.module.js","three/addons/":"${prefix}vendor/three/jsm/"}}</script></head><body style="margin:0"></body></html>`);
    return;
  }
  const file = path.resolve(site, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(site + '/') || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  // --source: try pose-table edits without a rebuild (this module has no build-time adapter).
  if (process.argv.includes('--source') && file.endsWith('/dualies-slide-pose.mjs')) {
    res.setHeader('content-type', 'text/javascript');
    res.end(fs.readFileSync(new URL('../patches/splatoon3/runtime/dualies-slide-pose.mjs', import.meta.url))); return;
  }
  res.setHeader('content-type', /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
let browser; const errors = [];
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => { let s = 20261222; Math.random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; }; });
  await page.goto(`http://127.0.0.1:${server.address().port}/review`);
  const result = await page.evaluate(async ({ prefix, o }) => {
    const THREE = await import('three'), { install } = await import(prefix + 'patches/splatoon3/runtime/install.mjs');
    const { Level } = await import(prefix + 'src/world/level.js');
    const profile = await fetch(prefix + 'patches/splatoon3/profile.json').then(r => r.json()), api = install(profile), { G } = api;
    const hz = 60, size = o.size;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(size, size); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#cfd6df');
    scene.add(new THREE.HemisphereLight(0xffffff, 0x77808d, 1.9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.6); sun.position.set(-3, 6, 4); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    for (const k of ['left', 'bottom']) sun.shadow.camera[k] = -8; for (const k of ['right', 'top']) sun.shadow.camera[k] = 8; scene.add(sun);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: .9 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    // GridHelper is tree-shaken out of the production three.js, so draw 0.5 m tiles with plain boxes.
    const line = new THREE.MeshBasicMaterial({ color: 0x858c96 });
    for (let i = -20; i <= 20; i++) for (const turn of [0, 1]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(turn ? 20 : .012, turn ? .012 : 20), line);
      bar.rotation.x = -Math.PI / 2; bar.position.set(turn ? 0 : i * .5, .002, turn ? i * .5 : 0); scene.add(bar);
    }
    const camera = new THREE.PerspectiveCamera(o.fov, 1, .05, 200);
    const level = new Level({ bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }, spawnPads: [[-90, 0, 0], [90, 0, 0]], spawnBarrier: 0, half: [], single: [{ kind: 'box', min: [-100, -.5, -100], max: [100, 0, 100] }] });
    Object.assign(G, { scene, renderer, camera, settings: { quality: 'high' }, mode: 'match', actors: [], time: 0,
      teamColors: [new THREE.Color('#d9d62a'), new THREE.Color('#484ce8')], match: { state: 'playing', playing: () => true }, level, paint: { sample: () => 1, splat: () => 0 } });
    G.physics = new api.Physics(level); G.projectiles = new api.Projectiles(scene); G.fx = new api.FX(scene, { quality: 1 }); G.fx.setCollider(() => null);
    const a = new api.Actor({ team: 0, name: 'roll', isLocal: true, weapon: o.weapon, CharacterClass: api.Character,
      style: { hair: o.hair, skin: 2, outfit: o.outfit, eyes: 0, species: o.species } }), ch = a.character;
    G.actors = [a]; G.local = a; scene.add(ch.root); a.pos.set(0, 0, 0); a._probeGround(); a.invuln = 0;
    ch.root.traverse(m => { if (m.isMesh) m.castShadow = true; });
    const aim = (yaw, pitch) => { a.aimYaw = yaw; a.aimPitch = pitch; a.yaw = yaw; a.aimDir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)); a.aimPoint.copy(a.pos).add(new THREE.Vector3(0, 1, 0)).addScaledVector(a.aimDir, 12); };
    aim(0, o.pitch);
    if (ch._sourceMotionLoader) await ch._sourceMotionLoader; if (ch.sourceMotion?.ready) await ch.sourceMotion.ready;
    // aim is +Z; the actor's right hand is -X
    const D = { right: [-1, 0], left: [1, 0], forward: [0, 1], back: [0, -1] }[o.dir];
    const hooks = (await import(prefix + 'src/fx/fxHooks.js')).initFxHooks(G);
    const step = () => { G.time += 1 / hz; a.update(1 / hz); G.projectiles.update(1 / hz); hooks.update?.(1 / hz); G.fx.update(1 / hz, camera); };
    a.intent.fire = true; for (let i = 0; i < 40; i++) { aim(0, o.pitch); step(); }
    const V = { side: [0, .9, 6.4], front: [-2.6, 1.0, 5.6], back: [2.2, 1.4, -5.8], three: [4.4, 1.5, 4.4], track: [6.2, 1.0, 0] }[o.view];
    const canvas = document.createElement('canvas'), n = o.count, cols = o.cols, rows = Math.ceil(n / cols);
    canvas.width = cols * size; canvas.height = rows * size; const g = canvas.getContext('2d');
    const samples = [], box = new THREE.Box3(), v = new THREE.Vector3();
    const lowest = () => {
      let min = Infinity, at = '';
      for (const [name, b] of Object.entries(ch.bones)) { if (!b?.getWorldPosition) continue; b.getWorldPosition(v); if (v.y < min) { min = v.y; at = name; } }
      let skinMin = Infinity, meshAt = '';
      ch.kid.traverse(m => { if (!m.isMesh || !m.visible || /hair/.test(m.name || m.material?.name || '') || !m.geometry?.attributes?.position) return;
        for (let p = m.parent; p; p = p.parent) if (!p.visible) return;
        const pos = m.geometry.attributes.position, stepI = Math.max(1, Math.floor(pos.count / 500));
        for (let i = 0; i < pos.count; i += stepI) { m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld); if (v.y < skinMin) { skinMin = v.y; meshAt = m.name || m.material?.name || m.uuid.slice(0, 4); } } });
      return { bone: at, boneY: min, skinY: skinMin, mesh: meshAt };
    };
    a.weaponRunner.tryDodge(new THREE.Vector3(D[0], 0, D[1]));
    let idx = 0, yaw = 0;
    for (let f = 1; idx < n; f++) {
      if (o.release && f >= o.release) a.intent.fire = false;
      if (o.repeat && f === o.repeat) { const w = a.weaponRunner; w.tryDodge(new THREE.Vector3(-D[0], 0, -D[1])); }
      if (!o.hold && f > 1) a.intent.fire = false;
      if (o.walk && f >= o.walk) a.intent.move.set(D[0], 0, D[1]);
      yaw += o.sweep / 60; aim(yaw, o.pitch); step();
      if (f - 1 < o.from || (f - 1 - o.from) % o.step) continue;
      ch.root.updateMatrixWorld(true); ch.skeleton?.update?.();
      camera.position.copy(a.pos).add(v.set(...V)); camera.lookAt(a.pos.x, .55, a.pos.z);
      renderer.render(scene, camera);
      const x = (idx % cols) * size, y = Math.floor(idx / cols) * size;
      g.drawImage(renderer.domElement, x, y); g.fillStyle = '#000'; g.fillRect(x, y, 150, 22); g.fillStyle = '#ff0'; g.font = '16px sans-serif';
      const wr = a.weaponRunner, d = wr.dodge || wr.catalogState?.roll;
      const phase = d ? (d.startup > 1e-9 ? 'S' + Math.round((d.startupDur - d.startup) * 60) : 'R' + Math.round(d.t * 60)) : wr.lockT > 0 || wr.s3Turret || wr.catalogState?.turret > 0 ? 'P' : '-';
      g.fillText(`f${f} ${phase} t${(ch.tumble * 57.3).toFixed(0)}`, x + 4, y + 17); idx++;
      samples.push({ f, phase, tumble: ch.tumble, x: a.pos.x, z: a.pos.z, hips: ch.bones.hips.getWorldPosition(new THREE.Vector3()).y, head: ch.bones.head.getWorldPosition(new THREE.Vector3()).y, muzzle: [0, 1].map(h => ch.getMuzzleHand(new THREE.Vector3(), h).toArray().map(x => +x.toFixed(3))), ...lowest() });
    }
    return { png: canvas.toDataURL('image/jpeg', .9), samples, source: ch.sourceMotion?.status, rest: ch.rest.hips.toArray(), legReach: ch.legReach };
  }, { prefix, o: options });
  const name = arg('name', `${options.weapon}-${options.dir}-${options.view}`);
  fs.writeFileSync(path.join(out, name + '.jpg'), Buffer.from(result.png.split(',')[1], 'base64')); delete result.png;
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ revision: manifest.build.revision, options, ...result, errors }, null, 1));
  console.log(name, result.source, 'legReach', result.legReach, 'rest', result.rest, errors.slice(0, 3));
  if (process.argv.includes('--print')) for (const s of result.samples) console.log(s.f, s.phase, (s.tumble * 57.3).toFixed(0), 'x', s.x.toFixed(2), 'hips', s.hips.toFixed(3), 'head', s.head.toFixed(3), 'muzzleY', s.muzzle[0][1], s.muzzle[1][1], 'skin', s.skinY.toFixed(3), s.mesh);
} finally { await browser?.close(); await new Promise(r => server.close(r)); }
