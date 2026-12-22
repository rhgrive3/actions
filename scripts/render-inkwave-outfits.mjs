#!/usr/bin/env node
// Line-up of the wardrobe on the built site: the real Character in every outfit,
// front / back / shoe close-up, one contact sheet per view.
// Usage: node scripts/render-inkwave-outfits.mjs --site _site --out DIR
//   [--views front,back,shoe,side] [--outfits 0,1,2] [--lod hero|game|far] [--size 420] [--name lineup] [--walk]
// INKWAVE evidence only; Nintendo reference pictures are never part of the sheet.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const arg = (key, def) => { const i = process.argv.indexOf('--' + key); return i < 0 ? def : process.argv[i + 1]; };
const site = fs.realpathSync(arg('site', '_site')), out = path.resolve(arg('out', '.ci-scratch/outfits'));
const o = { views: arg('views', 'front,back,shoe').split(','), outfits: arg('outfits', '0,1,2,3,4,5,6,7,8,9').split(',').map(Number),
  lod: arg('lod', 'hero'), size: Number(arg('size', 420)), cols: Number(arg('cols', 5)), species: arg('species', 'inkling'), hair: Number(arg('hair', 3)),
  weapon: arg('weapon', 'shooter'), run: process.argv.includes('--run'), bare: process.argv.includes('--bare'), quality: arg('quality', 'high') };
fs.mkdirSync(out, { recursive: true });
const prefix = `/_versions/${JSON.parse(fs.readFileSync(path.join(site, 'inkwave-build.json'))).build.revision}/`;
const server = http.createServer((req, res) => {
  if (req.url === '/review') {
    res.setHeader('content-type', 'text/html');
    res.end(`<html><head><link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"${prefix}vendor/three/build/three.module.js","three/addons/":"${prefix}vendor/three/jsm/"}}</script></head><body></body></html>`);
    return;
  }
  const file = path.resolve(site, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(site + '/') || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.setHeader('content-type', /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
let browser; const errors = [];
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/review`);
  const result = await page.evaluate(async ({ prefix, o }) => {
    const THREE = await import('three'), { install } = await import(prefix + 'patches/splatoon3/runtime/install.mjs');
    const profile = await fetch(prefix + 'patches/splatoon3/profile.json').then(r => r.json()), api = install(profile), { G } = api;
    G.settings = { ...(G.settings || {}), quality: o.quality };
    const S = o.size, renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(S, S); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true;
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#c9d0d9');
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.0));
    const sun = new THREE.DirectionalLight(0xffffff, 2.8); sun.position.set(-2.5, 5, 4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    for (const k of ['left', 'bottom']) sun.shadow.camera[k] = -1.5; for (const k of ['right', 'top']) sun.shadow.camera[k] = 1.5; scene.add(sun);
    const back = new THREE.DirectionalLight(0xffffff, 1.2); back.position.set(3, 3, -4); scene.add(back);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0xaab0b8, roughness: .9 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    const colors = ['#f26a1b', '#2f55e8', '#ec2f8a', '#1fbf8f', '#d9d62a', '#8a3fe0', '#19b6cf', '#e0303a', '#7fd11f', '#c92fd0'];
    const cam = new THREE.PerspectiveCamera(22, 1, .05, 60);
    const V = { front: [[-.75, .95, 4.1], [0, .69, 0]], back: [[.9, 1.0, -4.0], [0, .69, 0]], side: [[-4.1, .9, .4], [0, .69, 0]], shoe: [[-.95, .5, 1.25], [0, .1, .06]], torso: [[-.5, .95, 1.9], [0, .83, 0]], nape: [[.6, 1.25, -1.8], [0, .85, 0]], sole: [[-.9, .16, -1.2], [0, .1, .03]] };
    const sheets = {}, tris = {};
    for (const v of o.views) { const c = document.createElement('canvas'); c.width = S * o.cols; c.height = S * Math.ceil(o.outfits.length / o.cols); sheets[v] = c; }
    for (let i = 0; i < o.outfits.length; i++) {
      const id = o.outfits[i];
      const ch = new api.Character({ team: 0, color: new THREE.Color(colors[id % 10]), weapon: o.weapon, style: { hair: o.hair, skin: (id * 2) % 6, outfit: id, eyes: id % 6, species: o.species }, seed: id });
      scene.add(ch.root); ch.lod.force = { hero: 0, game: 1, far: 2 }[o.lod] ?? 0;
      if (ch._sourceMotionLoader) await ch._sourceMotionLoader; if (ch.sourceMotion?.ready) await ch.sourceMotion.ready;
      ch.setColor?.(new THREE.Color(colors[id % 10]));
      const s = { vel: new THREE.Vector3(0, 0, o.run ? 5.8 : 0), grounded: true, form: 'kid', yaw: 0, aimYaw: 0, aimPitch: 0 };
      for (let f = 0; f < 50; f++) ch.update(1 / 60, s);
      ch.root.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      for (const v of o.views) {
        cam.position.set(...V[v][0]); cam.lookAt(...V[v][1]); cam.fov = v === 'shoe' || v === 'sole' ? 18 : v === 'torso' || v === 'nape' ? 20 : 22; cam.updateProjectionMatrix();
        for (let k = 0; k < 2; k++) { ch.update(1e-4, s); if (o.bare && ch.weapon?.pivot) ch.weapon.pivot.traverse(m => { if (m.isMesh) m.layers.set(5); }); renderer.render(scene, cam); }
        const g = sheets[v].getContext('2d'), x = (i % o.cols) * S, y = Math.floor(i / o.cols) * S;
        g.drawImage(renderer.domElement, x, y); g.fillStyle = '#111'; g.font = '16px sans-serif'; g.fillText(`${id}`, x + 6, y + 18);
      }
      let n = 0; ch.kid.traverseVisible(m => { if (m.isMesh && /cloth/.test(m.name)) n += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3; }); tris[id] = n;
      scene.remove(ch.root); ch.dispose?.();
    }
    return { sheets: Object.fromEntries(Object.entries(sheets).map(([k, c]) => [k, c.toDataURL('image/jpeg', .92)])), tris };
  }, { prefix, o });
  const name = arg('name', 'outfits');
  for (const [v, d] of Object.entries(result.sheets)) fs.writeFileSync(path.join(out, `${name}-${v}.jpg`), Buffer.from(d.split(',')[1], 'base64'));
  console.log(name, 'cloth triangles', JSON.stringify(result.tris), 'errors', JSON.stringify(errors));
  if (errors.length) process.exitCode = 1;
} finally { await browser?.close(); server.close(); }
