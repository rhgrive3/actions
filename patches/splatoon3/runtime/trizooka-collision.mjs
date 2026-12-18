// Native-pipeline connections for the Trizooka (issue 177, lane freebuff-2).
//
// Narrow query/adjust helpers called FROM the single native `Projectiles._step`
// and the native paint-credit lines. They never integrate a projectile, never
// own a list and never schedule anything: the native loop keeps its one pass,
// its one integration and its one contact resolution.
//
// VISUAL vs AUTHORITY is the central split:
//   - presentation (stage, orbit, growing radii, volley identity) runs for a
//     GHOST as well, so a remote volley looks right even after its transport is
//     gone;
//   - authority (damage, paint, turf, gauge) is refused for a ghost; all three
//     local lobes collide and paint, sharing the action's strongest-hit cap.
//
// Every helper returns without touching anything unless the projectile belongs
// to this kit, so an un-composed build stays byte-identical to native.
import { selectTrizookaFlight, selectTrizookaCollision, VOLLEY_CONFIG, TRIZOOKA_PROJECTILE_FIELDS, TRIZOOKA_ORBIT } from './kit-trizooka.mjs';
import { damageGroupId } from './final-damage.mjs';
import { sweepNativeLevelSphere } from '../../native-stages/runtime/native-projectile-sweep.mjs';

export const TRIZOOKA_WID = 'trizooka';

// Wids whose replayed ghost must never lay ink. This is a declared IDENTITY
// list, not another kit's logic: the rule a kit ghost needs is intrinsic (it is
// not the owner of the ink) and therefore independent of `G.netm`. A native
// transport mute only suppresses RECORDING, so it cannot be the authority test:
// once `G.netm` is null, or a ghost is stepped outside the mute window, a mute
// based guard would quietly start letting ghost ink through.
const KIT_GHOST_WIDS = new Set([TRIZOOKA_WID, 'inkVac']);
const VOLLEY_VICTIM_LIVES = new WeakMap();

let PLAYER_CONFIG = null;
let SPECIALS_CONFIG = null;
let WORLD_CONFIG = null;
// The kit is configured by its installer; before that the helpers fall back to
// the same constants native config.js carries, so nothing is ever undefined.
export function configureTrizookaNative({ PLAYER, SPECIALS, G } = {}) {
  if (PLAYER) PLAYER_CONFIG = PLAYER;
  if (SPECIALS) SPECIALS_CONFIG = SPECIALS;
  if (G) WORLD_CONFIG = G;
}
const playerRadius = () => PLAYER_CONFIG?.radius ?? 0.38;

// ---- identity ---------------------------------------------------------------

export function isKitProjectile(p) {
  return !!p && p.wid === TRIZOOKA_WID;
}

// #1057: all three locally-fired Trizooka globs are authoritative. A ghost
// keeps kit identity for presentation but is never allowed to damage or paint.
export function hasAuthority(p) {
  return isKitProjectile(p) && !p.ghost && !p.s3TrizookaBirthPending && p.damageOwner === true;
}

// Native delay owns the clock and active integration fraction. Publish only
// when that delay has elapsed; zero-time births at a tick endpoint are flushed
// after the native list pass and before draw, never advanced a second time.
export function trizookaBirthLife(actor) {
  return Math.max(Number.isSafeInteger(actor?.netLife) ? actor.netLife : 0,
    Number.isSafeInteger(actor?.net?.lastLife) ? actor.net.lastLife : 0);
}
export function kitTrizookaBirth(system, p) {
  if (!isKitProjectile(p) || !p.s3TrizookaBirthPending || p.delay > 1e-10) return false;
  // Unborn globs do not become new attacks after death, a new life or handoff.
  // Already-born globs remain owned by the native flight/terminal pipeline.
  if (!p.owner?.alive || trizookaBirthLife(p.owner) !== p.s3TrizookaBirthLife ||
      p.owner.owner !== p.s3TrizookaBirthOwner || !!p.owner.remote !== p.s3TrizookaBirthRemote) {
    p.s3TrizookaBirthPending = false; p.s3TrizookaBirthCancelled = true; p.damageOwner = false;
    return false;
  }
  p.delay = 0; p.s3TrizookaBirthPending = false;
  if (!p.ghost && !p.owner?.remote) WORLD_CONFIG?.netm?.recProj?.(p);
  return true;
}
export function flushTrizookaBirths(system) {
  for (let i = system.list.length - 1; i >= 0; i--) {
    const p = system.list[i];
    if (!p.s3TrizookaBirthPending || p.delay > 1e-10) continue;
    kitTrizookaBirth(system, p);
    if (p.s3TrizookaBirthCancelled) {
      system.list[i] = system.list[system.list.length - 1]; system.list.pop();
      if (system._recycle) system._recycle(p); else system.pool.push(p);
    }
  }
}

// Every local glob is a damage carrier; replay ghosts are not.
export function isDamageCarrier(p) {
  return hasAuthority(p);
}

// Every authoritative local glob may lay ink/credit turf; never a ghost.
export function hasPaintAuthority(p) {
  return hasAuthority(p);
}

