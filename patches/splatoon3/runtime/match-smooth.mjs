import { drawWorkerFlyingEffects } from './match-flying-view.mjs';
import { drawWorkerDetachedSplashes } from './match-detached-splashes.mjs';
// The match worker answers in whole 60 Hz steps, at moments that do not line up
// with displayed frames. Drawing the newest answer as it lands shows 0, 1 or 2
// steps of travel per frame. Draw instead a fixed short time behind the main
// clock, between the two answers around it. Presentation only: the worker owns
// every position, and the next answer overwrites whatever is written here.
const HISTORY = 16;
// Longer waits are a stall, not jitter: show the newest answer then.
const MAX_DELAY = 6;
// An unneeded delay is given back at this many steps per step, down to the
// longest wait of the last 5 to 10 seconds, so ordinary jitter keeps it. A stall
// is not remembered.
const RELEASE = 0.1;
const WINDOW = 300;
// Farther than this in one step is a respawn or a cut (a super jump is ~1 m).
const CUT = 1.6;

const lerp = (a, b, k) => a + (b - a) * k;
const sameLifetime = (a, b) => !!a && a.actorId === b.actorId && a.life === b.life && a.teleport === b.teleport;

// Where each shown object was, in list order. Safari gives a cleared Map a new
// table (1.6 kB from 5 entries, 7 kB from 17) for every answer; these arrays stay.
// Objects keep their order between answers and only move down as older ones
// end, so a search that starts at the current place is short.
const track = () => ({ keys: [], values: [], count: 0 });
const put = (t, i, key, value) => {
  t.keys[i] = key;
  t.values[i] = value;
};
const finish = (t, count) => {
  // Drop ended objects rather than keep them alive in the history.
  for (let i = count; i < t.count; i++) t.keys[i] = null;
  t.count = count;
};
const find = (t, key, hint) => {
  const { keys, count } = t;
  for (let i = hint; i < count; i++) if (keys[i] === key) return t.values[i];
  for (let i = Math.min(hint, count) - 1; i >= 0; i--) if (keys[i] === key) return t.values[i];
  return undefined;
};

// The objects of the last answer by id: `take` hands each one over once, and
// what is left has ended. Ids stay in the Map between answers, because clearing
// it makes Safari build a new table (1.6 to 7 kB) every time.
export function createPrior(field) {
  const at = new Map(), objects = [];
  let count = 0, next = 0;
  return {
    begin(list) {
      next = 0;
      count = list.length;
      for (let i = 0; i < count; i++) {
        objects[i] = list[i];
        at.set(list[i][field], i);
      }
      let exact = at.size === count;
      for (let i = 0; exact && i < count; i++) exact = at.get(list[i][field]) === i;
      if (exact) return;
      // Something else edited the list. The last object of an id counts, in the
      // place where the id came first.
      at.clear();
      objects.length = count = 0;
      for (let i = 0; i < list.length; i++) {
        const id = list[i][field], known = at.get(id);
        if (known === undefined) at.set(id, count);
        objects[known ?? count++] = list[i];
      }
    },
    take(id) {
      const i = at.get(id);
      if (i === undefined) {
        at.set(id, -1); // new: counted from the next answer on
        return undefined;
      }
      if (i < 0) return undefined;
      const object = objects[i];
      objects[i] = undefined;
      return object;
    },
    // The next object nobody took, in list order.
    left() {
      while (next < count) {
        const object = objects[next];
        objects[next++] = undefined;
        if (object === undefined) continue;
        at.delete(object[field]);
        return object;
      }
      return undefined;
    },
    end() {
      for (let i = 0; i < count; i++) objects[i] = undefined;
      count = next = 0;
    },
  };
}

