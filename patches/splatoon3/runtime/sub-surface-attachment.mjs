// Keep placed subs in the contacted native OBB's local frame. This copies the
// stage's existing transform; it does not infer platform velocity or motion.
const FRAME_KEYS=Object.freeze(['normal','tangent','bitangent']);
const HEADING_SCRATCH=new WeakMap();
const finite=v=>{const vector=v?.isVector3;if(!vector)return vector;const x=v.x,y=v.y,z=v.z;return Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(z);};
const valid=b=>finite(b?.center)&&Array.isArray(b.axes)&&b.axes.length===3&&b.axes.every(finite);
const local=(v,b,direction=false)=>{const p=v.clone();if(!direction)p.sub(b.center);return b.axes.map(a=>p.dot(a));};
function world(out,values,b,direction=false){out.set(0,0,0);if(!direction)out.copy(b.center);for(let i=0;i<3;i++)out.addScaledVector(b.axes[i],values[i]);return out;}
// The grate strips share the deck transform but have separate physics IDs.
function currentTowerGrate(G,tower,id){
  const grate=G.level?.blocks?.[id];
  return grate?.grate===true && tower.towerGrateBlocks?.includes(grate);
}
function beakonGrateContact(G,tower,pos,footRadius,expected){
  if(!Number.isFinite(footRadius)||footRadius<0||typeof G.physics?.groundProbe!=='function')return false;
  const ground=G.physics.groundProbe(pos.x,pos.y,pos.z,.035,.035,footRadius,{normal:pos.clone()},false);
  return ground?.hit && Math.abs(ground.y-pos.y)<=.02
    && (expected==null||ground.block===expected) && currentTowerGrate(G,tower,ground.block);
}
export function captureSubAttachment(G,object,blockId,{towerOnly=false,normal=null,tangent=null,bitangent=null,beakonFootRadius}={}){
  let b=G.level?.blocks?.[blockId];
  if(!valid(b)||!finite(object?.pos))return null;
  if(towerOnly){
    const tower=G.match?.mode==='tower'&&G.match.rankedWorld,core=tower?.towerBlock;
    if(!core)return null;
    if(b!==core){
      if(object.subId!=='beakon'||!valid(core)||G.level.blocks[core.id]!==core||!currentTowerGrate(G,tower,blockId)
        ||!beakonGrateContact(G,tower,object.pos,beakonFootRadius,blockId))return null;
      b=core;blockId=core.id;
    }
  }
  const a={block:b,blockId,position:local(object.pos,b)};
  if(finite(normal))a.normal=local(normal,b,true);
  if(finite(tangent))a.tangent=local(tangent,b,true);
  if(finite(bitangent))a.bitangent=local(bitangent,b,true);
  if(Number.isFinite(object.yaw))a.heading=local(object.pos.clone().set(Math.sin(object.yaw),0,Math.cos(object.yaw)),b,true);
  return a;
}
export function syncSubAttachment(G,object,a,frame=null){
  const b=a?.block;
  if(!valid(b)||G.level?.blocks?.[a.blockId]!==b)return false;
  world(object.pos,a.position,b);
  if(a.heading){
    let scratch=HEADING_SCRATCH.get(a);
    // Each attachment owns its vector. Recursive custom vector callbacks use
    // a temporary clone rather than overwriting an in-progress direction.
    if(!scratch||scratch.ctor!==object.pos.constructor){scratch={vector:object.pos.clone(),ctor:object.pos.constructor,busy:false};HEADING_SCRATCH.set(a,scratch);}
    const h=scratch.busy?object.pos.clone():scratch.vector,owned=!scratch.busy;
    if(owned)scratch.busy=true;
    try{world(h,a.heading,b,true);object.yaw=Math.atan2(h.x,h.z);}finally{if(owned)scratch.busy=false;}
  }
  if(frame)for(const key of FRAME_KEYS)if(a[key]&&finite(frame[key]))world(frame[key],a[key],b,true).normalize();
  return true;
}
export function towerAttachmentFields(G,a){
  return a?.block&&a.block===G.match?.rankedWorld?.towerBlock?{support:1,supportX:a.position[0],supportY:a.position[1],supportZ:a.position[2],
    ...(a.heading?{supportYaw:Math.atan2(a.heading[0],a.heading[2])}:{})}:{};
}
export function replayTowerAttachment(G,object,event,beakonFootRadius){
  const tower=G.match?.mode==='tower'&&G.match.rankedWorld,b=tower?.towerBlock;
  const p=[event.supportX,event.supportY,event.supportZ];
  if(event.support!==1||!valid(b)||!finite(b.half)||!p.every(Number.isFinite))return null;
  if(p.some((v,i)=>Math.abs(v)>[b.half.x,b.half.y,b.half.z][i]+.3)){
    // Keep other units' existing limits. A regular Beakon replay may extend
    // beyond the core only where this same live platform actually supports it.
    if(object.subId!=='beakon'||object.ghost!==true||G.level?.blocks?.[b.id]!==b||
      Math.abs(p[0])>tower._towerHalfWidth+.3||Math.abs(p[2])>tower._towerHalfLength+.3||
      Math.abs(p[1]-b.half.y)>.02||
      !beakonGrateContact(G,tower,world(object.pos.clone(),p,b),beakonFootRadius))return null;
  }
  const a={block:b,blockId:b.id,position:p};
  if(Number.isFinite(event.supportYaw))a.heading=[Math.sin(event.supportYaw),0,Math.cos(event.supportYaw)];
  syncSubAttachment(G,object,a);return a;
}
