// The worker owns all placement, damage, marking, and time. These page models
// have a private list; no projected object ever enters a gameplay registry.
import { createWorkerSubVisual, poseWorkerSubVisual, retireWorkerSubVisual } from './all-subs.mjs';
import { createWorkerSensorVisual, poseWorkerSensorVisual, retireWorkerSupportVisual, createWorkerCoolerVisual } from './kit-support.mjs';
import { buildWailTailSpeaker, retireWailTailSpeaker } from './special-presentation.mjs';
import { worldMeshParts } from './all-specials.mjs';
import { bigBubblerDomes, createWorkerBubblerVisual, poseWorkerBubblerVisual, retireWorkerBubblerVisual } from './kit-big-bubbler.mjs';
const kinds = new Set(['marker','strike','screen','wave','decoy']);
const SUB = 0, SPECIAL = 1, SENSOR = 2, COOLER = 3, BUBBLER = 4, WAVE_FRONT = 5, WAIL_TAIL = 6, BOOYAH_BLAST = 7;
// Eight local Turf actors can overlap two Chump volleys apiece (192
// models) plus the 96 source catalogue subs. Leave room for other device
// combinations and still bound the receiver for an exceptional reply.
const limit = 320;
const ids = new WeakMap(), views = new WeakMap(), closed = new WeakSet();
let serial = 0;
const finite = Number.isFinite;
const array = v => v?.isVector3 && finite(v.x) && finite(v.y) && finite(v.z) ? [v.x,v.y,v.z] : null;
const scalar = n => finite(n) ? n : null;
const xyz = a => Array.isArray(a) && a.length === 3 && a.every(finite);
function overflowRank(family, owner, data, counts, n) {
  const tier = family === SPECIAL && data[0] === 'decoy' ? (data[1] ? 2 : 1) :
    family === SUB && !['splashWall','inkMine','beakon'].includes(data[0]) ? 1 : 0;
  const k = tier*n+owner;
  // Within each tier, equally positioned objects compete by owner, not by
  // the order in which one large volley filled the source array.
  return (tier*0x100000000+(++counts[k]))*n+owner;
}
function worstRank(scores) {
  let j = 0;
  for(let i=1;i<limit;i++) if(scores[i]>scores[j])j=i;
  return j;
}

