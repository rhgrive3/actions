import * as THREE from 'three';
import { clusterInkMesh, screenLodEnabled, SCREEN_CELLS, CELLS_PER_PIXEL } from './lod.mjs';

const VERT = `
varying vec2 vUv; varying vec3 vNormal; varying vec3 vView; varying vec3 vColor;
void main(){
  vUv=uv; vColor=instanceColor;
  // Inverse transpose for rotation * positive nonuniform scale (no shear).
  // A long rod/film must retain its actual curved normals after stretching.
  mat3 basis=mat3(instanceMatrix);
  vec3 scale2=vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]));
  vNormal=normalize(normalMatrix*basis*(normal/max(scale2,vec3(1e-12))));
  vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.0);
  vView=-p.xyz; gl_Position=projectionMatrix*p;
}`;
const FRAG = `
uniform sampler2D uMap; uniform vec4 uFrameBounds; uniform vec3 uSunDirV; uniform vec3 uSunCol; uniform vec3 uSky; uniform vec3 uGround; uniform vec3 uUpV;
varying vec2 vUv; varying vec3 vNormal; varying vec3 vView; varying vec3 vColor;
void main(){
  vec4 tex=texture2D(uMap,clamp(vUv,uFrameBounds.xy,uFrameBounds.zw)); if(tex.a<.5/255.0)discard;
  #ifdef INK_OPAQUE_PASS
    if(tex.a<.99999)discard;
  #else
    if(tex.a>=.99999)discard;
  #endif
  vec3 n=normalize(vNormal), eye=normalize(vView), h=normalize(uSunDirV+eye);
  vec3 ambient=mix(uGround,uSky,dot(n,uUpV)*.5+.5);
  vec3 base=tex.rgb*vColor*(.3+ambient*.5+uSunCol*max(dot(n,uSunDirV),0.0)*.45);
  float fe=1.0-max(dot(n,eye),0.0), fe2=fe*fe;
  float fres=.025+.07*(fe2*fe2);
  float nh=max(dot(n,h),0.0), nh2=nh*nh, nh4=nh2*nh2, nh8=nh4*nh4, nh16=nh8*nh8;
  vec3 col=base+uSunCol*(nh16*nh16)*.07+ambient*fres;
  gl_FragColor=vec4(col,tex.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
export function animationFrame(age, count, fps) {
  if (!Number.isFinite(age) || !Number.isInteger(count) || count < 1 || !Number.isFinite(fps) || fps <= 0) throw Error('Invalid ink animation');
  return Math.min(count - 1, Math.max(0, Math.floor(age * fps + 1e-8)));
}

function updateShownMatrix(force) {
  if (this.visible) THREE.InstancedMesh.prototype.updateMatrixWorld.call(this, force);
}

// Bounded frame/LOD batches. No geometry/material allocation in gameplay.
// No physics, RNG, camera-facing orientation, paint or damage authority here.
// Frames a newly registered pack stays fully in the render list (texture upload + program compile, as before).
export const WARM_FRAMES = 2;

// Near/far meshes in one roller frame reuse most vertex records. Keep the
// two ordered index streams (including their alpha passes) and the original
// culling spheres. Share a vertex only if every bit, including the atlas UV
// and the signed normal, matches. No per-vertex JS objects or retained lookup.
function shareRollerVertices(first, second, release) {
  const a = first.attributes, b = second.attributes;
  const n = a.position.count, m = b.position.count;
  if (n + m > 65535 || !n || !m || !(a.normal.array instanceof Int16Array) ||
      !(b.normal.array instanceof Int16Array)) return 0;
  const bits = x => new Uint32Array(x.array.buffer, x.array.byteOffset, x.array.length);
  const ap = bits(a.position), bp = bits(b.position), au = bits(a.uv), bu = bits(b.uv);
  const an = a.normal.array, bn = b.normal.array;
  let capacity = 1;
  while (capacity < 2 * n) capacity *= 2;
  const slots = new Uint16Array(capacity), mask = capacity - 1;
  const hash = (p, i) => {
    const h = Math.imul(p[i] ^ Math.imul(p[i+1], 0x9e3779b1) ^ p[i+2], 0x85ebca6b);
    return (h ^ (h >>> 16)) & mask;
  };
  for (let v = 0; v < n; v++) {
    let k = hash(ap, v * 3), probes = 0;
    while (slots[k]) {
      if (++probes > 64) return 0; // unusual overrides with repeated positions
      k = (k + 1) & mask;
    }
    slots[k] = v + 1;
  }
  const remap = new Uint16Array(m);
  let used = n;
  for (let v = 0; v < m; v++) {
    const i = v * 3;
    let k = hash(bp, i), match = -1;
    while (slots[k]) {
      const w = slots[k] - 1, j = w * 3;
      if (ap[j] === bp[i] && ap[j+1] === bp[i+1] && ap[j+2] === bp[i+2] &&
          an[j] === bn[i] && an[j+1] === bn[i+1] && an[j+2] === bn[i+2] &&
          au[w*2] === bu[v*2] && au[w*2+1] === bu[v*2+1]) { match = w; break; }
      k = (k + 1) & mask;
    }
    remap[v] = match < 0 ? used++ : match;
  }
  if (used === n + m) return 0;
  let saved = 0;
  for (const name of ['position', 'normal', 'uv']) {
    const attr = a[name], src = b[name].array, size = attr.itemSize;
    let shared = attr;
    if (used !== n) {
      const out = new src.constructor(used * size);
      out.set(attr.array);
      for (let v = 0; v < m; v++) {
        if (remap[v] < n) continue;
        for (let j = 0; j < size; j++) out[remap[v]*size+j] = src[v*size+j];
      }
      shared = new THREE.BufferAttribute(out, size, attr.normalized).onUpload(release);
      first.setAttribute(name, shared);
      attr.array.buffer.transfer?.(0);
    }
    second.setAttribute(name, shared);
    src.buffer.transfer?.(0);
    saved += (n + m - used) * size * src.BYTES_PER_ELEMENT;
  }
  const index = second.index.array;
  for (let i = 0; i < index.length; i++) index[i] = remap[index[i]];
  return saved;
}

export class InkVolumes {
  constructor(root, lighting, { capacity = 128, maxDistance = 65, lodDistance = 22, triangleBudget = 600000 } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1024) throw Error('Invalid volume capacity');
    if (!Number.isFinite(maxDistance) || maxDistance <= 0 || !Number.isFinite(lodDistance) || lodDistance <= 0 || lodDistance > maxDistance || !Number.isFinite(triangleBudget) || triangleBudget < 0) throw Error('Invalid volume budget or distance');
    this.isInkVolumes = true; this.root = root; this.light = lighting; this.capacity = capacity; this.maxDistance = maxDistance; this.lodDistance = lodDistance; this.triangleBudget = triangleBudget;
    this.pixelHeight = 0; this.screenLod = screenLodEnabled(); // drawing-buffer height, given by the caller; 0 keeps the packed levels
    this.assets = new Map(); this.camera = null; this.disposed = false;this.activeBatches=[];this.warmAssets=new Set();this.frame=0;
    this.bindings = new WeakMap(); this.matrix = new THREE.Matrix4(); this.scale = new THREE.Vector3();
    this.singlePart = { name: '', size: 1, pattern: 0 }; this.singleParts = [this.singlePart];
    this.plans = Array.from({ length: 8 }, () => ({ matrix: new THREE.Matrix4(), batch: null, culled: false }));
    this.dir = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.z = new THREE.Vector3(0, 0, 1);
    this.clip = new THREE.Matrix4(); this.frustum = new THREE.Frustum(); this.sphere = new THREE.Sphere();
    this.uploadedShapeBytes = 0;
    const engine = this;
    this.releaseShape = function () {
      engine.uploadedShapeBytes += this.array.byteLength;
      releaseVolumeArray.call(this);
    };
    this.metrics = { active: 0, culled: 0, overflow: 0, fallback: 0, fallbackDropped: 0, triangles: 0, bytes: 0, batches: 0 };
  }
  // The caller owns a decoded pack; register creates owned GPU resources.
  // reloadable: the owner can bring this pack again after a context loss.
  register(name, pack, { reloadable = false, deferUpload = false } = {}) {
    if (this.disposed || this.assets.has(name)) throw Error('Ink volume name already registered or engine disposed');
    if (!pack || pack.schema !== 'inkwave-volume-v1' || !Array.isArray(pack.patterns) || !pack.patterns.length || pack.patterns.length > 8) throw Error('Invalid volume pack');
    const asset = { patterns: [], resources: [], batches:[], bytes: 0, deferred: deferUpload, nextMap: 0, nextBatch: 0, warmFrames: deferUpload ? 0 : WARM_FRAMES, showAll: !deferUpload };
    const createdMeshes = [];
    try {
      for (const p of pack.patterns) {
        if (!Number.isInteger(p.width) || !Number.isInteger(p.height) || p.width < 1 || p.height < 1 || p.width > 512 || p.height > 512 || !Array.isArray(p.frames) || p.frames.length < 1 || p.frames.length > 32 || !(p.fps > 0 && p.fps <= 120)) throw Error('Invalid volume pattern');
        const cols = Math.ceil(Math.sqrt(p.frames.length)), rows = Math.ceil(p.frames.length / cols), atlas = new Uint8Array(p.width * cols * p.height * rows * 4);
        for (let f = 0; f < p.frames.length; f++) {
          const rgba = p.frames[f].rgba; if (rgba.length !== p.width * p.height * 4) throw Error('Invalid source pixels');
          for (let y = 0; y < p.height; y++) atlas.set(rgba.subarray(y * p.width * 4, (y + 1) * p.width * 4), (((Math.floor(f / cols) * p.height + p.height - 1 - y) * p.width * cols) + f % cols * p.width) * 4);
        }
        const texture = new THREE.DataTexture(atlas, p.width * cols, p.height * rows);
        texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearFilter; texture.generateMipmaps = false; texture.needsUpdate = true;
        if (deferUpload) {
          texture._iwUploadPending = true;
          texture.onUpdate = t => {
            t._iwUploadPending = false;
            // Context restoration rebuilds reloadable packs from verified bytes.
            if (reloadable) {
              t.image.data.buffer.transfer?.(0);
              t.image.data = null;
            }
            t.onUpdate = null;
          };
        }
        asset.resources.push(texture); asset.bytes += atlas.byteLength;
        const L = this.light, uniforms = { uMap: { value: texture }, uFrameBounds: { value: new THREE.Vector4() }, uSunDirV: { value: new THREE.Vector3() }, uUpV: { value: new THREE.Vector3() }, uSunCol: { value: L.sunCol }, uSky: { value: L.sky }, uGround: { value: L.ground } };
        const material = new THREE.ShaderMaterial({ uniforms, defines: { INK_OPAQUE_PASS: 1 }, vertexShader: VERT, fragmentShader: FRAG, transparent: false, depthWrite: true, side: THREE.FrontSide });
        const fringeMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.FrontSide });
        asset.resources.push(material,fringeMaterial);
        const aspect=p.meshAspect??p.width/p.height;if(!(aspect>0)||!Number.isFinite(aspect))throw Error('Invalid ink mesh aspect');
        const pattern = { fps: p.fps, frames: [], uniforms, radius: 0, aspect };
        for (let f = 0; f < p.frames.length; f++) {
          const levels = [];
          if (!Array.isArray(p.frames[f].levels) || p.frames[f].levels.length !== (pack.geometryOnly ? 1 : 2)) throw Error('Invalid ink LOD count');
          if(pack.geometryOnly && (p.width!==1 || p.height!==1))throw Error('Invalid bounded contour LOD');
          const packed = p.frames[f].levels, meshes = [...packed];
          // The screen level follows once the last packed level proved valid.
          for (let l = 0; l < meshes.length; l++) {
            const data = meshes[l];
            validateMesh(data);
            if (l === packed.length - 1 && this.screenLod && !pack.geometryOnly) { const small = clusterInkMesh(data); if (small) meshes.push(small); }
            if(pack.geometryOnly && (data.indices.length>30000 || (data.opaqueIndices||data.indices).length+(data.fringeIndices||data.indices).length>30000))throw Error('Contour effective draw exceeds bounded triangle count');
            const g = new THREE.BufferGeometry(); asset.resources.push(g);
            const uv = data.uvs.slice(); for (let i = 0; i < uv.length; i += 2) { uv[i] = (uv[i] + f % cols) / cols; uv[i + 1] = (uv[i + 1] + Math.floor(f / cols)) / rows; }
            const opaque=data.opaqueIndices||data.indices,partial=data.fringeIndices||data.indices,drawIndices=new data.indices.constructor(opaque.length+partial.length);drawIndices.set(opaque);drawIndices.set(partial,opaque.length);
            // Packed views share one large source buffer, including unused
            // master indices/source UVs. Retain just the required attributes
            // so registration does not pin that complete decode in memory.
            g.setAttribute('position', new THREE.BufferAttribute(data.positions.slice(), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(drawIndices, 1)); g.setAttribute('normal', new THREE.BufferAttribute(data.normals.slice(), 3, data.normals instanceof Int16Array)); g.setDrawRange(0,opaque.length);g.computeBoundingSphere();
            pattern.radius = Math.max(pattern.radius, g.boundingSphere.radius + g.boundingSphere.center.length());
            const mesh = new THREE.InstancedMesh(g, material, this.capacity);
            createdMeshes.push(mesh);
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.setColorAt(0, new THREE.Color()); mesh.instanceColor.setUsage(THREE.DynamicDrawUsage); mesh.instanceColor.onUpload(clearVolumeUploadRanges);
            // Opaque ink writes depth; source-alpha fringe blends against that
            // depth without hiding the solid surface behind it. Both passes
            // share all geometry and instance buffers, never duplicate sprites.
            // The iOS warm queue registers the solid pass only. Both passes
            // can use that geometry by choosing the range just before drawing.
            const fg = deferUpload ? g : new THREE.BufferGeometry();
            if (fg !== g) {
              asset.resources.push(fg);
              for (const [key, a] of Object.entries(g.attributes)) fg.setAttribute(key, a);
              fg.setIndex(g.index); fg.setDrawRange(opaque.length, partial.length);
              fg.boundingSphere = g.boundingSphere;
            }
            if (reloadable) for (const a of [...Object.values(g.attributes), g.index]) a.onUpload(this.releaseShape);
            const fringe = new THREE.InstancedMesh(fg,fringeMaterial,1); createdMeshes.push(fringe); fringe.instanceMatrix=mesh.instanceMatrix; fringe.instanceColor=mesh.instanceColor;
            const b0=(f%cols+.5/p.width)/cols, b1=(Math.floor(f/cols)+.5/p.height)/rows;
            const b2=(f%cols+1-.5/p.width)/cols, b3=(Math.floor(f/cols)+1-.5/p.height)/rows;
            // The opaque/fringe materials share uniforms across frames. Cache the
            // last frame bounds separately on each material, not on the Vector4.
            const solidCount = opaque.length, fringeCount = partial.length;
            const before=function(_renderer,_scene,_camera,_geometry,mat) {
              if (deferUpload) {
                if (this === fringe) g.setDrawRange(solidCount, fringeCount);
                else g.setDrawRange(0, solidCount);
              }
              const fb=uniforms.uFrameBounds.value;
              if(fb.x!==b0||fb.y!==b1||fb.z!==b2||fb.w!==b3)fb.set(b0,b1,b2,b3);
              if(mat._iwB0!==b0||mat._iwB1!==b1||mat._iwB2!==b2||mat._iwB3!==b3){
                mat._iwB0=b0;mat._iwB1=b1;mat._iwB2=b2;mat._iwB3=b3;mat.uniformsNeedUpdate=true;
              }
            };mesh.onBeforeRender=fringe.onBeforeRender=before;
            mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = false; mesh.name = 'InkVolume:' + name + ':' + f + ':' + levels.length;
            fringe.count=0;fringe.frustumCulled=false;fringe.castShadow=false;fringe.name=mesh.name+':fringe';
            // Three uploads visible geometry even when the instance count
            // is zero. Hide both passes before the first scene traversal.
            if (deferUpload) mesh._iwDeferredInk = fringe._iwDeferredInk = true;
            mesh.visible = fringe.visible = asset.showAll;
            // About 200 batches wait hidden. Only a drawn one needs its world matrix.
            mesh.updateMatrixWorld = fringe.updateMatrixWorld = updateShownMatrix;
            // Empty batches stay out of the render list (see WARM_FRAMES): an instanced mesh with count 0 draws nothing,
            // but a visible one still costs three.js its program/state/VAO setup and this onBeforeRender's full uniform
            // upload every frame.
            const batch = { asset, pattern, mesh, fringe, solidCount, fringeCount, triangles:drawIndices.length/3, n: 0, colorStart: this.capacity, colorEnd: 0, matrixRange: { start: 0, count: 0 }, colorRange: { start: 0, count: 0 } }; levels.push(batch);asset.batches.push(batch);
            asset.bytes += data.positions.byteLength + data.normals.byteLength + uv.byteLength + drawIndices.byteLength + this.capacity * 19 * 4;
          }
          if (deferUpload && reloadable && packed.length === 2) {
            asset.bytes -= shareRollerVertices(levels[0].mesh.geometry, levels[1].mesh.geometry, this.releaseShape);
          }
          levels.packed = packed.length;
          pattern.frames.push(levels);
        }
        asset.patterns.push(pattern);
      }
      for (const p of asset.patterns) for (const levels of p.frames) for (const b of levels) this.root.add(b.mesh,b.fringe);
      this.assets.set(name, asset);
      if (asset.showAll) this.warmAssets.add(asset);
      this.metrics.bytes += asset.bytes;
      return asset;
    } catch (error) { for (const m of createdMeshes) m.dispose(); for (const r of asset.resources) r.dispose(); throw error; }
  }
  // Only the deferred iOS pack needs a warm pass. Keep the same Three
  // attributes for gameplay, so their first draw cannot allocate them again.
  prepareRoller(renderer, current, env = globalThis) {
    const asset = this.assets.get('roller');
    if (!asset?.deferred || asset.ready || !renderer?._iwInitInkBatch ||
        !renderer.initTexture || !env.requestAnimationFrame || !current()) return null;
    if (asset.warm) {
      asset.warm.owners.add(current);
      return asset.warm.promise;
    }
    const owners = new Set([current]);
    const warm = asset.warm = { owners };
    const valid = () => {
      if (this.assets.get('roller') !== asset || renderer.getContext?.()?.isContextLost?.()) return false;
      for (const owner of owners) if (owner()) return true;
      return false;
    };
    // The 1024² and 512² RGBA sheets each get a frame to themselves.
    // Geometry is smaller and more numerous. Bound both bytes and GL calls.
    const limit = 2 * 1024 * 1024;
    const run = async () => {
      while (asset.nextMap < asset.patterns.length || asset.nextBatch < asset.batches.length) {
        await new Promise(resolve => env.requestAnimationFrame(resolve));
        if (!valid()) return false;
        if (asset.nextMap < asset.patterns.length) {
          renderer.initTexture(asset.patterns[asset.nextMap].uniforms.uMap.value);
          asset.nextMap++;
          continue;
        }
        let bytes = 0, count = 0;
        while (asset.nextBatch < asset.batches.length && count < 8) {
          const { mesh } = asset.batches[asset.nextBatch];
          const { attributes, index } = mesh.geometry;
          if (!index.array) { asset.nextBatch++; continue; } // already drawn
          const size = index.array.byteLength + (attributes.position.array?.byteLength ?? 0) +
            (attributes.normal.array?.byteLength ?? 0) + (attributes.uv.array?.byteLength ?? 0) +
            mesh.instanceMatrix.array.byteLength + mesh.instanceColor.array.byteLength;
          if (count && bytes + size > limit) break;
          renderer._iwInitInkBatch(mesh);
          bytes += size;
          count++;
          asset.nextBatch++;
        }
      }
      asset.ready = true;
      return true;
    };
    warm.promise = run().catch(error => {
      console.warn('[inkwave] roller pre-upload failed', error);
      return false;
    }).finally(() => { asset.warm = null; });
    return warm.promise;
  }
  _ensureCameraWorld() {
    if (this.camera && this._cameraWorldFrame !== this.frame) {
      this.camera.updateMatrixWorld();
      this._cameraWorldFrame = this.frame;
    }
  }
  begin(camera = this.camera) {
    this.hissenContourFrame=false;this.measureOnly=false;this.frameDemandTriangles=0;this.frameDemandInstances=0;
    this.camera = camera; this.metrics.active = this.metrics.culled = this.metrics.overflow = this.metrics.fallback = this.metrics.fallbackDropped = this.metrics.triangles = this.metrics.batches = 0;
    this._cameraWorldFrame = -1; this._frustumReady = false;
    this.frame++;
    for(const b of this.activeBatches){b.n=0;b.mesh.count=b.fringe.count=0;b.mesh.visible=b.fringe.visible=false;}
    this.activeBatches.length=0;
    for(const a of this.warmAssets){
      a.showAll=a.warmFrames>0;if(a.showAll)a.warmFrames--;
      for(const b of a.batches){b.n=0;b.mesh.count=b.fringe.count=0;b.mesh.visible=b.fringe.visible=a.showAll;}
      if(a.showAll)for(const p of a.patterns)this._lighting(p);else this.warmAssets.delete(a);
    }
  }
  _lighting(pattern){
    if(pattern.lightingFrame===this.frame)return;pattern.lightingFrame=this.frame;
    if(this.camera){
      if(this._lightingFrame!==this.frame){
        this._lightingFrame=this.frame;
        this._ensureCameraWorld();
        (this._sunDirV||(this._sunDirV=new THREE.Vector3())).copy(this.light.sunDir).transformDirection(this.camera.matrixWorldInverse);
        (this._upV||(this._upV=new THREE.Vector3())).set(0,1,0).transformDirection(this.camera.matrixWorldInverse);
      }
      pattern.uniforms.uSunDirV.value.copy(this._sunDirV);pattern.uniforms.uUpV.value.copy(this._upV);
    }
  }

  submit(name, source, size, patternIndex = 0) {
    this.singlePart.name=name; this.singlePart.size=size; this.singlePart.pattern=patternIndex;
    return this.submitComposite(source, this.singleParts);
  }
  // Atomic presentation: either all visible components fit or the caller can
  // draw its existing effect. Parts and scratch matrices are reused in flight.
  submitComposite(source, parts) {
    if (this.disposed || !Array.isArray(parts) || parts.length < 1 || parts.length > this.plans.length || !Number.isFinite(source.age)) return false;
    let binding = this.bindings.get(source);
    const generation = source.generation ?? source._qualityGeneration ?? 0;
    if (!binding || binding.generation !== generation || source.age < binding.age) {
      this.dir.copy(source._inkVolumeDirection || source.vel); if (this.dir.lengthSq() < 1e-10) this.dir.set(0, 0, 1); this.dir.normalize(); this.q.setFromUnitVectors(this.z, this.dir);
      if (!binding) { binding = { generation, age: source.age, q: this.q.clone() }; this.bindings.set(source, binding); }
      else { binding.generation = generation; binding.age = source.age; binding.q.copy(this.q); }
    }
    binding.age = source.age;
    let active=0,triangles=0,culled=0;
    for(let i=0;i<parts.length;i++) {
      const part=parts[i],asset=this.assets.get(part.name),size=part.size;
      if(!asset || !(size>0) || !Number.isFinite(size)) return false;
      const p=asset.patterns[Math.abs((part.pattern||0)|0)%asset.patterns.length],pos=part.position||source.pos;
      if(part.stretch)this.scale.copy(part.stretch).multiplyScalar(size);else this.scale.setScalar(size);
      if(!finiteVector(this.scale)||!finiteVector(pos)||Math.min(this.scale.x,this.scale.y,this.scale.z)<=0)return false;
      const q=part.rotation||binding.q;if(!Number.isFinite(q.x)||!Number.isFinite(q.y)||!Number.isFinite(q.z)||!Number.isFinite(q.w)||Math.abs(q.lengthSq()-1)>.001)return false;
      if (!this._frustumReady && this.camera) {
        this._ensureCameraWorld();
        this.clip.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
        this.frustum.setFromProjectionMatrix(this.clip);
        this._frustumReady = true;
      }
      const distance=this.camera?this.camera.position.distanceToSquared(pos):0,plan=this.plans[i];
      this.sphere.center.copy(pos);this.sphere.radius=Math.max(this.scale.x,this.scale.y,this.scale.z)*p.radius;
      plan.culled=distance>this.maxDistance**2||(this.camera&&!this.frustum.intersectsSphere(this.sphere));
      if(plan.culled){culled++;continue;}
      const levels=p.frames[animationFrame(source.age,p.frames.length,p.fps)];
      plan.batch=levels[distance>this.lodDistance**2&&levels.packed>1?1:0];
      if (!this.measureOnly) plan.matrix.compose(pos,q,this.scale);
      // The budget keeps counting the packed level, so which drops are drawn
      // as volumes in a crowd does not change with the screen level.
      active++;triangles+=plan.batch.triangles;
      if(levels.length>levels.packed&&this.screenLod&&this.pixelHeight>0&&this.camera){
        // Size on screen follows view depth: off-centre drops are farther away
        // in a straight line, but no smaller than centred ones at this depth.
        const v=this.camera.matrixWorldInverse.elements,near=-(v[2]*pos.x+v[6]*pos.y+v[10]*pos.z+v[14])-this.sphere.radius,tall=Math.max(this.scale.x,this.scale.y,this.scale.z)*this.camera.projectionMatrix.elements[5]*this.pixelHeight*.5;
        if(tall*CELLS_PER_PIXEL<=SCREEN_CELLS*near)plan.batch=levels[levels.packed];
      }
    }
    if(this.measureOnly){this.frameDemandTriangles+=triangles;this.frameDemandInstances+=active;return true;}
    if(this.metrics.active+active>this.capacity||this.metrics.triangles+triangles>this.triangleBudget){this.metrics.overflow++;return false;}
    for(let i=0;i<parts.length;i++) {
      const plan=this.plans[i];if(plan.culled)continue;const b=plan.batch;
      if(b.n===0){this.activeBatches.push(b);this._lighting(b.pattern);b.colorStart=this.capacity;b.colorEnd=0;}
      const ca=b.mesh.instanceColor.array,ci=b.n*3,c0=ca[ci],c1=ca[ci+1],c2=ca[ci+2];
      b.mesh.setMatrixAt(b.n,plan.matrix);b.mesh.setColorAt(b.n,source.owner.color);
      if(!Object.is(ca[ci],c0)||!Object.is(ca[ci+1],c1)||!Object.is(ca[ci+2],c2)){
        if(b.n<b.colorStart)b.colorStart=b.n;
        if(b.n+1>b.colorEnd)b.colorEnd=b.n+1;
      }
      b.n++;
    }
    this.metrics.active+=active;this.metrics.triangles+=triangles;this.metrics.culled+=culled;return true;
  }
  end() {
    for (const b of this.activeBatches) {
      const a=b.asset;
      b.mesh.count = b.solidCount ? b.n : 0; b.fringe.count = b.fringeCount ? b.n : 0;
      b.mesh.visible = a.showAll || b.mesh.count > 0; b.fringe.visible = a.showAll || b.fringe.count > 0; if (!b.n) continue; this.metrics.batches+=Number(b.mesh.count>0)+Number(b.fringe.count>0);
      upload(b.mesh.instanceMatrix, b.matrixRange, b.n);
      uploadColor(b);
    }
  }
  clear() { this.bindings = new WeakMap(); this.begin(); }
  unregister(name) {
    const a = this.assets.get(name); if (!a) return;
    this.warmAssets.delete(a);for(let i=this.activeBatches.length-1;i>=0;i--)if(this.activeBatches[i].asset===a)this.activeBatches.splice(i,1);
    for (const p of a.patterns) for (const ls of p.frames) for (const b of ls) { this.root.remove(b.mesh,b.fringe); b.mesh.dispose(); b.fringe.dispose(); }
    for (const r of a.resources) r.dispose(); this.metrics.bytes -= a.bytes; this.assets.delete(name);
    // Preflight scratch must not retain the disposed batch/buffer graph.
    for(const plan of this.plans)plan.batch=null;
  }
  dispose() { for (const name of this.assets.keys()) this.unregister(name); this.bindings = new WeakMap(); this.disposed = true; }
}
function validateMesh(d) {
  if (!(d.positions instanceof Float32Array) || !(d.normals instanceof Float32Array || d.normals instanceof Int16Array) || d.normals.length !== d.positions.length || !(d.uvs instanceof Float32Array) || !(d.indices instanceof Uint16Array || d.indices instanceof Uint32Array) || d.positions.length % 3 || d.uvs.length !== d.positions.length / 3 * 2 || d.indices.length % 3 || d.positions.length > 1500000 || d.indices.length > 3000000) throw Error('Invalid ink mesh buffers');
  for (const x of d.positions) if (!Number.isFinite(x)) throw Error('Invalid ink vertex');
  const normalScale=d.normals instanceof Int16Array?32767:1;
  for (let i = 0; i < d.normals.length; i += 3) { const length = Math.hypot(d.normals[i]/normalScale, d.normals[i + 1]/normalScale, d.normals[i + 2]/normalScale); if (!Number.isFinite(length) || Math.abs(length - 1) > .001) throw Error('Invalid ink normal'); }
  for (const x of d.uvs) if (!Number.isFinite(x) || x < -.01 || x > 1.01) throw Error('Invalid ink UV');
  for (const x of d.indices) if (x >= d.positions.length / 3) throw Error('Invalid ink index');
  if(d.opaqueIndices||d.fringeIndices)for(const a of [d.opaqueIndices,d.fringeIndices]){if(!(a instanceof d.indices.constructor)||a.length%3||a.length>3000000)throw Error('Invalid ink opacity indices');for(const x of a)if(x>=d.positions.length/3)throw Error('Invalid ink opacity index');}
}

function upload(attribute, range, count) {
  range.count = count * attribute.itemSize; attribute.updateRanges.length = 0; attribute.updateRanges.push(range); attribute.needsUpdate = true;
}
// Nothing on the CPU reads a shape again once the GPU has it. Kept, the shapes of
// the bundled packs hold 35 MB for the whole session. After a context loss the
// owner registers the packs again (FX.reloadInkVolumes). A pack handed over
// already decoded has no source to come back from and keeps its arrays.
function releaseVolumeArray() {
  this.releasedBytes = this.array.byteLength;
  this.array.buffer.transfer?.(0);
  this.array = null;
}
// The renderer clears ranges after bufferSubData; an initial bufferData needs
// explicit clearing so an obsolete range cannot leak into a later update.
function clearVolumeUploadRanges() { this.clearUpdateRanges(); }
function uploadColor(batch) {
  const attribute=batch.mesh.instanceColor, range=batch.colorRange, size=attribute.itemSize;
  const dirty=batch.colorStart<batch.colorEnd;
  let first=dirty?batch.colorStart*size:attribute.array.length, last=dirty?batch.colorEnd*size:0;
  // Keep unconsumed dirty data if rendering was skipped. Do not clip to the
  // current instance count: a previously populated tail may become visible
  // again without changing its CPU-side Float32Array values.
  for(const pending of attribute.updateRanges){
    first=Math.min(first,pending.start);
    last=Math.max(last,pending.start+pending.count);
  }
  if(first>=last)return;
  // Even a full-range update must remain queued until the renderer consumes
  // it. An empty updateRanges array denotes a full upload but cannot preserve
  // that intent across skipped render frames.
  range.start=first;range.count=last-first;
  attribute.updateRanges.length=0;attribute.updateRanges.push(range);
  // An earlier unconsumed upload already incremented attribute.version.
  if(dirty)attribute.needsUpdate=true;
}
function finiteVector(v) { return Number.isFinite(v.x)&&Number.isFinite(v.y)&&Number.isFinite(v.z); }