// ---- flight stage ------------------------------------------------------------
//
// The native step applies exactly one grav/drag pair, and it is the ONLY
// integrator. This helper therefore never applies a force: it publishes this
// stage's constants onto `p.grav` / `p.drag` and the transition velocity, and
// the native pair that follows runs for EVERY projectile, kit or not, exactly
// once. An earlier revision returned true here, which made the adapter skip
// that pair, so every brake and free tick flew with no gravity and no drag at
// all and only the transition frame ever moved the velocity.
//
// Runs for ghosts too: that is presentation only. `p.age` is NOT touched, so the
// native clock and the `p.prev` snapshot stay put and the swept segment remains
// chronological.
export function kitTrizookaFlight(system, p, dt) {
  if (!isKitProjectile(p)) return false;
  const s = selectTrizookaFlight(p, dt);
  p.s3Stage = s.stage;
  p.s3StageFrames = s.stageFrames;
  if (s.stage === 'straight') {
    // genuinely gravity-free and drag-free, not "leave the launch gravity"
    p.grav = 0;
    p.drag = 0;
  } else {
    p.grav = s.grav;
    p.drag = s.drag;
  }
  // EXACTLY ONCE per stage. The stage is entered when it differs from the stage
  // this projectile was last stepped in; a symmetric `|age - boundary| <= dt`
  // window is true on BOTH frames that straddle the boundary, so the vertical
  // was reset twice and a slow frame could reset it again on either side. The
  // flag is re-stamped every call, so it never latches from an older step.
  // The FIRST step never transitions: a projectile is born in the straight
  // stage, so an undefined memory means "no boundary has been crossed yet" -
  // not "the brake just started", which would clamp a round that only ever
  // appeared mid-flight (a ghost, or a pooled round aged by its previous life).
  const entered = p.s3AppliedStage !== undefined && p.s3AppliedStage !== s.stage;
  p.s3AppliedStage = s.stage;
  p.s3StageTransition = false;
  if (s.transition && entered) {
    const horiz = Math.hypot(p.vel.x, p.vel.z);
    if (s.stage === 'free') {
      const cap = s.brakeVelocityXZ * 60;
      if (horiz > cap && horiz > 0) { const k = cap / horiz; p.vel.x *= k; p.vel.z *= k; }
      p.vel.y = s.brakeVelocityY * 60;
      p.s3StageTransition = true;
    } else if (s.stage === 'brake') {
      p.s3StageTransition = true;
    }
  }
  const c = selectTrizookaCollision(p);
  p.s3ActorRadius = c.actorRadius;
  p.s3WorldRadius = c.worldRadius;
  return false;
}

// ---- orbit -------------------------------------------------------------------
//
// An offset DIFFERENCE around the native centreline, applied after the native
// integration moved p.pos. Adding an absolute circle each frame would teleport
// the projectile and destroy the swept segment.
export function kitTrizookaOrbitDelta(system, p, dt) {
  if (!isKitProjectile(p)) return false;
  const step = dt > 0 ? dt : 0;
  if (!(step > 0)) return false;
  const age = p.age ?? 0;
  const w = TRIZOOKA_ORBIT.transitionFrames > 0 ? TRIZOOKA_ORBIT.transitionFrames : 1;
  const k = Math.min(1, age / w);
  const radius = TRIZOOKA_ORBIT.startRadius + (TRIZOOKA_ORBIT.endRadius - TRIZOOKA_ORBIT.startRadius) * k;
  const index = p.s3VolleyIndex ?? 0;
  const phase = TRIZOOKA_ORBIT.turnRate * (age + index * VOLLEY_CONFIG.lobeInterval) + index * TRIZOOKA_ORBIT.lobePhase;
  let x, y, z;
  if (p?.vel && p.vel.lengthSq() > 1e-9) { x = p.vel.x; y = p.vel.y; z = p.vel.z; }
  else { x = Math.sin(p?.s3Yaw ?? 0); y = 0; z = Math.cos(p?.s3Yaw ?? 0); }
  const axisLength = Math.hypot(x,y,z) || 1;
  const nx=x/axisLength,ny=y/axisLength,nz=z/axisLength;
  const ax=Math.abs(nx),ay=Math.abs(ny),az=Math.abs(nz);
  const helperX=ax<=ay&&ax<=az,helperY=!helperX&&ay<=az;
  const hx=helperX?1:0,hy=helperY?1:0,hz=helperX||helperY?0:1;
  let ux=hy*nz-hz*ny,uy=hz*nx-hx*nz,uz=hx*ny-hy*nx;
  const uLength=Math.hypot(ux,uy,uz)||1;
  ux/=uLength;uy/=uLength;uz/=uLength;
  const vx=ny*uz-nz*uy,vy=nz*ux-nx*uz,vz=nx*uy-ny*ux;
  const c = Math.cos(phase) * radius, s = Math.sin(phase) * radius;
  const nowX = ux * c + vx * s, nowY = uy * c + vy * s, nowZ = uz * c + vz * s;

  // Capture the same previous-step inputs after the current evaluation. Native
  // velocity normally stays unchanged between these two pure orbit queries.
  // Resample it nevertheless: custom lengthSq/accessors may change the axis.
  const previousAge = Math.max(0, (p.age ?? 0) - step), previousIndex = p.s3VolleyIndex,
    previousVelocity = p.vel, previousYaw = p.s3Yaw;
  const oldW = TRIZOOKA_ORBIT.transitionFrames > 0 ? TRIZOOKA_ORBIT.transitionFrames : 1;
  const oldK = Math.min(1, previousAge / oldW);
  const oldRadius = TRIZOOKA_ORBIT.startRadius + (TRIZOOKA_ORBIT.endRadius - TRIZOOKA_ORBIT.startRadius) * oldK;
  const oldIndex = previousIndex ?? 0;
  const oldPhase = TRIZOOKA_ORBIT.turnRate * (previousAge + oldIndex * VOLLEY_CONFIG.lobeInterval) + oldIndex * TRIZOOKA_ORBIT.lobePhase;
  let oldX, oldY, oldZ;
  if (previousVelocity && previousVelocity.lengthSq() > 1e-9) { oldX = previousVelocity.x; oldY = previousVelocity.y; oldZ = previousVelocity.z; }
  else { oldX = Math.sin(previousYaw ?? 0); oldY = 0; oldZ = Math.cos(previousYaw ?? 0); }
  let oldUx=ux,oldUy=uy,oldUz=uz,oldVx=vx,oldVy=vy,oldVz=vz;
  if (!(typeof x === 'number' && typeof y === 'number' && typeof z === 'number'
    && Object.is(x,oldX) && Object.is(y,oldY) && Object.is(z,oldZ))) {
    const length=Math.hypot(oldX,oldY,oldZ)||1;
    const nx=oldX/length,ny=oldY/length,nz=oldZ/length;
    const ax=Math.abs(nx),ay=Math.abs(ny),az=Math.abs(nz);
    const helperX=ax<=ay&&ax<=az,helperY=!helperX&&ay<=az;
    const hx=helperX?1:0,hy=helperY?1:0,hz=helperX||helperY?0:1;
    oldUx=hy*nz-hz*ny;oldUy=hz*nx-hx*nz;oldUz=hx*ny-hy*nx;
    const uLength=Math.hypot(oldUx,oldUy,oldUz)||1;
    oldUx/=uLength;oldUy/=uLength;oldUz/=uLength;
    oldVx=ny*oldUz-nz*oldUy;oldVy=nz*oldUx-nx*oldUz;oldVz=nx*oldUy-ny*oldUx;
  }
  const oldC = Math.cos(oldPhase) * oldRadius, oldS = Math.sin(oldPhase) * oldRadius;
  // Keep the original two dot products and then subtract; factoring the delta
  // through u/v changes rounding and can move a native collision boundary.
  const beforeX = oldUx * oldC + oldVx * oldS;
  const beforeY = oldUy * oldC + oldVy * oldS;
  const beforeZ = oldUz * oldC + oldVz * oldS;
  p.pos.x += nowX - beforeX;
  p.pos.y += nowY - beforeY;
  p.pos.z += nowZ - beforeZ;
  p.s3OrbitApplied = true;
  return true;
}

