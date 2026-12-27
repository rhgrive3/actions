// Compare two audit-inkwave-legacy-overlap --verify captures of the same
// quality. All retained positions (including winding), material buckets and
// depth corrections must match bit for bit. The WebGL pass checks which
// original triangle wins each sample. An identical winner means identical
// depth by construction. This diagnostic does not emulate animated shaders.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [before, after] = process.argv.slice(2);
if (!after) throw Error('Usage: node scripts/check-inkwave-interior-browser.mjs BEFORE AFTER');
const load = (root, file) => JSON.parse(readFileSync(join(root,file)));
const ids = load(before,'layouts.json');
assert.deepEqual(load(after,'layouts.json'),ids);
assert.ok(ids.length && new Set(ids).size === ids.length);

function stage(root, id) {
  const { spans, excluded } = load(root,id+'.json');
  const vertices = readFileSync(join(root,id+'.f32'));
  const depths = readFileSync(join(root,id+'.depths'));
  const positions = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength/4);
  let count = 0;
  for (const s of spans) {
    assert.ok(s.first===count && Number.isInteger(s.count) && s.count>0 && [0,1,2].includes(s.side));
    assert.equal(typeof s.castShadow, 'boolean', 'Capture must record shadow casters');
    count += s.count;
  }
  assert.ok(count>0 && count<0xffffff);
  assert.equal(count*36,vertices.byteLength);
  assert.equal(count,depths.length);
  return {vertices,positions,depths,spans,excluded,count};
}

// Recover the original IDs independently, without reading the deletion plan.
// Greedy matching suffices even for repeated identical triangles, because we
// only accept ordered subsequences of a single material bucket.
function survivors(a,b) {
  assert.deepEqual(a.excluded,b.excluded);
  assert.equal(a.spans.length,b.spans.length);
  const keep = Buffer.alloc(a.count);
  for (const [k, span] of a.spans.entries()) {
    const next = b.spans[k];
    for (const key of ['name','material','layer','side','castShadow','identity','instanced','alphaTest']) assert.equal(span[key],next[key]);
    let j = next.first;
    scan: for (let i=span.first; i<span.first+span.count; i++) {
      if (j===next.first+next.count) break;
      if (a.depths[i]!==b.depths[j]) continue;
      for (let c=0; c<9; c++) if (a.positions[9*i+c]!==b.positions[9*j+c]) continue scan;
      keep[i]=1;
      j++;
    }
    assert.equal(j,next.first+next.count,span.name+': changed geometry, order or depth correction');
  }
  return keep;
}

