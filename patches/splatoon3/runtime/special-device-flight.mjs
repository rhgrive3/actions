import { gearCurve } from './gear.mjs';
import { fidelityThrowVelocity } from './sub-special-fidelity.mjs';

// PvP 11.3.0, Leanny/splat3 7280ff9cde8bb1c5dcef46c700c326471584d2e6.
// ShockSonar explicitly supplies gravity/air resistance. Chimney and
// TripleTornado omit those inherited defaults and use the bomb-family
// gravity and 60 Hz air resistance (matching Splatoon 3 ~6.0L / ~3.6L reach).
const BOMB_FAMILY_AIR_RESIST=.05866;
export function specialDeviceFlight(api,actor,id,ap=0){
  const sonar=id==='waveBreaker',triple=id==='tripleInkstrike';
  const speed=sonar?.3:triple?gearCurve(ap,2,2.3,2.6):gearCurve(ap,1.3,1.5,1.7);
  const launch={spawnSpeedY:(sonar?.07:triple?.276:.24)*60,
    spawnSpeedYWorldMin:(sonar?-.5:-.4)*60,
    inheritX:sonar?0:1.6,inheritYPlus:sonar?0:4,inheritYMax:sonar?0:.16*60};
  return {vel:fidelityThrowVelocity(actor,'bomb',new api.THREE.Vector3(),speed*60,launch),
    gravity:sonar?.009*3600:api.SUB.bomb.gravity,airResist:sonar?.001:BOMB_FAMILY_AIR_RESIST};
}

export function specialDeviceLaunchOrigin(actor,out){
  return out.copy(actor.pos).add({x:0,y:1.1,z:0});
}

// Shared by the live owner and its guide. A Wave Breaker slides down walls
// until it finds floor support. Screen likewise needs floor support; a strike marker attaches at first contact.
// Returning false means that this contact is not a deployment endpoint.
export function settleSpecialDeviceContact(object,contact){
  if(!contact?.hit)return false;
  if((object.kind==='wave'||object.id==='waveBreaker'||object.kind==='screen'||object.id==='splattercolorScreen')&&contact.normal.y<=.5){
    const vn=object.vel.dot(contact.normal);
    if(vn<0)object.vel.addScaledVector(contact.normal,-vn);
    object.pos.addScaledVector(contact.normal,.08);
    return false;
  }
  object.pos.addScaledVector(contact.normal,.08);
  return true;
}

// Integrate the native Screen's 5s acceleration only over the running
// window. The live owner and lawful-contact replay must sweep the same slab.
const screenRunningIntegral=u=>u<=0?0:u<5?u*u/10:u-2.5;
export function screenRunningDelta(deviceAge,dt){
  const runningStart=1,runningEnd=1+560/60;
  const first=Math.max(deviceAge-dt,runningStart),last=Math.min(deviceAge,runningEnd);
  return last>first?screenRunningIntegral(last-runningStart)-screenRunningIntegral(first-runningStart):0;
}

// Called at the world-device fixed 60 Hz boundary. Sweep solid terrain,
// including grates for guide devices; opponents and their barriers are not
// terrain and cannot stick a Triple Inkstrike marker.
export function stepSpecialDeviceFlight(api,object,dt,hit,previous=null){
  if(!(dt>0)||!Number.isFinite(dt))return null;
  const from=previous||(object._flightFrom ||= object.pos.clone()).copy(object.pos);
  object.vel.y-=object.gravity*dt;
  if(object.airResist>0)object.vel.multiplyScalar(Math.pow(1-object.airResist,dt*60));
  const to=(object._flightTo ||= from.clone()).copy(from).addScaledVector(object.vel,dt);
  hit.hit=false;
  let contact=api.G.physics?.segment?.(from,to,hit,false);
  if(!contact?.hit){
    const floor=api.G.level?.groundHeight?.(to.x,to.z,Math.max(from.y,to.y)+.001);
    if(Number.isFinite(floor)&&from.y>=floor&&to.y<=floor){
      const t=(from.y-floor)/Math.max(1e-10,from.y-to.y);
      hit.hit=true;hit.point.copy(from).lerp(to,t);hit.normal.set(0,1,0);contact=hit;
    }
  }
  if(contact?.hit){object.pos.copy(contact.point);return contact;}
  object.pos.copy(to);return null;
}

export function deviceBelowWorld(api,object){
  return object.pos.y<api.PLAYER.fallDeathY
    &&api.G.level?.groundHeight?.(object.pos.x,object.pos.z,object.pos.y+.6)===-Infinity;
}
