#!/usr/bin/env node
// Per-weapon diagnostics from bot-duel-1v1.mjs event files (--events-dir).
// Usage: node scripts/benchmarks/bot-duel-analyze.mjs <events-dir> [--weapons a,b] [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DIST_BANDS, bandOf, bandLabel } from './bot-duel-1v1.mjs';

const pct = (a, b) => (b > 0 ? `${((100 * a) / b).toFixed(0)}%` : '-');

export function loadEvents(dir, filter = null) {
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.json.gz')) continue;
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8'));
    if (filter && !filter.has(j.weapon)) continue;
    out.push(j);
  }
  return out;
}

export function analyzeWeapon(matches) {
  const nb = DIST_BANDS.length - 1;
  const a = {
    weapon: matches[0]?.weapon, matches: matches.length, kills: 0, deaths: 0,
    deathFirstStrike: { X: 0, O: 0, none: 0 }, killFirstStrike: { X: 0, O: 0, none: 0 },
    deathBand: new Array(nb).fill(0), killBand: new Array(nb).fill(0),
    deathState: {}, deathMode: {}, deathGround: {}, deathCharging: 0, deathPending: 0, deathSquid: 0, deathSpecial: 0,
    deathVictimDealt0: 0, deathEngageSec: [],
    deathFirstDist: new Array(nb).fill(0),
    engStartBand: new Array(nb).fill(0), engWonByBand: new Array(nb).fill(0), engLostByBand: new Array(nb).fill(0),
    engFirstX: 0, engFirstXWon: 0, engFirstXLost: 0, engFirstO: 0, engFirstOWon: 0, engFirstOLost: 0,
    volleyBand: new Array(nb).fill(0), volleyHitBand: new Array(nb).fill(0), volleyKillBand: new Array(nb).fill(0),
    oppVolleyBand: new Array(nb).fill(0), oppVolleyHitBand: new Array(nb).fill(0),
    losBand: new Array(nb).fill(0), blindVolleys: 0, combatVolleys: 0, totalVolleys: 0,
    aimErrHit: [], aimErrMiss: [], chargeAtVolley: [],
    modeTicks: {}, killsBy: { main: 0, sub: 0, special: 0, other: 0 }, deathsBy: {},
    retreatEntries: 0, retreatSurvived3s: 0,
  };
  for (const m of matches) {
    const X = m.side.X;
    a.kills += X.kills; a.deaths += X.deaths;
    a.retreatEntries += X.retreatEntries; a.retreatSurvived3s += X.retreatSurvived3s;
    for (const [k, v] of Object.entries(X.modeTicks)) a.modeTicks[k] = (a.modeTicks[k] || 0) + v;
    for (const k of Object.keys(a.killsBy)) a.killsBy[k] += X.killsBy[k];
    for (let i = 0; i < nb; i++) a.losBand[i] += X.losBandTicks[i];
    const range = Math.max(m.weaponInfo.X.botRange || 0, m.weaponInfo.X.range || 0, 4);
    const oRange = Math.max(m.weaponInfo.O.botRange || 0, m.weaponInfo.O.range || 0, 4);
    for (const v of m.volleys) {
      const isX = v.role === 'X';
      const rr = isX ? range : oRange;
      if (isX) a.totalVolleys++;
      if (!(v.oppAlive && v.los && v.dist <= rr * 1.35 + 2)) { if (isX && v.oppAlive && !v.los && v.mode === 'fight') a.blindVolleys++; continue; }
      const b = bandOf(v.dist);
      if (isX) {
        a.combatVolleys++;
        a.volleyBand[b]++;
        if (v.hits > 0) { a.volleyHitBand[b]++; a.aimErrHit.push(v.aimErr); } else a.aimErrMiss.push(v.aimErr);
        if (v.kill) a.volleyKillBand[b]++;
        a.chargeAtVolley.push(v.charge);
      } else {
        a.oppVolleyBand[b]++;
        if (v.hits > 0) a.oppVolleyHitBand[b]++;
      }
    }
    for (const h of m.hits) if (h.killed && h.victim === 'X') a.deathsBy[`${h.cls}:${h.weaponId}`] = (a.deathsBy[`${h.cls}:${h.weaponId}`] || 0) + 1;
    for (const d of m.deaths) {
      if (d.victim === 'X') {
        a.deathFirstStrike[d.firstStrike || 'none']++;
        a.deathBand[bandOf(d.dist ?? 99)]++;
        if (d.firstDist != null) a.deathFirstDist[bandOf(d.firstDist)]++;
        // The death record is taken at the (deferred) splat, when the brain may already have flipped to
        // 'retreat' because hp <= 0; the lethal hit's pre-hit snapshot is the state the bot died in.
        const lethal = m.hits.find((h) => h.killed && h.victim === 'X' && h.tick <= d.tick && d.tick - h.tick <= 3);
        const s = lethal?.victimState || d.victimState || {};
        a.deathMode[s.mode] = (a.deathMode[s.mode] || 0) + 1;
        a.deathGround[s.groundTeam] = (a.deathGround[s.groundTeam] || 0) + 1;
        if (s.charging) a.deathCharging++;
        if (s.pending) a.deathPending++;
        if (s.form === 'squid') a.deathSquid++;
        if (s.special) a.deathSpecial++;
        if (!d.victimDealt) a.deathVictimDealt0++;
        if (d.engageSec != null) a.deathEngageSec.push(d.engageSec);
      } else if (d.victim === 'O' && d.killer === 'X') {
        a.killFirstStrike[d.firstStrike || 'none']++;
        a.killBand[bandOf(d.dist ?? 99)]++;
      }
    }
    for (const e of m.engagements) {
      const b = bandOf(e.firstDist ?? 99);
      a.engStartBand[b]++;
      if (e.end?.killer === 'X') a.engWonByBand[b]++;
      if (e.end?.killer === 'O') a.engLostByBand[b]++;
      if (e.first === 'X') { a.engFirstX++; if (e.end?.killer === 'X') a.engFirstXWon++; if (e.end?.killer === 'O') a.engFirstXLost++; }
      else { a.engFirstO++; if (e.end?.killer === 'X') a.engFirstOWon++; if (e.end?.killer === 'O') a.engFirstOLost++; }
    }
  }
  return a;
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };

