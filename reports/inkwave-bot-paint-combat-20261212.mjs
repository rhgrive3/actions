// Run from a checkout. Inputs are two harness JSON files or the directory
// created by "gh run download <run> --dir <dir>" (all duel shards).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mulberry32 } from '../scripts/benchmarks/lib/bot-validation-stats.mjs';
import { compare, mergeResultFiles } from '../scripts/benchmarks/bot-duel-compare.mjs';

const [base, cand] = process.argv.slice(2);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
const mean = (xs, f) => sum(xs, f) / xs.length;
const round = x => +x.toFixed(5);

// Each resampled item includes both versions and both sides. Ranked draws
// stay within mode. In 1v1 every weapon shares the same five seeds, so a
// draw retains the entire catalogue for that seed.
function summarize(blocks, metrics) {
  assert.ok(blocks.length, 'empty schedule');
  const groups = [...Map.groupBy(blocks, x => x.mode).values()];
  const result = { blocks: blocks.length };
  for (const [name, metric] of Object.entries(metrics)) {
    const rng = mulberry32(20261212);
    const b = metric(blocks, 0), c = metric(blocks, 1);
    const deltas = Array.from({length: 10000}, () => {
      const draw = groups.flatMap(g => g.map(() => g[Math.floor(rng() * g.length)]));
      return metric(draw, 1) - metric(draw, 0);
    }).sort((x, y) => x - y);
    result[name] = [b, c, c - b, deltas[249], deltas[9749]].map(round);
  }
  return result;
}

// Treat both matches as a single observation even if the same family
// occurs in multiple slots. Keep the observed slots as the denominator.
function byFamily(blocks) {
  const families = new Map();
  for (const {mode, data} of blocks) {
    const sides = data.map(side => Map.groupBy(side.actors, x => x.family));
    for (const family of sides[0].keys()) {
      if (!families.has(family)) families.set(family, []);
      const totals = sides.map(side => {
        const actors = side.get(family);
        return {
          slots: actors.length,
          paint: sum(actors, x => x.engineStatsTurf),
          kills: sum(actors, x => x.splats),
        };
      });
      families.get(family).push({mode, data: totals});
    }
  }
  const perSlot = key => (xs, i) =>
    sum(xs, x => x.data[i][key]) / sum(xs, x => x.data[i].slots);
  return Object.fromEntries(Array.from(families, ([family, xs]) => [family, {
    slots: sum(xs, x => x.data[0].slots),
    ...summarize(xs, {paint: perSlot('paint'), kills: perSlot('kills')}),
  }]));
}

function four(files) {
  const [a,b] = files.map(read);
  for (const key of ['harnessBundleSha256','nodeVersion','cohort','seedNamespace','durationSec','rankedPairsPerMode','appearances'])
    assert.deepEqual(a.meta[key], b.meta[key], key);
  const signature = m => [m.id, m.blockId, m.mode, m.stage, m.seed, m.flip, m.durationSec,
    m.actors.map(x => [x.team, x.slot, x.weaponId, x.family])];
  const index = new Map(b.matches.map(m => [m.id,m]));
  assert.equal(index.size, b.matches.length);
  const grouped = Map.groupBy(a.matches, m => m.blockId);
  const blocks = [];
  for (const [id, pair] of grouped) {
    pair.sort((x,y) => x.flip - y.flip);
    assert.deepEqual(pair.map(m => m.flip), [0,1]);
    assert.equal(pair[0].seed, pair[1].seed);
    assert.deepEqual(pair[0].teams, [...pair[1].teams].reverse());
    const after = pair.map(m => {
      const n = index.get(m.id);
      assert.ok(index.delete(m.id), m.id);
      assert.deepEqual(signature(m), signature(n));
      return n;
    });
    const data = [pair, after].map(matches => {
      const actors = matches.flatMap(m => m.actors);
      assert.equal(actors.length,16);
      return { actors, paint: mean(actors,x=>x.engineStatsTurf), kills: mean(actors,x=>x.splats),
        deaths: mean(actors,x=>x.deaths), seconds: mean(matches,x=>x.ticksRun/60),
        owned: mean(matches,x=>x.teamOwnedCells[0]+x.teamOwnedCells[1]) };
    });
    blocks.push({ id, mode: pair[0].mode, data });
  }
  assert.equal(index.size,0);
  const metric = key => (xs,i) => mean(xs,x=>x.data[i][key]);
  const per90 = key => (xs,i) => metric(key)(xs,i)*90/metric('seconds')(xs,i);
  const metrics = { paint:metric('paint'), kills:metric('kills'), deaths:metric('deaths'), seconds:metric('seconds'),
    paint90:per90('paint'), kills90:per90('kills'), owned:metric('owned') };
  const out = { shas:[a,b].map(r=>r.meta.gitSha), schedule:a.meta.seedNamespace, overall:summarize(blocks,metrics) };
  out.byFamily = byFamily(blocks);
  if (a.meta.cohort==='ranked') for(const [mode,g] of Map.groupBy(blocks,x=>x.mode)) out[mode]=summarize(g, metrics);
  return out;
}