// ---- actor hit sphere --------------------------------------------------------
//
// Native reaches an actor with `PLAYER.radius * 0.95 + p.size`: the BODY
// allowance plus the projectile's own round shell. The Trizooka table's
// actorRadius IS that projectile sphere, so it REPLACES the `p.size` term.
//
// `p.size` must NOT be added as well. It is the render-only shell an ordinary
// round happens to use, and adding it on top of the table radius counted the
// projectile twice: a lobe reached further than the table states, and it grew
// when only the drawing was supposed to grow. The body allowance is kept, so no
// part of the native reach is lost.
//
// The reach is passed as `segmentCapsuleEntry`'s last argument, which is a
// distance from the capsule AXIS (the function solves against the axis and the
// two cap spheres). The adapter region that calls it already used the axis form
// for every ordinary round; that convention is untouched here.
export function kitTrizookaActorRadius(system, p) {
  if (!isKitProjectile(p)) return null;
  return playerRadius() * 0.95 + selectTrizookaCollision(p).actorRadius;
}

// ---- swept sphere vs the native block OBBs -----------------------------------
//
// Native `Physics.segment` is a POINT ray, so it misses every glancing face,
// edge and corner contact. A plane back-off is not enough either: `r / facing`
// blows up as the normal turns away from the ray and reports false early
// contacts. This computes the genuine earliest entry of a swept sphere against
// the rounded box (OBB Minkowski-summed with a sphere of radius r) by testing
// the three exact candidate families and taking the minimum:
//
//   1. six OFFSET PLANES   (face regions of the Minkowski sum)
//   2. twelve EDGE CYLINDERS (r around each OBB edge line)
//   3. eight CORNER SPHERES  (r around each OBB corner)
//
// An inflated AABB is deliberately NOT used: it manufactures corner hits that
// the rounded box does not have.
//
// Block data is read from the real native level; nothing here re-implements the
// level, and the non-block/ground/world semantics stay exactly as native: this
// only ever replaces the BLOCK query, and any non-kit projectile goes straight
// to the native `Physics.segment`.

const _inv = [0, 0, 0];
const _ld = [0, 0, 0];

