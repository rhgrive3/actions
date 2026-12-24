import * as THREE from 'three';

// The far scenery meshes ring the arena, so part of each one is always on
// screen and part always behind the camera. Group the triangles by compass
// direction once and submit only the directions that can reach the view, still
// as one draw per mesh. The source order is kept: at these distances many
// surfaces share a depth value, and the last one drawn wins.
const SECTORS = 64;
// Directions added on both sides, so a turning camera rarely changes the index.
const SPARE = 2;
const STATE = Symbol.for('inkwave.scenery-sectors.v1');

// Convex outline in xz (monotone chain). Every vertex lies inside or on it.
function outline(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return points.length < 3 ? points : [...half(points), ...half([...points].reverse())];
}

export function buildSectors(geometry, { padY = 0 } = {}) {
  const position = geometry?.attributes?.position, source = geometry?.index?.array;
  if (!position || !source || source.length % 3 || geometry.groups?.length || geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity) return null;
  const sectorOf = new Uint8Array(source.length / 3), counts = new Uint32Array(SECTORS);
  const points = Array.from({ length: SECTORS }, () => []), minY = new Float64Array(SECTORS).fill(Infinity), maxY = new Float64Array(SECTORS).fill(-Infinity);
  for (let t = 0; t < sectorOf.length; t++) {
    let x = 0, z = 0;
    for (let k = 0; k < 3; k++) {
      const v = source[t * 3 + k];
      if (!Number.isFinite(position.getX(v) + position.getY(v) + position.getZ(v))) return null;
      x += position.getX(v); z += position.getZ(v);
    }
    const s = Math.min(SECTORS - 1, Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 0.5) * SECTORS));
    sectorOf[t] = s; counts[s] += 3;
    for (let k = 0; k < 3; k++) {
      const v = source[t * 3 + k], y = position.getY(v);
      points[s].push([position.getX(v), position.getZ(v)]);
      minY[s] = Math.min(minY[s], y); maxY[s] = Math.max(maxY[s], y);
    }
  }
  const prisms = points.map((list, s) => list.length ? { xz: outline(list).flat(), minY: minY[s] - padY, maxY: maxY[s] + padY } : null);
  return { source, sectorOf, counts, prisms };
}

const matrix = new THREE.Matrix4(), frustum = new THREE.Frustum(), wanted = new Uint8Array(SECTORS);

// Marks every sector the side planes do not reject. A sector is dropped only
// when its whole prism is outside one plane. False: unknown view, draw it all.
export function visibleSectors({ prisms }, camera, matrixWorld, out) {
  if (!camera?.isCamera || camera.isArrayCamera) return false;
  matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(matrixWorld);
  for (const e of matrix.elements) if (!Number.isFinite(e)) return false;
  frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
  for (let i = 0; i < SECTORS; i++) {
    const p = prisms[i];
    out[i] = p ? 1 : 0;
    for (let k = 0; out[i] && k < 4; k++) {
      const { normal: n, constant } = frustum.planes[k], base = Math.max(n.y * p.minY, n.y * p.maxY) + constant;
      let best = -Infinity, reach = 1;
      for (let j = 0; j < p.xz.length; j += 2) {
        const d = n.x * p.xz[j] + n.z * p.xz[j + 1];
        if (d > best) best = d;
        reach = Math.max(reach, Math.abs(p.xz[j]), Math.abs(p.xz[j + 1]));
      }
      // Rounding margin: far more than single precision can move an edge.
      if (best + base < -(0.05 + reach * 1e-5)) out[i] = 0;
    }
  }
  return true;
}

export function installSectorCulling(mesh, options) {
  const geometry = mesh?.geometry;
  if (!geometry || mesh.isInstancedMesh || geometry[STATE]) return null;
  const sectors = buildSectors(geometry, options);
  if (!sectors) return null;
  const { source, sectorOf, counts } = sectors, loaded = new Uint8Array(SECTORS).fill(1), next = new Uint8Array(SECTORS);
  const index = new THREE.BufferAttribute(source.slice(), 1).setUsage(THREE.DynamicDrawUsage), before = mesh.onBeforeRender;
  let loadedCount = source.length;
  geometry.setIndex(index);
  geometry[STATE] = sectors;
  const load = (set, count) => {
    loaded.set(set);
    const target = index.array;
    let at = 0;
    for (let t = 0; t < sectorOf.length; t++) {
      if (!set[sectorOf[t]]) continue;
      const from = t * 3;
      target[at++] = source[from]; target[at++] = source[from + 1]; target[at++] = source[from + 2];
    }
    loadedCount = count;
    index.clearUpdateRanges(); index.addUpdateRange(0, count); index.needsUpdate = true;
  };
  mesh.onBeforeRender = function (renderer, scene, camera, ...rest) {
    let any = false, missing = false, count = 0;
    if (visibleSectors(sectors, camera, this.matrixWorld, wanted)) {
      next.fill(0);
      for (let i = 0; i < SECTORS; i++) {
        if (!wanted[i]) continue;
        any = true;
        if (!loaded[i]) missing = true;
        for (let k = -SPARE; k <= SPARE; k++) next[(i + k + SECTORS) % SECTORS] = 1;
      }
    } else { next.fill(1); any = missing = true; }
    if (any) {
      for (let i = 0; i < SECTORS; i++) if (next[i]) count += counts[i];
      // Refill when a direction is missing or much of the last fill is unused.
      if (missing || loadedCount > count * 1.25 + 1536) load(next, count);
    }
    geometry.setDrawRange(0, any ? loadedCount : 0);
    return before.call(this, renderer, scene, camera, ...rest);
  };
  return sectors;
}

/** Group every ring mesh of the environment before its first upload. */
export function installEnvironmentSectorCulling(env) {
  for (const mesh of [env.terrain, ...(env.terrain?.children || []), env.city, env.staticScenery]) installSectorCulling(mesh);
  // The sea shader lifts vertices by at most 0.16 (see _iwSeaOutsideView).
  installSectorCulling(env.sea, { padY: 0.17 });
}