function duel(dir, set) {
  const [a,b] = ['base','cand'].map(v=>mergeResultFiles(Array.from({length:8},(_,i)=>
    path.join(dir,'duel-'+set+'-'+i,set,v,'duel-'+i+'.json'))));
  const cmp = compare(a,b);
  const settings = r => r.results.map(m => [m.matchId, m.difficulty, m.noSubSpecial, m.targetKills, m.maxSeconds])
    .sort(([x],[y])=>x.localeCompare(y));
  assert.deepEqual(settings(a),settings(b));
  assert.deepEqual(cmp.unpaired,[]);
  const seeds = [...new Set(a.results.map(m=>m.seed))];
  const blocks = seeds.map(seed=>({mode:set,seed,data:[a,b].map(r=>{
    const rs = r.results.filter(m=>m.seed===seed);
    assert.equal(rs.length,cmp.rows.length*2);
    for(const group of Map.groupBy(rs,m=>m.weapon).values())
      assert.deepEqual(group.map(m=>m.subjectTeam).sort(),[0,1]);
    return { kills:mean(rs,m=>m.side.X.kills), deaths:mean(rs,m=>m.side.X.deaths),
      opponentKills:mean(rs,m=>m.side.O.kills),
      shots:sum(rs,m=>m.side.X.combatVolleys), hits:sum(rs,m=>m.side.X.combatVolleyHits),
      opponentShots:sum(rs,m=>m.side.O.combatVolleys), opponentHits:sum(rs,m=>m.side.O.combatVolleyHits),
      seconds:mean(rs,m=>m.durationSec), wins:mean(rs,m=>+(m.winner==='X')) };
  })}));
  const metric = key => (xs,i) => mean(xs,x=>x.data[i][key]);
  return {set, seeds, weapons:cmp.rows.length, matches:a.results.length, shas:[a.sha,b.sha],
    overall:summarize(blocks,{kills:metric('kills'),deaths:metric('deaths'),wins:metric('wins'),
      kd:(xs,i)=>metric('kills')(xs,i)/metric('deaths')(xs,i),seconds:metric('seconds'),
      kills90:(xs,i)=>metric('kills')(xs,i)*90/metric('seconds')(xs,i),
      opponentKills:metric('opponentKills'),
      hitPct:(xs,i)=>100*metric('hits')(xs,i)/metric('shots')(xs,i),
      opponentHitPct:(xs,i)=>100*metric('opponentHits')(xs,i)/metric('opponentShots')(xs,i)}),
    improved:cmp.rows.filter(r=>r.verdict==='improved').map(r=>r.weapon),
    regressed:cmp.rows.filter(r=>r.verdict==='regressed').map(r=>r.weapon)};
}
console.log(JSON.stringify(['dev','holdout'].includes(cand) ? duel(base,cand) : four([base,cand])));