function blockCandidates(block, a, b, r) {
  // transform the swept segment into the block's own orthonormal frame
  const c = block.center, ax = block.axes;
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  const sx=a.x-c.x,sy=a.y-c.y,sz=a.z-c.z;
  const h = [block.half.x, block.half.y, block.half.z];
  for (let k = 0; k < 3; k++) {
    const A = ax[k];
    _ld[k] = dx * A.x + dy * A.y + dz * A.z;
    _inv[k] = sx * A.x + sy * A.y + sz * A.z;
  }
  const len2 = _ld[0] * _ld[0] + _ld[1] * _ld[1] + _ld[2] * _ld[2];
  if (len2 < 1e-18) return null;                 // zero-length step

  let bestT = Infinity, bestKind = -1, bestAxis = 0, bestSign = 0;

  // A shell that STARTS overlapping is already in contact. Without this the
  // plane/edge/corner candidates all yield t < 0 and the overlap is missed.
  let cl = 0;
  for (let k = 0; k < 3; k++) cl += (_inv[k] < -h[k] ? _inv[k] + h[k] : (_inv[k] > h[k] ? _inv[k] - h[k] : 0)) ** 2;
  if (cl <= r * r) return { t: 0, kind: 2, axis: 0, sign: 0, block, overlap: true };

  // 1. face regions: the six planes offset outward by r
  for (let k = 0; k < 3; k++) {
    const D = _ld[k];
    if (Math.abs(D) < 1e-12) continue;
    for (let sgn = -1; sgn <= 1; sgn += 2) {
      const plane = sgn * (h[k] + r);
      const t = (plane - _inv[k]) / D;
      if (t < -1e-9 || t > 1 + 1e-9) continue;
      // the other two axes must be inside their own extent
      const u=k===0?1:0,v=k===2?1:2;
      const ou=_inv[u]+t*_ld[u],ov=_inv[v]+t*_ld[v];
      if (Math.abs(ou) > h[u] + 1e-9 || Math.abs(ov) > h[v] + 1e-9) continue;
      if (t < bestT) { bestT = t; bestKind = 0; bestAxis = k; bestSign = sgn; }
    }
  }

  // 2. edge regions: a cylinder of radius r around each of the 12 edges
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (let su = -1; su <= 1; su += 2) {
      for (let sv = -1; sv <= 1; sv += 2) {
        const cu = su * h[u], cv = sv * h[v];
        const ou = _inv[u] - cu, ov = _inv[v] - cv;
        const Du = _ld[u], Dv = _ld[v];
        const qa = Du * Du + Dv * Dv;
        if (qa < 1e-18) continue;
        const qb = 2 * (ou * Du + ov * Dv);
        const qc = ou * ou + ov * ov - r * r;
        const disc = qb * qb - 4 * qa * qc;
        if (disc < 0) continue;
        const root = Math.sqrt(disc);
        // both roots: the entry is the earlier one still inside the edge extent
        for (let rootIndex=0;rootIndex<2;rootIndex++) {
          const t=rootIndex===0?(-qb-root)/(2*qa):(-qb+root)/(2*qa);
          if (t < -1e-9 || t > 1 + 1e-9) continue;
          const oa = _inv[axis] + t * _ld[axis];
          if (Math.abs(oa) > h[axis] + 1e-9) continue;
          if (t < bestT) { bestT = t; bestKind = 1; bestAxis = axis; }
          break;
        }
      }
    }
  }

  // 3. corner regions: a sphere of radius r at each of the 8 corners
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sy = -1; sy <= 1; sy += 2) {
      for (let sz = -1; sz <= 1; sz += 2) {
        const ox = _inv[0] - sx * h[0], oy = _inv[1] - sy * h[1], oz = _inv[2] - sz * h[2];
        const qa = len2;
        const qb = 2 * (ox * _ld[0] + oy * _ld[1] + oz * _ld[2]);
        const qc = ox * ox + oy * oy + oz * oz - r * r;
        const disc = qb * qb - 4 * qa * qc;
        if (disc < 0) continue;
        const t = (-qb - Math.sqrt(disc)) / (2 * qa);
        if (t < -1e-9 || t > 1 + 1e-9) continue;
        if (t < bestT) { bestT = t; bestKind = 2; bestAxis = 0; }
      }
    }
  }

  if (bestT === Infinity) return null;
  return { t: Math.max(0, Math.min(1, bestT)), kind: bestKind, axis: bestAxis, sign: bestSign, block };
}

// The real closest point on a rotated box, mirroring native
// `Physics.closestOnBlock` (clamp each axis projection to its own half extent).
// Used for the contact normal, so a rotated corner or edge gets the true surface
// normal instead of an axis-aligned approximation.
function closestOnBlock(block, px, py, pz) {
  const c = block.center, ax = block.axes, h = block.half;
  const dx = px - c.x, dy = py - c.y, dz = pz - c.z;
  const hs = [h.x, h.y, h.z];
  let lx = 0, ly = 0, lz = 0;
  for (let k = 0; k < 3; k++) {
    const A = ax[k];
    let d = dx * A.x + dy * A.y + dz * A.z;
    const lim = hs[k];
    if (d > lim) d = lim; else if (d < -lim) d = -lim;
    lx += A.x * d; ly += A.y * d; lz += A.z * d;
  }
  return { x: c.x + lx, y: c.y + ly, z: c.z + lz };
}

