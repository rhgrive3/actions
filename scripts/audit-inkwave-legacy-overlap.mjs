// Extract static world buffers from the shipped game modules, before any GPU
// upload disposes the CPU views. No play loop, character spawns or camera culling.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { scanOverlap } from './lib/inkwave-face-overlap.mjs';
import { resolveGpuEvidenceAsset } from './lib/inkwave-gpu-evidence.mjs';

async function createStage(id, quality='high', verify=false, prune=true) {
  const THREE = await import('three');
  const { MAP_LAYOUTS } = await import('/src/world/maps.js');
  if (!id) return Object.keys(MAP_LAYOUTS).filter(key => !MAP_LAYOUTS[key].nativeSource);
  const { G } = await import('/src/core/ctx.js');
  const { MAPS } = await import('/src/config.js');
  const { createLevelMaterial } = await import('/src/world/levelMaterial.js');
  const { Level } = await import('/src/world/level.js');
  const { Decor } = await import('/src/world/decor.js');
  const { Environment } = await import('/src/world/environment.js');
  const { PropKit, preparePropPacks, applyLegacyDepth } = await import('/src/world/prop-packs.js');
  const { dressingFor } = await import('/src/world/dressing.js');
  const { map3ArtColliders } = await import('/src/world/stages/map3-art.js');
  const { PaintSystem } = await import('/src/world/paint.js');
  const layout = MAP_LAYOUTS[id];
  if (!layout || layout.nativeSource) throw Error('Expected legacy layout: ' + id);
  let seed = 1729;
  Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const scene = G.scene = new THREE.Scene();
  const settings = G.settings = {quality};
  const mobile = G.mobile = {touch: true, ios: true};
  const renderer = G.renderer = new THREE.WebGLRenderer();
  // Image generation for environment lighting is irrelevant for vertex data.
  renderer.render = renderer.compile = () => {};
  await preparePropPacks(id);
  const props = new PropKit(scene, {castShadow: true, quality: settings.quality});
  const colliders = [];
  for (const item of dressingFor(id)) {
    const result = props.add(item.type, item);
    if (result?.colliders) colliders.push(...result.colliders);
  }
  props.build();
  colliders.push(...map3ArtColliders(layout));
  const level = G.level = new Level(layout, colliders);
  // Only atlas placement is needed to build level geometry. Avoid allocating
  // paint render targets or constructing a second collision grid.
  const paint = Object.assign(Object.create(PaintSystem.prototype), {level, size:2048, pad:8});
  paint._layout(18);
  for (const grate of [false,true]) {
    const geom = level.buildGeometry(paint.size, block => !!block.grate === grate);
    if (!geom.index.count) continue;
    const mesh = new THREE.Mesh(geom, createLevelMaterial(null, paint.size, null, {grate}));
    mesh.name = grate ? 'grate' : 'level';
    mesh.castShadow = true;
    scene.add(mesh);
  }
  new Decor(scene, level);
  let theme = MAPS.find(m => m.id === id)?.theme || 'day';
  if (id === 'range') {
    const {registerRangeTheme, RANGE_THEME} = await import('/patches/practice-range/range-map.mjs');
    registerRangeTheme(Environment.THEMES);
    theme = RANGE_THEME;
  }
  const footprint = level.blocks.filter(b => (b.aligned || b.axes[1].y > .9999) && b.aabbMax.y < .01 && b.aabbMax.y > -2.5 && b.aabbMin.y < -1)
    .map(b => b.aligned ? { minX: b.aabbMin.x, maxX: b.aabbMax.x, minZ: b.aabbMin.z, maxZ: b.aabbMax.z }
      : { cx: b.center.x, cz: b.center.z, hx: b.half.x, hz: b.half.z, ax: b.axes[0].x, az: b.axes[0].z });
  G.env = new Environment(renderer, scene, {bounds: level.bounds, theme, shadowSize:1024, footprint});
  if (id === 'range') {
    const {RangeSignage, RangeWallArt} = await import('/patches/practice-range/runtime/signage.mjs');
    const {RangeSession} = await import('/patches/practice-range/runtime/session.mjs');
    const {RangePads} = await import('/patches/practice-range/runtime/pads.mjs');
    new RangeSignage(scene, settings, mobile);
    new RangeWallArt(scene, settings, mobile);
    new RangePads(scene, RangeSession.prototype._padDefs());
  }
  if (verify) applyLegacyDepth(id, [scene.getObjectByName('level'),scene.getObjectByName('grate'),props.group,scene.getObjectByName('decor')], quality, prune);
  return {THREE, scene};
}

