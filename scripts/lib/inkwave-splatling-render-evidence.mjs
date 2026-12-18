import assert from 'node:assert/strict';

// Serialized into the real emitted Game page. Match every retained native
// head to a distinct uploaded production instance, not an unrelated FX count.
export async function readSplatlingBackend() {
  const {isSplatlingCosmeticProjectile,SPLATLING_COSMETICS:C}=await import('/patches/splatoon3/runtime/splatling-cosmetics.mjs');
  const G=window.__G,ps=G.projectiles,B=ps.blobs,m=new B.matrix.constructor(),used=new Set();
  const sources=[['high',B],['low',ps.blobsLow]].filter(([,mesh])=>mesh);
  const heads=window.volumeHeads.map(p=>{
    const expectedRadius=C.radius*Math.min(1,Math.max(0,p.age)*30);
    let bucket=null,index=-1,matrix=null,source=null;
    search: for(const [id,mesh] of sources){
      if(!mesh.visible)continue;
      for(let i=0;i<mesh.count;i++){
        const key=id+':'+i;
        if(used.has(key))continue;mesh.getMatrixAt(i,m);const a=m.elements;
        if(Math.hypot(a[12]-p.pos.x,a[13]-p.pos.y,a[14]-p.pos.z)<1e-3){
          bucket=id;index=i;matrix=Array.from(a);used.add(key);source=mesh;break search;
        }
      }
    }
    const radius=matrix?Math.hypot(...matrix.slice(0,3)):null;
    const copied=(name,width)=>source?Array.from(source.geometry.getAttribute(name).array.slice(index*width,index*width+width)):null;
    return {owned:isSplatlingCosmeticProjectile(p),bucket,index,matrix,radius,expectedRadius,
      shape:copied('aShape',4),look:copied('aInkLook',4),petals:copied('aFourPetals',2)};
  });
  window.splatlingEvidenceIndices=heads.map(({bucket,index})=>({bucket,index}));
  return {backend:'splatling-shared-blob',buckets:sources.map(([id,mesh])=>({
      id,visible:mesh.visible,count:mesh.count,capacity:mesh.instanceMatrix.array.length/16})),
    volumeActive:G.fx.inkVolumes.metrics.active,historyOwned:window.volumeHeads.filter(p=>ps.projectileVisuals?.handles(p)).length,
    tailLength:C.tailLength,heads};
}

export function assertSplatlingBackend(data) {
  const b=data.splatling;
  assert(b&&b.backend==='splatling-shared-blob','explicit Splatling backend evidence required');
  assert(Array.isArray(b.buckets)&&b.buckets.length>=1&&b.buckets.length<=2,'native blob bucket evidence');
  const buckets=new Map(b.buckets.map(row=>[row.id,row]));
  assert.equal(buckets.size,b.buckets.length,'unique native blob buckets');
  assert(buckets.has('high')&&[...buckets.keys()].every(id=>id==='high'||id==='low'));
  for(const bucket of buckets.values()){
    assert.equal(bucket.capacity,700,'existing shared capacity retained per allocated bucket');
    assert(Number.isInteger(bucket.count)&&bucket.count>=0&&bucket.count<=bucket.capacity,'bounded bucket count');
  }
  const count=b.buckets.reduce((total,row)=>total+(row.visible?row.count:0),0);
  assert(data.eligible>0&&count>0,'native Splatling bodies must remain visibly submitted');
  assert(count<=700,'sum of submitted LOD bodies retains the existing projectile budget');
  assert.equal(b.heads.length,data.eligible,'every retained native Splatling head is inspected');
  assert.equal(new Set(b.heads.map(p=>p.bucket+':'+p.index)).size,data.eligible,'one distinct body per native head');
  assert.equal(b.volumeActive,0,'Splatling cannot duplicate its old Shooter volume');
  assert.equal(b.historyOwned,0,'Splatling cannot duplicate a history body');
  for(const p of b.heads){
    const bucket=buckets.get(p.bucket);
    assert(p.owned&&bucket?.visible&&Number.isInteger(p.index)&&p.index>=0&&p.index<bucket.count,'a retained Splatling head has an uploaded owned instance');
    assert(p.matrix?.length===16&&p.matrix.every(Number.isFinite),'finite native body transform');
    assert(p.expectedRadius>0&&Math.abs(p.radius-p.expectedRadius)<1e-6,'uploaded Splatling world radius');
    assert(p.shape?.length===4&&p.shape.every(Number.isFinite)&&p.shape[0]>=1&&p.shape[0]<=1+b.tailLength/p.radius+1e-4,'compact Splatling tail');
    assert(p.look?.length===4&&p.look.every(Number.isFinite)&&p.look[1]>0,'rounded Splatling branch, not a Shooter rod');
    assert.deepEqual(p.petals,[0,0],'Splatling does not inherit Roller petals');
  }
}

