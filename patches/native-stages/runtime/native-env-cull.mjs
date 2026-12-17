import * as THREE from 'three';
import { nativePerfExperiment, prepareNativeOcclusionTopology } from './native-render.mjs';

const TARGET_ENV_NAMES = new Set([
  'Terrain',
  'Terrain:q1',
  'Terrain:q2',
  'Terrain:q3',
  'FarScenery',
  'FarScenery:containers',
  'CitySkyline',
  'Trees',
  'Sea',
]);

const SECTORS = 16;

function isStaticOpaqueOccluder(mesh) {
  const mat = mesh?.material;
  const objects = mesh?.userData?.nativeBatchedObjects || [mesh?.userData?.nativeObject];
  return (
    !!mat &&
    mat.visible === true &&
    mat.side === THREE.DoubleSide &&
    mat.depthFunc === THREE.LessEqualDepth &&
    !mat.polygonOffset &&
    !mat.clippingPlanes?.length &&
    mat.opacity === 1 &&
    mat.depthWrite &&
    mat.depthTest &&
    !mat.transparent &&
    !mat.alphaTest &&
    !mat.alphaMap &&
    !mesh.userData?.nativeInkUnderlay &&
    objects.every((o) => o && !o.dynamic && !o.movable && !o.animated && !o.inkUnderlayMask)
  );
}

function envCullEnabled() {
  return nativePerfExperiment('native-env-cull') || nativePerfExperiment('eeltail-env-cull');
}

export function collectNativeOccluderTriangles(displayGroup, stageId, maxTriangles = 768) {
  if (!stageId || !envCullEnabled()) return null;
  const top = [];
  if (!displayGroup) return top;
  displayGroup.updateMatrixWorld(true);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  for (const mesh of displayGroup.children) {
    if (!mesh?.isMesh || !isStaticOpaqueOccluder(mesh)) continue;
    const g = mesh.geometry;
    const p = g?.getAttribute?.('position');
    const idx = g?.index?.array;
    if (!p || !p.count || !idx || idx.length < 3) continue;
    const mw = mesh.matrixWorld;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      vA.set(p.getX(a), p.getY(a), p.getZ(a)).applyMatrix4(mw);
      vB.set(p.getX(b), p.getY(b), p.getZ(b)).applyMatrix4(mw);
      vC.set(p.getX(c), p.getY(c), p.getZ(c)).applyMatrix4(mw);
      const ux = vB.x - vA.x, uy = vB.y - vA.y, uz = vB.z - vA.z;
      const vx = vC.x - vA.x, vy = vC.y - vA.y, vz = vC.z - vA.z;
      const areaSq4 = (uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2;
      if (!(areaSq4 > 4) || !Number.isFinite(areaSq4)) continue;
      top.push({
        areaSq4,
        tri: [
          [vA.x, vA.y, vA.z],
          [vB.x, vB.y, vB.z],
          [vC.x, vC.y, vC.z],
        ],
      });
    }
  }
  top.sort((a, b) => b.areaSq4 - a.areaSq4);
  return top.slice(0, maxTriangles).map((t) => t.tri);
}

