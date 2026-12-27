// Sparse display-only corrections. Loaded by the legacy prop entry, never
// by the simulation. Generated against the final (partitioned) buffers.
import * as THREE from 'three';
import { DEPTH_RUNS, INTERIOR_RUNS } from './legacy-depth-data.js';

const active = new WeakSet();
function patchMaterial(mat) {
  if (active.has(mat)) return;
  const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.defaultAttributeValues = {...mat.defaultAttributeValues, iwFaceDepth:[0]};
  mat.customProgramCacheKey = () => key + ':iw-face-depth';
  mat.onBeforeCompile = function(shader,renderer) {
    compile.call(this,shader,renderer);
    // Two-sided cloth can be viewed through its reverse. A large close
    // offset there would push the facing detail into its backing.
    const offset = this.side === THREE.DoubleSide
      ? 'min(0.00014, 0.00045 / max(1., gl_Position.w))'
      : 'min(0.001, 0.0024 / max(1., gl_Position.w))';
    shader.vertexShader = 'attribute float iwFaceDepth;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\ngl_Position.z += iwFaceDepth * (' + offset + ' + gl_Position.w * (24. / 16777216.));');
  };
  mat.needsUpdate = true;
  active.add(mat);
}

// Indexed and unindexed meshes share the same triangle-order signature.
// Sample at most 64 vertices per bucket. Do not apply stale runs to a
// changed layout, a different tessellation or a partial asset load.
export function faceSignature(g) {
  const p = g.attributes.position, ib = g.index?.array;
  const n = ib ? ib.length : p.count;
  let hash = n;
  for (let i=0; i<n; i+=Math.ceil(n/64)) {
    const j = ib ? ib[i] : i;
    for (let c=0; c<3; c++) hash = Math.imul(hash ^ Math.round(p.array[3*j+c]*64),16777619);
  }
  return n + '/' + (hash >>> 0);
}

// Match the complete ordered Float32 triangle stream. Index splits introduced
// by the depth pass leave this key unchanged. Accept the expanded positions
// directly as well so the offline planner and display use the same code.
export function interiorSignature(g) {
  const p = g.attributes ? g.attributes.position.array : g;
  const ib = g.index?.array, n = ib ? ib.length : p.length/3;
  const words = new Uint32Array(p.buffer,p.byteOffset,p.length);
  let a = 0x9e3779b9, b = 0x85ebca6b;
  for (let k=0; k<n; k++) {
    const start = 3*(ib ? ib[k] : k);
    for (let j=start; j<start+3; j++) {
      const w = words[j] === 0x80000000 ? 0 : words[j];
      a = Math.imul(a ^ w, 0x01000193);
      b = Math.imul(b ^ (w >>> 16) ^ a, 0x85ebca6b);
      b = b << 13 | b >>> 19;
    }
  }
  return n+'/'+(a>>>0)+'/'+(b>>>0);
}

function decodeRuns(n, text) {
  const bytes = atob(text);
  let cursor = 0;
  function read() {
    let value = 0, shift = 0;
    for (;;) {
      const b = bytes.charCodeAt(cursor++);
      if (!Number.isFinite(b) || shift>28) throw Error('Invalid legacy depth run');
      value |= (b & 127) << shift;
      if (b<128) return value;
      shift += 7;
    }
  }
  const levels = new Uint8Array(n/3);
  for (let start=0; cursor<bytes.length;) {
    const code = read(), depth = (code & 2) ? read() : 1;
    start += code >>> 2;
    const end = start + (code & 1 ? read() : 1);
    if (!depth || depth>255 || end<=start || end>levels.length) throw Error('Invalid legacy face range');
    levels.fill(depth,start,end);
    start = end;
  }
  return levels;
}