// Isolated for a regression test using the same geometry traversal in Node.
export function extractScene({THREE, scene}) {
  scene.updateMatrixWorld(true);
  const spans = [], excluded = {hidden:0, lod:0, material:0};
  let count = 0;
  const requests = [];
  function walk(object, prefix, visible, selected) {
    const name = prefix + (object.name || object.type);
    visible = visible && object.visible;
    if (object.isMesh) {
      const g = object.geometry, total = g.index?.count ?? g.attributes.position?.count ?? 0;
      const groups = Array.isArray(object.material) ? g.groups : [{start:0,count:total}];
      for (const group of groups) {
        const mat = Array.isArray(object.material) ? object.material[group.materialIndex] : object.material;
        const start = Math.max(g.drawRange.start, group.start);
        const end = Math.min(total, g.drawRange.start + g.drawRange.count, group.start + group.count);
        const n = Math.max(0, Math.floor((end-start)/3)) * (object.isInstancedMesh ? object.count : 1);
        if (!n) continue;
        if (!selected) { excluded.lod+=n; continue; }
        if (!visible) { excluded.hidden+=n; continue; }
        if (!mat?.visible) { excluded.material+=n; continue; }
        const layer = mat.polygonOffset || !mat.depthWrite || !mat.depthTest || mat.transparent || !mat.colorWrite;
        spans.push({first:count, count:n, name, material:mat.name || mat.type, layer, side:mat.side,
          castShadow:!!object.castShadow, identity:object.matrixWorld.equals(new THREE.Matrix4()),
          instanced:!!object.isInstancedMesh, alphaTest:mat.alphaTest, indexed:!!g.index,
          vertices:g.attributes.position.count, bytes:(g.index?.array.byteLength ?? 0) +
            Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0)});
        requests.push({object,start,end});
        count += n;
      }
    }
    const choice = object.isLOD ? object.levels[0]?.object : null;
    for (const child of object.children) walk(child, name ? name+'/' : '', visible, selected && (!choice || choice === child));
  }
  for (const child of scene.children) walk(child, '', scene.visible, true);
  const positions = new Float32Array(count * 9);
  const m = new THREE.Matrix4(), vector = new THREE.Vector3();
  let offset = 0, last = 0;
  const runs = [];
  for (const {object,start,end} of requests) {
    const g = object.geometry;
    for (let instance=0; instance < (object.isInstancedMesh ? object.count : 1); instance++) {
      if (object.isInstancedMesh) { object.getMatrixAt(instance,m); m.premultiply(object.matrixWorld); }
      else m.copy(object.matrixWorld);
      for (let k=start; k<end-(end-start)%3; k++) {
        const vertex = g.index ? g.index.getX(k) : k;
        const depth = g.attributes.iwFaceDepth?.getX(vertex) ?? 0;
        if (offset%9===0) { last=depth; if(depth) runs.push(offset/9*256+depth); }
        else if (depth!==last) throw Error('Nonuniform triangle depth');
        vector.fromBufferAttribute(g.attributes.position,vertex).applyMatrix4(m);
        vector.toArray(positions,offset); offset+=3;
      }
    }
  }
  return {positions, spans, excluded, runs};
}