// Fills the native-shaped Hit for a swept sphere. Returns true when it hit.
function sweepFill(out, a, b, radius) {
  const level = out.__level;
  const r = radius > 0 ? radius : 0;
  // The broadphase rect must contain the whole SPHERE, not just the centre line.
  // Un-expanded, a block whose face the shell only grazes lies outside the rect
  // and is never even considered, so the grazing contact was silently lost. The
  // native ray rect is exact for a point; for a sphere it is not.
  const x0 = Math.min(a.x, b.x) - r, x1 = Math.max(a.x, b.x) + r;
  const z0 = Math.min(a.z, b.z) - r, z1 = Math.max(a.z, b.z) + r;
  const ids = level.queryBlocks(x0, z0, x1, z1, out.__ids || (out.__ids = []));
  let best = null;
  for (let i = 0; i < ids.length; i++) {
    const blk = level.blocks[ids[i]];
    if (!blk || !blk.solid) continue;
    // native `physics.segment(..., true)` means "skip grates"; this sweep
    // replaces exactly that call, so it must skip them too
    if (blk.grate) continue;
    const c = blockCandidates(blk, a, b, r);
    if (c && (!best || c.t < best.t)) best = c;
  }
  out.hit = false; out.dist = 0; out.block = -1; out.face = -1; out.u = 0; out.v = 0;
  out.center = false; out.grate = false;
  if (!best) return false;
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  out.hit = true;
  out.dist = best.t * len;
  out.block = best.block.id ?? -1;
  // the SPHERE CENTRE at the contact parameter
  const cx = a.x + (b.x - a.x) * best.t;
  const cy = a.y + (b.y - a.y) * best.t;
  const cz = a.z + (b.z - a.z) * best.t;
  // The normal is centre minus the real closest surface point. That is the true
  // outward direction for a rotated box on a face, an edge AND a corner; the
  // previous face/edge/corner case analysis used WORLD half extents and a radial
  // direction from the box centre, which is wrong as soon as the box is rotated
  // or the contact is not on a face.
  const q = closestOnBlock(best.block, cx, cy, cz);
  let nx = cx - q.x, ny = cy - q.y, nz = cz - q.z;
  const nl = Math.hypot(nx, ny, nz);
  if (nl < 1e-9) {
    // degenerate (the centre sits exactly on the surface): fall back to the axis
    // the candidate family reported
    const A = best.block.axes[best.axis] || best.block.axes[0];
    nx = A.x * (best.sign || 1); ny = A.y * (best.sign || 1); nz = A.z * (best.sign || 1);
    const al = Math.hypot(nx, ny, nz) || 1;
    nx /= al; ny /= al; nz /= al;
  } else { nx /= nl; ny /= nl; nz /= nl; }
  out.normal.set(nx, ny, nz);
  // The contact POINT is on the shell, not at the centre: a centre-based point
  // sits one radius INSIDE the solid, and native `_impact` offsets by only 0.14
  // along the normal, so the impact ink was laid inside the geometry.
  out.point.set(cx - nx * r, cy - ny * r, cz - nz * r);
  // face + uv from the dominant normal axis, with native's own indexing
  const ax = best.block.axes;
  let faceK = 0, faceD = -1, faceSign = 1;
  for (let k = 0; k < 3; k++) {
    const d = nx * ax[k].x + ny * ax[k].y + nz * ax[k].z;
    const ad = d < 0 ? -d : d;
    if (ad > faceD) { faceD = ad; faceK = k; faceSign = d >= 0 ? 1 : -1; }
  }
  const faces = best.block.faces;
  out.face = faces ? (faces[faceK * 2 + (faceSign > 0 ? 0 : 1)] ?? -1) : -1;
  if (out.face >= 0) {
    const f = level.faces?.[out.face];
    if (f) {
      const px = out.point.x - f.origin.x, py = out.point.y - f.origin.y, pz = out.point.z - f.origin.z;
      out.u = px * f.u.x + py * f.u.y + pz * f.u.z;
      out.v = px * f.v.x + py * f.v.y + pz * f.v.z;
    }
  }
  return true;
}

// Reuse the same exact rounded-OBB query for calibrated deployed cover. This
// is a contact query only; the caller's native loop remains the motion owner.
export function kitSweepSphereBlocks(level, a, b, radius, out) {
  out.__level=level;
  sweepFill(out,a,b,radius);
  return out;
}

// Dynamic-block view supplied by `sweepNativeLevelSphere` (its queryBlocks
// returns moving blocks only).
function nativeDynamicSweep(view, from, to, radius, hit) {
  hit.__level = view;
  sweepFill(hit, from, to, radius);
  return hit;
}

// Replaces the native block query for a growing kit shell only.
export function kitTrizookaWorldSweep(system, p, out, physics) {
  if (!isKitProjectile(p)) return physics.segment(p.prev, p.pos, out, true);
  const r = selectTrizookaCollision(p).worldRadius;
  if (!(r > 0)) return physics.segment(p.prev, p.pos, out, true);
  const level = physics.level;
  if (!level?.blocks?.length) return physics.segment(p.prev, p.pos, out, true);
  // Source-stage blocks are chart rectangles and whole-object AABBs (one stage-wide
  // box per collidable source object), not solids. Sweeping the shell against them
  // reported a t = 0 overlap almost everywhere, so the volley vanished at birth.
  // Use the source triangles like every other catalogue projectile; the rounded-OBB
  // sweep remains for genuine moving blocks only.
  if (level.native) {
    out.center = false; out.grate = false;
    return sweepNativeLevelSphere(level, p.prev, p.pos, r, out, true, nativeDynamicSweep);
  }
  out.__level = level;
  // an already-overlapping shell is in contact at t = 0
  if (!sweepFill(out, p.prev, p.pos, r)) return physics.segment(p.prev, p.pos, out, true);
  return out;
}