export function assertSplatlingPixels(check,view='') {
  assert(check.visiblePixels>0&&check.calls>0&&check.triangles>0,'production Splatling body renders pixels: '+view);
  assert.equal(check.suppressedPixels,0,'selected production body owns every pixel: '+view);
  assert(check.interior>0&&check.brightInterior>0,'nonempty opaque, colored reference interior: '+view);
  assert.equal(check.darkTransparent,0,'Splatling interior opacity: '+view);
  assert.equal(check.blackPixels,0,'Splatling black side: '+view);
}

// Inspector-only copies of the exact selected production matrices/attributes.
// The original Game camera, native heads, material and buffers stay unchanged.
export async function createSplatlingInspector() {
  const T=await import('three'),G=window.__G,ps=G.projectiles,indices=window.splatlingEvidenceIndices;
  if(!indices?.length||indices.some(row=>!row.bucket||row.index<0))throw Error('missing uploaded Splatling instances');
  const scene=new T.Scene();scene.environment=G.scene.environment;
  const production=ps.blobs.material,meshes=[];
  const matrix=new T.Matrix4(),color=new T.Color();
  for(const [id,source] of [['high',ps.blobs],['low',ps.blobsLow]]){
    const selected=indices.filter(row=>row.bucket===id).map(row=>row.index);
    if(!selected.length)continue;
    if(!source?.visible||source.material!==production||selected.some(i=>i>=source.count))throw Error('unverified production blob bucket');
    const geometry=source.geometry.clone();
    for(const [name,a]of Object.entries(source.geometry.attributes))if(a.isInstancedBufferAttribute){
      const array=new a.array.constructor(selected.length*a.itemSize);
      for(const [j,i]of selected.entries())array.set(a.array.subarray(i*a.itemSize,(i+1)*a.itemSize),j*a.itemSize);
      geometry.setAttribute(name,new T.InstancedBufferAttribute(array,a.itemSize,a.normalized));
    }
    const mesh=new T.InstancedMesh(geometry,source.material,selected.length);
    for(const [j,i]of selected.entries()){source.getMatrixAt(i,matrix);mesh.setMatrixAt(j,matrix);source.getColorAt(i,color);mesh.setColorAt(j,color);}
    mesh.matrix.copy(source.matrixWorld);mesh.matrixAutoUpdate=false;mesh.frustumCulled=false;
    meshes.push(mesh);scene.add(mesh);
  }
  const instances=meshes.reduce((total,mesh)=>total+mesh.count,0);
  if(instances!==indices.length)throw Error('incomplete production bucket copy');
  scene.add(new T.HemisphereLight(0xffffff,0x444444,3));
  const light=new T.DirectionalLight(0xffffff,3);light.position.set(-4,9,-3);scene.add(light);
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});renderer.setSize(640,640);renderer.setClearColor(0,0);
  renderer.domElement.id='splatling-inspect';renderer.domElement.style.cssText='position:fixed;left:0;top:0;z-index:999999;background:#161c2a';document.body.append(renderer.domElement);
  const key=production.customProgramCacheKey();
  const diagnosticMaterial=mode=>{
    const material=production.clone();
    material.customProgramCacheKey=()=>key+'-qa-'+mode;
    material.onBeforeCompile=(shader,r)=>{
      production.onBeforeCompile.call(material,shader,r);
      if(mode==='reference'){
        // Native blobs have no volume alpha texture. Preserve their exact
        // vertex deformation and intentional near discard in an unlit mask.
        const near=shader.fragmentShader.match(/\{\s*float iwNear\s*=[\s\S]*?if\s*\(iwIgn\s*>\s*iwNear\)\s*discard;\s*\}/g);
        if(near?.length!==1)throw Error('one production near-discard block required');
        shader.fragmentShader='#include <common>\n#include <color_pars_fragment>\nvarying vec3 vViewPosition;\nvoid main(){\n'+near[0]+'\ngl_FragColor=vec4(vColor.rgb,1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';
      }else{
        const anchor='#include <colorspace_fragment>';
        if(shader.fragmentShader.split(anchor).length!==2)throw Error('one production output color stage required');
        const fault=mode==='half-alpha'?'gl_FragColor.a=0.5;':'gl_FragColor.rgb=vec3(0.0);';
        shader.fragmentShader=shader.fragmentShader.replace(anchor,anchor+'\n'+fault);
      }
    };
    if(mode==='reference')Object.assign(material,{transparent:false,opacity:1,alphaTest:0,transmission:0,blending:T.NoBlending,map:null,alphaMap:null});
    return material;
  };
  const reference=diagnosticMaterial('reference'),halfAlpha=diagnosticMaterial('half-alpha'),blackSide=diagnosticMaterial('black-side');
  const target=new T.WebGLRenderTarget(256,256),pixels=new Uint8Array(256*256*4),mask=new Uint8Array(pixels.length),box=new T.Box3();
  for(const p of window.volumeHeads)box.expandByPoint(p.pos);
  const centre=box.getCenter(new T.Vector3()),span=Math.max(1,box.getSize(new T.Vector3()).length()*.6),camera=new T.PerspectiveCamera(45,1,.01,200);
  const count=()=>{renderer.readRenderTargetPixels(target,0,0,256,256,pixels);let n=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i]>0)n++;return n;};
  window.renderSplatlingView=(xyz,fault=null)=>{
    camera.position.copy(centre).add(new T.Vector3(...xyz).normalize().multiplyScalar(span*2.5));camera.lookAt(centre);camera.updateMatrixWorld();
    const actual=fault==='half-alpha'?halfAlpha:fault==='black-side'?blackSide:production;
    renderer.setRenderTarget(target);for(const mesh of meshes){mesh.visible=true;mesh.material=reference;}renderer.render(scene,camera);renderer.readRenderTargetPixels(target,0,0,256,256,mask);
    for(const mesh of meshes)mesh.material=actual;renderer.render(scene,camera);const visiblePixels=count();
    let interior=0,brightInterior=0,darkTransparent=0,blackPixels=0;
    for(let y=2;y<254;y++)for(let x=2;x<254;x++){
      let inside=true;for(let dy=-2;dy<=2&&inside;dy++)for(let dx=-2;dx<=2;dx++)if(mask[((y+dy)*256+x+dx)*4+3]<254){inside=false;break;}
      if(!inside)continue;interior++;const i=(y*256+x)*4;
      if(pixels[i+3]<254)darkTransparent++;
      if(Math.max(mask[i],mask[i+1],mask[i+2])>64){brightInterior++;if(Math.max(pixels[i],pixels[i+1],pixels[i+2])<8)blackPixels++;}
    }
    for(const mesh of meshes)mesh.visible=false;renderer.render(scene,camera);const suppressedPixels=count();for(const mesh of meshes)mesh.visible=true;
    renderer.setRenderTarget(null);renderer.render(scene,camera);
    return {visiblePixels,suppressedPixels,instances,calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,interior,brightInterior,darkTransparent,blackPixels};
  };
  window.readSplatlingShaderEvidence=()=>{
    const program=renderer.properties.get(production).currentProgram,gl=renderer.getContext();
    if(!program?.vertexShader||!program.fragmentShader)throw Error('compiled production shader evidence required');
    return {material:{type:production.type,transparent:production.transparent,opacity:production.opacity,alphaTest:production.alphaTest,transmission:production.transmission,map:!!production.map,alphaMap:!!production.alphaMap,cacheKey:key},vertex:gl.getShaderSource(program.vertexShader),fragment:gl.getShaderSource(program.fragmentShader)};
  };
  window.disposeSplatlingInspector=()=>{for(const mesh of meshes){mesh.geometry.dispose();mesh.dispose();}for(const m of [reference,halfAlpha,blackSide])m.dispose();target.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();delete window.renderSplatlingView;delete window.readSplatlingShaderEvidence;delete window.disposeSplatlingInspector;};
  return {instances,productionMaterial:true,selectedProductionAttributes:true,scope:'isolated selected production instances; Game-camera visibility is not established'};
}
