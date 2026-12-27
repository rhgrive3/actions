// Check which candidate pairs can actually trade places in the depth buffer.
// Render the static scene, not each pair in isolation. A changed triangle ID
// need not change the visible material (e.g. two identically shaded faces).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const root = process.argv[2];
if (!root) throw Error('Specify an audit-inkwave-legacy-overlap output directory');
const load = file => JSON.parse(readFileSync(join(root,file)));
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  for (const id of load('layouts.json')) {
    if (!/^[a-z0-9_-]+$/i.test(id)) throw Error('Invalid stage ID');
    const p = await browser.newPage();
    await p.route('http://test.local/**',r => {
      const file = r.request().url().split('/').at(-1);
      if (file === 'depths') return r.fulfill({body:readFileSync(join(root,id+'.depths'))});
      if (file === 'stage') return r.fulfill({body:readFileSync(join(root,id+'.f32'))});
      return r.fulfill(file.endsWith('.js')
        ? {contentType:'application/javascript',body:readFileSync('inkwave-public/vendor/three/build/'+file)}
        : {contentType:'text/html',body:'<!doctype html>'});
    });
    await p.goto('http://test.local/');
    const {spans} = load(id+'.json');
    const {views,changes} = await p.evaluate(async spans => {
      const T = await import('/three.module.js');
      const v = new Float32Array(await (await fetch('/stage')).arrayBuffer());
      const levels = new Uint8Array(await (await fetch('/depths')).arrayBuffer());
      if (levels.length!==v.length/9) throw Error('Missing per-triangle depths');
      const depth = new Uint8Array(levels.length*3);
      for (let i=0; i<levels.length; i++) depth.fill(levels[i],3*i,3*i+3);
      const renderer = new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
      const w = 1359, h = 829;
      renderer.setSize(w,h);
      const gl = renderer.getContext();
      if (gl.getParameter(gl.DEPTH_BITS)!==24 || v.length/9>=0xffffff) throw Error('Unsupported depth or ID range');
      // Keep winding and vertex order inside each triangle unchanged.
      const indices = [], dbl=new Uint8Array(depth.length);
      for (const {first,count,layer,side,name} of spans) {
        if (layer || /^(range:signage|range:wall-art)$|:signage$|:face$|WaterlineStrips$/.test(name)) continue;
        for (let i=first*3; i<(first+count)*3; i+=3) {
          if(side===2) dbl.fill(1,i,i+3);
          if (side!==T.BackSide) indices.push(i,i+1,i+2);
          if (side!==T.FrontSide) indices.push(i,i+2,i+1);
        }
      }
      const forward = new Uint32Array(indices), reverse = new Uint32Array(forward.length);
      for (let i=0; i<forward.length; i+=3) reverse.set(forward.subarray(i,i+3),forward.length-i-3);
      const scene = new T.Scene(), camera = new T.PerspectiveCamera(60,w/h,0.15,6500);
      const material = new T.ShaderMaterial({
        vertexShader:`attribute float iwDbl; attribute float iwFaceDepth; flat out highp int fid;
          void main(){fid=gl_VertexID/3+1;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
          gl_Position.z += iwFaceDepth * ((iwDbl>0. ? min(0.00014, 0.00045 / max(1., gl_Position.w)) : min(0.001, 0.0024 / max(1., gl_Position.w))) + gl_Position.w * (24. / 16777216.));}`,
        fragmentShader:`flat in highp int fid;
          void main(){gl_FragColor=vec4(float(fid&255),float((fid>>8)&255),float(fid>>16),255.)/255.;}`
      });
      const geo = new T.BufferGeometry();
      geo.setAttribute('position',new T.BufferAttribute(v,3));
      geo.setAttribute('iwFaceDepth',new T.BufferAttribute(depth,1));
      geo.setAttribute('iwDbl',new T.BufferAttribute(dbl,1));
      const order = [forward,reverse].map(a=>new T.BufferAttribute(a,1));
      scene.add(new T.Mesh(geo,material));
      const changes = new Map(), views = [];
      const frame = index => {
        geo.setIndex(index);
        renderer.render(scene,camera);
        const data = new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
        return new Uint32Array(data.buffer);
      };
      for (const s of [-1,1]) {
        views.push([0,3.9,42*s,0,5.95,45.52*s],[0,5,40*s,0,3,0],[0,12,24*s,0,2,40*s],
          [0,8,2*s,0,3,36*s],[0,62,42*s,0,0,21*s],[0,4,0,30*s,4,0]);
        for (const x of [-1,1]) views.push([22*x,8,26*s,0,3,0],[12*x,6,11*s,32*x,4,30*s]);
      }
      for (const [x,y,z,u,v,t] of views) {
        camera.position.set(x,y,z);
        camera.lookAt(u,v,t);
        const a = frame(order[0]), b = frame(order[1]);
        let visible = 0;
        for (let i=0; i<a.length; i++) {
          const l = (a[i]&0xffffff)-1, r = (b[i]&0xffffff)-1;
          if (l>=0) visible++;
          if (l===r) continue;
          if (l<0 || r<0) throw Error('Inconsistent coverage');
          const key = Math.min(l,r)+'/'+Math.max(l,r);
          changes.set(key,(changes.get(key)||0)+1);
        }
        if (!visible) throw Error('Empty diagnostic image');
      }
      return {views,changes:[...changes]};
    },spans);
    await p.close();
    const hits = new Map(changes);
    const labels = [];
    for (const {name,first,count} of spans) for (let i=first;i<first+count;i++) labels[i]=name;
    const pairs = [];
    for (const [i,j,kind,area,,,category] of load(id+'.pairs.json')) {
      if (category!=='sameFacing' && category!=='opposedTwoSided') continue;
      const pixels = hits.get(Math.min(i,j)+'/'+Math.max(i,j));
      if (pixels) pairs.push({i,j,a:labels[i],b:labels[j],kind,area,pixels});
    }
    if (process.argv.includes('--verify') && pairs.length) process.exitCode=1;
    pairs.sort((a,b)=>b.pixels-a.pixels);
    writeFileSync(join(root,id+'.depth.json'),JSON.stringify({views,pairs},null,2));
    console.log(id,views.length,pairs.length,pairs.filter(row=>row.a!==row.b).length,pairs.reduce((s,r)=>s+r.pixels,0),pairs[0]);
  }
} finally { await browser.close(); }