// ---- paint and turf credit ---------------------------------------------------
//
// A shared PURE helper for the three native projectile paint-credit sites.
//
// The gauge policy after a special ends is UNKNOWN, so the ordinary native
// `addTurf` semantics are preserved exactly. What this refuses is authority:
// replay ghosts lay no ink; all three local #1057 globs do.
//
// It is PURE. It used to call `owner.addTurf(area)` itself, and the native line
// still called `owner.addTurf(kitPaintCredit(...))` around it, so every
// authoritative projectile credited turf TWICE - ordinary guns included - and a
// refused projectile still reached `addTurf(0)`. It returns the credit amount and
// nothing else; the native `addTurf` stays the single credit site.
//
// Paint MUST NOT run before the credit test for a projectile with no authority,
// so each native site gates the whole statement on `kitPaintAuthority` first.
// `_impact` lays paint at its own top, and that method is already refused there.
//
// The rule is intrinsic: it reads the projectile's own identity, never
// `G.netm`. A transport mute only stops RECORDING, so it cannot be the test - a
// mute based guard would start letting kit ghost ink through as soon as
// `G.netm` is null.
export function kitPaintAuthority(p) {
  if (!p) return false;
  if (isKitProjectile(p)) return hasAuthority(p);
  // every ordinary native projectile keeps the native rule exactly
  return !(p.ghost && KIT_GHOST_WIDS.has(p.wid));
}

// The credit amount for one paint: the area for an authoritative projectile,
// zero for a ghost, a side lobe or anything without an owner.
export function kitPaintCredit(p, area) {
  if (!kitPaintAuthority(p)) return 0;
  const a = p.owner;
  if (!a || typeof a.addTurf !== 'function') return 0;
  return area;
}

// Each Trizooka glob keeps its native p.vol.hits collision record. Damage from
// different globs is combined by kitTrizookaDamageDelta below; this authority
// gate keeps replay ghosts from writing either kind of hit state.
export function kitVolleyHitAuthority(p) {
  if (!isKitProjectile(p)) return true;
  return hasAuthority(p);
}

// S3mix (11.3.0), Ultra Shot / 弾の仕様: a firing action deals the
// strongest of its three globs' contacts, never their sum. An earlier splash
// can be upgraded to a direct hit. Per-glob native vol.hits still prevents
// repeated contact from the same projectile; this ledger spans all three.
function trizookaVictimLedger(p, victim) {
  const ledger = p.s3TrizookaVolleyDamage;
  if (!ledger) return null;
  let lives = VOLLEY_VICTIM_LIVES.get(ledger);
  if (!lives) { lives = new WeakMap(); VOLLEY_VICTIM_LIVES.set(ledger, lives); }
  // Production combat-life increments netLife at every genuine spawnAt.
  // A surviving lobe must not inherit an earlier life of the same Actor.
  const life = Number.isSafeInteger(victim.netLife) ? victim.netLife : 0;
  if (lives.has(victim) && lives.get(victim) !== life) ledger.delete(victim);
  lives.set(victim, life);
  return ledger;
}
export function kitTrizookaDamageDelta(p, victim, amount) {
  if (!isKitProjectile(p)) return amount;
  if (!hasAuthority(p) || !(amount > 0)) return 0;
  const ledger = trizookaVictimLedger(p, victim);
  if (!ledger) return amount; // legacy standalone projectile, no firing action
  const previous = ledger.get(victim) || 0;
  if (amount <= previous) return 0;
  ledger.set(victim, amount);
  return amount - previous;
}

// Keep the action identity through native defense and network routing. Armor
// penetration and final HP rounding need the same group for splash and direct
// increments. Invulnerable contacts do not reserve any of the action's budget.
export function kitTrizookaApplyHit(system, p, victim, amount) {
  if (!isKitProjectile(p)) return system.applyHit(p.owner, victim, amount, p.wid || 'blaster');
  const ledger = trizookaVictimLedger(p, victim), previous = ledger?.get(victim);
  const delta = kitTrizookaDamageDelta(p, victim, amount);
  if (!(delta > 0)) return;
  const result = system.applyHit(p.owner, victim, delta, p.wid, damageGroupId(ledger));
  if (ledger && result === 'rejected-invulnerable') {
    if (previous === undefined) ledger.delete(victim); else ledger.set(victim, previous);
  }
  return result;
}

// ---- pooled reuse ------------------------------------------------------------
export function kitTrizookaClearPooled(p) {
  if (!p) return p;
  // native _new does not reset damage/grav/drag, so a kit round must, or the
  // next borrower of this pooled object inherits them
  const wasKit = isKitProjectile(p) || p.s3SpecialWeapon?.kind === TRIZOOKA_WID;
  for (const k of TRIZOOKA_PROJECTILE_FIELDS) delete p[k];
  for (const k of ['s3Stage', 's3StageFrames', 's3StageTransition', 's3AppliedStage', 's3ActorRadius', 's3WorldRadius', 's3SizeBase', 's3OrbitApplied']) delete p[k];
  if (wasKit) { p.damage = 0; p.dmgFar = undefined; p.grav = 0; p.drag = 0; }
  return p;
}

