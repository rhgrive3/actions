// Mutable synchronous HUD transport, owned by one Match/Game. No actor references
// are retained in snapshot values; removed actors are weak keys only.
import { specialGaugeFraction } from '../splatoon3/runtime/storm-effects.mjs';
// Present only the current Match's local gauge. Worker OFF and remote actors
// retain the existing authoritative HUD read path.
const workerSpecialHud = (m, a) => m && m.local === a ? m._workerSpecialHud ?? null : null;
export function hudSpecialReady(match, actor, fallback) {
  return actor._workerHudReady ?? (workerSpecialHud(match, actor) === null && (fallback ?? actor.specialReady()));
}
export function teamHudSnapshot(match, colors, viewerTeam = 0, paint = null) {
  let cache = match._teamHudSnapshot;
  if (!cache) {
    const a = { color: '', players: [] }, b = { color: '', players: [] };
    cache = match._teamHudSnapshot = {
      teams: [a, b], forward: [a, b], reverse: [b, a], players: new WeakMap(), coverage: [0, 0],
      covLive: false, covMode: null, covPaint: null, covFn: null, covTime: NaN, covLeader: -1
    };
  }
  const t0 = cache.teams[0], t1 = cache.teams[1];
  t0.color = colors[0]; t1.color = colors[1];
  const live = match.mode === 'turf' && match.state === 'playing' && !match.attract;
  let leader = -1;
  if (!live) {
    cache.covLive = false;
    cache.covMode = match.mode;
    cache.covLeader = -1;
  } else {
    const covFn = paint?.coverage;
    if (typeof covFn !== 'function') {
      cache.covLive = true;
      cache.covMode = match.mode;
      cache.covPaint = paint;
      cache.covFn = null;
      cache.covTime = NaN;
      cache.covLeader = -1;
    } else {
      const t = match.time;
      if (
        !cache.covLive ||
        cache.covMode !== match.mode ||
        cache.covPaint !== paint ||
        cache.covFn !== covFn ||
        !Number.isFinite(t) ||
        !Number.isFinite(cache.covTime) ||
        Math.abs(t - cache.covTime) + 1e-9 >= 0.2
      ) {
        const coverage = paint.coverage(cache.coverage);
        const valid = Array.isArray(coverage) && coverage.length === 2 && coverage.every(v => Number.isFinite(v) && v >= 0 && v <= 1) && coverage[0] + coverage[1] <= 1 + Number.EPSILON * 4;
        const delta = valid ? coverage[0] - coverage[1] : 0;
        cache.covLeader = Math.abs(delta) + Number.EPSILON >= 0.1 ? (delta > 0 ? 0 : 1) : -1;
        cache.covLive = true;
        cache.covMode = match.mode;
        cache.covPaint = paint;
        cache.covFn = covFn;
        cache.covTime = t;
      }
      leader = cache.covLeader;
    }
  }
  t0.leading = leader === 0; t0.danger = leader === 1;
  t1.leading = leader === 1; t1.danger = leader === 0;
  let n0 = 0, n1 = 0;
  for (let i = 0; i < match.actors.length; i++) {
    const a = match.actors[i];
    if (a.team !== 0 && a.team !== 1) continue;
    let p = cache.players.get(a);
    if (!p) { p = {}; cache.players.set(a, p); }
    p.name = a.name; p.weapon = a.weaponId; p.alive = a.alive;
    p.respawn = a.alive ? 0 : null;
    p.specialReady = hudSpecialReady(match, a); p.isSelf = a.isLocal;
    if (a.team === 0) t0.players[n0++] = p; else t1.players[n1++] = p;
  }
  t0.players.length = n0; t1.players.length = n1;
  return viewerTeam === 1 ? cache.reverse : cache.forward;
}
export function hudFrameSnapshot(game, m, a, w, spread, players, markers, prompt, showMinimap, PLAYER, SUB, subCost = SUB.bomb.inkCost, guide, healthMarkers, muzzleBlock, chargerCurrent, chargerFull, specialReady) {
  let cache = game._hudTransport;
  if (!cache) {
    cache=game._hudTransport={frame:{},crosshair:{},map:{},mobile:{}};
    game._iwGameCpu?.noteHudObjects(5);
  }
  const frame = cache.frame, crosshair = cache.crosshair, map = cache.map;
  frame.time = m.time; frame.teams = m.teamSummary(a.team);
  frame.ink = a.ink / PLAYER.inkMax; frame.inkLow = game._lowInkFlash > 0; frame.subCost = subCost / PLAYER.inkMax; frame.subReady = a.ink >= subCost;
  // The spent gauge follows its deployed clock, independently of zeroed charge.
  const workerGauge = workerSpecialHud(m, a);
  const spentGauge = workerGauge ?? specialGaugeFraction(a);
  frame.special = spentGauge ?? a.specialFrac(); frame.specialReady = hudSpecialReady(m, a, specialReady); frame.specialActive = spentGauge !== null || !!a.specialActive;
  frame.hp = a.hp / PLAYER.hp; frame.weapon = a.weaponId; frame.charge = a.weaponRunner.charge;
  crosshair.spread = spread; crosshair.onTarget = m.controller?.onTarget ? 'enemy' : null; crosshair.inRange = m.controller ? m.controller.inRange !== false : true;
  crosshair.guide = guide;
  crosshair.muzzleBlock = muzzleBlock;
  // Distinct Charger current-release/maximum endpoint presentation survives
  // the persistent-frame fast path; no alternate hit or range owner.
  crosshair.chargerCurrent = chargerCurrent;
  crosshair.chargerFull = chargerFull;
  frame.crosshair = crosshair;
  map.canvas = showMinimap ? game.minimap.canvas : null; map.expanded = false; map.players = players;
  frame.map = showMinimap ? map : null; frame.markers = markers;
  frame.healthMarkers = healthMarkers;
  frame.prompt = prompt; frame.fps = game.settings.showFps ? game.fps : undefined;
  const mobile = cache.mobile;
  mobile.special = frame.special; mobile.ready = frame.specialReady; mobile.activeSp = frame.specialActive; mobile.weapon = w.kind || a.weaponId;
  mobile.subId = w.sub; mobile.specialId = w.special; mobile.ink = frame.ink; mobile.inkLow = frame.inkLow; mobile.subCost = frame.subCost; mobile.subReady = frame.subReady; mobile.brush = w?.catalogRecord?.family === 'brush';
  return frame;
}
// Touch controls stay live while the full intro HUD is hidden. This transport
// intentionally avoids roster/minimap/projection work and shares scalar owners
// with the visible snapshot above.
export function mobileHudSnapshot(game,a,w,PLAYER,subCost) {
  let cache=game._hudTransport;
  if(!cache) {
    cache=game._hudTransport={frame:{},crosshair:{},map:{},mobile:{}};
    game._iwGameCpu?.noteHudObjects(5);
  }
  const mobile=cache.mobile;
  const workerGauge=workerSpecialHud(game.match,a);
  const spent=workerGauge??specialGaugeFraction(a);
  mobile.special=spent??a.specialFrac();mobile.ready=hudSpecialReady(game.match,a);mobile.activeSp=spent!==null||!!a.specialActive;
  mobile.weapon=w.kind||a.weaponId;mobile.subId=w.sub;mobile.specialId=w.special;
  mobile.ink=a.ink/PLAYER.inkMax;mobile.inkLow=game._lowInkFlash>0;mobile.subCost=subCost/PLAYER.inkMax;mobile.subReady=a.ink>=subCost;mobile.brush=w?.catalogRecord?.family==='brush';
  return mobile;
}