export function snapshotWorkerWorldModels(m, system, localDomes = bigBubblerDomes(), diagnostic) {
  if (!(system._s3AllSpecialObjects?.length || system._s3SubObjects?.length || system._s3SupportSensors?.length ||
    system._s3SupportCoolers?.length || system._s3SupportCoolerThrows?.length || system._s3WailTails?.length || localDomes.length)) return;
  let rows, scores, owners, worst, dropped = 0;
  const take = (o, family, owner, pos, data) => {
    let at = rows?.length ?? 0;
    if (at === limit) {
      // Only rank when actually saturated; preserve normal scene order.
      const n = m.actors.length;
      if (!scores) {
        owners = new Uint32Array(n*3);
        scores = rows.map(([,f,i,,d])=>overflowRank(f,i,d,owners,n));
        worst = worstRank(scores);
      }
      dropped++;
      const rank = overflowRank(family,owner,data,owners,n);
      if (rank >= scores[worst]) return;
      scores[at=worst] = rank;
      worst = worstRank(scores);
    }
    let id = ids.get(o);
    if (id === undefined) ids.set(o, id = ++serial);
    (rows ??= [])[at] = [id,family,owner,pos,data];
  };
  const add = (list, family, wrap) => {
    for (const o of list || []) {
      if (!o || o.dead || o.s3Prediction) continue;
      const owner = m.actors.indexOf(o.owner), pos = array(o.pos);
      if (owner < 0 || !pos) continue;
      const data = wrap(o);
      if (!data) continue;
      const f=family===SPECIAL ? o.kind==='waveFront'?WAVE_FRONT:o.kind==='booyahBlast'?BOOYAH_BLAST:family : family;
      take(o,f,owner,pos,data);
    }
  };
  add(system._s3AllSpecialObjects, SPECIAL, o => {
    if(o.kind==='waveFront') return [scalar(o.currentRadius)??0];
    if(o.kind==='booyahBlast')return ['booyahBlast',o.frameCount||0,scalar(o.maxRadius)];
    if (!kinds.has(o.kind)) return null;
    const waves = o.waves?.slice(0, 8).filter(w => finite(w?.radius) && finite(w?.started)).map(w => [w.radius,w.started]);
    return [o.kind,o.phase === 'flight',scalar(o.age),scalar(o.landedAt),scalar(o.index),array(o.normal),array(o.target),
      scalar(o.width),scalar(o.height),scalar(o.dur),scalar(o.currentRadius),scalar(o.maxWaveFrame),waves];
  });
  add(system._s3SubObjects, SUB, o => {
    const v = array(o.vel);
    return typeof o.subId === 'string' && v ? [o.subId,o.phase === 'deployed' ? 1 : o.phase === 'wallPending' ? 2 : 0,
      scalar(o.age),scalar(o.wallReadyAge),scalar(o.activeAt),scalar(o.yaw),!!o.grounded,scalar(o.hp),
      scalar(o.wallHpInitial ?? o.s3HpMax),scalar(o.popLimit),scalar(o.fuse),v] : null;
  });
  add(system._s3SupportSensors, SENSOR, o => [scalar(o.activeAt),o.mesh?.rotation ? [
    scalar(o.mesh.rotation.x),scalar(o.mesh.rotation.y),scalar(o.mesh.rotation.z)] : null]);
  add(system._s3SupportCoolers, COOLER, o => [null,1,Math.min(4,o.taken?.size??0),scalar(o.seq),scalar(o.sourceLife)]);
  add(system._s3SupportCoolerThrows, COOLER, o => [o.mesh?.rotation ? [
    scalar(o.mesh.rotation.x),scalar(o.mesh.rotation.y),scalar(o.mesh.rotation.z)] : null,.35,0,scalar(o.seq),scalar(o.sourceLife)]);
  add(localDomes,BUBBLER,o => [scalar(o.radius),scalar(o.emitterY),scalar(o.t),scalar(o.damageProgress),scalar(o.presentationBurnProgress)]);
  for(const tail of system._s3WailTails||[]){
    const actor=tail.actor,owner=m.actors.indexOf(actor),state=tail.state;
    if(owner<0||tail.match!==m||actor.remote||tail.owner!==actor.owner)continue;
    for(const pair of state.beamPairs||[]){
      if(state.t>=pair.until)continue;
      for(let i=0;i<Math.min(2,pair.origins.length);i++){
        const origin=pair.origins[i],pos=array(origin),index=pair.index*2+i;
        if(!pos||!Number.isInteger(index)||index<0||index>=6)continue;
        const end=system.workerWailEndpoint?.(actor,state.serial,index), dir=array(pair.direction);
        take(origin,WAIL_TAIL,owner,pos,[array(end),dir]);
      }
    }
  }
  if (dropped && diagnostic) diagnostic.worldModelRowDrops = dropped;
  return rows;
}

function retire(api, system, rec) {
  rec.mesh?.removeFromParent?.();
  if (rec.family === SUB) retireWorkerSubVisual(api,rec,system);
  else if (rec.family === SENSOR || rec.family === COOLER) retireWorkerSupportVisual(rec,api.G);
  else if(rec.family===WAVE_FRONT) {rec.mesh?.material.dispose();rec.mesh=null;}
  else if(rec.family===WAIL_TAIL){retireWailTailSpeaker(rec.mesh);rec.mesh=null;}
  else if(rec.family===BOOYAH_BLAST){rec.mesh?.geometry.dispose();rec.mesh?.material.dispose();rec.mesh=null;}
  else if (rec.family === BUBBLER) { rec.group?.removeFromParent?.();retireWorkerBubblerVisual(rec,api); }
}

