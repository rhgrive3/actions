// Standing poses on the menu stages (locker, loadout, lobby, player card).
//
// The optional source controller drives both legs and the pelvis of every
// grounded character from the in-match weapon wait: a one-second battle bounce
// with the rear heel off the floor. On a menu stage that overrode the authored
// two-footed stance and left one shoe hanging in the air while the torso
// bobbed above it. The menu stances are complete poses of their own (feet,
// hips, arms and gaze), so the source controller steps aside for them and the
// last drawn pose is carried into the stance instead of being cut.
//
// Presentation only: gameplay, weapon timing and network state never see it.
export const SHOWCASE_STANCES = Object.freeze(['menu_idle', 'lobby_pose', 'locker_idle']);
// INKWAVE calibration, not a measured Nintendo value.
export const SHOWCASE_STANCE_BLEND = 0.26;

export function adaptShowcaseStance(rel, source, replaceOnce) {
  if (rel !== 'src/game/motion/source-controller.js') return source;
  let code = source;
  code = replaceOnce(code,
    "  const family=c.weaponSourceBody||SOURCE_WEAPONS[c.weaponKind]||'Nrml';",
    `  if(this.menuStance?.(c,s)){this.active=false;this.squidRig?.resetDeformation();motionDebugScalar(this,'fallback','authored menu stance');return;}
  this.stanceOn=false;
  const family=c.weaponSourceBody||SOURCE_WEAPONS[c.weaponKind]||'Nrml';`,
    'menu stances keep their authored legs');
  code = replaceOnce(code, ' applyAccessories(dt){if(this.active&&this.pose){',
    ' menuStance(c,s){return showcaseStance(this,c,s);}\n applyAccessories(dt){if(this.stanceOn)carryIntoStance(this,dt);if(this.active&&this.pose){',
    'last drawn pose carries into the menu stance');
  code = replaceOnce(code, 'export class SourceMotionController',
    `const SHOWCASE_STANCES=new Set(${JSON.stringify(SHOWCASE_STANCES)});
const SHOWCASE_STANCE_BLEND=${SHOWCASE_STANCE_BLEND};
function showcaseStance(m,c,s){
 if(!(SHOWCASE_STANCES.has(c.dance)||c._lockerPreview===true&&c.dance==='locker_display')||c.inWorld||(s.form||'kid')!=='kid'||(s.grounded??true)===false||m.formTime<m.formDuration)return false;
 if(!m.stanceOn){
  m.stanceOn=true;m.stanceAge=SHOWCASE_STANCE_BLEND;
  // Only a pose the source controller really drew needs carrying over.
  if(m.activationPose&&m.activationTime>0){
   m.stanceFrom||=c.boneList.map(()=>({p:new THREE.Vector3(),q:new THREE.Quaternion(),s:new THREE.Vector3()}));
   for(let i=0;i<c.boneList.length;i++){const b=c.boneList[i],o=m.stanceFrom[i];if(!o)continue;o.p.copy(b.position);o.q.copy(b.quaternion);o.s.copy(b.scale);}
   m.stanceAge=0;
  }
  // Leaving the stance (dive, jump, weapon hop) fades the source pose back in.
  m.activationPose=null;m.activationTime=0;
 }
 return true;
}
function carryIntoStance(m,dt){
 if(!m.stanceFrom||m.stanceAge>=SHOWCASE_STANCE_BLEND)return;
 m.stanceAge+=dt;
 const keep=1-smooth5(clamp(m.stanceAge/SHOWCASE_STANCE_BLEND,0,1)),list=m.character.boneList;
 if(keep<=0)return;
 for(let i=0;i<list.length;i++){const b=list[i],o=m.stanceFrom[i];if(!o)continue;b.position.lerp(o.p,keep);b.quaternion.slerp(o.q,keep);b.scale.lerp(o.s,keep);}
}
export class SourceMotionController`,
    'menu stance helpers');
  return code;
}