export function installFaceRuns(g, text) {
  if (g.attributes.iwFaceDepth) return;
  const count = g.attributes.position.count, ib = g.index?.array;
  const n = ib ? ib.length : count;
  const levels = decodeRuns(n,text);
  // Only split vertices where adjacent triangles actually disagree.
  // No change to primitive order, positions, normals or atlas attributes.
  let attr = new Uint8Array(count);
  if (!ib) {
    for (let t=0; t<levels.length; t++) attr.fill(levels[t],3*t,3*t+3);
  } else {
    const seen = new Uint8Array(count), copies = [], extra = new Map(), edits = [];
    for (let i=0; i<n; i++) {
      const v = ib[i], d = levels[Math.floor(i/3)];
      if (!seen[v]) { seen[v] = 1; attr[v] = d; }
      else if (attr[v] !== d) {
        const key = v*256+d;
        if (!extra.has(key)) { extra.set(key,count+copies.length); copies.push(v); }
        edits.push(i,extra.get(key));
      }
    }
    if (copies.length) {
      const total = count+copies.length;
      for (const a of Object.values(g.attributes)) {
        const size = a.itemSize, data = new a.array.constructor(total*size);
        data.set(a.array);
        for (let j=0; j<copies.length; j++) {
          for (let k=0; k<size; k++) data[(count+j)*size+k] = a.array[copies[j]*size+k];
        }
        a.array = data;
        a.count = total;
      }
      const next = new Uint8Array(total);
      next.set(attr);
      extra.forEach((v,key) => { next[v] = key & 255; });
      attr = next;
      const index = total>=65535 && ib instanceof Uint16Array ? new Uint32Array(ib) : ib;
      for (let i=0; i<edits.length; i+=2) index[edits[i]] = edits[i+1];
      if (index!==ib) g.setIndex(new THREE.BufferAttribute(index,1));
    }
  }
  g.setAttribute('iwFaceDepth',new THREE.BufferAttribute(attr,1));
}

// Only world-space, freshly merged display buckets own these masks. Cloth,
// spinners, variable LODs and shared spawn templates remain intact.
const staticBucket = /^(?:level|grate|props:(?:wood|metal|paint|gloss|glow|rubber|foliage|fence)(?:~ns)?(?:~roof)?|map3:.+|lamps:body|palms:trunk|flags:poles)$/;
const compacted = new WeakSet();
function staticBucketReady(mesh,identity) {
  const g = mesh.geometry, mat = mesh.material;
  if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || !mat?.visible ||
      mat.transparent || !mat.depthWrite || !mat.depthTest || !mat.colorWrite ||
      mat.polygonOffset || mat.displacementMap || g.groups.length || g.drawRange.start !== 0 ||
      g.drawRange.count !== Infinity || Object.keys(g.morphAttributes).length ||
      g.attributes.position.itemSize !== 3 || !(g.attributes.position.array instanceof Float32Array)) return false;
  for (let o=mesh; o; o=o.parent) if (!o.visible || o.isLOD) return false;
  mesh.updateWorldMatrix(true,false);
  if (!mesh.matrixWorld.equals(identity)) return false;
  const staticDraw = 35044; // WebGL STATIC_DRAW, also the default Three.js usage.
  const supported = a => a.isBufferAttribute && !a.isInstancedBufferAttribute &&
    a.usage === staticDraw && a.array?.length === a.count*a.itemSize;
  return (!g.index || supported(g.index)) &&
    Object.values(g.attributes).every(a => supported(a) && a.count === g.attributes.position.count);
}

