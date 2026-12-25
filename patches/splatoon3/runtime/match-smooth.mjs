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
const sameLifetime = (a, b) => !!a && a.actor === b.actor && a.life === b.life && a.teleport === b.teleport;

export function createSmoother(m, projectiles) {
  const frames = [],
    saved = [];
  let delay = 1,
    shown = -Infinity,
    last = 0,
    peak = 1,
    recent = 1,
    turn = 0,
    waited = 0,
    answered = -Infinity;

  // Call right after an answer has been applied; `tick` is the main clock value
  // that answer completes.
  function record(tick) {
    // A sample answer has no step: it only refreshes the state of that tick.
    const f = frames.length && frames.at(-1).tick === tick ? frames.pop() : frames.length >= HISTORY ? frames.shift() : { actors: [] };
    f.tick = tick;
    m.actors.forEach((a, i) => {
      const s = (f.actors[i] ??= { root: a.character.root.position.clone(), q: a.character.root.quaternion.clone(), pos: a.pos.clone() });
      s.root.copy(a.character.root.position);
      s.q.copy(a.character.root.quaternion);
      s.pos.copy(a.pos);
      s.smoothY = a.smoothY;
      s.shown = !!(a.alive && a.character.visible);
      s.actor = a;
      s.life = a.netLife;
      s.teleport = a.netTp;
    });
    f.bombs = new Map(projectiles.bombs.map((b) => [b, b.mesh.position.clone()]));
    f.shots = new Map((projectiles.list || []).map((p) => [p, {
      x: p.pos.x, y: p.pos.y, z: p.pos.z, age: p.age, seed: p.seed, wallDrop: p._workerWallDrop,
    }]));
    frames.push(f);
  }

  function write(from, to, k) {
    const steps = Math.max(1, to.tick - from.tick);
    const newest = frames.at(-1).actors;
    m.actors.forEach((a, i) => {
      let p = from.actors[i], n = to.actors[i];
      const current = newest[i];
      if (current?.actor !== a) return; // no packet for a just-replaced roster slot
      const root = a.character.root;
      if (!sameLifetime(p, current)) {
        // Visibility and the camera already switched on the latest reply.
        // Never put the new life on an earlier body's pose. Hold its first
        // received pose until the shared clock catches up, not the moving
        // latest pose (which could jump ahead and then rubber-band back).
        p = n = sameLifetime(n, current) ? n
          : frames.find(f => sameLifetime(f.actors[i], current)).actors[i];
      }
      const cut = !p.shown || !n.shown || p.root.distanceTo(n.root) > CUT * steps;
      const t = cut ? 1 : k;
      root.position.lerpVectors(p.root, n.root, t);
      root.quaternion.slerpQuaternions(p.q, n.q, t);
      a.pos.lerpVectors(p.pos, n.pos, t);
      if (Number.isFinite(p.smoothY) && Number.isFinite(n.smoothY)) a.smoothY = lerp(p.smoothY, n.smoothY, t);
    });
    for (const b of projectiles.bombs) {
      const n = to.bombs.get(b),
        p = from.bombs.get(b);
      // Not thrown yet at the shown time.
      b.mesh.visible = !!n;
      if (n && p) b.mesh.position.lerpVectors(p, n, k);
      else if (n) b.mesh.position.copy(n);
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
        n = to.shots.get(shot);
      let p = from.shots.get(shot);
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
        p = shot.start ? { x: shot.start.x, y: shot.start.y, z: shot.start.z, age: 0 } : n;
        t = n.age > 0 ? age / n.age : 1;
      }
      shot.pos.set(lerp(p.x, n.x, t), lerp(p.y, n.y, t), lerp(p.z, n.z, t));
      shot.age = lerp(p.age, n.age, t);
    });
    try {
      projectiles.drawTimedShapes();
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
      write(from, to, k);
      shots(from, to, k);
      return delay;
    },
    // Leave the exact last answer behind for whoever owns the match next.
    settle() {
      delete projectiles._viewLag;
      if (!frames.length) return;
      write(frames.at(-1), frames.at(-1), 1);
      projectiles.drawTimedShapes?.();
    },
  };
}