export async function collectStages(site, out, only = null, quality = 'high', verify = false, prune = true) {
  const {chromium} = await import('playwright');
  const root = fs.realpathSync(site);
  const map = fs.readFileSync(path.join(root,'index.html'),'utf8').match(/<script type="importmap">[\s\S]*?<\/script>/)[0];
  fs.mkdirSync(out,{recursive:true});
  let binary;
  const server = http.createServer((req,res) => {
    if (req.url === '/') return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html>'+map);
    if (req.url === '/collect' && req.method==='POST') {
      const parts = [];
      req.on('data', data=>parts.push(data));
      req.on('end', ()=>{binary = Buffer.concat(parts);res.end('ok');});
      return;
    }
    try {
      const file = resolveGpuEvidenceAsset(root, req.url);
      res.writeHead(200,{'content-type':/\.m?js$/.test(file)?'text/javascript':'application/octet-stream'});
      fs.createReadStream(file).pipe(res);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium', args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const open = async () => {
      const page = await browser.newPage({viewport:{width:1133,height:691},deviceScaleFactor:2,hasTouch:true});
      page.on('pageerror',e=>console.error(e.message));
      await page.goto('http://127.0.0.1:'+server.address().port+'/');
      return page;
    };
    const first = await open();
    const all = await first.evaluate(createStage, null);
    const ids = only === null ? all : all.filter(id => only.includes(id));
    if (!ids.length || (only && ids.length !== only.length)) throw Error('Unknown or duplicate legacy stage');
    await first.close();
    console.log('Legacy layouts:', ids);
    for (const id of ids) {
      if (!/^[a-z0-9_-]+$/i.test(id)) throw Error('Unexpected layout id');
      const page = await open();
      binary = null;
      await page.evaluate(`void (window.stage = (${createStage.toString()})(${JSON.stringify(id)},${JSON.stringify(quality)},${verify},${prune}))`);
      const metadata = await page.evaluate(async extractor => {
        const {positions, spans, excluded, runs} = Function('return ('+extractor+')')()(await window.stage);
        await fetch('/collect',{method:'POST',body:positions});
        return {spans,excluded,runs};
      },extractScene.toString());
      await page.close();
      if (!binary || !binary.length || binary.length!==36*metadata.spans.reduce((sum,s)=>sum+s.count,0)) throw Error(id+': missing geometry');
      fs.writeFileSync(path.join(out,id+'.f32'),binary);
      const depths = new Uint8Array(binary.length/36);
      for (const code of metadata.runs) depths[code>>>8] = code&255;
      delete metadata.runs;
      metadata.pruned = verify && prune;
      fs.writeFileSync(path.join(out,id+'.depths'),depths);
      fs.writeFileSync(path.join(out,id+'.json'),JSON.stringify(metadata));
      console.log(id, binary.length/36, metadata.spans.length, metadata.excluded);
    }
    fs.writeFileSync(path.join(out,'layouts.json'),JSON.stringify(ids));
  } finally {await browser?.close();server.close();}
}

// Separate transparent, offset or deliberately layered meshes. Opposite
// winding is safe to cull only if both materials draw the same single side.
export function summarizeOverlap(positions, {spans,excluded}, onPair = () => {}) {
  const owner = new Uint32Array(positions.length / 9);
  let cursor = 0;
  for (const [index,s] of spans.entries()) {
    if (s.first !== cursor || s.count <= 0) throw Error('Invalid triangle spans');
    owner.fill(index,s.first,cursor+=s.count);
  }
  if (cursor!==owner.length) throw Error('Missing triangle span');
  const byCategory = {}, byOwner = new Map();
  const row = () => ({exact:0,coplanar:0,near:0,area:0});
  const layered = spans.map(s=>s.layer || /^(range:signage|range:wall-art)$|:signage$|:face$|WaterlineStrips$/.test(s.name));
  const result = scanOverlap(positions, (i,j,kind,area,opposite,gap) => {
    const a = spans[owner[i]], b = spans[owner[j]];
    const category = layered[owner[i]] || layered[owner[j]] ? 'layer'
      : opposite && a.side===b.side && a.side!==2 ? 'opposed'
      : opposite ? 'opposedTwoSided'
      : 'sameFacing';
    const group = byCategory[category] ||= row();
    group[kind]++; group.area+=area;
    const pair = [category,a.name,b.name].join('|');
    let entry = byOwner.get(pair);
    if (!entry) {entry = {category,a:a.name,b:b.name,...row()};byOwner.set(pair,entry);}
    entry[kind]++;entry.area+=area;
    if (!entry.largest || area>entry.largest.area) entry.largest={i,j,kind,area,gap};
    onPair([i,j,kind,area,opposite,gap,category]);
  });
  return {...result,excluded,byCategory,byOwner:[...byOwner.values()].sort((a,b)=>b.area-a.area)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site,out] = process.argv.slice(2);
  if (!site || !out) throw Error('Usage: node scripts/audit-inkwave-legacy-overlap.mjs <built-site|--reuse> <output-folder>');
  // Keep the original depth audit in source triangle order. --pruned
  // explicitly captures the shipping buffers after both passes.
  const pruned=process.argv.includes('--pruned');
  if (site!=='--reuse') await collectStages(site,out,null,process.env.INKWAVE_SCAN_QUALITY || 'high', process.argv.includes('--verify')||pruned, pruned);
  const report = {};
  for (const id of JSON.parse(fs.readFileSync(path.join(out,'layouts.json')))) {
    if (!/^[a-z0-9_-]+$/i.test(id)) throw Error('Unexpected layout id');
    const metadata = JSON.parse(fs.readFileSync(path.join(out,id+'.json')));
    const b = fs.readFileSync(path.join(out,id+'.f32'));
    const positions = new Float32Array(b.buffer,b.byteOffset,b.byteLength/4);
    const pairs = [];
    const summary = summarizeOverlap(positions, metadata, tuple=>pairs.push(tuple));
    fs.writeFileSync(path.join(out,id+'.pairs.json'),JSON.stringify(pairs));
    report[id] = summary;
    console.log(id,summary.triangles,summary.degenerate,summary.exact,summary.coplanar,summary.near,summary.byCategory);
  }
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
}