function buildMeshSectorBoxes(mesh) {
  mesh.updateMatrixWorld(true);
  const mw = mesh.matrixWorld;
  const g = mesh.geometry;
  const p = g?.getAttribute?.('position');
  if (!p) return null;

  // Dynamic background meshes (e.g. Buoys, FerrisWheel) are excluded from TARGET_ENV_NAMES.
  const pad = 0.25;
  const buckets = Array.from({ length: SECTORS }, () => null);
  const addPoint = (sector, pt) => {
    let box = buckets[sector];
    if (!box) {
      box = new THREE.Box3();
      buckets[sector] = box;
    }
    box.expandByPoint(pt);
  };

  if (mesh.isInstancedMesh) {
    if (!g.boundingBox) g.computeBoundingBox();
    const lb = g.boundingBox;
    if (!lb || lb.isEmpty()) return null;
    const im = new THREE.Matrix4();
    const wm = new THREE.Matrix4();
    const corner = new THREE.Vector3();
    const center = new THREE.Vector3();
    const count = mesh.count;
    for (let i = 0; i < count; i++) {
      mesh.getMatrixAt(i, im);
      wm.multiplyMatrices(mw, im);
      lb.getCenter(center).applyMatrix4(wm);
      const ang = Math.atan2(center.z, center.x);
      const sec = Math.min(SECTORS - 1, Math.max(0, Math.floor(((ang + Math.PI) / (2 * Math.PI)) * SECTORS)));
      for (let k = 0; k < 8; k++) {
        corner.set(
          k & 1 ? lb.max.x : lb.min.x,
          k & 2 ? lb.max.y : lb.min.y,
          k & 4 ? lb.max.z : lb.min.z,
        ).applyMatrix4(wm);
        addPoint(sec, corner);
      }
    }
  } else {
    const idx = g.index?.array;
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(p.count / 3);
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx[t * 3] : t * 3;
      const b = idx ? idx[t * 3 + 1] : t * 3 + 1;
      const c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      vA.set(p.getX(a), p.getY(a), p.getZ(a)).applyMatrix4(mw);
      vB.set(p.getX(b), p.getY(b), p.getZ(b)).applyMatrix4(mw);
      vC.set(p.getX(c), p.getY(c), p.getZ(c)).applyMatrix4(mw);
      const cx = (vA.x + vB.x + vC.x) / 3;
      const cz = (vA.z + vB.z + vC.z) / 3;
      const ang = Math.atan2(cz, cx);
      const sec = Math.min(SECTORS - 1, Math.max(0, Math.floor(((ang + Math.PI) / (2 * Math.PI)) * SECTORS)));
      addPoint(sec, vA);
      addPoint(sec, vB);
      addPoint(sec, vC);
    }
  }

  const boxes = [];
  for (const box of buckets) {
    if (!box || box.isEmpty()) continue;
    box.expandByScalar(pad);
    boxes.push({
      box,
      corners: [
        [box.min.x, box.min.y, box.min.z],
        [box.max.x, box.min.y, box.min.z],
        [box.min.x, box.max.y, box.min.z],
        [box.max.x, box.max.y, box.min.z],
        [box.min.x, box.min.y, box.max.z],
        [box.max.x, box.min.y, box.max.z],
        [box.min.x, box.max.y, box.max.z],
        [box.max.x, box.max.y, box.max.z],
      ],
    });
  }
  return boxes.length ? boxes : null;
}

