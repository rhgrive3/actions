import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.argv[2];
assert.ok(root, 'usage: bot-opportunity-report.mjs ARTIFACT_DIR');
const arms = ['base','position','precharge','fast-attack','buffer','target','protect','retreat','downtime'];
const walk = p => fs.readdirSync(p,{withFileTypes:true}).flatMap(e => e.isDirectory()?walk(path.join(p,e.name)):[path.join(p,e.name)]);
const files = walk(root).filter(p=>/\/(duel|turf)\.json$/.test(p.replaceAll('\\','/')));
const byArm = new Map(arms.map(a=>[a,{duel:[],turf:[]}]));
for (const p of files) {
  const x = JSON.parse(fs.readFileSync(p,'utf8'));
  if (path.basename(p)==='duel.json') {
    for (const r of x.results) { assert.ok(byArm.has(r.opportunityArm)); byArm.get(r.opportunityArm).duel.push(r); }
  } else {
    const arm = x.meta.opportunityArm;
    assert.equal(x.meta.opportunityTeam,0);
    assert.ok(byArm.has(arm)); byArm.get(arm).turf.push(...x.matches);
  }
}
const key = r => [r.weapon,r.opponent,r.stage,r.seed,r.subjectTeam,r.difficulty,r.targetKills,r.maxSeconds,r.noSubSpecial].join('|');
function unique(rows,k) {
  const m = new Map();
  for (const r of rows) { const id=k(r); assert.ok(!m.has(id),'duplicate '+id); m.set(id,r); }
  return m;
}
const baseD = unique(byArm.get('base').duel,key);
const baseT = unique(byArm.get('base').turf,r=>r.taskId);
assert.ok(baseD.size&&baseT.size,'missing baseline');
const ratio = (a,b) => b>0?a/b:null;
const round = x => x===null?null:Number(x.toFixed(4));
function duelStats(rows) {
  let k=0,d=0,dam=0,near=0,ready=0,pressed=0,episodes=0,withVolley=0,delay=0,first=0,eng=0,vol=0,hit=0,env=0;
  for (const r of rows) {
    const s=r.side.X,o=s.opportunity;
    k+=s.kills; d+=s.deaths; dam+=s.dmgDealt.main; near+=o.nearTicks; ready+=o.readyTicks;
    pressed+=o.readyPressTicks; episodes+=o.episodes; withVolley+=o.withVolley; delay+=o.firstVolleyTicks;
    for (const e of r.engagements) { eng++; if(e.first==='X')first++; }
    vol+=s.combatVolleys; hit+=s.combatVolleyHits; env+=s.envDeaths;
  }
  return {matches:rows.length,k,d,kd:round(ratio(k,d)),mainDamage:round(dam),nearSeconds:round(near/60),
    readyProxySeconds:round(ready/60),readyPressShare:round(ratio(pressed,ready)),episodes,withVolley,
    episodeFireShare:round(ratio(withVolley,episodes)),meanFirstVolleySec:round(withVolley?delay/withVolley/60:null),
    firstDamageShare:round(ratio(first,eng)),combatVolleyHitShare:round(ratio(hit,vol)),envDeaths:env};
}
function turfStats(rows,weapon=null) {
  let k=0,d=0,p=0,n=0,alive=0,total=0,win=0;
  for(const r of rows) {
    if(r.winnerTeam===0)win++;
    for(const a of r.actors) if(a.team===0&&(!weapon||a.weaponId===weapon)) {
      k+=a.splats;d+=a.deaths;p+=a.engineStatsTurf;alive+=a.aliveTicks;total+=a.totalTicks;n++;
    }
  }
  return {matches:rows.length,appearances:n,k,d,kd:round(ratio(k,d)),paintMean:round(ratio(p,n)),
    aliveShare:round(ratio(alive,total)),teamWinShare:round(ratio(win,rows.length))};
}
const out={protocol:'exploratory screening only; no adoption verdict',baselineDuelMatches:baseD.size,baselineTurfMatches:baseT.size,arms:{}};
for(const arm of arms.slice(1)) {
  const {duel,turf}=byArm.get(arm);
  const pairedD=duel.map(r=>{const b=baseD.get(key(r));assert.ok(b,'missing matched duel');return b;});
  const pairedT=turf.map(r=>{const b=baseT.get(r.taskId);assert.ok(b,'missing matched turf');
    assert.deepEqual([b.seed,b.stageId,b.teams,b.requestedSec],[r.seed,r.stageId,r.teams,r.requestedSec]);return b;});
  const weaponIds=[...new Set(duel.map(r=>r.weapon))];
  const turfWeapons=[...new Set(turf.flatMap(r=>r.actors.filter(a=>a.team===0).map(a=>a.weaponId)))];
  out.arms[arm]={duel:{base:duelStats(pairedD),candidate:duelStats(duel),weapons:Object.fromEntries(weaponIds.map(w=>[w,{
    base:duelStats(pairedD.filter(r=>r.weapon===w)),candidate:duelStats(duel.filter(r=>r.weapon===w))}]))},
    turf:{base:turfStats(pairedT),candidate:turfStats(turf),weapons:Object.fromEntries(turfWeapons.map(w=>[w,{
      base:turfStats(pairedT,w),candidate:turfStats(turf,w)}]))}};
}
fs.writeFileSync('opportunity-report.json',JSON.stringify(out,null,2)+'\n');
console.log('| Arm | 1v1 pairs | K/D base → candidate | Episode fire share | 4v4 pairs | Team0 K/D | Team0 turf / actor |');
console.log('|---|---:|---:|---:|---:|---:|---:|');
const pair=(a,b,k)=>[a[k],b[k]].map(v=>v===null?'n/a':v).join(' → ');
for (const [arm,r] of Object.entries(out.arms)) {
  const a=r.duel.base,b=r.duel.candidate,c=r.turf.base,d=r.turf.candidate;
  console.log('| '+[arm,b.matches,pair(a,b,'kd'),pair(a,b,'episodeFireShare'),d.matches,pair(c,d,'kd'),pair(c,d,'paintMean')].join(' | ')+' |');
}
