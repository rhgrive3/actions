// Use the shipped world buffers from audit-inkwave-legacy-overlap.mjs.
// Compare the visible front faces of each adjacent layer in isolation so
// another part of the building cannot hide a missing or buried inscription.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const root = process.argv[2];
if (!root) throw Error('Specify the directory containing halyard.json and halyard.f32');
const {spans} = JSON.parse(readFileSync(join(root, 'halyard.json')));
const bytes = readFileSync(join(root, 'halyard.f32'));
const v = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
const signs = [-1,1].map(side => {
  const layers = {wall:[], board:[], body:[], face:[], lowerBody:[], lowerFace:[], crest:[], initials:[]};
  for (const {name,first,count} of spans) {
    if (!name.startsWith('props/props:')) continue;
    const bucket = name.slice('props/props:'.length);
    for (let i = first * 9; i < (first + count) * 9; i += 9) {
      const z = v[i+2] * side;
      if (z < 45.3 || z > 45.59 || v[i+2] !== v[i+5] || v[i+2] !== v[i+8]) continue;
      const [a,b,,c,d,,e,f] = v.subarray(i,i+9);
      if (((c-a)*(f-b)-(d-b)*(e-a))*side >= 0) continue;
      const x = Math.abs((a+c+e)/3), y = (b+d+f)/3;
      let layer;
      if (x < 6.85 && y > 5 && y < 6.9) {
        if (bucket === 'paint' && Math.max(a,c,e)-Math.min(a,c,e) > 17) layer = 'wall';
        if (bucket === 'gloss') layer = z > 45.5 ? 'board' : y > 5.6 ? 'body' : 'lowerBody';
        if (bucket === 'glow~ns') layer = y > 5.6 ? 'face' : 'lowerFace';
      }
      if (Math.abs(x-8) < 0.27 && Math.abs(y-3.35) < 0.27) {
        if (bucket === 'gloss') layer = 'crest';
        if (bucket === 'paint~ns') layer = 'initials';
      }
      if (layer) layers[layer].push(...v.subarray(i,i+9));
    }
  }
  for (const [key,points] of Object.entries(layers)) assert.ok(points.length, key);
  return {side,layers};
});
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const p = await browser.newPage();
  await p.route('http://test.local/**',r => {
    const file = r.request().url().split('/').at(-1);
    return r.fulfill(file.endsWith('.js')
      ? {contentType:'application/javascript',body:readFileSync('inkwave-public/vendor/three/build/'+file)}
      : {contentType:'text/html',body:'<!doctype html>'});
  });
  await p.goto('http://test.local/');
  const result = await p.evaluate(async signs => {
    const T = await import('/three.module.js');
    const renderer = new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
    renderer.setSize(1359,829);
    const gl = renderer.getContext(), camera = new T.PerspectiveCamera(60,1359/829,0.15,6500);
    const {drawingBufferWidth:w,drawingBufferHeight:h} = gl;
    const read = scene => {
      renderer.render(scene,camera);
      const data = new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
      return data;
    };
    const rows = [];
    for (const {side,layers} of signs) {
      for (const [back,front,x,y] of [['wall','board',0,5.95],['body','face',0,6.08],
        ['lowerBody','lowerFace',0,5.425],['crest','initials',-8,3.35],['crest','initials',8,3.35]]) {
        const scene = new T.Scene();
        const [base,top] = [back,front].map((name,i) => {
          const geo = new T.BufferGeometry();
          geo.setAttribute('position',new T.Float32BufferAttribute(layers[name],3));
          const mesh = new T.Mesh(geo,new T.MeshBasicMaterial({color:i ? 0x00ff00 : 0xff0000}));
          scene.add(mesh);
          return mesh;
        });
        let changed = 0, buried = 0, covered = 0, centerChanged = 0;
        for (const [dx,distance] of [[0,3.52],[-2,4],[2,4],[-4,7],[4,7],[0,12]]) {
          camera.position.set(dx,3.9,side*(45.52-distance));
          camera.lookAt(x,y,side*(x ? 45.34 : 45.52));
          base.visible = false;
          const expected = read(scene);
          base.visible = true;
          top.visible = false;
          const background = read(scene);
          top.visible = true;
          base.renderOrder = -1;
          const a = read(scene);
          base.renderOrder = 1;
          const b = read(scene);
          let overlap = 0;
          for (let i=1; i<a.length; i+=4) {
            if (a[i] !== b[i]) {
              changed++;
              const pixel = i >> 2;
              if (Math.abs(pixel % w - (w/2-1)) < 128 && Math.abs(Math.floor(pixel/w) - (h/2-1)) < 128) centerChanged++;
            }
            if (expected[i]) {
              if (background[i-1]) overlap++;
              covered++;
              if (!a[i] || !b[i]) buried++;
            }
          }
          if (!overlap) throw Error(`No overlap for ${front} at ${side}, ${dx}, ${distance}`);
        }
        rows.push({side,front,x,y,covered,changed,centerChanged,buried});
      }
    }
    return {depth:gl.getParameter(gl.DEPTH_BITS),rows};
  },signs);
  console.table(result.rows);
  assert.equal(result.depth,24);
  for (const row of result.rows) {
    assert.ok(row.covered > 0);
    assert.equal(row.changed,0);
    assert.equal(row.buried,0);
  }
} finally { await browser.close(); }
