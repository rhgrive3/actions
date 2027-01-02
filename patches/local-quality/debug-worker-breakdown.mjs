// The page only collects match protocol measurements. No render hooks, GL
// calls, scene snapshots, saved flight logs, button state or actor positions.
const round = n => Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
const sum = a => a.reduce((n, v) => n + v, 0);
const mean = a => round(sum(a) / a.length);
const budget = 1000 / 60;
function distribution(values) {
  const a = values.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const p = fraction => round(a[Math.ceil(a.length * fraction) - 1]);
  return { n: a.length, mean: mean(a), p50: p(.5), p95: p(.95), p99: p(.99), max: round(a.at(-1)) };
}
function columns(rows, keys) {
  return Object.fromEntries(keys.map(k => [k, distribution(rows.map(r => r[k]))]));
}
const hottest = (scopes = {}) => Object.entries(scopes).sort((a,b) => b[1][0] - a[1][0])
  .slice(0,5).map(([name, [ms,, calls]]) => [name, round(ms), calls]);

export function summarizeWorker(batches, deep) {
  const ticks = batches.flatMap(b => b.ticks);
  const slow = (rows, key = 'ms') => rows.slice().sort((a,b) => b[key] - a[key]).slice(0,8);
  const times = ticks.map(t => t.ms);
  const report = {
    tickMs: distribution(times), overBudget: times.filter(t => t > budget).length,
    over33ms: times.filter(t => t > 1000 / 30).length, over100ms: times.filter(t => t >= 100).length,
    workPerTick: columns(ticks, ['shots','bombs','growth','atlasBytes']),
    tickTypeMs: Object.fromEntries(['visible','catchup'].map((name,i) => [name, distribution(ticks
      .filter(t => Number(!t.final || t.undrawn) === i).map(t => t.ms))])),
    batch: columns(batches, ['steps','inputs','lagTicks','queueMs','sendMs','tripMs','decodeMs','simMs',
      'outsideTicksMs','packMs','serviceMs','postMs','outsideServiceMs','events','dirtyCells','atlasBytes',
      'cellBytes','rowBytes','effectBytes','deadlineBytes','transferBytes']),
    packMs: columns(batches.map(b => b.pack), Object.keys(batches[0]?.pack || {})),
    worstTicks: slow(ticks).map(t => ({ tick:t.tick, reply:t.id, ms:round(t.ms), shots:t.shots, bombs:t.bombs,
      growth:t.growth, atlasBytes:t.atlasBytes, catchup:!t.final || t.undrawn, ...(deep && { self:hottest(t.scopes) }) })),
    worstReplies: slow(batches, 'tripMs').map(b => [b.id,b.steps,round(b.queueMs),
      round(b.tripMs),round(b.simMs),round(b.packMs),round(b.postMs),b.transferBytes,b.events,b.lagTicks]),
  };
  if (!deep || !ticks.length) return report;
  // Keep zeroes on ticks where the function did not run. Ranking by
  // exclusive time avoids adding the same ray to both a bot and physics.
  const names = new Set(ticks.flatMap(t => Object.keys(t.scopes)));
  const slowTicks = ticks.slice().sort((a,b) => b.ms-a.ms).slice(0, Math.ceil(ticks.length * .05));
  report.scopes = [...names].map(label => {
    const rows = ticks.map(t => t.scopes[label]);
    const self = distribution(rows.map(r => r?.[0] || 0));
    const calls = rows.map(r => r?.[2] || 0);
    return [label, self.mean, self.p50, self.p95, self.p99, self.max, mean(rows.map(r => r?.[1] || 0)),
      mean(calls), sum(calls), round(rows.reduce((n,r) => Math.max(n, r?.[3] || 0), 0)),
      mean(slowTicks.map(t => t.scopes[label]?.[0] || 0))];
  }).sort((a,b) => b[1]-a[1]);
  report.unscopedMs = distribution(ticks.map(t => t.ms - sum(Object.values(t.scopes).map(r => r[0]))));
  const pairs = {};
  for (const batch of batches) for (const [name,[ms,count]] of Object.entries(batch.callers)) {
    const edge = pairs[name] ||= [0,0];
    edge[0] += ms;
    edge[1] += count;
  }
  report.callers = Object.entries(pairs).map(([name,[ms,count]]) =>
    [name, round(ms / ticks.length), count]).sort((a,b) => b[1]-a[1]);
  report.slotMs = [];
  for (let i = 0; i < ticks[0].slots.length; i += 4) {
    const row = [i / 4];
    for (let j = 0; j < 4; j++) {
      const d = distribution(ticks.map(t => t.slots[i+j]));
      row.push(d.mean, d.p95);
    }
    report.slotMs.push(row);
  }
  return report;
}