function buildConservativeDepthGrid(topology, project, width, height, cols = 64, rows = 36) {
  const depth = new Float64Array(cols * rows).fill(Infinity);
  const mx = 6 / Math.max(1, width);
  const my = 6 / Math.max(1, height);
  const valid = (p) => p && p.every(Number.isFinite) && p[3] > 0 && p[2] > -1 && p[2] < 1;
  const cellX = (x) => Math.floor((x + 1) * cols * 0.5);
  const cellY = (y) => Math.floor((y + 1) * rows * 0.5);
  const polys = [];
  const projected = topology.records.map((tri) => {
    const p = tri.map(project);
    if (!p.every(valid)) return null;
    polys.push(p);
    return p;
  });
  const xEdges = Float64Array.from({ length: cols + 1 }, (_, i) => (2 * i) / cols - 1);
  const yEdges = Float64Array.from({ length: rows + 1 }, (_, i) => (2 * i) / rows - 1);

  for (const list of topology.edgeGroups) {
    let first = null, second = null, multiple = false;
    for (const edge of list) {
      if (!projected[edge.index]) continue;
      if (!first) first = edge;
      else if (!second) second = edge;
      else { multiple = true; break; }
    }
    if (!first || !second || multiple) continue;
    const resolve = (e) => {
      const p = projected[e.index];
      return { a: e.a, pa: p[e.i], pb: p[e.j], pc: p[e.k] };
    };
    const a = resolve(first), b = resolve(second);
    const ba = b.a === a.a ? b.pa : b.pb;
    const bb = b.a === a.a ? b.pb : b.pa;
    if (!a.pa.every((v, i) => v === ba[i]) || !a.pb.every((v, i) => v === bb[i])) continue;
    const poly = [a.pa, a.pc, a.pb, b.pc];
    let sign = 0, convex = true;
    for (let i = 0; i < 4; i++) {
      const x = poly[i], y = poly[(i + 1) % 4], z = poly[(i + 2) % 4];
      const turn = (y[0] - x[0]) * (z[1] - y[1]) - (y[1] - x[1]) * (z[0] - y[0]);
      if (!Number.isFinite(turn) || Math.abs(turn) < 1e-6 || (sign && Math.sign(turn) !== sign)) {
        convex = false;
        break;
      }
      sign = Math.sign(turn);
    }
    if (convex) polys.push(poly);
  }

  const ordered = polys
    .map((p) => ({ p, far: Math.max(...p.map((v) => v[2])) }))
    .sort((a, b) => a.far - b.far);

  for (const { p, far: rawFar } of ordered) {
    const a = p[0], b = p[1], c = p[2];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (!Number.isFinite(area) || Math.abs(area) < 1e-6) continue;
    const sign = Math.sign(area);
    const far = rawFar + 0.0002;
    const loX = Math.max(0, cellX(Math.min(...p.map((v) => v[0]))));
    const hiX = Math.min(cols - 1, cellX(Math.max(...p.map((v) => v[0]))));
    const loY = Math.max(0, cellY(Math.min(...p.map((v) => v[1]))));
    const hiY = Math.min(rows - 1, cellY(Math.max(...p.map((v) => v[1]))));
    const edges = p.map((v, i) => {
      const w = p[(i + 1) % p.length];
      const dx = w[0] - v[0], dy = w[1] - v[1];
      return [v[0], v[1], dx, dy, Math.abs(dx) * my + Math.abs(dy) * mx + 1e-9];
    });
    for (let y = loY; y <= hiY; y++) {
      for (let x = loX; x <= hiX; x++) {
        const k = y * cols + x;
        if (depth[k] <= far) continue;
        const x0 = xEdges[x], x1 = xEdges[x + 1], y0 = yEdges[y], y1 = yEdges[y + 1];
        let covered = true;
        for (const [ax, ay, dx, dy, margin] of edges) {
          const sx = sign * -dy >= 0 ? x0 : x1;
          const sy = sign * dx >= 0 ? y0 : y1;
          if (sign * (dx * (sy - ay) - dy * (sx - ax)) <= margin) {
            covered = false;
            break;
          }
        }
        if (covered) depth[k] = far;
      }
    }
  }

  return {
    hiddenBox(entry, frustum) {
      if (!frustum.intersectsBox(entry.box)) return true;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity;
      let x1 = -Infinity, y1 = -Infinity;
      for (const corner of entry.corners) {
        const p = project(corner);
        // Any near-plane crossing fails open (visible).
        if (!p || !p.every(Number.isFinite) || p[3] <= 0 || p[2] <= -1) return false;
        if (p[0] < x0) x0 = p[0];
        if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1];
        if (p[1] > y1) y1 = p[1];
        if (p[2] < z0) z0 = p[2];
      }
      if (x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) return true;
      const sx0 = Math.max(-1, x0 - mx);
      const sx1 = Math.min(1, x1 + mx);
      const sy0 = Math.max(-1, y0 - my);
      const sy1 = Math.min(1, y1 + my);
      const a = Math.max(0, Math.min(cols - 1, cellX(sx0)));
      const b = Math.max(0, Math.min(cols - 1, cellX(sx1)));
      const c = Math.max(0, Math.min(rows - 1, cellY(sy0)));
      const d = Math.max(0, Math.min(rows - 1, cellY(sy1)));
      if (a > b || c > d) return false;
      for (let y = c; y <= d; y++) {
        const row = y * cols;
        for (let x = a; x <= b; x++) {
          if (!(depth[row + x] < z0)) return false;
        }
      }
      return true;
    },
  };
}

export function clearNativeEnvCull(env) {
  const state = env?._nativeEnvCullState;
  if (!state) return;
  for (const entry of state.hooks) {
    try {
      entry.restore();
      entry.mesh.onBeforeRender = entry.origBefore;
      entry.mesh.onAfterRender = entry.origAfter;
    } catch {}
  }
  env._nativeEnvCullState = null;
  if (env) env._clearNativeEnvCull = null;
}

