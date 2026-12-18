// Bounds mirror all-specials' local world-device producers, including their
// q3 lifetime / q2 radius wire rounding. These are protocol admission limits;
// they do not change the local source clocks, geometry or ownership checks.
const WORLD_KINDS=Object.freeze({
  splattercolorScreen:['screen'],waveBreaker:['wave','waveFront'],
  superChump:['decoy'],tripleInkstrike:['marker','strike'],booyahBomb:['booyahBlast'],
});
// Source timing shared by local creation, wire validation and the
// receiver contact probe. A volley retains twelve separately timed slots.
export const CHUMP_DECOY_COUNT=12, CHUMP_FLIGHT_FRAMES=108, CHUMP_FUSE_FRAMES=210;
export function chumpLaunchDelay(index) { return index/(CHUMP_DECOY_COUNT-1)*(48/60); }
export function chumpDuration(index) { return chumpLaunchDelay(index)+(CHUMP_FLIGHT_FRAMES+CHUMP_FUSE_FRAMES)/60; }
const isChumpIndex=index=>Number.isSafeInteger(index)&&index>=0&&index<CHUMP_DECOY_COUNT;
export function chumpWorldIndex(index,object){
  // Object 1 is the legacy implicitly zero-indexed slot. All later
  // staggered slots must name their index so the lifetime is unambiguous.
  if(index===undefined&&object===1)return 0;
  return isChumpIndex(index)?index:null;
}
export function matchesChumpSourceDuration(index,duration){
  return isChumpIndex(index)&&Number.isFinite(duration)&&Math.abs(duration-chumpDuration(index))<=.001;
}
const LIMITS=Object.freeze({
  screen:{duration:680/60,radius:15,hp:0},
  wave:{duration:390/60,radius:27,hp:480},waveFront:{duration:216/60,radius:27,hp:0},
  decoy:{duration:chumpDuration(0),radius:7.2,hp:60},
  marker:{duration:133/60,radius:7.7,hp:0},strike:{duration:51/60,radius:7.7,hp:0},
  booyahBlast:{duration:120/60,radius:12.6,hp:0},
});
const finite=Number.isFinite;
function optionalRange(event,key,min,max){const value=event[key];return value===undefined||typeof value==='number'&&finite(value)&&value>=min&&value<=max;}
export function validSpecialWorldPayload(event){
  if(!Number.isSafeInteger(event?.object)||event.object<=0||event.action==='objectHit')return true;
  const kinds=WORLD_KINDS[event.id];
  if(!kinds)return event.kind===undefined;
  const kind=event.kind===undefined?kinds[0]:event.kind;
  if(!kinds.includes(kind))return false;
  const limits=LIMITS[kind];
  const index=kind==='decoy'?chumpWorldIndex(event.index,event.object):0;
  if(index===null)return false;
  const duration=kind==='decoy'?chumpDuration(index):limits.duration;
  if(!optionalRange(event,'duration',0,duration+.0005)||
     !optionalRange(event,'radius',0,limits.radius+.005)||!optionalRange(event,'hp',0,limits.hp)||
     !optionalRange(event,'specialPowerAP',0,57)||!optionalRange(event,'waveFrame',0,216/60))return false;
  if(kind==='screen'&&((event.width!==undefined&&event.width!==15)||(event.height!==undefined&&event.height!==9)))return false;
  if(kind==='screen'&&event.target!==undefined){
    const p=event.pos,t=event.target;
    if(!Array.isArray(p)||!Array.isArray(t)||p.length!==3||t.length!==3)return false;
    const dx=t[0]-p[0],dz=t[2]-p[2],span=Math.hypot(dx,dz);
    // A sheet has an oriented horizontal plane. Coincident/vertical targets
    // do not define one; normalizing zero used to turn every point into a hit.
    if(!Number.isFinite(span)||span<=1e-8)return false;
  }
  if(!optionalRange(event,'vx',-500,500)||!optionalRange(event,'vy',-500,500)||!optionalRange(event,'vz',-500,500)||
     !optionalRange(event,'gravity',0,1000)||!optionalRange(event,'airResist',0,1-Number.EPSILON))return false;
  return true;
}
// A bounded replay working set, separate from source-authored device counts.
// One actor can retain several complete 12-decoy volleys before this guard.
export const REMOTE_WORLD_OBJECTS_PER_ACTOR=64;
export const REMOTE_WORLD_OBJECTS_TOTAL=512;
export function admitsRemoteWorldBirth(objects,actor,event){
  if(!['deploy','device','screen','balloon','marker'].includes(event.action)||!Number.isSafeInteger(event.object)||event.object<=0)return true;
  let owned=0,total=0;
  for(const o of objects){
    if(o.dead)continue;
    if(o.owner===actor&&o.activation===event.activation&&o.serial===event.object&&o.id===event.id)return true;
    if(o.remote||o.owner?.remote){total++;if(o.owner===actor)owned++;}
  }
  return owned<REMOTE_WORLD_OBJECTS_PER_ACTOR&&total<REMOTE_WORLD_OBJECTS_TOTAL;
}