// Keep the original attribute objects, formats and culling volumes. Only the
// backing arrays of an unshared geometry change, before its first GPU upload.
// A dense remap in original row order also retains deliberate depth splits.
function removeInterior(mesh,text) {
  const g = mesh.geometry;
  const ib = g.index?.array, count = g.attributes.position.count;
  const n = ib ? ib.length : count;
  const drop = decodeRuns(n,text);
  // Back-face shadow draws can see inside a sealed hull. In a casting
  // bucket only exact repeated corners are unconditional no-ops.
  if (mesh.castShadow) {
    const p = g.attributes.position.array;
    const equal = (a,b) => p[a]===p[b] && p[a+1]===p[b+1] && p[a+2]===p[b+2];
    for (let t=0; t<drop.length; t++) if (drop[t]) {
      const k=t*3, a=3*(ib?ib[k]:k), b=3*(ib?ib[k+1]:k+1), c=3*(ib?ib[k+2]:k+2);
      if (!equal(a,b) && !equal(b,c) && !equal(c,a)) return;
    }
  }
  const map = new Int32Array(count).fill(-1);
  let kept = 0, vertices = 0;
  for (let i=0; i<n; i++) {
    if (drop[Math.floor(i/3)]) continue;
    map[ib ? ib[i] : i] = 0;
    kept++;
  }
  if (kept === n) return;
  for (let v=0; v<count; v++) if (map[v]===0) map[v]=vertices++;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingBox) g.computeBoundingBox();
  if (ib) {
    const index = new ib.constructor(kept);
    let j=0;
    for (let i=0; i<n; i++) if (!drop[Math.floor(i/3)]) index[j++]=map[ib[i]];
    g.index.array=index;
    g.index.count=kept;
  }
  if (count !== vertices) {
    for (const attr of Object.values(g.attributes)) {
      const src=attr.array, size=attr.itemSize, dst=new src.constructor(vertices*size);
      for (let v=0; v<count; v++) {
        if (map[v]<0) continue;
        for (let j=0; j<size; j++) dst[map[v]*size+j]=src[v*size+j];
      }
      attr.array=dst;
      attr.count=vertices;
    }
  }
  compacted.add(g);
}

function applyInterior(table,roots,quality) {
  if (!Object.keys(table).length) return;
  const identity = new THREE.Matrix4();
  const meshes=new Map(), seen=new Set(), shared=new Set(), signatures=new Map();
  for (const root of roots) root?.traverse?.(mesh => {
    const g=mesh.geometry;
    if (!g?.attributes?.position) return;
    // A template can be used by a dynamic mesh outside the candidate list.
    for (const item of [g,g.index,...Object.values(g.attributes)]) {
      if (!item) continue;
      if (seen.has(item)) shared.add(item);
      seen.add(item);
    }
    const name=mesh.name || (mesh===roots[1] ? 'grate' : '');
    if (staticBucket.test(name)) meshes.set(name,meshes.has(name) ? null : mesh);
  });
  function signature(mesh) {
    if (!signatures.has(mesh)) signatures.set(mesh, staticBucketReady(mesh,identity) ? interiorSignature(mesh.geometry) : null);
    return signatures.get(mesh);
  }
  // Validate all dependencies against the same unpruned scene, so results
  // cannot depend on traversal order. Missing peers keep the original faces.
  const pending=[];
  for (const [name,rows] of Object.entries(table)) {
    const mesh=meshes.get(name), g=mesh?.geometry;
    if (!g || compacted.has(g) || shared.has(g) || shared.has(g.index) ||
        Object.values(g.attributes).some(a=>shared.has(a))) continue;
    const key=signature(mesh);
    if (!key) continue;
    const entry=rows[key+':'+quality] ?? rows[key];
    if (!entry) continue;
    const [text,...peers]=typeof entry==='string' ? [entry] : entry;
    if (peers.every(([peer,expected]) => {
      const other=meshes.get(peer);
      return other && !peer.endsWith('~roof') && !(other.material?.alphaTest>0) &&
        other.material?.side===THREE.FrontSide && signature(other)===expected;
    })) pending.push([mesh,text]);
  }
  for (const [mesh,text] of pending) removeInterior(mesh,text);
}

export function applyLegacyDepth(id, roots, quality='high', prune=true) {
  const stage = DEPTH_RUNS[id];
  if (stage) for (const root of roots) root?.traverse?.(mesh => {
    const g = mesh.geometry;
    if (!g?.attributes?.position || mesh.isInstancedMesh || Array.isArray(mesh.material)) return;
    const name = mesh.name || (mesh === roots[1] ? 'grate' : '');
    const rows = stage[name];
    if (!rows || g.attributes.iwFaceDepth || compacted.has(g)) return;
    const key=faceSignature(g);
    const text = rows[key+':'+quality] || rows[key];
    if (!text) return;
    installFaceRuns(g,text);
    patchMaterial(mesh.material);
  });
  const table=INTERIOR_RUNS[id];
  if (prune && table) applyInterior(table,roots,quality);
}