export function installNativeEnvCull(env, occluderTrisOrGroup, stageId) {
  clearNativeEnvCull(env);
  if (!stageId || !env?.root || !occluderTrisOrGroup) return null;
  if (!envCullEnabled()) return null;

  const occluderTris = Array.isArray(occluderTrisOrGroup) ? occluderTrisOrGroup : collectNativeOccluderTriangles(occluderTrisOrGroup, stageId, 768);
  if (!occluderTris?.length) return null;
  const topology = prepareNativeOcclusionTopology(occluderTris);

  const viewProj = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const point = new THREE.Vector4();
  const lastView = new Float64Array(16);
  const size = new THREE.Vector2();
  let cacheCamera = null;
  let cacheWidth = 0;
  let cacheHeight = 0;
  let grid = null;

  const project = (v) => {
    point.set(v[0], v[1], v[2], 1).applyMatrix4(viewProj);
    return point.w > 0 ? [point.x / point.w, point.y / point.w, point.z / point.w, point.w] : null;
  };

  const getGrid = (renderer, camera) => {
    if (!renderer || !camera?.isPerspectiveCamera || renderer.xr?.isPresenting || renderer.clippingPlanes?.length) {
      return null;
    }
    renderer.getDrawingBufferSize(size);
    const w = size.x | 0, h = size.y | 0;
    if (!(w > 0 && h > 0)) return null;
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = viewProj.elements;
    let same = grid && cacheCamera === camera && cacheWidth === w && cacheHeight === h;
    if (same) {
      for (let i = 0; i < 16; i++) {
        if (!Object.is(e[i], lastView[i])) { same = false; break; }
      }
    }
    if (!same) {
      lastView.set(e);
      cacheCamera = camera;
      cacheWidth = w;
      cacheHeight = h;
      frustum.setFromProjectionMatrix(viewProj, camera.coordinateSystem, camera.reversedDepth);
      grid = buildConservativeDepthGrid(topology, project, w, h, 64, 36);
    }
    return grid;
  };

  const metrics = {
    stageId,
    occluderTriangles: occluderTris.length,
    hookedMeshes: [],
    culledDraws: 0,
    drawnDraws: 0,
  };
  const hooks = [];

  env.root.traverse((obj) => {
    if (!obj?.isMesh || !TARGET_ENV_NAMES.has(obj.name)) return;
    const sectorBoxes = buildMeshSectorBoxes(obj);
    if (!sectorBoxes) return;

    const origBefore = obj.onBeforeRender;
    const origAfter = obj.onAfterRender;
    let saved = null;
    const restore = () => {
      if (!saved) return;
      if (obj.isInstancedMesh) obj.count = saved.count;
      else obj.geometry?.setDrawRange(saved.start, saved.count);
      saved = null;
    };

    obj.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
      restore();
      const g = getGrid(renderer, camera);
      if (g) {
        let allHidden = true;
        for (let i = 0; i < sectorBoxes.length; i++) {
          if (!g.hiddenBox(sectorBoxes[i], frustum)) {
            allHidden = false;
            break;
          }
        }
        if (allHidden) {
          if (obj.isInstancedMesh) {
            saved = { count: obj.count };
            obj.count = 0;
          } else if (geometry) {
            saved = { start: geometry.drawRange.start, count: geometry.drawRange.count };
            geometry.setDrawRange(0, 0);
          }
          metrics.culledDraws++;
          return;
        }
        metrics.drawnDraws++;
      }
      return origBefore.call(this, renderer, scene, camera, geometry, material, group);
    };

    obj.onAfterRender = function (renderer, scene, camera, geometry, material, group) {
      restore();
      return origAfter.call(this, renderer, scene, camera, geometry, material, group);
    };

    hooks.push({ mesh: obj, origBefore, origAfter, restore });
    metrics.hookedMeshes.push(obj.name);
  });

  env._nativeEnvCullState = { hooks, metrics };
  env._clearNativeEnvCull = () => clearNativeEnvCull(env);
  return metrics;
}

export const collectEeltailOccluderTriangles = collectNativeOccluderTriangles;
export const installEeltailEnvCull = installNativeEnvCull;
export const clearEeltailEnvCull = clearNativeEnvCull;
