import assert from 'node:assert/strict';

// Dualies and Splatling rounds are S3 rods (s3-projectile-shapes.mjs).
// Serialized into the real emitted Game page: reads the uploaded instances for
// window.volumeHeads and renders them alone with the game's own material.
export async function inspectRodRounds(kind) {
  const G=window.__G,T=await import('three');
  const {bodyParams,BODY_KIND}=await import('/patches/splatoon3/runtime/s3-projectile-shapes.mjs');
  const system=G.projectiles,heads=system.list.filter(p=>p.delay<=0&&!p._qualityDead);
  const snapshot=()=>JSON.stringify(system.list.map(p=>[p.wid,p.type,p.age,p.delay,p.damage,p.life,p.radius,p.size,p.grav,p.drag,p.pos.toArray(),p.vel.toArray(),p.seed,JSON.stringify(p.inkMeta)]));
  const before=snapshot();system._draw();const authorityUnchanged=before===snapshot();
  const owner=system._s3Shapes,body=owner?.body,matrix=new T.Matrix4(),position=new T.Vector3();
  const rounds=heads.map((p,i)=>{
   const params=bodyParams(p,kind,p.vel.length());
   body?.getMatrixAt(i,matrix);position.setFromMatrixPosition(matrix);
   return {kind:p.s3Shape,attached:params.attached,age:p.age,travel:p.start.distanceTo(p.pos),
    kindMatches:owner?.bodyData?.getY(i)===BODY_KIND.shot,
    positionError:position.distanceTo(p.pos),radius:params.R};
  });
  const indices=body?.geometry?.index?.count||0,vertices=body?.geometry?.attributes?.position?.count||0;
  let visiblePixels=0,opaquePixels=0,emptyPixels=0,calls=0,triangles=0;
  if(body?.visible&&body.count&&heads.length) {
   const scene=new T.Scene(),isolated=body.clone();isolated.onBeforeRender=body.onBeforeRender;
   scene.add(isolated,new T.HemisphereLight(0xffffff,0x444444,3));
   const light=new T.DirectionalLight(0xffffff,2.2);light.position.set(1,2,3);scene.add(light);
   const bounds=new T.Box3().setFromPoints(heads.map(p=>p.pos));
   const extent=bounds.getSize(new T.Vector3()).length()+Math.max(...heads.map(p=>p.start.distanceTo(p.pos)))+0.5;
   const centre=bounds.getCenter(new T.Vector3());
   const dir=heads[0].vel.clone().normalize();
   const side=new T.Vector3().crossVectors(dir,new T.Vector3(0,1,0));
   if(side.lengthSq()<0.01)side.set(1,0,0);
   side.normalize().addScaledVector(dir,-.2).add(new T.Vector3(0,.2,0)).normalize();
   const camera=new T.PerspectiveCamera(45,1,.01,100);
   camera.position.copy(centre).addScaledVector(side,extent*2);camera.lookAt(centre);
   const renderer=new T.WebGLRenderer({alpha:true,antialias:false});const target=new T.WebGLRenderTarget(256,256);
   const rgba=new Uint8Array(256*256*4);
   try {
    renderer.setClearColor(0,0);renderer.setRenderTarget(target);renderer.render(scene,camera);
    ({calls,triangles}=renderer.info.render);renderer.readRenderTargetPixels(target,0,0,256,256,rgba);
    for(let i=0;i<rgba.length;i+=4){if(rgba[i+3]>0&&Math.max(rgba[i],rgba[i+1],rgba[i+2])>8)visiblePixels++;if(rgba[i+3]>=254)opaquePixels++;}
    isolated.visible=false;renderer.render(scene,camera);renderer.readRenderTargetPixels(target,0,0,256,256,rgba);
    for(let i=3;i<rgba.length;i+=4)if(rgba[i]>0)emptyPixels++;
   } finally {
    // Instanced buffers are cloned; geometry and material remain game-owned.
    isolated.dispose();target.dispose();renderer.dispose();renderer.forceContextLoss();
   }
  }
  return {rounds,sameHeads:heads.length===window.volumeHeads.length&&heads.every((p,i)=>p===window.volumeHeads[i]),count:body?.count||0,reportedCount:system.s3ShapeCounts?.body||0,meshVisible:!!body?.visible,
   indices,vertices,visiblePixels,opaquePixels,emptyPixels,calls,triangles,authorityUnchanged,volumeActive:G.fx.inkVolumes.metrics.active};
 }

export function assertRodRounds(check, kind, phase, eligible) {
  const label=kind+' '+phase;
  assert(eligible>0&&check.count===eligible,label+' one instance per native round');
  assert.equal(check.reportedCount,check.count);
  assert(check.meshVisible&&check.indices>0&&check.vertices>0&&check.calls>0&&check.triangles===check.indices/3*check.count,label+' submitted geometry');
  assert(check.sameHeads,label+' the same native rounds');assert.equal(check.rounds.length,check.count);
  assert(check.rounds.every(p=>p.kind===kind&&p.kindMatches&&p.positionError<1e-4&&p.radius>0&&p.attached===(phase==='first')),
    label+' native trajectory and body phase: '+JSON.stringify(check.rounds));
  assert(check.visiblePixels>0&&check.opaquePixels>0&&check.emptyPixels===0,label+' ink pixels with empty negative control');
  assert(check.authorityUnchanged,label+' drawing never changes gameplay state');
  assert.equal(check.volumeActive,0,label+' has no second volume body');
}