export function workerBlocked(game) {
  return game.matchWorkerStats?.state !== 'running' ? '試合Workerが動作している試合で使えます' : null;
}

export async function measureWorker({ game, world, env, now, signal, onProgress, duration = 45000 }) {
  const match = world.match, stats = game.matchWorkerStats, platform = game.platform;
  const stage = world.level?.layout?.id || world.level?.manifest?.id || game.mapDef?.id;
  const weapons = match.actors.map(a => a.weaponId || a.weapon?.id), local = match.actors.indexOf(match.local);
  const pending = new Map(), batches = [], missing = new Set();
  const begin = now(), dropped = stats.droppedSeconds, sent = stats.sentTicks, acknowledged = stats.ticks;
  const canvas = game.R?.renderer?.domElement;
  let stopped, skipped = 0, last, timer, stop;
  const probe = {
    awaiting:true, now,
    stampSend(message, queued) {
      const at = now(), id = message.frames.at(-1).id;
      // Alternate wall-time windows. Avoid instrumenting every tick on
      // slower devices and keep light samples separate from wrapped calls.
      const windowIndex = Math.min(14, Math.floor((at - begin) / (duration / 15)));
      const deep = windowIndex % 2 === 1;
      message.profilerTag = id;
      message.profilerDetail = { worker: deep ? 'deep' : 'plain' };
      pending.set(id, { id, deep, at, window:windowIndex, inputs: message.frames.length, lagTicks: stats.sentTicks - stats.ticks,
        queueMs:Number.isFinite(queued) ? at - queued : null });
    },
    sent(id) {
      const batch = pending.get(id);
      if (batch) batch.sendMs = now() - batch.at;
    },
    receive(data, arrival, read) {
      const v = data?.profilerTimes, w = v?.worker, b = pending.get(v?.tag);
      if (!b || data.id !== b.id) return false;
      pending.delete(v.tag);
      if (!w || w.deep !== b.deep || w.ticks.length !== data.count) { skipped++; return false; }
      if (last && w.previous?.id === last.id) last.postMs = w.previous.ms;
      for (const name of w.missing || []) missing.add(name);
      for (const tick of w.ticks) tick.id = b.id;
      const bytes = a => a?.buffer?.byteLength || 0;
      const tripMs = arrival - b.at;
      Object.assign(b, { ticks:w.ticks, callers:w.callers, steps:data.count, pack:w.pack, events:data.events.length,
        simMs:v.sim, packMs:v.pack, serviceMs:v.service, tripMs, decodeMs:read-arrival,
        outsideTicksMs:v.sim-sum(w.ticks.map(t => t.ms)),
        outsideServiceMs:Math.max(0,tripMs-v.service), dirtyCells:data.cells.length / 2,
        cellBytes:bytes(data.cells), atlasBytes:bytes(data.atlas), rowBytes:bytes(data.rows?.num),
        effectBytes:bytes(data.flyingEffects?.detached), deadlineBytes:bytes(data.deadline?.cells) });
      b.transferBytes = b.cellBytes + b.atlasBytes + b.rowBytes + b.effectBytes + b.deadlineBytes;
      batches.push(b);
      last = b;
      return false; // Do not run presentation probes.
    },
  };
  const abort = () => stop('中止しました');
  const hide = () => { if (env.document.hidden) stop('画面が隠れました'); };
  const lost = () => stop('描画が中断されました');
  const suspended = platform?.profilerSuspended;
  let oldProbe, hadProbe;
  game._iwBreakdown = true;
  try {
    if (platform) { platform.profilerSuspended = true; platform.syncProfiler?.(); }
    oldProbe = game._iwDebugPhases;
    hadProbe = Object.hasOwn(game, '_iwDebugPhases');
    game._iwDebugPhases = probe;
    await new Promise(resolve => {
      stop = reason => { stopped = reason; resolve(); };
      signal?.addEventListener('abort', abort, { once:true });
      env.document.addEventListener?.('visibilitychange', hide);
      canvas?.addEventListener?.('webglcontextlost', lost);
      const poll = () => {
        if (signal?.aborted) return abort();
        if (env.document.hidden) return hide();
        if (game.R?._contextLost) return lost();
        if (world.match !== match || match.state !== 'playing' || match.paused || world.netm ||
            game.matchWorkerStats !== stats || workerBlocked(game)) return stop('試合またはWorkerの状態が変わりました');
        const elapsed = now() - begin;
        onProgress(Math.min(1, elapsed / duration));
        if (elapsed >= duration) return stop();
        timer = env.setTimeout(poll, Math.min(200, duration - elapsed));
      };
      poll();
    });
  } finally {
    env.clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    env.document.removeEventListener?.('visibilitychange', hide);
    canvas?.removeEventListener?.('webglcontextlost', lost);
    if (game._iwDebugPhases === probe) {
      if (hadProbe) game._iwDebugPhases = oldProbe;
      else delete game._iwDebugPhases;
    }
    delete game._iwBreakdown;
    if (platform) { platform.profilerSuspended = suspended; platform.syncProfiler?.(); }
  }
  if (!batches.length) throw Error(stopped || 'Workerの測定結果が届きませんでした');
  const seconds = (now()-begin)/1000;
  const plain = summarizeWorker(batches.filter(b => !b.deep), false);
  const deep = summarizeWorker(batches.filter(b => b.deep), true);
  if (!plain.tickMs || !deep.tickMs || skipped) stopped ||= '一部の計測データが不足しています';
  return {
    schema:'inkwave-worker-v1', set:'worker', complete:!stopped, stopped, seconds:round(seconds),
    revision:/_versions\/([a-f\d]{12})/.exec(env.document.baseURI || '')?.[1] ?? null,
    stage,
    mode:match.mode, weapons, local,
    cores:env.navigator?.hardwareConcurrency, quality:game.settings?.quality,
    sentTicks:stats.sentTicks-sent, acknowledgedTicks:stats.ticks-acknowledged,
    droppedSeconds:round(stats.droppedSeconds-dropped), pending:pending.size, skipped, missing:[...missing],
    plain, deep,
    windows: Array.from({ length:15 }, (_, i) => {
      const rows = batches.filter(b => b.window === i), ticks = rows.flatMap(b => b.ticks);
      const d = distribution(ticks.map(t => t.ms));
      return [i * duration / 15000, i % 2 ? 'deep' : 'plain', ticks.length, d?.mean, d?.p95,
        mean(rows.map(b => b.lagTicks)), mean(rows.map(b => b.transferBytes))];
    }),
    windowColumns:['startSeconds','mode','ticks','meanTickMs','p95TickMs','meanLagTicks','meanTransferBytes'],
    callerColumns:['parent > child','inclusiveMsPerTick','calls'],
    scopeColumns:['name','selfMeanMs','selfP50','selfP95','selfP99','selfMax','inclusiveMeanMs','callsPerTick','calls','longestCallMs','slowest5pctSelfMeanMs'],
    slotColumns:['slot','botMean','botP95','actorMean','actorP95','weaponMean','weaponP95','poseMean','poseP95'],
    worstReplyColumns:['id','steps','queueMs','tripMs','simMs','packMs','postMs','transferBytes','events','lagTicks'],
    note:'Wall ms. Plain times fixed callbacks. Deep adds function timers and can be slower. Scope means include idle ticks. Slot and inclusive times overlap. Worst self rows give name, ms and calls. Transfer bytes count transferred buffers only. Queue starts at oldest enqueue. Trip includes scheduling and other batches. Outside service is trip minus simulation and packing. Post API time arrives on a later reply when available. Pending replies are excluded.',
  };
}

export function workerSummary(report) {
  const d = report.plain.tickMs;
  return ['試合Worker（軽量計測）', d ? '1 tick の中央値 ' + d.p50 + ' ms、P95 ' + d.p95 + ' ms' : '軽量計測なし',
    d ? '16.67 ms 超過 ' + report.plain.overBudget + ' / ' + d.n + ' tick' : '',
    '切り捨て ' + report.droppedSeconds + ' 秒（計測全体）',
    '詳細計測で重い処理（子処理を除く平均 ms/tick）',
    ...(report.deep.scopes || []).slice(0,6).map(row => row[0] + '  ' + row[1])].join('\n');
}
