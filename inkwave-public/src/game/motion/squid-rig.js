// Bind the existing INKWAVE squid mesh to the actual 23-bone source deformation.
// The mesh/weights are a host retarget, not claimed to be Nintendo's original vertex weights.
import * as THREE from 'three';
import {clamp} from './source-bank.js';
const cache = new WeakMap();
const ARM_FOR_VERTEX=['B','B','A','A','L','C','R','D','D','C'];
// Host +X is source -X. Octopus meshes don't carry the squid's encoded limb IDs;
// project their welded-equivalent positions onto the existing six source chains.
const OCTOPUS_CHAINS = [
 ['Sqd_arm1_R','Sqd_arm2_R','Sqd_arm3_R'], ['Sqd_legD1','Sqd_legD2'],
 ['Sqd_legC1','Sqd_legC2'], ['Sqd_legB1','Sqd_legB2'],
 ['Sqd_legA1','Sqd_legA2'], ['Sqd_arm1_L','Sqd_arm2_L','Sqd_arm3_L'],
];
// Both the optional archive and the procedural octopus use +Y mantle / +Z eyes.
// The join and mantle stay on the same bones as the squid. Across a UV seam,
// identical positions get identical weights, including on the ghost mesh.
function octopusLimbWeights(pos,i,bounds,id,indices,weights) {
 const y=pos.getY(i),x=pos.getX(i);
 const join=bounds.min.y+(bounds.max.y-bounds.min.y)*.32;
 if(y>=join)return false;
 const depth=clamp((join-y)/(join-bounds.min.y),0,1);
 const halfWidth=Math.max(Math.abs(bounds.min.x),Math.abs(bounds.max.x),1e-8);
 const lane=clamp((x/halfWidth+1)*2.5,0,5);
 // Adjacent chains blend between their centers. At the outermost right/left
 // center across is exactly 0/1, so only that arm has nonzero limb weight.
 const a=Math.min(4,Math.floor(lane)),across=lane-a;
 const at=i*4;
 if(depth<=.2){
  const reach=depth*5;
  indices[at]=id('Sqd_head0');weights[at]=1-reach;
  indices[at+1]=id(OCTOPUS_CHAINS[a][0]);weights[at+1]=reach*(1-across);
  indices[at+2]=id(OCTOPUS_CHAINS[a+1][0]);weights[at+2]=reach*across;
 }else for(let side=0;side<2;side++){
  const chain=OCTOPUS_CHAINS[a+side],u=(depth-.2)/.8*(chain.length-1);
  const k=Math.min(chain.length-2,Math.floor(u)),f=u-k,w=side?across:1-across;
  indices[at+side*2]=id(chain[k]);weights[at+side*2]=w*(1-f);
  indices[at+side*2+1]=id(chain[k+1]);weights[at+side*2+1]=w*f;
 }
 return true;
}
export class SourceSquidRig {
 constructor(character,bank){
  this.character=character;this.bank=bank;this.index=bank.index;this.disposed=false;
  const sq=character.squid,base=sq.body.geometry;
  this.octopus=sq.kind==='octopus-archive'||sq.kind==='octopus-original';
  base.computeBoundingBox();
  const size=base.boundingBox.max.y/bank.rest.wp[bank.index.Sqd_head2].z;
  // Source +Z mantle -> host +Y mantle, source +Y belly -> host +Z belly; keep a proper rotation (det +1).
  const rotation=new THREE.Matrix4().set(-1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,0,1);
  this.map=new THREE.Matrix4().makeScale(size,size,size).multiply(rotation);
  this.map.elements[14]=-bank.rest.wp[bank.index.Sqd_joint_root].y*size;
  this.bones=bank.bones.map((b,i)=>{const bone=new THREE.Bone();bone.name='source:'+b.name;bone.matrixAutoUpdate=false;bone.matrix.multiplyMatrices(this.map,bank.rest.world[i]);return bone;});
  this.root=new THREE.Group();this.root.name='source-squid-rig';sq.pivot.add(this.root);this.root.add(...this.bones);
  this.root.updateWorldMatrix(true,true);
  const inverse=this.bones.map(b=>b.matrix.clone().invert());this.skeleton=new THREE.Skeleton(this.bones,inverse);
  // Stock raw geometries are shared, not owned by this rig. Track the
  // latest binding so removing source motion does not roll back the LOD.
  this.rawLodGeometry={};
  this.ownedMeshes=[];this.oldMeshes={};this.geometries=new Set();this.v=new THREE.Vector3();this.n=new THREE.Vector3();this.q=new THREE.Quaternion();this.m=new THREE.Matrix4();
  for(const name of ['body','ghost','dark']){
   // The Octopus' dark mesh is a pupil layer, not the squid's skinned mask.
   // Keep it as a regular Mesh so the native blink's local scale takes effect.
   if(this.octopus&&name==='dark')continue;
   const old=sq[name];this.oldMeshes[name]=old;
   this.rawLodGeometry[name]=old.geometry;const geo=this.skinGeometry(old.geometry,name);
   const mesh=new THREE.SkinnedMesh(geo,old.material);mesh.name=old.name;mesh.castShadow=old.castShadow;mesh.receiveShadow=old.receiveShadow;mesh.renderOrder=old.renderOrder;mesh.visible=old.visible;mesh.frustumCulled=true;mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,0.2,0),1.1);
   mesh.bind(this.skeleton,new THREE.Matrix4());sq.pivot.remove(old);sq.pivot.add(mesh);sq[name]=mesh;this.ownedMeshes.push(mesh);
  }
  // Eyes use the existing facial shader, whose bone-index contract belongs to the human rig: CPU skin only these.
  this.eyeVariants=new Map();this.eyeOriginal=sq.eyes.geometry;this.setEyeGeometry(this.eyeOriginal);
  this.pupilVariants=new Map();
  if(this.octopus)this.setPupilGeometry(sq.dark.geometry);
  this.eyeDeform=[new THREE.Matrix4(),new THREE.Matrix4()];
  this.matrices=bank.bones.map(()=>new THREE.Matrix4());this.inverse=inverse;
 }
 skinGeometry(original,part){
  let variants=cache.get(original);if(!variants){variants=new Map();cache.set(original,variants);}const kind=part==='dark'?'dark':'body',key=this.octopus?'octopus:'+kind:kind;if(variants.has(key))return variants.get(key);
  const g=original.clone(),n=g.attributes.position.count,indices=new Uint16Array(n*4),weights=new Float32Array(n*4),pos=g.attributes.position,ex=g.attributes.aEx,col=g.attributes.color,uv=g.attributes.uv;
  const id=name=>{const i=this.index[name];if(i===undefined)throw new Error('Missing squid source bone '+name);return i;};
  const headY=['Sqd_head0','Sqd_head1','Sqd_head2'].map(name=>this.map.clone().multiply(this.bank.rest.world[id(name)]).elements[13]);
  if(this.octopus&&kind==='body')g.computeBoundingBox();
  for(let i=0;i<n;i++){
   let a,b,t;
   if(this.octopus&&kind==='body'&&octopusLimbWeights(pos,i,g.boundingBox,id,indices,weights))continue;
   if(key==='dark'){a=id('Sqd_head0');b=id('Sqd_forehead');t=clamp((pos.getY(i)-0.04)/0.16,0,0.5);}
   else if((ex?.getX(i)||0)<0.5){
    const y=pos.getY(i),[first,middle,last]=headY;
    if(y<middle){a=id('Sqd_head0');b=id('Sqd_head1');t=clamp((y-first)/(middle-first),0,1);}else{a=id('Sqd_head1');b=id('Sqd_head2');t=clamp((y-middle)/(last-middle),0,1);}
   }else{
    const k=Math.round((col?.getZ(i)||0)*10)%10,chain=ARM_FOR_VERTEX[k],u=clamp(uv?.getX(i)||0,0,1);
    if(chain==='L'||chain==='R'){
     const segment=u<0.5?1:2;a=id(`Sqd_arm${segment}_${chain}`);b=id(`Sqd_arm${segment+1}_${chain}`);t=u<0.5?u*2:(u-0.5)*2;
    }else{a=id(`Sqd_leg${chain}1`);b=id(`Sqd_leg${chain}2`);t=u;}
    // Root of every tentacle remains attached to the waist during strong deformation.
    const waist=1-clamp(u*5,0,1);indices[i*4+2]=id('Sqd_waist');weights[i*4+2]=waist;
    indices[i*4]=a;indices[i*4+1]=b;weights[i*4]=(1-t)*(1-waist);weights[i*4+1]=t*(1-waist);continue;
   }
   indices[i*4]=a;indices[i*4+1]=b;weights[i*4]=1-t;weights[i*4+1]=t;
  }
  g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));variants.set(key,g);return g;
 }
 setEyeGeometry(original){
  if(original===this.eyeGeometry)return;
  let data=this.eyeVariants.get(original);
  if(!data){const geometry=original.clone();data={geometry,base:original.attributes.position.array.slice(),normals:original.attributes.normal.array.slice()};this.eyeVariants.set(original,data);this.geometries.add(geometry);}
  this.eyeOriginal=original;
  this.eyeGeometry=data.geometry;this.eyeBase=data.base;this.eyeNormals=data.normals;this.character.squid.eyes.geometry=this.eyeGeometry;
 }
 setPupilGeometry(original){
  if(original===this.pupilData?.geometry)return;
  this.pupilOriginal=original;
  this.pupilData=null;
  // The optional archive draws its pupils with the eye texture and does not
  // have a separate pupil mesh.
  if(!original.attributes.position.count)return;
  let data=this.pupilVariants.get(original);
  if(!data){
   const geometry=original.clone();
   data={geometry,base:original.attributes.position.array.slice(),normals:original.attributes.normal.array.slice()};
   this.pupilVariants.set(original,data);this.geometries.add(geometry);
  }
  this.pupilData=data;this.character.squid.dark.geometry=data.geometry;
 }
 refreshGeometry(){
  const sq=this.character.squid;
  for(const name of ['body','ghost','dark'])if(!sq[name].geometry.attributes.skinIndex){
   if(this.octopus&&name==='dark')continue;
   this.rawLodGeometry[name]=sq[name].geometry;sq[name].geometry=this.skinGeometry(sq[name].geometry,name);
  }
  this.setEyeGeometry(sq.eyes.geometry);
  if(this.octopus)this.setPupilGeometry(sq.dark.geometry);
  if(this.matrices)this.deformEyes();
 }
 deformEyes(){
  this.eyeNormalMatrices ||= [new THREE.Matrix3(),new THREE.Matrix3()];
  for(let i=0;i<2;i++){this.eyeDeform[i].copy(this.matrices[this.index[i?'Sqd_eye_R':'Sqd_eye_L']]);this.eyeNormalMatrices[i].getNormalMatrix(this.eyeDeform[i]);}
  this.deformEyeLayer(this.eyeGeometry,this.eyeBase,this.eyeNormals);
  const pupil=this.pupilData;
  if(pupil)this.deformEyeLayer(pupil.geometry,pupil.base,pupil.normals);
 }
 deformEyeLayer(geometry,base,normals){
  const p=geometry.attributes.position,n=geometry.attributes.normal;
  for(let i=0;i<p.count;i++){
   const j=i*3,side=base[j]>=0?0:1,m=this.eyeDeform[side];
   this.v.fromArray(base,j).applyMatrix4(m);p.setXYZ(i,this.v.x,this.v.y,this.v.z);
   this.n.fromArray(normals,j).applyMatrix3(this.eyeNormalMatrices[side]).normalize();n.setXYZ(i,this.n.x,this.n.y,this.n.z);
  }
  p.needsUpdate=true;n.needsUpdate=true;geometry.computeBoundingSphere();
 }
 resetDeformation(){
  for(let i=0;i<this.bones.length;i++){this.bones[i].matrix.multiplyMatrices(this.map,this.bank.rest.world[i]);this.bones[i].matrixWorldNeedsUpdate=true;this.matrices[i].identity();}
  this.refreshGeometry();this.root.updateWorldMatrix(true,true);this.skeleton.update();
 }
 apply(pose,{form='squid',wallNormal,velocityY=0,speed=0,localX=0,localZ=1,scale=1,yaw=0}={}){
  const c=this.character,sq=c.squid;
  for(let i=0;i<this.bones.length;i++){this.bones[i].matrix.multiplyMatrices(this.map,pose.world[i]);this.bones[i].matrixWorldNeedsUpdate=true;this.matrices[i].multiplyMatrices(this.bones[i].matrix,this.inverse[i]);}
  this.refreshGeometry();
  sq.pivot.position.set(0,0.165,0);sq.pivot.scale.set(1,1,1);sq.pivot.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),yaw);
  if(form==='swim'){
   const pitch=c.grounded?Math.PI/2:Math.PI/2-Math.atan2(velocityY,Math.max(speed,1e-8));
   sq.pivot.quaternion.setFromEuler(new THREE.Euler(pitch,yaw,0,'YXZ'));sq.pivot.position.y=c.grounded?-0.085:0.22;if(c.grounded)sq.pivot.position.add(this.v.set(0,-0.12,0).applyQuaternion(sq.pivot.quaternion));
  }else if(form==='climb'&&wallNormal){
   const normal=new THREE.Vector3(wallNormal.x,wallNormal.y,wallNormal.z).normalize();
   const z=normal.clone().negate(),y=new THREE.Vector3(0,1,0).addScaledVector(z,-z.y);if(y.lengthSq()<1e-8)y.set(0,0,1);y.normalize();const x=new THREE.Vector3().crossVectors(y,z).normalize();
   this.m.makeBasis(x,y,z);sq.pivot.quaternion.setFromRotationMatrix(this.m);
   c.model.getWorldQuaternion(this.q).invert();sq.pivot.quaternion.premultiply(this.q);c.root.getWorldPosition(this.v);this.v.y+=0.26;this.v.addScaledVector(normal,-c.climbInset-0.07);sq.pivot.position.copy(c.model.worldToLocal(this.v));
  }
  c.squidRoot.scale.setScalar(Math.max(0.001,scale));c.squidRoot.position.set(0,0,0);c.squidRoot.visible=scale>0.001;
  c.u.uWig.value.set(0,0,0); // Do not add the old unsourced sinusoidal tentacle motion on top of source bones.
  const submerged=form==='swim'||form==='climb';sq.ghost.visible=submerged&&c.isLocal;sq.dark.visible=sq.eyes.visible=!(submerged&&!c.isLocal);
  if(this.octopus){sq.dark.scale.set(1,1,1);sq.dark.position.set(0,0,0);}
  sq.eyes.scale.set(1,1,1);sq.eyes.position.set(0,0,0);this.root.updateWorldMatrix(true,true);this.skeleton.update();
 }
 dispose(){
  if(this.disposed)return;this.disposed=true;
  const sq=this.character.squid;
  for(const [name,old]of Object.entries(this.oldMeshes)){sq.pivot.remove(sq[name]);old.geometry=this.rawLodGeometry[name];sq.pivot.add(old);sq[name]=old;}
  sq.eyes.geometry=this.eyeOriginal;
  if(this.octopus)sq.dark.geometry=this.pupilOriginal;
  sq.pivot.remove(this.root);this.skeleton.dispose();for(const g of this.geometries)g.dispose();
 }
}
