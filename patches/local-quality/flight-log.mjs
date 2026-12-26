// The last 90 seconds before the graphics connection is lost, one row a second.
// Plain counters the game keeps anyway: no WebGL call, no per-frame work.
export const FLIGHT_COLUMNS = Object.freeze(['s', 'frames', 'longestMs', 'jsMs', 'calls', 'ktris', 'textures', 'geometries', 'programs', 'workerLag', 'shots', 'scale', 'hidden']);
const KEEP = 90;
export function createFlightLog({ world, env = globalThis, now = () => env.performance?.now?.() ?? 0 }) {
  const rows = []; let last = null, timer = null, sampledAt = null;
  const sample = () => {
    const G = world(), game = G?.game, driver = game?.platform?.driver, info = G?.renderer?.info;
    if (!driver || !info) return;
    const at = sampledAt = now(), here = { frames: driver.metrics.frames, work: game._iwWorkAcc || 0, n: game._iwWorkN || 0 };
    const w = game.matchWorkerStats, n = last ? here.n - last.n : 0;
    if (last) rows.push([Math.round(at / 1000), here.frames - last.frames, Math.round((driver.metrics.longest || 0) * 1000), n > 0 && here.work >= last.work ? Math.round((here.work - last.work) * 10000 / n) / 10 : null,
      info.render?.calls ?? null, Math.round((info.render?.triangles || 0) / 1000), info.memory?.textures ?? null, info.memory?.geometries ?? null, info.programs?.length ?? null,
      w?.state === 'running' ? w.sentTicks - w.ticks : null, G.projectiles?.list?.length ?? null, Math.round((game.R?.dynScale ?? 1) * 100) / 100, env.document?.hidden ? 1 : 0]);
    if (rows.length > KEEP) rows.shift();
    driver.metrics.longest = 0; last = here;
  };
  return {
    sample, rows: () => rows.slice(), lastAt: () => sampledAt,
    start() { if (timer === null) { timer = env.setInterval?.(sample, 1000) ?? null; timer?.unref?.(); } return this; },
    stop() { if (timer !== null) env.clearInterval?.(timer); timer = null; },
  };
}