async function compare(spans) {
  const T = await import('/three.module.js');
  const bytes = async path => (await fetch(path)).arrayBuffer();
  const vertices = new Float32Array(await bytes('/positions'));
  const levels = new Uint8Array(await bytes('/depths'));
  const keep = new Uint8Array(await bytes('/keep'));
  const n = levels.length;
  if (n*9!==vertices.length || n!==keep.length) throw Error('Truncated capture');
  const depth = new Uint8Array(n*3), dbl = new Uint8Array(n*3);
  for (let i=0; i<n; i++) depth.fill(levels[i],i*3,i*3+3);
  const renderer = new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  const gl = renderer.getContext();
  if (gl.getParameter(gl.DEPTH_BITS)!==24) throw Error('Expected 24-bit depth');
  gl.disable(gl.DITHER);
  const scene = new T.Scene(), geo = new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(vertices,3));
  geo.setAttribute('iwFaceDepth',new T.BufferAttribute(depth,1));
  geo.setAttribute('iwDbl',new T.BufferAttribute(dbl,1));
  // Mirrors legacy-depth.js. The standard shadow depth material does not
  // execute the color material's onBeforeCompile offset.
  const mat = new T.ShaderMaterial({
    uniforms: {shadowPass:{value:false}},
    vertexShader:`attribute float iwDbl, iwFaceDepth;
      uniform bool shadowPass;
      flat out highp int fid;
      void main(){
        fid=gl_VertexID/3+1;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        if(!shadowPass) gl_Position.z += iwFaceDepth * ((iwDbl>0. ? min(0.00014, 0.00045 / max(1., gl_Position.w)) : min(0.001, 0.0024 / max(1., gl_Position.w))) + gl_Position.w * (24. / 16777216.));
      }`,
    fragmentShader:`flat in highp int fid;
      void main(){gl_FragColor=vec4(float(fid&255),float((fid>>8)&255),float(fid>>16),255.)/255.;}`
  });
  scene.add(new T.Mesh(geo,mat));
  for (const {side,first,count} of spans) if (side===T.DoubleSide) dbl.fill(1,first*3,(first+count)*3);

  function check(shadow, views) {
    const w=shadow?1024:1133, h=shadow?1024:691;
    renderer.setSize(w,h);
    mat.uniforms.shadowPass.value=shadow;
    const camera = shadow ? new T.OrthographicCamera(-68,68,68,-68,1,360)
      : new T.PerspectiveCamera(60,w/h,0.15,6500);
    const indices = [false,true].map(pruned => {
      const out = new Uint32Array(n*6);
      let k=0;
      for (const {first,count,side,castShadow,layer,name,alphaTest} of spans) {
        if (shadow && !castShadow && name!=='level') continue;
        // A cutout or layered surface may be transparent at the sample.
        // Never let it hide a deletion. Still test deleted faces as opaque.
        const cutout = alphaTest>0 || layer || name==='grate' || name.endsWith(':face') || name==='range:wall-art';
        // FrontSide and BackSide trade places in Three's non-VSM shadow map.
        const facing = shadow && side!==T.DoubleSide ? 1-side : side;
        for(let i=first; i<first+count; i++) {
          if (keep[i] ? cutout : pruned) continue;
          const j=3*i;
          if(facing!==T.BackSide) {out[k++]=j;out[k++]=j+1;out[k++]=j+2;}
          if(facing!==T.FrontSide) {out[k++]=j;out[k++]=j+2;out[k++]=j+1;}
        }
      }
      if (!k) throw Error('No diagnostic triangles');
      return new T.BufferAttribute(out.subarray(0,k),1);
    });
    const frames = indices.map(()=>new Uint32Array(w*h));
    let covered=0, changed=0;
    const examples = [];
    for (const [x,y,z,u,v,t] of views) {
      camera.position.set(x,y,z);
      camera.lookAt(u,v,t);
      for (let i=0; i<2; i++) {
        geo.setIndex(indices[i]);
        renderer.render(scene,camera);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(frames[i].buffer));
        if (gl.isContextLost() || gl.getError()!==gl.NO_ERROR) throw Error('WebGL readback failed');
      }
      let hits=0;
      for (let j=0; j<w*h; j++) {
        const a=(frames[0][j]&0xffffff)-1, b=(frames[1][j]&0xffffff)-1;
        if (a>=0) hits++;
        if(a!==b) {
          changed++;
          if (examples.length<12 && !examples.some(q=>q.a===a)) examples.push({a,b,x,y,z});
        }
      }
      if(!hits) throw Error('Empty diagnostic view');
      covered+=hits;
    }
    return {views:views.length,covered,changed,examples};
  }
  const views=[];
  for(const s of [-1,1]) {
    views.push([0,3.9,42*s,0,5.95,45.52*s],[0,5,40*s,0,3,0],[0,12,24*s,0,2,40*s],
      [0,8,2*s,0,3,36*s],[0,62,42*s,0,0,21*s],[0,4,0,30*s,4,0]);
    for(const x of [-1,1]) views.push([22*x,8,26*s,0,3,0],[12*x,6,11*s,32*x,4,30*s],
      [55*x,16,58*s,0,1,0],[62*x,4,15*s,0,2,20*s]);
  }
  const sunViews=[[222,39],[206,15],[194,28],[236,74]].map(([az,el])=>{
    const a=az*Math.PI/180, e=el*Math.PI/180;
    return [160*Math.cos(e)*Math.cos(a),160*Math.sin(e),160*Math.cos(e)*Math.sin(a),0,0,0];
  });
  const color=check(false,views), shadow=check(true,sunViews);
  renderer.dispose();
  return {color,shadow};
}

const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  for (const id of ids) {
    if (!/^[a-z0-9_-]+$/i.test(id)) throw Error('Invalid layout');
    const a=stage(before,id), b=stage(after,id), keep=survivors(a,b);
    const files = new Map([['/positions',a.vertices],['/depths',a.depths],['/keep',keep]]);
    const page = await browser.newPage();
    await page.route('http://test.local/**',route=>{
      const path=new URL(route.request().url()).pathname;
      if(files.has(path)) return route.fulfill({body:files.get(path)});
      if(/^\/three\.(module|core)\.js$/.test(path)) return route.fulfill({
        contentType:'application/javascript',body:readFileSync('inkwave-public/vendor/three/build'+path)});
      if(path==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
      return route.abort();
    });
    await page.goto('http://test.local/');
    const {color,shadow} = await page.evaluate(compare,a.spans);
    await page.close();
    console.log(JSON.stringify({id,before:a.count,after:b.count,removed:a.count-b.count,color,shadow}));
    if (color.changed || shadow.changed) process.exitCode=1;
  }
} finally { await browser.close(); }
