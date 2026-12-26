// The simulation retains lock selection, damage and landing ownership. This
// boundary carries only the local selected Actor indexes and paint-free aim
// geometry, never devices, action objects, RNG state or rendering resources.
const VIEWS = new WeakMap();
const TENTA = 1, CHUMP = 2, MAX_TARGETS = 5, MAX_ENEMIES = 8, CHUMP_POINTS = 12;
export const SPECIAL_AIM_VIEW_TTL_MS = 350;
const finite = Number.isFinite;
const xy = (x, y) => (x === null && y === null) || (finite(x) && finite(y));
const live = (m, a) => m?.state === 'playing' && !m.paused && m.local === a
  && a?.isLocal === true && a.alive === true && !a.remote && !a.superJumpState;

export function packWorkerSpecialAimPreview(m, actors, api, missilePreview, chumpPreview) {
  const a = m.local;
  if (!live(m, a)) return null;
  const id = a.specialActive?.id;
  if (id === 'tentaMissiles') {
    const pv = missilePreview(api, a);
    if (!pv) return null;
    const indexes = (rows, cap) => {
      const out = [];
      for (const r of rows || []) {
        if (out.length >= cap) break;
        const index = actors.indexOf(r.actor);
        if (index >= 0 && xy(r.x, r.y)) out.push([index, r.x, r.y]);
      }
      return out;
    };
    return [TENTA, pv.limit, pv.launching, indexes(pv.rows, MAX_TARGETS), indexes(pv.allEnemies, MAX_ENEMIES)];
  }
  if (id === 'superChump') {
    const pv = chumpPreview(api, a);
    if (pv?.positions?.length !== CHUMP_POINTS) return null;
    const points = [];
    for (const p of [pv.target, ...pv.positions]) {
      if (!finite(p?.x) || !finite(p.y) || !finite(p.z)) return null;
      points.push(p.x, p.y, p.z);
    }
    return [CHUMP, points];
  }
  return null;
}

export function applyWorkerSpecialAimPreview(m, row, THREE, now) {
  if (!Array.isArray(row)) { clearWorkerSpecialAimPreview(m); return; }
  const [kind, value, launching, inside, outside] = row;
  const token = m.local?.specialActive;
  let id, view;
  if (kind === TENTA && row.length === 5 && token?.id === 'tentaMissiles' &&
      finite(value) && value > 0 && value <= 1 && typeof launching === 'boolean') {
    function resolve(rows, limit) {
      if (!Array.isArray(rows) || rows.length > limit) return null;
      const result = [], seen = new Set();
      for (const r of rows) {
        if (!Array.isArray(r) || r.length !== 3 || !Number.isInteger(r[0]) || !xy(r[1], r[2]) || seen.has(r[0])) continue;
        const a = m.actors[r[0]];
        if (!a?.alive || a === m.local || a.team === m.local.team) continue;
        seen.add(r[0]);
        result.push({ actor: a, x: r[1], y: r[2] });
      }
      return result;
    }
    const rows = resolve(inside,MAX_TARGETS), allEnemies = resolve(outside,MAX_ENEMIES);
    if (rows && allEnemies) { id = token.id; view = { limit: value, launching, rows, allEnemies }; }
  } else if (kind === CHUMP && row.length === 2 && token?.id === 'superChump' &&
      Array.isArray(value) && value.length === (CHUMP_POINTS + 1) * 3 && value.every(finite)) {
    const positions = [];
    for (let i = 3; i < value.length; i += 3) positions.push(new THREE.Vector3().fromArray(value,i));
    id = token.id;
    view = { target: new THREE.Vector3().fromArray(value), positions };
  }
  if (view && live(m,m.local)) {
    now ??= performance.now();
    if (finite(now)) {
      m._workerAimPreviewActive = true;
      VIEWS.set(m, { id, activation: token.activation, at: now, view });
      return;
    }
  }
  clearWorkerSpecialAimPreview(m);
}

export function clearWorkerSpecialAimPreview(m) {
  VIEWS.delete(m);
  delete m._workerAimPreviewActive;
}

export function workerOwnsSpecialAimView(G) {
  const owner = G.match?._simulationOwner;
  return owner?.ownsJumpAim === true || owner?.workerStopped === true;
}

export function readWorkerSpecialAimPreview(G, actor, id, now) {
  const m = G.match;
  const cache = VIEWS.get(m);
  if (!cache || !live(m,actor) || actor.specialActive?.id !== id || cache.id !== id ||
      actor.specialActive.activation !== cache.activation ||
      m._simulationOwner?.workerStopped || G.game?.R?._contextLost || G.game?._nativeWorldRecoveryFatal) return null;
  now ??= performance.now();
  return finite(now) && now >= cache.at && now - cache.at < SPECIAL_AIM_VIEW_TTL_MS ? cache.view : null;
}
