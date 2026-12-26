// Read-only scene copies of the Worker charger ribbons and storm clouds.
// The actual projectiles/clouds arrays and update/paint/audio owners stay in
// the Worker; renderer code never calls a launch, raycast or update method.
import { snapshotWorkerDetachedSplashes } from './torpedo-splashes.mjs';
import { retireWorkerDetachedSplashes } from './match-detached-splashes.mjs';
const flights = new WeakMap(), activeOwners = new WeakMap();
const MAX_BEAMS = 64, MAX_CLOUDS = 32;
const finite = Number.isFinite;

export function snapshotFlyingEffects(system,idOf) {
  let beams, clouds;
  for (const b of system.beams || []) {
    if (beams?.length >= MAX_BEAMS) break;
    const m=b.mesh,u=m?.material?.uniforms;
    if (!(b.life>0) || !u?.uColor?.value?.isColor || !m.visible) continue;
    (beams??=[]).push([idOf(b),...m.position.toArray(),...m.quaternion.toArray(),m.scale.z,
      b.t,b.life,b.th,u.uCharge.value,u.uSeed.value,u.uColor.value.r,u.uColor.value.g,u.uColor.value.b]);
  }
  for (const c of system.clouds || []) {
    if (clouds?.length >= MAX_CLOUDS) break;
    const g=c.group;
    if (!g || c._released) continue;
    (clouds??=[]).push([idOf(c),c.team,...g.position.toArray(),g.scale.x,c.t,g.children[0]?.position?.y??0]);
  }
  const detached=snapshotWorkerDetachedSplashes(system,idOf);
  return detached ? { beams,clouds,detached } : beams || clouds ? { beams,clouds } : undefined;
}

function retireBeam(system,mesh) {
  mesh.visible=false;
  delete mesh._workerAge;
  delete mesh._workerLife;
  delete mesh._workerThickness;
  delete mesh._workerSeen;
  system.beamPool.push(mesh);
}
function drawBeams(system,state) {
  const lag=Math.max(0,system._viewLag||0)/60;
  for (const mesh of state.beams.values()) {
    const t=mesh._workerAge-lag;
    mesh.visible=t>=0&&t<mesh._workerLife;
    if (!mesh.visible) continue;
    const u=mesh.material.uniforms;
    u.uT.value=t;
    u.uWidth.value=mesh._workerThickness*2.3*(1-.45*Math.min(1,t/mesh._workerLife));
  }
  for (const c of state.clouds.values()) c.group.visible=c.age>=lag;
}
export function drawWorkerFlyingEffects(system,owner) {
  if (!owner || activeOwners.get(system)!==owner) return;
  system.syncWorkerSpecialRounds?.(owner);
  const state=flights.get(system);
  if (state?.owner===owner) drawBeams(system,state);
}
export function restoreFlyingEffects(system,owner,data) {
  if (!owner) return;
  const previous=activeOwners.get(system);
  if (previous!==owner) {
    if (previous) retireWorkerFlyingEffects(system,previous);
    activeOwners.set(system,owner);
  }
  let state=flights.get(system);
  if (!state && !data?.beams && !data?.clouds) return;
  if (!state) flights.set(system,state={owner,beams:new Map(),clouds:new Map()});
  for (const mesh of state.beams.values()) mesh._workerSeen=false;
  for (const c of state.clouds.values()) c.seen=false;
  for (const r of data?.beams || []) {
    if (r.length!==17 || !Number.isSafeInteger(r[0]) || !r.every(finite) || !(r[8]>0) || !(r[10]>0) || typeof system._beamMesh!=='function') continue;
    let mesh=state.beams.get(r[0]);
    if(!mesh) state.beams.set(r[0],mesh=system._beamMesh());
    const u=mesh.material.uniforms;
    mesh.position.fromArray(r,1);mesh.quaternion.fromArray(r,4);
    mesh.scale.set(r[11],r[11],r[8]);
    mesh._workerAge=r[9];mesh._workerLife=r[10];mesh._workerThickness=r[11];
    u.uLife.value=r[10];u.uLen.value=r[8];u.uCharge.value=r[12];u.uSeed.value=r[13];
    u.uColor.value.setRGB(r[14],r[15],r[16]);mesh.material.color.copy(u.uColor.value).multiplyScalar(2.2);
    mesh._workerSeen=true;
  }
  for (const [id,mesh] of state.beams) if (!mesh._workerSeen) { retireBeam(system,mesh);state.beams.delete(id); }
  for (const r of data?.clouds || []) {
    if (r.length!==8 || !Number.isSafeInteger(r[0]) || ![0,1].includes(r[1]) || !r.every(finite) || !system._s3StormCloudVisualFactory || !(r[5]>0)) continue;
    let c=state.clouds.get(r[0]);
    if (!c) {
      // Same instanced cloud asset used by native Storm; no native spawn or
      // storm loop audio is started in the presentation realm.
      const group=system._s3StormCloudVisualFactory({team:r[1]});
      if (!group) continue;
      state.clouds.set(r[0],c={group});
      system.scene.add(group);
    }
    c.group.position.fromArray(r,2);c.group.scale.setScalar(r[5]);
    if (c.group.children[0]) c.group.children[0].position.y=r[7];
    c.age=r[6];c.seen=true;
  }
  for (const [id,c] of state.clouds) if (!c.seen) { system._releaseCloud(c);state.clouds.delete(id); }
  if (!state.beams.size && !state.clouds.size) flights.delete(system);
  else drawBeams(system,state);
}

export function retireWorkerFlyingEffects(system,owner) {
  retireWorkerDetachedSplashes(owner);
  system?.retireWorkerSpecialRounds?.(owner);
  if (activeOwners.get(system)===owner) activeOwners.delete(system);
  const state=flights.get(system);
  if (!state || state.owner!==owner) return;
  for (const mesh of state.beams.values()) retireBeam(system,mesh);
  for (const c of state.clouds.values()) system._releaseCloud(c);
  flights.delete(system);
}