export function renderWeapon(a) {
  const nb = DIST_BANDS.length - 1;
  const L = [];
  L.push(`## ${a.weapon}  matches=${a.matches} K-D=${a.kills}-${a.deaths} K/D=${(a.kills / Math.max(1, a.deaths)).toFixed(2)}`);
  L.push(`kills by: main ${a.killsBy.main} sub ${a.killsBy.sub} special ${a.killsBy.special} other ${a.killsBy.other}; deaths by ${JSON.stringify(a.deathsBy)}`);
  L.push(`deaths: firstStrike opp ${a.deathFirstStrike.O} / self ${a.deathFirstStrike.X} / none ${a.deathFirstStrike.none}; dealt0 ${a.deathVictimDealt0}; charging ${a.deathCharging}; pending ${a.deathPending}; squid ${a.deathSquid}; special ${a.deathSpecial}; median engage→death ${median(a.deathEngageSec)}s`);
  L.push(`death mode ${JSON.stringify(a.deathMode)} ground ${JSON.stringify(a.deathGround)}`);
  L.push(`kills: firstStrike self ${a.killFirstStrike.X} / opp ${a.killFirstStrike.O}`);
  L.push(`engagements: self-first ${a.engFirstX} (won ${a.engFirstXWon}, lost ${a.engFirstXLost}); opp-first ${a.engFirstO} (won ${a.engFirstOWon}, lost ${a.engFirstOLost})`);
  L.push(`retreat entries ${a.retreatEntries}, survived 3s ${a.retreatSurvived3s}; blind volleys ${a.blindVolleys}; volleys combat/total ${a.combatVolleys}/${a.totalVolleys}`);
  L.push(`aimErr median hit ${median(a.aimErrHit)} miss ${median(a.aimErrMiss)}; median charge at volley ${median(a.chargeAtVolley)}`);
  const modeTot = Object.values(a.modeTicks).reduce((p, q) => p + q, 0);
  L.push(`modes: ${Object.entries(a.modeTicks).map(([k, v]) => `${k} ${pct(v, modeTot)}`).join(', ')}`);
  L.push('band      LOS%  vol  hit%   oppVol oppHit%  engStart won/lost  deathAt killAt firstHitOnDeath');
  const losTot = a.losBand.reduce((p, q) => p + q, 0);
  for (let i = 0; i < nb; i++) {
    L.push(`${bandLabel(i).padEnd(9)} ${pct(a.losBand[i], losTot).padStart(4)} ${String(a.volleyBand[i]).padStart(4)} ${pct(a.volleyHitBand[i], a.volleyBand[i]).padStart(5)}   ${String(a.oppVolleyBand[i]).padStart(5)} ${pct(a.oppVolleyHitBand[i], a.oppVolleyBand[i]).padStart(6)}   ${String(a.engStartBand[i]).padStart(6)} ${`${a.engWonByBand[i]}/${a.engLostByBand[i]}`.padStart(7)}  ${String(a.deathBand[i]).padStart(6)} ${String(a.killBand[i]).padStart(6)} ${String(a.deathFirstDist[i]).padStart(8)}`);
  }
  return L.join('\n');
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { weapons: { type: 'string', default: '' }, json: { type: 'string', default: '' } } });
  const dir = positionals[0];
  const filter = values.weapons ? new Set(values.weapons.split(',')) : null;
  const ms = loadEvents(dir, filter);
  const byW = new Map();
  for (const m of ms) { if (!byW.has(m.weapon)) byW.set(m.weapon, []); byW.get(m.weapon).push(m); }
  const all = [];
  for (const [, list] of byW) { const a = analyzeWeapon(list); all.push(a); console.log(renderWeapon(a)); console.log(''); }
  if (values.json) fs.writeFileSync(values.json, JSON.stringify(all, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
