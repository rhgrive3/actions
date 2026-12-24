import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptLockerEditorialPose } from '../locker-editorial-pose-adapter.mjs';

const built = rel => adaptBuildSource(rel, readFileSync(new URL('../../../inkwave-public/'+rel, import.meta.url), 'utf8'));
test('stock weapon, lobby and photo dances stay separate from locker display on every transition', () => {
  const showcase = built('src/game/showcase.js');
  const method = showcase.match(/_pedestalIdleDance\(\) \{ return ([^;]+); \}/)?.[1];
  const choose = new Function('return '+method);
  for (const mode of ['main','loadout','hub','lobby','results']) assert.equal(choose.call({mode}), 'lobby_pose');
  assert.equal(choose.call({mode:'locker'}),'locker_display');
  const up = showcase.slice(showcase.indexOf('_updateLoadout(dt) {'), showcase.indexOf('  // a ring of glints'));
  assert.equal(up.match(/this\._pedestalIdleDance\(\)/g)?.length,4,'initial landing, weapon hop, style swap, end of flourish');
  assert.match(showcase, /setLod\?\.\(lockerPreview \? 'hero' : null\);\n[^}]+setDance\(this\._pedestalIdleDance\(\)\)/);
  assert(showcase.includes("c.dance === 'locker_display' || !this.look"),'settled locker pose does not leak into the weapon screen during a look change');
  for (const rel of ['src/main.js','src/game/actor.js','src/ui/menus.js','styles/mobile.css']) assert.equal(adaptLockerEditorialPose(rel,'unchanged'),'unchanged');
});

test('unambiguous grounded locker pose, actual two-handed support and separate pistol anchors', () => {
  const actor=built('src/game/character.js');
  const pose=actor.match(/  _dLockerDisplay\(D, t\) \{\n([\s\S]*?)\n  \}/)?.[1];
  const names=[...new Set(pose.match(/\b[A-Z][A-Z_]+\b/g).filter(x=>!['ANKLE_H','IK'].includes(x)))];
  const offsets=Object.fromEntries(names.map((name,i)=>[name,i*3]));
  const ankle=.088;
  const set=(a,i,x,y,z)=>{a[i]=x;a[i+1]=y;a[i+2]=z;};
  const anchor=(a,h)=>{set(a,offsets.ANC,...h.p);set(a,offsets.ANCR,...h.r);};
  const f=new Function('D','t','ANKLE_H','setE','setAnc',...names,pose);
  const carry={p:[-.15,.8,.16],r:[.4,.1,-.2]},poleL=[.8,-.5,-.25],poleR=[-.8,-.5,-.25];
  for(const [dual,twoCarry,lobbyTwo,ik,hand] of [[false,0,0,0,1],[false,1,0,1,0],[false,0,1,1,0],[true,0,0,1,0]]){
   for(const t of [0,1.5,3.3,8.1]){
    const a=new Float64Array(names.length*3); f.call({dual,hold:{carry,poleL,poleR,lobbyTwo,twoCarry}},a,t,ankle,set,anchor,...Object.values(offsets));
    assert(a.every(Number.isFinite));
    assert.equal(a[offsets.FOOTL+1],ankle);assert.equal(a[offsets.FOOTR+1],ankle);
    assert.equal(a[offsets.FOOTLR],0);assert.equal(a[offsets.FOOTRR],0);
    assert.equal(a[offsets.IKL],ik);assert.equal(a[offsets.LTW],hand);
    assert.equal(a[offsets.ANC+1],carry.p[1]);if(dual) assert(a[offsets.ANL]>0,'second pistol has its own grip');
   }
  }
  const motion=built('src/game/motion/source-controller.js');
  assert.match(motion,/c\._lockerPreview===true&&c\.dance==='locker_display'\)\|\|c\.inWorld/);
});
