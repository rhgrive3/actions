// Sparse display-only corrections. Loaded by the legacy prop entry, never
// by the simulation. Generated against the final (partitioned) buffers.
import * as THREE from 'three';
import { DEPTH_RUNS } from './legacy-depth-data.js';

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

export function installFaceRuns(g, text) {
  if (g.attributes.iwFaceDepth) return;
  const count = g.attributes.position.count, ib = g.index?.array;
  const n = ib ? ib.length : count;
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

export function applyLegacyDepth(id, roots, quality='high') {
  const stage = DEPTH_RUNS[id];
  if (!stage) return;
  for (const root of roots) root?.traverse?.(mesh => {
    const g = mesh.geometry;
    if (!g?.attributes?.position || mesh.isInstancedMesh || Array.isArray(mesh.material)) return;
    const name = mesh.name || (mesh === roots[1] ? 'grate' : '');
    const rows = stage[name];
    if (!rows || g.attributes.iwFaceDepth) return;
    const key=faceSignature(g);
    const text = rows[key+':'+quality] || rows[key];
    if (!text) return;
    installFaceRuns(g,text);
    patchMaterial(mesh.material);
  });
}