// ---- ghost reconstruction ----------------------------------------------------
//
// The descriptor is rebuilt from SPECIALS[wid].projectileDescriptor, which is
// the contract the parent established. A ghost keeps the presentation state and
// never authority.
//
// The volley identity is appended to the MAIN PROJECTILE packet only (never the
// bomb or the sub event) and is validated here: without it a replayed volley
// arrives as three ghosts that all orbit on phase 0, so the lobes overlap
// instead of staying 120 degrees apart. Values are bounded on the way in, so a
// malformed or hostile packet cannot inject a large phase or a negative index,
// and an OLD packet that has no such field simply restores lobe 0.
function wireIndex(v, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  const i = Math.floor(n);
  return i > max ? max : i;
}

// Packer side of the same bound, so a malformed local value can never put a
// negative, fractional or unbounded index on the wire.
export function kitVolleyPacketIndex(v) {
  return wireIndex(v, 255);
}

export function kitTrizookaGhost(p, actor, SPECIALS, wire) {
  if (!isKitProjectile(p)) return p;
  const ap = wire?.specialPowerAP;
  p.s3TrizookaAP = Number.isFinite(ap) ? Math.max(0, Math.min(57, ap)) : 0;
  const entry = (SPECIALS || SPECIALS_CONFIG)?.[TRIZOOKA_WID];
  const descriptor = typeof entry?.projectileDescriptor === 'function'
    ? entry.projectileDescriptor(p)
    : entry?.descriptor ?? null;
  if (descriptor) p.s3SpecialWeapon = descriptor;
  if (wire) {
    p.s3VolleyIndex = wireIndex(wire.volleyIndex, 2);
    p.s3ActionIndex = wireIndex(wire.actionIndex, 255);
    p.s3OrbitPhase = p.s3VolleyIndex * TRIZOOKA_ORBIT.lobePhase;
  }
  // authority is forced off regardless of what the packet claimed
  p.damageOwner = false;
  p.ghost = true;
  p.s3PierceActors = true;
  return p;
}

// The Trizooka table gives two discrete distance-damage points (53 @2.5 and
// 35 @4.0). A continuous lerp would invent intermediate damage the table never
// states, so the blast steps instead.
export function kitTrizookaSteppedBands(p) {
  return hasAuthority(p);
}

// ---- retail actor piercing (s3PierceActors) ----------------------------------
// Trizooka globs pierce enemy players without exploding, dealing direct damage
// at most once per glob per victim (and capped per volley action via
// kitTrizookaApplyHit), while continuing to fly until hitting terrain, bosses,
// objects, or shields.
const PIERCE_TAG = Symbol.for('inkwave.s3.trizooka-pierce.v1');
const EMPTY_ACTORS = Object.freeze([]);
let activePierce = null;
const _capsuleRes = { dist: 0, t: 0 };
const _pierceHitsScratch = [];
const _pierceHitPool = [];
let _pierceHitsBusy = false;
const _sortPierceHits = (a, b) => a.t - b.t;
const _pierceCtxScratch = { p: null, savedActors: null, done: false };
let _pierceCtxBusy = false;

function segmentVerticalCapsule(ax, ay, az, bx, by, bz, cx, cy0, cy1, cz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const lenSq = dx * dx + dy * dy + dz * dz;
  let bestDistSq = Infinity, bestT = 0;

  // Bottom cap sphere center (cx, cy0, cz)
  const ox0 = ax - cx, oy0 = ay - cy0, oz0 = az - cz;
  const t0 = lenSq > 1e-12 ? Math.max(0, Math.min(1, -(ox0 * dx + oy0 * dy + oz0 * dz) / lenSq)) : 0;
  const px0 = ox0 + t0 * dx, py0 = oy0 + t0 * dy, pz0 = oz0 + t0 * dz;
  const d0 = px0 * px0 + py0 * py0 + pz0 * pz0;
  if (d0 < bestDistSq) { bestDistSq = d0; bestT = t0; }

  // Top cap sphere center (cx, cy1, cz)
  if (cy1 > cy0 + 1e-9) {
    const oy1 = ay - cy1;
    const t1 = lenSq > 1e-12 ? Math.max(0, Math.min(1, -(ox0 * dx + oy1 * dy + oz0 * dz) / lenSq)) : 0;
    const px1 = ox0 + t1 * dx, py1 = oy1 + t1 * dy, pz1 = oz0 + t1 * dz;
    const d1 = px1 * px1 + py1 * py1 + pz1 * pz1;
    if (d1 < bestDistSq) { bestDistSq = d1; bestT = t1; }

    // Cylinder interior where P(t).y lies within [cy0, cy1]
    const xzSq = dx * dx + dz * dz;
    const tc = xzSq > 1e-12 ? Math.max(0, Math.min(1, -(ox0 * dx + oz0 * dz) / xzSq)) : 0;
    const yc = ay + tc * dy;
    if (yc >= cy0 && yc <= cy1) {
      const pxc = ox0 + tc * dx, pzc = oz0 + tc * dz;
      const dc = pxc * pxc + pzc * pzc;
      if (dc < bestDistSq) { bestDistSq = dc; bestT = tc; }
    }
  }
  _capsuleRes.dist = Math.sqrt(bestDistSq);
  _capsuleRes.t = bestT;
  return _capsuleRes;
}