export function createSmoother(m, projectiles) {
  const frames = [],
    saved = [],
    actorIds = new WeakMap(),
    launchTmp = { x: 0, y: 0, z: 0, age: 0 };
  let actorSequence = 0,
    delay = 1,
    shown = -Infinity,
    last = 0,
    peak = 1,
    recent = 1,
    turn = 0,
    waited = 0,
    answered = -Infinity;

  // Call right after an answer has been applied; `tick` is the main clock value
  // that answer completes.
  function record(tick,detached) {
    // A sample answer has no step: it only refreshes the state of that tick.
    const f = frames.length && frames.at(-1).tick === tick
      ? frames.pop()
      : frames.length >= HISTORY
        ? frames.shift()
        : { actors: [], bombs: track(), shots: track() };
    f.tick = tick;
    f.detached = detached;
    f.detachedKeys = detached && new Uint32Array(detached.buffer,detached.byteOffset,detached.length);
    for (let i = 0; i < m.actors.length; i++) {
      const a = m.actors[i];
      const s = (f.actors[i] ??= { root: a.character.root.position.clone(), q: a.character.root.quaternion.clone(), pos: a.pos.clone() });
      s.root.copy(a.character.root.position);
      s.q.copy(a.character.root.quaternion);
      s.pos.copy(a.pos);
      s.smoothY = a.smoothY;
      s.shown = !!(a.alive && a.character.visible);
      // Keep pooled snapshots free of retired Actor/Character references.
      let actorId = actorIds.get(a);
      if (actorId === undefined) actorIds.set(a, actorId = ++actorSequence);
      s.actorId = actorId;
      s.life = a.netLife;
      s.teleport = a.netTp;
    }
    const bList = projectiles.bombs, bombs = f.bombs;
    for (let i = 0; i < bList.length; i++) {
      const b = bList[i];
      let v = bombs.values[i];
      if (!v) v = b.mesh.position.clone();
      else v.copy(b.mesh.position);
      put(bombs, i, b, v);
    }
    finish(bombs, bList.length);
    const sList = projectiles.list, places = f.shots;
    if (sList) {
      for (let i = 0; i < sList.length; i++) {
        const p = sList[i];
        let rec = places.values[i];
        if (!rec) rec = { x: 0, y: 0, z: 0, age: 0, seed: 0, wallDrop: null };
        rec.x = p.pos.x;
        rec.y = p.pos.y;
        rec.z = p.pos.z;
        rec.age = p.age;
        rec.seed = p.seed;
        rec.wallDrop = p._workerWallDrop;
        put(places, i, p, rec);
      }
    }
    finish(places, sList ? sList.length : 0);
    frames.push(f);
  }

  function write(from, to, k, tick) {
    const steps = Math.max(1, to.tick - from.tick);
    const newest = frames.at(-1).actors;
    for (let i = 0; i < m.actors.length; i++) {
      const a = m.actors[i], current = newest[i];
      if (!current || current.actorId !== actorIds.get(a)) continue; // not yet in the latest reply
      let p = from.actors[i], n = to.actors[i];
      const root = a.character.root;
      if (!sameLifetime(p, current)) {
        // A new body is already visible. Hold its first received pose rather
        // than use an old body's pose or jump ahead and then interpolate back.
        if (sameLifetime(n, current)) p = n;
        else {
          // current is always in the last frame; no temporary record/closure.
          for (let j = 0; j < frames.length; j++) {
            const first = frames[j].actors[i];
            if (sameLifetime(first, current)) { p = n = first; break; }
          }
        }
      }
      const cut = !p.shown || !n.shown || p.root.distanceTo(n.root) > CUT * steps;
      const t = cut ? 1 : k;
      root.position.lerpVectors(p.root, n.root, t);
      root.quaternion.slerpQuaternions(p.q, n.q, t);
      a.pos.lerpVectors(p.pos, n.pos, t);
      if (Number.isFinite(p.smoothY) && Number.isFinite(n.smoothY)) a.smoothY = lerp(p.smoothY, n.smoothY, t);
    }
    for (let i = 0; i < projectiles.bombs.length; i++) {
      const b = projectiles.bombs[i],
        n = find(to.bombs, b, i),
        p = find(from.bombs, b, i);
      const birth = b._workerBombBirth;
      b.mesh.visible = !!n && (!birth || tick + 1e-9 >= birth[0]);
      if (!b.mesh.visible) continue;
      if (p && from.tick >= (birth?.[0] ?? -Infinity)) b.mesh.position.lerpVectors(p, n, k);
      else if (birth) {
        const span = to.tick - birth[0];
        const t = span > 0 ? Math.max(0, Math.min(1, (tick - birth[0]) / span)) : 0;
        b.mesh.position.lerpVectors(birth[1], n, t);
      } else b.mesh.position.copy(n);
    }
  }

  // Rounds with their own meshes are drawn once per displayed frame, at the
  // same shown time as the actors. The answer's own values are put back.
  function shots(from, to, k) {
    if (!projectiles.drawTimedShapes) return;
    const list = projectiles.list,
      behind = (to.tick - from.tick) * (1 - k);
    list.forEach((shot, i) => {
      const own = (saved[i] ??= {}),
        n = find(to.shots, shot, i);
      let p = find(from.shots, shot, i);
      own.x = shot.pos.x;
      own.y = shot.pos.y;
      own.z = shot.pos.z;
      own.age = shot.age;
      shot._viewHidden = !n || n.seed !== shot.seed;
      if (shot._viewHidden) return;
      let t = k;
      const same = p && p.seed === n.seed && p.age <= n.age;
      shot._viewWallDrip = !!n.wallDrop;
      if (n.wallDrop && (!same || !p.wallDrop)) {
        // A batched reply can include both collision and vertical slide.
        // Interpolate flight only to the real impact, then slide along the
        // wall. Never cut the corner between an airborne and a fallen point.
        const contact = n.wallDrop, sinceContact = contact.frame - behind;
        if (sinceContact >= 0) {
          const slide = contact.frame > 0 ? sinceContact / contact.frame : 0;
          shot.pos.set(lerp(contact.x, n.x, slide), lerp(contact.y, n.y, slide), lerp(contact.z, n.z, slide));
          shot.age = n.age;
          return;
        }
        shot._viewWallDrip = false;
        const interval = same ? to.tick - from.tick - contact.frame : n.age * 60;
        if (!(interval > 0) || (!same && -sinceContact >= interval)) {
          shot._viewHidden = true;
          return;
        }
        const start = same ? p : shot.start || contact;
        const flight = Math.max(0, 1 + sinceContact / interval);
        shot.pos.set(lerp(start.x, contact.x, flight), lerp(start.y, contact.y, flight), lerp(start.z, contact.z, flight));
        shot.age = lerp(same ? p.age : 0, n.age, flight);
        return;
      }
      if (!same) {
        // Fired between the two answers: fly from the launch point.
        const age = n.age - behind / 60;
        if (behind > 0 && !(age > 0)) {
          shot._viewHidden = true;
          return;
        }
        if (shot.start) {
          launchTmp.x = shot.start.x;
          launchTmp.y = shot.start.y;
          launchTmp.z = shot.start.z;
          launchTmp.age = 0;
          p = launchTmp;
        } else p = n;
        t = n.age > 0 ? age / n.age : 1;
      }
      shot.pos.set(lerp(p.x, n.x, t), lerp(p.y, n.y, t), lerp(p.z, n.z, t));
      shot.age = lerp(p.age, n.age, t);
    });
    try {
      projectiles.drawTimedShapes();
      drawWorkerFlyingEffects(projectiles,m);
    } finally {
      list.forEach((shot, i) => {
        shot.pos.set(saved[i].x, saved[i].y, saved[i].z);
        shot.age = saved[i].age;
        delete shot._viewHidden;
        delete shot._viewWallDrip;
      });
    }
  }

  return {
    record,
    // An acknowledged steady pause does not alter positions. Extend that
    // plateau without interpolating the next live step across the pause.
    extendPaused(tick) {
      const latest = frames.at(-1);
      if (latest && tick > latest.tick) latest.tick = tick;
    },
    // `now` is the main clock in steps, including the part of the next one.
    draw(now) {
      if (!frames.length) return 0;
      const newest = frames.at(-1).tick;
      const wait = Math.max(0, now - newest);
      const passed = Math.max(0, now - last);
      last = now;
      turn += passed;
      if (turn >= WINDOW) {
        turn = 0;
        recent = peak;
        peak = 0;
      }
      // Judge a wait once its answer is here: a stall also passes through 1 to 6.
      if (newest !== answered) {
        if (waited <= MAX_DELAY) peak = Math.max(peak, waited);
        answered = newest;
        waited = 0;
      }
      waited = Math.max(waited, wait);
      delay = Math.min(MAX_DELAY, Math.max(wait, Math.min(delay, Math.max(peak, recent)), delay - passed * RELEASE));
      // Never step back when the delay grows.
      shown = Math.min(newest, Math.max(shown, now - delay));
      projectiles._viewLag = newest - shown;
      let i = frames.length - 1;
      while (i > 0 && frames[i - 1].tick > shown) i--;
      const to = frames[i],
        from = frames[Math.max(0, i - 1)];
      const k = to === from ? 1 : Math.min(1, Math.max(0, (shown - from.tick) / (to.tick - from.tick)));
      write(from, to, k, shown);
      shots(from, to, k);
      drawWorkerDetachedSplashes(m,from,to,frames.at(-1),k,shown);
      return delay;
    },
    // Leave the exact last answer behind for whoever owns the match next.
    settle() {
      delete projectiles._viewLag;
      if (!frames.length) return;
      const latest = frames.at(-1);
      write(latest, latest, 1, latest.tick);
      drawWorkerDetachedSplashes(m,latest,latest,latest,1,latest.tick);
      projectiles.drawTimedShapes?.();
      drawWorkerFlyingEffects(projectiles,m);
    },
  };
}
