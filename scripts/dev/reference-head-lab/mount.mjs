/** Local INKWAVE character model. Supply INKWAVE's THREE instance and BONE_INDEX. */
import {makeCharacterNeckFlareFit,mapCharacterNeckBuffer} from './character-neck-fit.mjs';
export const MODEL_STYLES = Object.freeze({tide:'000',bob:'001',swoop:'003',twin:'004',knot:'006',slick:'007'});
export const NATIVE_HAIR = Object.freeze({tide:0,slick:1,twin:2,bob:3,knot:6,swoop:7});
const installed=new WeakSet();
export async function mountInkWaveModel(ch,{THREE:T,BONE_INDEX,style='slick',length=0.5,axisMm=19,assetRoot=new URL('./data/',import.meta.url)}={}){
 if(!T?.Bone || !Number.isInteger(BONE_INDEX?.browL) || !Number.isInteger(BONE_INDEX?.browR) || !ch?.bones?.head || !ch?._applyFace || !ch.setLod)throw new TypeError('Pass INKWAVE Character, THREE, and BONE_INDEX');
 if(!Object.hasOwn(MODEL_STYLES,style))throw new RangeError('Unsupported model style: '+style);
 if(!Number.isFinite(length)||length<.42||length>1||!Number.isFinite(axisMm)||axisMm<0||axisMm>28)throw new RangeError('neck fit range');
 if(installed.has(ch))throw new Error('Unmount the previous local model first.');
 const slot=MODEL_STYLES[style],root=new URL(assetRoot,import.meta.url),path=(p)=>new URL(p,root).href;
 const loader=new T.TextureLoader(),loadTexture=(p)=>loader.loadAsync(path(p));
 const read=async(p)=>{const r=await fetch(path(p));if(!r.ok)throw new Error('Model data unavailable: '+p);return r.json()};
 const hp='hair/'+slot+'/';
 const texNames=['face','eye-teal','lid-fold',...Array.from({length:6},(_,i)=>'lid'+i)].map(n=>n+'.png');
 const [face,hairData,textures]=await Promise.all([read('face.json'),read(hp+'mesh.json'),Promise.all([...texNames,hp+(slot==='007'?'hair-detail.png':'hair-color.png'),hp+'hair-rough.png',hp+'hair-normal.png'].map(loadTexture))]);
 const modes=new Set(['skin','eye','lid','mouth','hair','hairsub']);
 for(const data of [face,hairData]){
  if(!Array.isArray(data)||data.length<1||data.length>40)throw new TypeError('Invalid local model mesh list');
  for(const item of data){
   const {mode,name,positions,normal,uv,jaw=[]}=item??{};
   if(!modes.has(mode)||typeof name!=='string'||!Array.isArray(positions)||!positions.length||
     positions.length%9!==0||positions.length>250000||!Array.isArray(normal)||normal.length!==positions.length||
     !Array.isArray(uv)||uv.length*3!==positions.length*2||!Array.isArray(jaw)||(jaw.length&&jaw.length!==uv.length)||
     ![positions,normal,uv,jaw].every(a=>a.every(Number.isFinite)))throw new TypeError('Invalid local mesh: '+name);
  }
 }
 if(installed.has(ch))throw new Error('Model was mounted while assets loaded.');
 const [faceTex,eyeTex,lidFold,...others]=textures,lids=others.slice(0,6),[hairMap,rgh,nrm]=others.slice(6);
 for(const t of [faceTex,eyeTex,lidFold,hairMap])t.colorSpace=T.SRGBColorSpace;
 textures.forEach(t=>{t.anisotropy=4;});
 const priorForce=ch.lod?.force??-1,priorTier=ch.lod?.tier??1;
 ch.setLod('hero');
 const S=ch.meshes.skin,eyes=ch.meshes.eyes,h=ch.meshes.hair,C=ch.meshes.cloth;
 const snapshots=[S,eyes,h,C].map(o=>[o,o.geometry,o.visible]);const keepHide=[S,eyes];
 const group=new T.Group();group.name='INKWAVE local model '+style;
 const ownedGeo=new Set(),ownedMat=new Set(),ownedTex=new Set(textures);
 const mat=(options)=>{const m=new T.MeshStandardMaterial(options);ownedMat.add(m);return m;};
 const tone=mat({map:faceTex,roughness:.71,side:T.DoubleSide});
 const eyeMat=mat({map:eyeTex,roughness:.46,side:T.DoubleSide});
 const lid=mat({color:0xCC9274,roughness:.71,alphaMap:lids[0],alphaTest:.48,side:T.DoubleSide});
 const teem=ch.u.uTeam.value;
 const hairMat=new T.MeshPhysicalMaterial({color:slot==='007'?teem:0xffffff,map:hairMap,roughness:1,roughnessMap:rgh,normalMap:nrm,clearcoat:.67,clearcoatRoughness:.26});
 hairMat.normalScale.set(.38,.38);ownedMat.add(hairMat);
 const subHair=mat({color:teem.clone().multiplyScalar(.68),roughness:.65,side:T.DoubleSide});
 const tooth=mat({color:0xeed7c4,roughness:.65,side:T.DoubleSide});
 const cavity=mat({color:0x5c2136,roughness:.84,side:T.DoubleSide});
 const rest=ch.rest.head,pivot=[0,1.215,.175],hs=.954,hy=.0103;
 const clone=(g)=>{const v=g.clone();ownedGeo.add(v);return v;},faceMoves=[],eyeMeshes=[];
 for(const m of [...face,...hairData]){
  const g=new T.BufferGeometry();ownedGeo.add(g);
  g.setAttribute('position',new T.Float32BufferAttribute(m.positions.map((x,i)=>{const j=i%3;return pivot[j]+hs*(x-pivot[j])+(j===1?hy:0)-rest.getComponent(j)}),3));
  g.setAttribute('normal',new T.Float32BufferAttribute(m.normal,3));g.setAttribute('uv',new T.Float32BufferAttribute(m.uv,2));
  if(m.mode==='eye'){
   const index=[[],[]];
   for(let i=0;i<m.positions.length/9;i++){const j=i*9;index[m.positions[j]+m.positions[j+3]+m.positions[j+6]<0?0:1].push(i*3,i*3+1,i*3+2);}
   for(const ids of index){
    const i=clone(g);i.setIndex(ids);const em=eyeMat.clone();const t=eyeTex.clone();t.needsUpdate=true;ownedTex.add(t);em.map=t;ownedMat.add(em);
    const e=new T.Mesh(i,em);eyeMeshes.push(e);group.add(e);
   }
   continue;
  }
  const material=m.mode==='lid'?lid:m.mode==='hair'?hairMat:m.mode==='hairsub'?subHair:m.mode==='mouth'?(m.name.startsWith('Mouth')?cavity:tooth):tone;
  const o=new T.Mesh(g,material);o.name=m.name;group.add(o);
  if(m.jaw?.length)faceMoves.push([g,g.attributes.position.array.slice(),m.jaw]);
 }
 const st=S.geometry, pos=st.attributes.position, ni=[],I=st.index;
 for(let i=0;i<I.count;i+=3){const a=[I.getX(i),I.getX(i+1),I.getX(i+2)];if(a.every(v=>pos.getY(v)<1.092&&Math.abs(pos.getX(v))<.083))ni.push(...a);}
 if(!ni.length)throw new Error('Neck region was not found on this Character mesh.');
 const ng=clone(st);ng.setIndex(ni);const np=ng.attributes.position;
 for(const i of new Set(ni)){
  const y=np.getY(i),z=np.getZ(i), w=T.MathUtils.smoothstep(y,1.010,1.075);
  const back=-.046;
  const excess=Math.max(0,back-z);
  // The stock mesh can contain part of its old jaw along the upper rear ring.
  // Seat that ring under the transplanted head rather than leave a rear spike.
  np.setY(i,y+(.032+hy*.85)*w);
  np.setZ(i,z+excess*w+.007*w);
 }
 const joint=new T.SkinnedMesh(ng,S.material);joint.name='INKWAVE local neck';joint.bindMode=S.bindMode;joint.bind(S.skeleton,S.bindMatrix.clone());joint.frustumCulled=false;
 const cg=clone(C.geometry),fit=makeCharacterNeckFlareFit();
 const dz=axisMm*.001;
 function form(g,role){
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
  p.array.set(out.positions);p.needsUpdate=true;
  if(n&&out.normals){n.array.set(out.normals);n.needsUpdate=true;}
  g.computeBoundingSphere();
 }
 form(ng,'neck');form(cg,'collar');
 const brows=clone(h.geometry),ids=[],si=brows.attributes.skinIndex,bi=brows.index;
 for(let i=0;i<bi.count;i+=3){const row=[bi.getX(i),bi.getX(i+1),bi.getX(i+2)];if(row.every(v=>[BONE_INDEX.browL,BONE_INDEX.browR].includes(si.getX(v))))ids.push(...row);}
 brows.setIndex(ids);
 for(const i of new Set(ids)){const p=brows.attributes.position;p.setZ(i,p.getZ(i)+.0135);}
 brows.attributes.position.needsUpdate=true;
 h.geometry=brows;C.geometry=cg;keepHide.forEach(o=>o.visible=false);S.parent.add(joint);ch.bones.head.add(group);
 const lidMesh=group.getObjectByName('Eyelids_Model__M_Eyelids');const originalApply=ch._applyFace,originalUpdateLOD=ch._updateLod,originalDispose=ch.dispose;
 let prevM='',prevL=-1,prevOpen=-1,prevSmile=-1,detached=false;
 function sync(){
  const F=ch.face,op=T.MathUtils.clamp(F.open??0,0,1),sm=T.MathUtils.clamp(F.smile??0,0,1),m=op>.32?'02':sm>.4?'01':'00';
  if(m!==prevM){for(const o of group.children)if(o.name.startsWith('Mouth'))o.visible=o.name.startsWith('Mouth'+m);prevM=m;}
  if(op!==prevOpen||sm!==prevSmile){
   const ang=.86*op,cos=Math.cos(ang),sin=Math.sin(ang),cy=1.166-rest.y,cz=.116-rest.z;
   for(const [g,B,w] of faceMoves){const P=g.attributes.position,A=P.array;
    for(let i=0;i<P.count;i++){
     const k=3*i,jaw=w[2*i],corner=w[2*i+1],y=B[k+1]-cy,z=B[k+2]-cz;
     A[k]=B[k]+Math.sign(B[k])*.007*corner*sm;A[k+1]=B[k+1]+jaw*(y*(cos-1)-z*sin)+.012*corner*sm;A[k+2]=B[k+2]+jaw*(y*sin+z*(cos-1));
    }P.needsUpdate=true;
   }
   prevOpen=op;prevSmile=sm;
  }
  const L=F.blinkL??0,R=F.blinkR??0,l=L>.78&&R>.78?3:L>.78?5:R>.78?4:Math.max(L,R)>.45?2:Math.max(L,R)>.12?1:0;
  if(l!==prevL){lidMesh.visible=l!==0;lid.alphaMap=lids[l];lid.map=l>=3?lidFold:null;lid.color.set(l>=3?0xffffff:0xcc9274);lid.needsUpdate=true;prevL=l;}
  const gx=T.MathUtils.clamp((F.gazeX??0)*.17,-.104,.104),gy=T.MathUtils.clamp((F.gazeY??0)*.14,-.1,.1);
  for(const e of eyeMeshes)e.material.map.offset.set(-gx,gy);
  if(slot==='007')hairMat.color.copy(teem);
  const kid=ch.form==='kid'||!ch.form;group.visible=kid;joint.visible=kid;keepHide.forEach(o=>o.visible=false);
 }
 ch._applyFace=function(...a){const r=originalApply.apply(this,a);sync();return r};
 // Keep the intended hero geometry for this actor only. Detach before restyling.
 ch._updateLod=function(){if(ch.lod.tier!==0)ch.setLod('hero');};
 function unmount(){
  if(detached)return;detached=true;installed.delete(ch);ch._applyFace=originalApply;ch._updateLod=originalUpdateLOD;ch.dispose=originalDispose;
  group.removeFromParent();joint.removeFromParent();for(const [o,g,v] of snapshots){o.geometry=g;o.visible=v;}
  ownedGeo.forEach(g=>g.dispose());ownedMat.forEach(m=>m.dispose());ownedTex.forEach(t=>t.dispose());
  ch.setLod(priorForce>=0?priorForce:priorTier);if(priorForce<0)ch.setLod(null);
 }
 ch.dispose=function(...args){unmount();return originalDispose.apply(this,args)};
 installed.add(ch);sync();
 return Object.freeze({style,slot,group,neck:joint,head:ch.bones.head,update:sync,unmount,readState:()=>({mouth:prevM,lid:prevL,visible:group.visible})});
}
