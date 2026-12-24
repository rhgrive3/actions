// The match worker answers in whole 60 Hz steps, at moments that do not line up
// with displayed frames. Drawing the newest answer as it lands shows 0, 1 or 2
// steps of travel per frame. Draw instead a fixed short time behind the main
// clock, between the two answers around it. Presentation only: the worker owns
// every position, and the next answer overwrites whatever is written here.
const HISTORY = 16;
// Longer waits are a stall, not jitter: show the newest answer then.
const MAX_DELAY = 6;
// How fast an unneeded delay is given back, in steps per step.
const RELEASE = 0.01;
// Farther than this in one step is a respawn or a cut (a super jump is ~1 m).
const CUT = 1.6;

const lerp = (a, b, k) => a + (b - a) * k;

export function createSmoother(m, projectiles) {
  const frames = [];
  let delay = 1,
    shown = -Infinity,
    last = 0;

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
    });
    f.bombs = new Map(projectiles.bombs.map((b) => [b, b.mesh.position.clone()]));
    frames.push(f);
  }

  function write(from, to, k) {
    const steps = Math.max(1, to.tick - from.tick);
    m.actors.forEach((a, i) => {
      const p = from.actors[i],
        n = to.actors[i],
        root = a.character.root;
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
      if (n && p) b.mesh.position.lerpVectors(p, n, k);
      else if (n) b.mesh.position.copy(n);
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
      delay = Math.min(MAX_DELAY, Math.max(wait, delay - passed * RELEASE));
      // Never step back when the delay grows.
      shown = Math.min(newest, Math.max(shown, now - delay));
      projectiles._viewLag = newest - shown;
      let i = frames.length - 1;
      while (i > 0 && frames[i - 1].tick > shown) i--;
      const to = frames[i],
        from = frames[Math.max(0, i - 1)];
      write(from, to, to === from ? 1 : Math.min(1, Math.max(0, (shown - from.tick) / (to.tick - from.tick))));
      return delay;
    },
    // Leave the exact last answer behind for whoever owns the match next.
    settle() {
      delete projectiles._viewLag;
      if (frames.length) write(frames.at(-1), frames.at(-1), 1);
    },
  };
}
