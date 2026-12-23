/** Local INKWAVE character model. Supply INKWAVE's THREE instance and BONE_INDEX. */
import {makeCharacterNeckFlareFit,mapCharacterNeckBuffer} from './character-neck-fit.mjs';
import {HEAD_C,headShape} from '../src/game/character-face.js';
import {farGeometry} from '../src/game/character-lod.js';
export const MODEL_STYLES = Object.freeze({tide:'000',bob:'001',swoop:'003',twin:'004',knot:'006',slick:'007'});
export const NATIVE_HAIR = Object.freeze({tide:0,slick:1,twin:2,bob:3,knot:6,swoop:7});
const installed=new WeakSet();
const sharedPacksByThree=new WeakMap();
function releasePackGeometry(pack){
 const geos=new Set([...pack.baseGeos.values(),...pack.farGeos.values()]);
 pack.baseGeos.clear();pack.farGeos.clear();
 geos.forEach(g=>g.dispose());
}
function acquireSharedPack(T,key,loadFn,dataOnly=false){
 let byKey=sharedPacksByThree.get(T);
 if(!byKey){byKey=new Map();sharedPacksByThree.set(T,byKey);}
 let entry=byKey.get(key);
 if(!entry){
  entry={refs:0,mounts:0,pending:Promise.resolve().then(loadFn)};
  byKey.set(key,entry);
 }
 entry.refs++;
 if(!dataOnly)entry.mounts++;
 let released=false;
 return {pending:entry.pending,release(){
  if(released)return;
  released=true;
  if(!dataOnly&&--entry.mounts===0&&entry.refs>1){
   // A startup data pin can outlive an actor, but must not pin its geometry.
   entry.pending.then(pack=>{
    if(entry.mounts||!entry.refs)return;
    releasePackGeometry(pack);
    // Drop renderer allocations, not the decoded images. TextureLoader textures keep
    // their source and version after dispose, so the next actor can upload normally.
    pack.textures.forEach(t=>t.dispose());
   },()=>{});
  }
  if(--entry.refs!==0)return;
  byKey.delete(key);
  // A mount can fail while the other half of its pack is still loading.
  // Dispose on fulfillment even if it arrives after the last consumer left.
  entry.pending.then(pack=>{
   releasePackGeometry(pack);
   pack.textures.forEach(t=>t.dispose());
  },()=>{});
 }};
}
async function loadPackParts(data, textures){
 const rows=await Promise.allSettled([data,...textures]);
 const loaded=rows.slice(1).flatMap(r=>r.status==='fulfilled'?[r.value]:[]);
 const failure=rows.find(r=>r.status==='rejected');
 if(failure){loaded.forEach(t=>t.dispose());throw failure.reason;}
 return {data:rows[0].value,textures:loaded,baseGeos:new Map(),farGeos:new Map()};
}
function acquireModelData(T,{assetRoot,slot,packedHair,octoling},dataOnly=false){
 const root=new URL(assetRoot,import.meta.url),path=(p)=>new URL(p,root).href;
 const loader=new T.TextureLoader(),loadTexture=(p)=>loader.loadAsync(path(p));
 const read=async(p)=>{const r=await fetch(path(p));if(!r.ok)throw new Error('Model data unavailable: '+p);return r.json()};
 const hp='hair/'+slot+'/';
 const faceLease=acquireSharedPack(T,`face|${root.href}`,async()=>{
  const texNames=['face','eye-teal','lid-fold',...Array.from({length:6},(_,i)=>'lid'+i)].map(n=>n+'.png');
  const pack=await loadPackParts(read('face.json'),texNames.map(loadTexture));
  for(const t of pack.textures.slice(0,3))t.colorSpace=T.SRGBColorSpace;
  pack.textures.forEach(t=>{t.anisotropy=4;});
  return pack;
 },dataOnly);
 const hairLease=acquireSharedPack(T,`hair|${root.href}|${slot}|${packedHair?'p':octoling?'o':'i'}`,async()=>{
  const texNames=[hp+(packedHair?'hair-pattern.png':octoling?'hair-albedo-original.png':slot==='007'?'hair-detail.png':'hair-color.png'),...(octoling&&!packedHair?[hp+'hair-team-coverage.png']:[])];
  const pack=await loadPackParts(read(hp+'mesh.json'),texNames.map(loadTexture));
  pack.textures[0].colorSpace=T.SRGBColorSpace;
  pack.textures.forEach(t=>{t.anisotropy=4;});
  return pack;
 },dataOnly);
 return {faceLease,hairLease,loadTexture};
}
// The startup lease holds one face+hair pair for initial menu entry, not for the
// session. Active mounts hold their own leases and keep sharing any in-flight load.
const STARTUP_DATA_LEASE_MS=120000;
export async function preloadInkWaveModelData(T,options){
 const {faceLease,hairLease}=acquireModelData(T,options,true);
 const release=()=>{hairLease.release();faceLease.release();};
 const expiry=setTimeout(release,STARTUP_DATA_LEASE_MS);
 try { await Promise.all([faceLease.pending,hairLease.pending]); }
 catch(error){clearTimeout(expiry);release();throw error;}
}
function buildMergedFarFace(T,baseSkin,mouth00,targetTris=450){
 const nM=mouth00.attributes.position.count,nB=baseSkin.attributes.position.count,total=nM+nB;
 const merged=new T.BufferGeometry();
 for(const [name,itemSize] of [['position',3],['normal',3],['uv',2]]){
  const arr=new Float32Array(total*itemSize);
  arr.set(mouth00.attributes[name].array,0);
  arr.set(baseSkin.attributes[name].array,nM*itemSize);
  merged.setAttribute(name,new T.BufferAttribute(arr,itemSize));
 }
 const triCount=total/3;
 const out=triCount>targetTris*1.15?farGeometry(merged,targetTris):merged;
 if(out!==merged)merged.dispose();
 out.boundingSphere=new T.Sphere(new T.Vector3(0,0.08,0),0.35);
 return out;
}
export async function mountInkWaveModel(ch,{THREE:T,BONE_INDEX,style='slick',length=0.5,axisMm=19,faceNormals=false,faceSurfaces=false,batch=true,detailPolicy='medium',octoling=false,slotOverride=null,packedHair=false,assetRoot=new URL('./data/',import.meta.url)}={}){
 if(!T?.Bone || !Number.isInteger(BONE_INDEX?.browL) || !Number.isInteger(BONE_INDEX?.browR) || !ch?.bones?.head || !ch?._applyFace || !ch.setLod)throw new TypeError('Pass INKWAVE Character, THREE, and BONE_INDEX');
 if(!['medium','uncapped'].includes(detailPolicy))throw new RangeError('Unsupported detail policy: '+detailPolicy);
 if(!octoling&&slotOverride==null&&!Object.hasOwn(MODEL_STYLES,style))throw new RangeError('Unsupported model style: '+style);
 if(!Number.isFinite(length)||length<.42||length>1||!Number.isFinite(axisMm)||axisMm<0||axisMm>28)throw new RangeError('neck fit range');
 if(installed.has(ch))throw new Error('Unmount the previous local model first.');
 const slot=slotOverride??(octoling?null:MODEL_STYLES[style]);
 if(!(octoling?/^00[0-7]$/:/^0(?:0[0-9]|1[0-5])$/).test(slot??''))throw new RangeError('Invalid local hairstyle slot');
 const {faceLease,hairLease,loadTexture}=acquireModelData(T,{assetRoot,slot,packedHair,octoling});
 const ownedGeo=new Set(),ownedMat=new Set(),ownedTex=new Set();
 const release=()=>{
  ownedGeo.forEach(g=>g.dispose());ownedGeo.clear();
  ownedMat.forEach(m=>m.dispose());ownedMat.clear();
  ownedTex.forEach(t=>t.dispose());ownedTex.clear();
  hairLease.release();faceLease.release();
 };
 let rollback=null;
 try{
 const [facePack,hairPack]=await Promise.all([faceLease.pending,hairLease.pending]);
 const faceNormal=faceNormals?await loadTexture('face-normal.png'):null;
 if(faceNormal){ownedTex.add(faceNormal);faceNormal.colorSpace=T.NoColorSpace;faceNormal.anisotropy=4;}
 const surfaceMaps=faceSurfaces?(await loadPackParts(null,['face-roughness.png','face-ao.png'].map(loadTexture))).textures:null;
 for(const t of surfaceMaps??[])ownedTex.add(t);
 if(ch._sourceMotionDisposed||ch._skipLocalReferenceHead){release();return null;}
 if(installed.has(ch))throw new Error('Model was mounted while assets loaded.');
 const {data:face,textures:[faceTex,baseEyeTex,lidFold,...lids]}=facePack;
 const {data:hairData,textures:[hairMap,hairTeam]}=hairPack;
 // Per-actor eyeTex wrapper shares the cached source/image while allowing independent gaze offset.
 const eyeTex=typeof baseEyeTex.clone==='function'?baseEyeTex.clone():baseEyeTex;
 if(eyeTex!==baseEyeTex){ownedTex.add(eyeTex);eyeTex.colorSpace=T.SRGBColorSpace;eyeTex.anisotropy=4;eyeTex.needsUpdate=true;}
 const priorForce=ch.lod.force,priorTier=ch.lod.tier;
 // Prepare the hero tier without overriding the actor's current LOD or fade.
 const {skin:S,eyes,hair:h,cloth:C}=ch._tierSet(0).meshes;
 const snapshots=[S,eyes,h,C].map(o=>[o,o.geometry,o.visible]);
 const group=new T.Group();group.name='INKWAVE local model '+style;
 const mat=(options)=>{const m=new T.MeshStandardMaterial(options);ownedMat.add(m);return m;};
 const tone=mat({map:faceTex,roughness:.71,side:T.DoubleSide});
 function setFaceNormalStrength(strength){
  if(!Number.isFinite(strength)||strength<0||strength>1)throw new RangeError('face normal strength must be between 0 and 1');
  if(strength>0&&!faceNormal)throw new Error('This local mount has no face normal map.');
  const map=strength>0?faceNormal:null;
  if(tone.normalMap!==map){tone.normalMap=map;tone.needsUpdate=true;}
  tone.normalScale.set(strength,strength);
 }
 if(faceNormal)setFaceNormalStrength(1);
 if(surfaceMaps)for(const m of surfaceMaps){m.colorSpace=T.NoColorSpace;m.channel=0;m.anisotropy=4;}
 function setFaceSurfaceMaps({roughness=false,ao=false}={}){
  if((roughness||ao)&&!surfaceMaps)throw new Error('This local mount has no face surface maps.');
  tone.roughnessMap=roughness?surfaceMaps[0]:null;
  tone.roughness=roughness?1:.71;
  tone.aoMap=ao?surfaceMaps[1]:null;
  tone.aoMapIntensity=1;
  tone.needsUpdate=true;
 }
 if(surfaceMaps)setFaceSurfaceMaps({roughness:true,ao:true});
 // The pack atlas is pre-colored blue-green; preserve its alpha, highlights
 // and pupil while driving the iris from the native, live style uniforms.
 function bindIrisPalette(m){
  if(!ch.u?.uIris||!ch.u?.uIris2)return m;
  m.onBeforeCompile=shader=>{
   shader.uniforms.uPackIrisTop=ch.u.uIris;
   shader.uniforms.uPackIrisBottom=ch.u.uIris2;
   shader.fragmentShader=shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uPackIrisTop;\nuniform vec3 uPackIrisBottom;')
    .replace('#include <map_fragment>', String.raw`#ifdef USE_MAP
      vec4 texel = texture2D(map, vMapUv);
      float intensity = max(texel.g, texel.b);
      float pigment = smoothstep(.009, .09, intensity - texel.r);
      float level = smoothstep(.315, .685, vMapUv.y);
      vec3 palette = mix(uPackIrisBottom, uPackIrisTop, level);
      palette /= max(.045, max(palette.r, max(palette.g, palette.b)));
      diffuseColor *= vec4(mix(texel.rgb, palette * intensity, pigment), texel.a);
    #endif`);
  };
  m.customProgramCacheKey=()=> 'iw-pack-iris-palette-v1';
  return m;
 }
 const eyeMat=bindIrisPalette(mat({map:eyeTex,roughness:.46,side:T.DoubleSide}));
 const lid=mat({color:0xCC9274,roughness:.71,alphaMap:lids[0],alphaTest:.48,side:T.DoubleSide});
 const teem=ch.u.uTeam.value;
 // A single dielectric specular lobe reads as smooth ink gloss without another
 // light pass, clearcoat lobe, or roughness/normal texture fetches.
 const hairMat=mat({color:!packedHair&&slot==='007'&&!octoling?teem:0xffffff,map:hairMap,roughness:.29,metalness:0});
 function applyHairGloss(m){
  const tint=octoling&&!!hairTeam;
  if(tint)hairTeam.colorSpace=T.NoColorSpace;
  const chunk=T.ShaderChunk.lights_physical_fragment;
  const f0='material.specularColor = vec3( 0.04 );';
  const lacquer=chunk?.includes(f0)?chunk.replace(f0,'material.specularColor = vec3( 0.065 );'):null;
  m.onBeforeCompile=shader=>{
   if(lacquer)shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',lacquer);
   if(packedHair){
    shader.uniforms.uPackedHairTeam={value:teem};
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform vec3 uPackedHairTeam;')
      .replace('#include <map_fragment>', String.raw`#ifdef USE_MAP
        vec4 iwHairInk = texture2D(map, vMapUv);
        float iwHairValue = dot(iwHairInk.rgb, vec3(.2126,.7152,.0722));
        vec3 iwInkPigment = uPackedHairTeam * clamp(.68 + .82 * iwHairValue, .68, 1.16);
        diffuseColor.rgb *= mix(iwHairInk.rgb, iwInkPigment, iwHairInk.a);
      #endif`);
    return;
   }
   if(!tint)return;
   shader.uniforms.uOctoHairTeam={value:teem};shader.uniforms.uOctoHairMask={value:hairTeam};
   shader.fragmentShader=shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uOctoHairTeam; uniform sampler2D uOctoHairMask;')
    .replace('#include <map_fragment>','#include <map_fragment>\ndiffuseColor.rgb=mix(diffuseColor.rgb,uOctoHairTeam,texture2D(uOctoHairMask,vMapUv).r);');
  };
  m.customProgramCacheKey=()=>packedHair?'iw-hair-packed-pattern-v1':tint?'iw-hair-light-gloss-octo-v2':'iw-hair-light-gloss-ink-v2';
 }
 applyHairGloss(hairMat);
 const subHair=mat({color:teem.clone().multiplyScalar(.68),roughness:.65,side:T.DoubleSide});
 const shavedHair=packedHair?mat({map:hairMap,roughness:.61,side:T.DoubleSide}):subHair;
 if(packedHair)applyHairGloss(shavedHair);
 const tooth=mat({color:0xeed7c4,roughness:.65,side:T.DoubleSide});
 const cavity=mat({color:0x5c2136,roughness:.84,side:T.DoubleSide});
 const rest=ch.rest.head,pivot=[0,1.215,.175],hs=.954,hy=.0103;
 const clone=(g)=>{const v=g.clone();ownedGeo.add(v);return v;},faceMoves=[],mouthMoves=new Map(),eyeMeshes=[],skinParts=new Map();
 const hatId=Number(ch.style?.hat)||0;
 const hairKey=[ch.style?.hair,hatId,ch.style?.brows].map(v=>Math.round(Number(v)||0)).join('.')+'.';
 const nativeHairEntry=tier=>{
  const held=(ch.hairKeys483??[]).filter(r=>r.key?.startsWith(hairKey));
  return (held.find(r=>r.lod===tier)??held[0])?.entry;
 };
 const hatFit=hatId ? nativeHairEntry('hero')?.hatContext : null;
 const packedPoint=new T.Vector3(),packedDir=new T.Vector3(),scalpPoint=new T.Vector3();
 function tuckPackedHair(geo){
  if(typeof hatFit?.tuck!=='function')return;
  const pos=geo.attributes.position;
  for(let i=0;i<pos.count;i++){
   packedPoint.fromBufferAttribute(pos,i);
   packedDir.copy(packedPoint).add(rest).sub(HEAD_C);
   const r=packedDir.length();
   if(r<1e-8)continue;
   packedDir.divideScalar(r);
   const off=hatFit.tuck(Math.atan2(packedDir.x,packedDir.z),Math.asin(T.MathUtils.clamp(packedDir.y,-1,1)));
   if(!Number.isFinite(off))continue;
   const radius=headShape(packedDir.x,packedDir.y,packedDir.z,scalpPoint).length();
   const limit=radius+off-.003;
   if(r>limit){
    packedPoint.copy(packedDir).multiplyScalar(limit).add(HEAD_C).sub(rest);
    pos.setXYZ(i,packedPoint.x,packedPoint.y,packedPoint.z);
   }
  }
 }
 function fittedNativeHair(source,tier){
  // The three original hats are appended after the hairstyle in this skinned draw.
  // Select the crown and its attached trims from the native undecimated entry at
  // each LOD (farGeometry can reorder vertices when it clusters an oversized mesh).
  const embedded=hatId>=1&&hatId<=3;
  const flat=embedded ? nativeHairEntry(tier)?.geo??source : source;
  const {skinIndex:si,aTint:tint}=flat.attributes,I=flat.index;
  let firstHat=Infinity;
  if(embedded&&tint)for(let i=0;i<tint.count;i++)if(tint.getX(i)<-5.5){firstHat=i;break;}
  const result=clone(flat),selected=[],browIds=new Set(),p=result.attributes.position;
  for(let i=0;i<I.count;i+=3){
   const row=[I.getX(i),I.getX(i+1),I.getX(i+2)];
   if(row.every(v=>v>=firstHat))selected.push(...row);
   else if(!octoling&&row.every(v=>si.getX(v)===BONE_INDEX.browL||si.getX(v)===BONE_INDEX.browR)){
    selected.push(...row);for(const v of row)browIds.add(v);
   }
  }
  result.setIndex(selected);
  for(const v of browIds)p.setZ(v,p.getZ(v)+.0135);
  p.needsUpdate=true;
  return result;
 }
 const restKey=`${rest.x.toFixed(4)},${rest.y.toFixed(4)},${rest.z.toFixed(4)}`;
 const hairLodMeshes=[];
 const buildPartGeo=(m)=>{
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(m.positions.map((x,i)=>{const j=i%3;return pivot[j]+hs*(x-pivot[j])+(j===1?hy:0)-rest.getComponent(j)}),3));
  g.setAttribute('normal',new T.Float32BufferAttribute(m.normal,3));g.setAttribute('uv',new T.Float32BufferAttribute(m.uv,2));
  if(m.mode==='hair'||m.mode==='hairsub')tuckPackedHair(g);
  return g;
 };
 const stableBase=v=>Number.isFinite(v)&&!Object.is(v,-0);
 const parts=[...face,...hairData];
 for(let i=0;i<parts.length;i++){
  const m=parts[i],pack=i<face.length?facePack:hairPack;
  // Only 00/01/02 can be selected. Do not materialize the two reference-only
  // mouth exteriors and cavities; leave the shared pack data intact.
  if(pack===facePack&&((m.mode==='skin'&&/^Mouth0[34]_Model__M_Face$/.test(m.name))||
    (m.mode==='mouth'&&/^Mouth0[34]_Model__M_TeamColor$/.test(m.name))))continue;
  if(octoling && m.mode==='brow' && m.octBrowSlots && !m.octBrowSlots.includes(slot))continue;
  const dynamic=!!(m.jaw?.length);
  const gKey=`${m.name}|${m.mode==='hair'||m.mode==='hairsub'?hatId:0}|${restKey}`;
  let g;
  if(dynamic){
   g=buildPartGeo(m);ownedGeo.add(g);
  }else{
   g=pack.baseGeos.get(gKey);
   if(!g){g=buildPartGeo(m);pack.baseGeos.set(gKey,g);}
  }
  if(m.mode==='eye'){
   if(batch){
    const e=new T.Mesh(g,eyeMat);e.name='INKWAVE eyes (batched)';eyeMeshes.push(e);group.add(e);
    continue;
   }
   const index=[[],[]];
   for(let i=0;i<m.positions.length/9;i++){const j=i*9;index[m.positions[j]+m.positions[j+3]+m.positions[j+6]<0?0:1].push(i*3,i*3+1,i*3+2);}
   for(const ids of index){
    const i=clone(g);i.setIndex(ids);const em=bindIrisPalette(eyeMat.clone());const t=eyeTex.clone();t.needsUpdate=true;ownedTex.add(t);em.map=t;ownedMat.add(em);
    const e=new T.Mesh(i,em);eyeMeshes.push(e);group.add(e);
   }
   continue;
  }
  const material=m.mode==='lid'?lid:m.mode==='hair'?hairMat:m.mode==='hairsub'?shavedHair:m.mode==='brow'?subHair:m.mode==='mouth'?(m.name.startsWith('Mouth')?cavity:tooth):tone;
  if(batch&&m.mode==='skin')skinParts.set(m.name,g);
  else{
   const o=new T.Mesh(g,material);o.name=m.name;group.add(o);
   if(m.mode==='hair'){
    let farGeo=hairPack.farGeos.get(gKey);
    if(!farGeo){
     const triCount=g.index?g.index.count/3:g.attributes.position.count/3;
     farGeo=triCount>500?farGeometry(g,450):g;
     hairPack.farGeos.set(gKey,farGeo);
    }
    hairLodMeshes.push([o,g,farGeo]);
   }
  }
  if(dynamic){
   const P=g.attributes.position,B=P.array.slice(),w=m.jaw,ids=[];
   for(let i=0;i<P.count;i++){
    const k=3*i;
    // Retain the original arithmetic even for unusual base data (e.g. -0).
    if(w[2*i]!==0||w[2*i+1]!==0||
      !stableBase(B[k])||!stableBase(B[k+1])||!stableBase(B[k+2]))ids.push(i);
   }
   const move={P,B,w,ids:Uint32Array.from(ids),dense:false};
   const state=/^Mouth(0[0-2])/.exec(m.name)?.[1];
   if(state){
    if(!mouthMoves.has(state))mouthMoves.set(state,[]);
    mouthMoves.get(state).push(move);
   }else faceMoves.push(move);
  }
 }
 // One skin draw for the continuous face and the current mouth exterior.
 // Keep the original part order (mouth first) so coincident depth ties stay stable.
 const baseSkin=batch?skinParts.get('Body_Model__M_Face'):null;
 const skinMouth=state=>skinParts.get('Mouth'+state+'_Model__M_Face');
 let skinGeo=null,layer=null,farFaceGeo=null;
 if(batch){
  if(!baseSkin||!skinMouth('00'))throw new Error('Incomplete local face geometry');
  const maxMouth=Math.max(...[...skinParts.entries()].filter(([n])=>n.startsWith('Mouth')).map(([,g])=>g.attributes.position.count));
  const size=baseSkin.attributes.position.count+maxMouth;
  skinGeo=new T.BufferGeometry();ownedGeo.add(skinGeo);
  for(const [name,n] of [['position',3],['normal',3],['uv',2]]){
   const attribute=new T.BufferAttribute(new Float32Array(size*n),n);attribute.setUsage(T.DynamicDrawUsage);skinGeo.setAttribute(name,attribute);
  }
  const faceBound=new T.Sphere(new T.Vector3(0,0.08,0),0.35);
  skinGeo.boundingSphere=faceBound;
  farFaceGeo=facePack.farGeos.get(restKey);
  if(!farFaceGeo){
   farFaceGeo=buildMergedFarFace(T,baseSkin,skinMouth('00'),450);
   facePack.farGeos.set(restKey,farFaceGeo);
  }
  layer=new T.Mesh(skinGeo,tone);layer.name='INKWAVE face and mouth exterior (batched)';
  layer.boundingSphere=faceBound;
  layer.frustumCulled=true;group.add(layer);
 }
 function copyFaceBuffers(state,full){
  if(!skinGeo)return;
  const mouth=skinMouth(state)||skinMouth('00'),n=mouth.attributes.position.count;
  for(const name of full?['position','normal','uv']:['position']){
   const a=skinGeo.attributes[name];
   a.array.set(mouth.attributes[name].array,0);a.array.set(baseSkin.attributes[name].array,n*a.itemSize);a.needsUpdate=true;
  }
  if(full)skinGeo.setDrawRange(0,n+baseSkin.attributes.position.count);
 }
 // The stock skin contains the arms, hands and legs as well as the head and neck.
 // Keep the limb triangles on the original skinned draw, including during native LOD fades.
 const limbBones=new Set(Object.entries(BONE_INDEX)
  .filter(([n])=>/^(?:hips|(?:uArm|fArm|hand|thigh|shin|foot)[LR]|hand[LR]_.+)$/.test(n))
  .map(([,id])=>id));
 function fittedSkin(st){
 const {position:pos,skinIndex,skinWeight}=st.attributes, I=st.index;
 const limbVertex=v=>{
  for(let k=0;k<4;k++)if(skinWeight.getComponent(v,k)>0&&limbBones.has(skinIndex.getComponent(v,k)))return true;
  return false;
 };
 const body=[],neck=[];
 for(let i=0;i<I.count;i+=3){
  const a=[I.getX(i),I.getX(i+1),I.getX(i+2)];
  if(a.some(limbVertex))body.push(...a);
  else if(a.every(v=>pos.getY(v)<1.092&&Math.abs(pos.getX(v))<.083))neck.push(...a);
 }
 if(!body.length||!neck.length)throw new Error('No compatible body and neck regions.');
 const nq=new Set(neck),ng=clone(st),np=ng.attributes.position;
 ng.setIndex(body.concat(neck));
 for(const i of nq){
  const y=np.getY(i),z=np.getZ(i), w=T.MathUtils.smoothstep(y,1.010,1.075);
  const seat=T.MathUtils.smoothstep(y,1.026,1.078);
  const back=-.046;
  const excess=Math.max(0,back-z);
  // Bury the cropped upper rim inside the shared underside of both heads,
  // without moving the head itself or lengthening the visible lower neck.
  np.setX(i,np.getX(i)*(1-.24*seat));
  np.setY(i,y+(.032+hy*.85)*w+.027*seat);
  np.setZ(i,T.MathUtils.lerp(z+excess*w+.007*w,.019,.31*seat));
  // The upper rim follows the transplanted head on turns. Fade into the
  // existing neck/chest weights instead of moving the collar.
  if(seat>0){
   const si=ng.attributes.skinIndex,sw=ng.attributes.skinWeight;
   const weights=new Map();
   for(let k=0;k<4;k++){
    const bone=si.getComponent(i,k), weight=sw.getComponent(i,k)*(1-seat);
    if(weight>0)weights.set(bone,(weights.get(bone)||0)+weight);
   }
   weights.set(BONE_INDEX.head,(weights.get(BONE_INDEX.head)||0)+seat);
   const row=[...weights].sort((a,b)=>b[1]-a[1]).slice(0,4);
   const sum=row.reduce((a,b)=>a+b[1],0);
   for(let k=0;k<4;k++){
    si.setComponent(i,k,row[k]?.[0]??0);
    sw.setComponent(i,k,(row[k]?.[1]??0)/sum);
   }
  }
 }
 form(ng,'neck',nq);return ng;
 }
 const cg=clone(C.geometry),fit=makeCharacterNeckFlareFit();
 const dz=axisMm*.001;
 function form(g,role,vertices=null){
  const p=g.attributes.position,n=g.attributes.normal,a=p.array;
  const out=mapCharacterNeckBuffer(fit,role,a,n?.array);
  for(let i=0;i<a.length;i+=3){
   const x=a[i],y=a[i+1];
   const width=1-T.MathUtils.smoothstep(Math.abs(x),.044,.125);
   if(role==='collar'){
    const w=T.MathUtils.smoothstep(y,.908,1.003)*width;
    out.positions[i+1]+=.081*(1-length)*w;
    out.positions[i+2]+=dz*w;
   }else{
    const w=(1-T.MathUtils.smoothstep(y,1.033,1.108))*T.MathUtils.smoothstep(y,.891,.953);
    out.positions[i+2]+=dz*w;
   }
  }
  const copy=(attr,source)=>{
   if(!attr||!source)return;
   if(vertices){
    for(const v of vertices)for(let k=0;k<3;k++)attr.array[3*v+k]=source[3*v+k];
   }else attr.array.set(source);
   attr.needsUpdate=true;
  };
  copy(p,out.positions);copy(n,out.normals);
  g.computeBoundingSphere();
 }
 const sg=fittedSkin(S.geometry);form(cg,'collar');
 const brows=fittedNativeHair(h.geometry,'hero');
 const lidMesh=group.getObjectByName('Eyelids_Model__M_Eyelids');
 const originalApply=ch._applyFace,originalUpdateLOD=ch._updateLod,originalDispose=ch.dispose,
   originalSetTier=ch._setTier,originalStartFade=ch._startFade;
 const entries=new Map();
 entries.set(ch.lodSets[0],{eyes,snapshots,geometries:[sg,null,brows,cg]});
 // Recycled meshes may already point at fresh stock geometry on a quality
 // change. Do not restore a stale snapshot over it or dispose shared brows.
 let tierSets=ch.lodSets;
 function retireEntry(entry,restoreVisibility){
  for(let i=0;i<entry.snapshots.length;i++){
   const [mesh,stock,visible]=entry.snapshots[i],g=entry.geometries[i];
   if(g&&mesh.geometry===g)mesh.geometry=stock;
   if(restoreVisibility)mesh.visible=visible;
   if(g&&g!==brows&&ownedGeo.delete(g))g.dispose();
  }
 }
 function pruneRetiredTiers(){
  if(tierSets===ch.lodSets)return;
  tierSets=ch.lodSets;
  for(const [tier,entry] of entries)if(!tierSets.includes(tier)){
   entries.delete(tier);
   retireEntry(entry,false);
  }
 }
 const farTone=mat({map:faceTex,roughness:.74,side:T.DoubleSide});
 const farHair=mat({map:hairMap,color:!packedHair&&slot==='007'&&!octoling?teem:0xffffff,roughness:.43});
 applyHairGloss(farHair);
 const toned=group.children.filter(o=>o.material===tone);
 const haired=group.children.filter(o=>o.material===hairMat);
 let activeTier=0, lite=false;
 function prepTier(i){
  const TIER=ch.lodSets[i];
  if(!TIER)return null;
  let e=entries.get(TIER);
  if(!e){
   const {skin,eyes,hair,cloth}=TIER.meshes;
   const saved=[skin,eyes,hair,cloth].map(o=>[o,o.geometry,o.visible]);
   const skinGeo=fittedSkin(skin.geometry),clothGeo=clone(cloth.geometry);
   form(clothGeo,'collar');
   const hairGeo=hatId>=1&&hatId<=3?fittedNativeHair(hair.geometry,['hero','game','far'][i]):brows;
   e={eyes,snapshots:saved,geometries:[skinGeo,null,hairGeo,clothGeo]};entries.set(TIER,e);
   skin.geometry=skinGeo;cloth.geometry=clothGeo;hair.geometry=hairGeo;
  }
  e.eyes.visible=false;
  return e;
 }
 function retier(){
  pruneRetiredTiers();
  const L=ch.lod;prepTier(L.tier);if(L.to>=0)prepTier(L.to);
  activeTier=L.to>=0&&L.f>=.5?L.to:L.tier;
  const low=activeTier===2;
  if(lite!==low){
   lite=low;
   for(const o of toned)o.material=lite?farTone:tone;
   for(const o of haired)o.material=lite?farHair:hairMat;
   if(layer&&farFaceGeo)layer.geometry=lite?farFaceGeo:skinGeo;
   for(const [o,nearGeo,farGeo] of hairLodMeshes)o.geometry=lite?farGeo:nearGeo;
   prevM='';prevL=-1;prevOpen=-1;prevSmile=-1;
  }
 }
 function deformFace(moves,op,sm,cos,sin,cy,cz,dense){
  if(!moves)return;
  for(const move of moves){
   const {P,B,w,ids}=move,A=P.array;
   const restored=move.dense&&!dense;
   if(restored)A.set(B);
   move.dense=dense;
   const n=dense?P.count:ids.length;
   for(let t=0;t<n;t++){
    const i=dense?t:ids[t],k=3*i,jaw=w[2*i],corner=w[2*i+1],y=B[k+1]-cy,z=B[k+2]-cz;
    A[k]=B[k]+Math.sign(B[k])*.007*corner*sm;A[k+1]=B[k+1]+jaw*(y*(cos-1)-z*sin)+.012*corner*sm;A[k+2]=B[k+2]+jaw*(y*sin+z*(cos-1));
   }
   if(n||restored)P.needsUpdate=true;
  }
 }
 let prevM='',prevL=-1,prevOpen=-1,prevSmile=-1,detached=false;
 function sync(){
  const F=ch.face,op=lite?0:T.MathUtils.clamp(F.open??0,0,1),sm=lite?0:T.MathUtils.clamp(F.smile??0,0,1),m=op>.32?'02':sm>.4?'01':'00';
  const mouthChanged=m!==prevM;
  if(mouthChanged){for(const o of group.children)if(o.name.startsWith('Mouth'))o.visible=o.name.startsWith('Mouth'+m)&&(!lite||o.material!==cavity);prevM=m;}
  const poseChanged=op!==prevOpen||sm!==prevSmile;
  if(mouthChanged||poseChanged){
   const ang=.86*op,cos=Math.cos(ang),sin=Math.sin(ang),cy=1.166-rest.y,cz=.116-rest.z;
   const dense=!(Number.isFinite(op)&&Number.isFinite(sm)&&Number.isFinite(cy)&&Number.isFinite(cz));
   if(poseChanged)deformFace(faceMoves,op,sm,cos,sin,cy,cz,dense);
   // The current mouth may have been hidden since it was mounted (or since a
   // different expression); write its current shape before copying the batch.
   deformFace(mouthMoves.get(m),op,sm,cos,sin,cy,cz,dense);
   if(skinGeo&&m!=='00'&&!skinMouth(m))deformFace(mouthMoves.get('00'),op,sm,cos,sin,cy,cz,dense);
   prevOpen=op;prevSmile=sm;
   if(!(lite&&farFaceGeo))copyFaceBuffers(m,mouthChanged);
  }
  const L=lite?0:F.blinkL??0,R=lite?0:F.blinkR??0,l=L>.78&&R>.78?3:L>.78?5:R>.78?4:Math.max(L,R)>.45?2:Math.max(L,R)>.12?1:0;
  if(l!==prevL){lidMesh.visible=l!==0;lid.alphaMap=lids[l];lid.map=l>=3?lidFold:null;lid.color.set(l>=3?0xffffff:0xcc9274);lid.needsUpdate=true;prevL=l;}
  const gx=T.MathUtils.clamp((F.gazeX??0)*.17,-.104,.104),gy=T.MathUtils.clamp((F.gazeY??0)*.14,-.1,.1);
  for(const e of eyeMeshes)e.material.map.offset.set(-gx,gy);
  if(!packedHair&&slot==='007'&&!octoling){hairMat.color.copy(teem);farHair.color.copy(teem);}
  const kid=ch.kid?.visible??(ch.form==='kid'||!ch.form);group.visible=kid;
  if(lite){for(const o of group.children)if(o.material===tooth)o.visible=false;}
  else{for(const o of group.children)if(o.material===tooth)o.visible=true;}

 }
 let initializing=true;
 function refresh(syncTier){
  if(detached)return;
  try{if(syncTier)retier();sync();}
  catch(error){
   if(initializing)throw error;
   unmount();
   console.warn('[INKWAVE local model] restored the stock model after an incompatible LOD',error);
  }
 }
 rollback=unmount;
 S.geometry=sg;h.geometry=brows;C.geometry=cg;eyes.visible=false;ch.bones.head.add(group);
 ch._applyFace=function(...a){const r=originalApply.apply(this,a);refresh(false);return r};
 // Let INKWAVE choose its normal camera-dependent level and fade.
 const capTier=t=>detailPolicy==='medium'&&!ch._lockerPreview&&t===0?1:t;
 ch._setTier=function(t){
  const resolved=capTier(t);
  if(resolved!==t&&ch.lod.force===t)ch.lod.force=resolved;
  // The game requests hero repeatedly in menus/close combat. Avoid rebuilding
  // visibility/materials when that request caps to the already active game tier.
  if(resolved!==t&&ch.lod.tier===resolved&&ch.lod.to<0&&ch.meshes===ch.lodSets[resolved]?.meshes)return;
  const result=originalSetTier.call(this,resolved);refresh(true);return result;
 };
 ch._startFade=function(t){
  const resolved=capTier(t);
  if(resolved===ch.lod.tier)return;
  const result=originalStartFade.call(this,resolved);refresh(true);return result;
 };
 ch._updateLod=function(...a){const r=originalUpdateLOD.apply(this,a);refresh(true);return r};
 function unmount(){
  if(detached)return;detached=true;installed.delete(ch);ch._applyFace=originalApply;ch._updateLod=originalUpdateLOD;ch._setTier=originalSetTier;ch._startFade=originalStartFade;ch.dispose=originalDispose;
  group.removeFromParent();pruneRetiredTiers();
  for(const e of entries.values())retireEntry(e,true);
  entries.clear();
  release();
  ch.setLod(priorForce>=0?priorForce:priorTier);if(priorForce<0)ch.setLod(null);
 }
 ch.dispose=function(...args){unmount();return originalDispose.apply(this,args)};
 installed.add(ch);
 if(priorForce>=0)ch.setLod(capTier(priorForce));else{
  ch.setLod(null);
  if(detailPolicy==='medium'&&!ch._lockerPreview&&ch.lod.tier===0)ch._setTier(1);
 }
 refresh(true);initializing=false;
 // The fitted neck is part of the same native skin draw; there is no separate neck mesh.
 return Object.freeze({style,slot,group,get bodySkin(){return detached?null:ch.meshes.skin;},head:ch.bones.head,update:()=>refresh(false),unmount,setFaceNormalStrength,setFaceSurfaceMaps,readState:()=>({mouth:prevM,lid:prevL,visible:!detached&&group.visible,detailPolicy,tier:ch.lodTier,lightweight:lite})});
 }catch(error){
  if(rollback)rollback();else release();
  throw error;
 }
}