function pierceActorsAlongSegment(system, p, G, PLAYER, actors, start, end, hitPoint) {
  if (!actors?.length || !start || !end) return;
  const reach = kitTrizookaActorRadius(system, p);
  if (!(reach > 0)) return;
  const sx = start.x, sy = start.y, sz = start.z;
  const ex = hitPoint ? hitPoint.x : end.x;
  const ey = hitPoint ? hitPoint.y : end.y;
  const ez = hitPoint ? hitPoint.z : end.z;
  const bodyR = PLAYER?.radius ?? playerRadius();
  const kidH = PLAYER?.height ?? 1.75;
  const squidH = PLAYER?.squidHeight ?? 0.55;
  const pierced = p.s3TrizookaPiercedActors || (p.s3TrizookaPiercedActors = new Set());
  const useScratch = !_pierceHitsBusy;
  const hits = useScratch ? _pierceHitsScratch : [];
  if (useScratch) { _pierceHitsBusy = true; hits.length = 0; }
  let hitCount = 0;
  try {
    for (let i = 0; i < actors.length; i++) {
      const e = actors[i];
      if (!e || e.team === p.team || !e.alive || e === p.owner || pierced.has(e)) continue;
      const pos = e.pos;
      if (!pos) continue;
      const h = e.form === 'squid' ? squidH : kidH;
      const cy0 = pos.y + bodyR;
      const cy1 = pos.y + Math.max(bodyR, h - bodyR);
      const res = segmentVerticalCapsule(sx, sy, sz, ex, ey, ez, pos.x, cy0, cy1, pos.z);
      if (res.dist < reach) {
        if (useScratch) {
          let entry = _pierceHitPool[hitCount];
          if (!entry) entry = _pierceHitPool[hitCount] = { actor: null, t: 0 };
          entry.actor = e; entry.t = res.t;
          hits[hitCount++] = entry;
        } else {
          hits.push({ actor: e, t: res.t });
          hitCount++;
        }
      }
    }
    if (!hitCount) return;
    if (hitCount > 1) {
      hits.length = hitCount;
      hits.sort(_sortPierceHits);
    }
    const authorized = hasAuthority(p);
    const dmg = Number.isFinite(p.damage) ? p.damage : 0;
    for (let i = 0; i < hitCount; i++) {
      const h = hits[i];
      const e = h.actor;
      pierced.add(e);
      if (p.vol && !p.vol.hits.includes(e)) p.vol.hits.push(e);
      if (authorized && dmg > 0) kitTrizookaApplyHit(system, p, e, dmg);
      if (G?.fx?.burst && p.prev?.clone) {
        const at = start.clone().lerp(hitPoint || end, h.t);
        const normal = p.vel?.clone ? p.vel.clone().normalize().negate() : { x: 0, y: 1, z: 0 };
        G.fx.burst(at, normal, p.owner?.color, { count: 6, speed: 3, size: 0.07 });
      }
    }
  } finally {
    if (useScratch) {
      for (let i = 0; i < hitCount; i++) hits[i].actor = null;
      hits.length = 0;
      _pierceHitsBusy = false;
    }
  }
}

export function installTrizookaPierce(Projectiles, G, PLAYER) {
  const proto = Projectiles?.prototype;
  if (!proto || proto[PIERCE_TAG]) return;
  Object.defineProperty(proto, PIERCE_TAG, { value: true });
  const origStep = proto._step;
  const origBlastBurst = proto._blastBurst;
  if (typeof origStep === 'function') {
    proto._step = function (p, dt) {
      const game = G || WORLD_CONFIG;
      if (!p || !p.s3PierceActors || !isKitProjectile(p) || !game?.actors) {
        return origStep.call(this, p, dt);
      }
      const savedActors = game.actors;
      const useScratch = !_pierceCtxBusy;
      const ctx = useScratch ? _pierceCtxScratch : { p, savedActors, done: false };
      if (useScratch) {
        _pierceCtxBusy = true;
        ctx.p = p;
        ctx.savedActors = savedActors;
        ctx.done = false;
      }
      const prevCtx = activePierce;
      activePierce = ctx;
      game.actors = EMPTY_ACTORS;
      let dead = false;
      let alreadyDone = false;
      try {
        dead = origStep.call(this, p, dt);
      } finally {
        alreadyDone = ctx.done;
        game.actors = savedActors;
        activePierce = prevCtx;
        if (useScratch) {
          ctx.p = null;
          ctx.savedActors = null;
          ctx.done = false;
          _pierceCtxBusy = false;
        }
      }
      if (!alreadyDone) {
        pierceActorsAlongSegment(this, p, game, PLAYER || PLAYER_CONFIG, savedActors, p.prev, p.pos, null);
      }
      return dead;
    };
  }
  if (typeof origBlastBurst === 'function') {
    proto._blastBurst = function (p, at, direct) {
      if (activePierce && activePierce.p === p && !activePierce.done) {
        const game = G || WORLD_CONFIG;
        activePierce.done = true;
        if (game) game.actors = activePierce.savedActors;
        pierceActorsAlongSegment(this, p, game, PLAYER || PLAYER_CONFIG, activePierce.savedActors, p.prev, p.pos, at);
      }
      return origBlastBurst.call(this, p, at, direct);
    };
  }
}