export function presentWorkerWorldModels(G, match, rows, THREE) {
  if (closed.has(match) || G.match !== match) return;
  let view = views.get(match);
  if (!view && !rows?.length) return;
  if (!view) views.set(match, view = { records:new Map(), special:[], placed:new Map(), api:{G,THREE},
    scene:G.scene, system:G.projectiles, time:G.time });
  if (view.scene !== G.scene || view.system !== G.projectiles) { clearWorkerWorldModels(G,match); return; }
  const { records,special,api,system } = view;
  const dt = finite(G.time) && finite(view.time) ? Math.min(.2, Math.max(0, G.time-view.time)) : 0;
  view.time = G.time;
  for (const rec of records.values()) rec.seen = false;
  special.length = 0;
  if(view.booyahVfx)view.booyahVfx.length=0;
  const count = Array.isArray(rows) ? Math.min(rows.length,limit) : 0;
  for (let i=0;i<count;i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== 5) continue;
    const [id,family,index,position,s] = row, owner = match.actors[index];
    if (!Number.isSafeInteger(id) || id < 1 || !owner || !xyz(position) || !Array.isArray(s)) continue;
    const key = family===COOLER && Number.isSafeInteger(s[3]) && Number.isSafeInteger(s[4])
      ? `cooler:${index}:${s[4]}:${s[3]}` : id;
    let rec = records.get(key);
    if (rec?.seen || rec && (rec.family !== family || rec.owner !== owner)) continue;
    if (family===SPECIAL && !kinds.has(s[0]) || ![SUB,SPECIAL,SENSOR,COOLER,BUBBLER,WAVE_FRONT,WAIL_TAIL,BOOYAH_BLAST].includes(family)) continue;
    if (!rec) records.set(key,rec={family,owner,team:owner.team,pos:new THREE.Vector3()});
    rec.pos.fromArray(position);rec.seen=true;
    if (family === SPECIAL) {
      rec.normal ??= new THREE.Vector3();rec.target ??= new THREE.Vector3();rec.waves ??= [];
      rec.kind=s[0];rec.phase=s[1]?'flight':'active';rec.age=s[2]??0;rec.landedAt=s[3]??0;rec.index=s[4]??0;
      rec.normal.fromArray(xyz(s[5])?s[5]:[0,0,1]);rec.target.fromArray(xyz(s[6])?s[6]:position);
      rec.width=s[7];rec.height=s[8];rec.dur=s[9];rec.currentRadius=s[10];rec.maxWaveFrame=s[11];
      const waves=Array.isArray(s[12])?s[12]:[];
      for(let i=0;i<Math.min(8,waves.length);i++){
        const w=rec.waves[i]??(rec.waves[i]={});w.radius=waves[i][0];w.started=waves[i][1];
      }
      rec.waves.length=Math.min(8,waves.length);
      special.push(rec);
    } else if (family === SUB) {
      const next=s[1]===1?'deployed':s[1]===2?'wallPending':'flight';
      if(rec.phase && (rec.phase==='flight') !== (next==='flight')) retireWorkerSubVisual(api,rec,system);
      rec.subId=s[0];rec.phase=next;rec.age=s[2]??0;rec.wallReadyAge=s[3]??undefined;rec.activeAt=s[4]??Infinity;
      rec.yaw=s[5]??0;rec.grounded=!!s[6];rec.hp=s[7]??0;rec.s3HpMax=s[8]??0;rec.popLimit=s[9]??0;rec.fuse=s[10]??0;
      rec.vel ??= new THREE.Vector3();if(xyz(s[11]))rec.vel.fromArray(s[11]);else rec.vel.set(0,0,0);
      rec.mesh ||= createWorkerSubVisual(api,rec,system);
      poseWorkerSubVisual(api,rec,dt);
    } else if (family === SENSOR) {
      rec.activeAt=finite(s[0])?s[0]:null;rec.mesh ||= createWorkerSensorVisual(owner,rec.pos,THREE,G);
      if (rec.mesh && xyz(s[1])) rec.mesh.rotation.set(...s[1]);
      poseWorkerSensorVisual(rec,0);
    } else if(family===WAIL_TAIL){
      if(!rec.mesh){
        rec.mesh=buildWailTailSpeaker(THREE,owner.color??G.teamColors?.[owner.team])?.root;
        if(rec.mesh){rec.mesh.name='killer-wail-surviving-speaker';G.scene.add(rec.mesh);}
        rec.forward??=new THREE.Vector3(0,0,1);rec.aim??=new THREE.Vector3();
      }
      if(rec.mesh){
        rec.mesh.position.copy(rec.pos);
        if(xyz(s[0]))rec.aim.fromArray(s[0]).sub(rec.pos);
        else if(xyz(s[1]))rec.aim.fromArray(s[1]);
        else rec.aim.set(0,0,1);
        if(rec.aim.lengthSq()>1e-8)rec.mesh.quaternion.setFromUnitVectors(rec.forward,rec.aim.normalize());
      }
    } else if(family===BOOYAH_BLAST){
      rec.kind='booyahBlast';rec.frameCount=finite(s[1])?Math.min(120,Math.max(0,s[1])):0;
      rec.maxRadius=finite(s[2])&&s[2]>0?s[2]:12.6;
      if(!rec.mesh){
        const p=worldMeshParts(THREE,'booyahBlast',owner.color??G.teamColors?.[owner.team]);
        rec.mesh=new THREE.Mesh(p.geometry,p.material);rec.mesh.userData.s3SpecialObject='booyahBlast';G.scene.add(rec.mesh);
      }
      rec.mesh.position.copy(rec.pos);
      (view.booyahVfx??=[]).push(rec);
    } else if(family===WAVE_FRONT) {
      const radius=finite(s[0])?Math.max(0,s[0]):0;
      if(!rec.mesh && G.scene?.add) {
        const p=worldMeshParts(THREE,'waveFront',owner.color ?? G.teamColors?.[owner.team],view.waveGeometry);
        view.waveGeometry=p.geometry;
        rec.mesh=new THREE.Mesh(p.geometry,p.material);rec.mesh.rotation.x=-Math.PI/2;
        rec.mesh.userData.s3SpecialObject='waveFront';G.scene.add(rec.mesh);
      }
      if(rec.mesh) {
        rec.mesh.visible=radius>0;rec.mesh.position.copy(rec.pos);rec.mesh.position.y+=.06;rec.mesh.scale.set(radius,radius,1);
      }
    } else if (family === BUBBLER) {
      rec.color=owner.color ?? G.teamColors?.[owner.team];
      rec.radius=s[0]??0;rec.emitterY=s[1]??0;rec.t=s[2]??0;
      rec.damageProgress=s[3]??0;rec.presentationBurnProgress=s[4]??0;
      if(!rec.group)createWorkerBubblerVisual(rec,api);
      rec.group?.position.copy(rec.pos);poseWorkerBubblerVisual(rec);
    } else {
      rec.mesh ||= createWorkerCoolerVisual(owner,rec.pos,THREE,G);
      if (rec.mesh) {
        rec.mesh.position.copy(rec.pos);
        rec.mesh.scale.setScalar(s[1]===.35?.35:1);
        if (xyz(s[0]))rec.mesh.rotation.set(...s[0]);else rec.mesh.rotation.set(0,0,0);
        const drinks=rec.mesh.userData.drinks??[];
        for(let j=0;j<drinks.length;j++)drinks[j].visible=j>=(s[2]??0);
      }
    }
  }
  for (const [id, rec] of records) if (!rec.seen) { retire(api,system,rec);records.delete(id); }
  system.presentWorkerPlacedSpecialModels?.(special,dt,view.placed);
}

export function clearWorkerWorldModels(G, match) {
  closed.add(match);
  const view=views.get(match);
  if (!view) return;
  views.delete(match);
  const system=view.system;
  for (const rec of view.records.values()) retire(view.api,system,rec);
  system.presentWorkerPlacedSpecialModels?.([],0,view.placed);
  view.waveGeometry?.dispose();
}

// Observe the visual object's native 60 Hz frame counter without enabling
// the page's gameplay registry or spawn/damage routines.
export function readWorkerBooyahVfx(G){
  const view=views.get(G.match);
  return view?.scene===G.scene&&view?.system===G.projectiles?view?.booyahVfx:undefined;
}
