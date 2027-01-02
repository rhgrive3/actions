import * as nativeWork from '../runtime/native-work.mjs';
import * as nativeZFighting from '../runtime/native-zfighting.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';

async function fixture(customData=null,options={},quality='high',zfighting=nativeZFighting) {
  const context = vm.createContext({ console });
  const make = values => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context });
  const modules = {
    three: make(THREE), './native-work.mjs': make(nativeWork),
    '../../../src/world/levelMaterial.js': make({ createLevelMaterial() { throw Error('unused'); } }),
    './native-paint-detail.mjs': make({ enableNativePaintDetail() { throw Error('unused'); } }),
    './native-zfighting.mjs': make(zfighting),
  };
  const module = new vm.SourceTextModule(fs.readFileSync(new URL('../runtime/native-render.mjs', import.meta.url), 'utf8'), { context });
  await module.link(name => modules[name]);
  await module.evaluate();
  const vertices = new Float32Array([
    1, 2, 3, 0, 1, 0, 0, 0,
    4, 2, 3, 0, 1, 0, 1, 0,
    1, 2, 6, 0, 1, 0, 0, 1,
  ]);
  const object = { active: true, material: 'concrete', vo: 0, vc: 3, io: 0, ic: 3, collidable: true };
  const data = { vertices, indices: new Uint32Array([0, 1, 2]), manifest: { materials: {}, objects: [object] } };
  return { display: module.namespace.nativeDisplay(customData||data, new Map(), quality,options), vertices, specializeNativeSourceLowLambert:module.namespace.specializeNativeSourceLowLambert,orderNativeDraws:module.namespace.orderNativeDraws, nativeRenderOptimizationAdmitted:module.namespace.nativeRenderOptimizationAdmitted,compactNativeDisplayGeometry:module.namespace.compactNativeDisplayGeometry,nativeOpaqueMaterialFingerprint:module.namespace.nativeOpaqueMaterialFingerprint, nativeOcclusionGrid:module.namespace.nativeOcclusionGrid,prepareNativeOcclusionTopology:module.namespace.prepareNativeOcclusionTopology,nativeTriangleOccludesBox:module.namespace.nativeTriangleOccludesBox,nativeCacheReorder:module.namespace.nativeCacheReorder,nativeCacheShareVertices:module.namespace.nativeCacheShareVertices,nativeCacheMisses:module.namespace.nativeCacheMisses,nativeReuseInkLighting:module.namespace.nativeReuseInkLighting,nativeNormalCones:module.namespace.nativeNormalCones, compactNativeIndices:module.namespace.compactNativeIndices, installNativeDisplayCulling:module.namespace.installNativeDisplayCulling, specializeNativeSourceAmbient:module.namespace.specializeNativeSourceAmbient };
}

test('a display keeps the rewritten vertices of the z-fighting plan only in its meshes',async()=>{
 const vb=new Float32Array([1,2.5,3,0,1,0,0,0,4,2.5,3,0,1,0,1,0,1,2.5,6,0,1,0,0,1]);let plan;
 const {display}=await fixture({vertices:new Float32Array(24),indices:new Uint32Array([0,1,2]),manifest:{materials:{},objects:[{name:'floor',active:true,material:'concrete',vo:0,vc:3,io:0,ic:3,collidable:true}]}},{},'high',{...nativeZFighting,
  *prepareNativeZFightingPlanSteps(...args){plan=yield* nativeZFighting.prepareNativeZFightingPlanSteps(...args);plan.overrideByObject.set('floor',{vb,ib:new Uint32Array([0,1,2])});return plan;}});
 const heights=[];display.group.traverse(o=>{const p=o.geometry?.attributes.position;if(p)for(let i=0;i<p.count;i++)heights.push(p.getY(i));});
 assert.deepEqual(heights,[2.5,2.5,2.5],'the rewritten vertices are drawn');
 assert.equal(plan.overrideByObject.size,0);
 display.dispose();
});

test('normal cones conservatively certify every incident triangle, including transformed views',async()=>{
 const {display,nativeNormalCones:cones}=await fixture();display.dispose();
 const positions=[[0,0,0],[1,0,0],[0,1,0],[0,0,1]];
 const vertices=Float32Array.from(positions.flatMap(p=>[...p,1,1,1,0,0])),indices=new Uint32Array([0,1,2,0,3,1,0,2,3]);
 const before=vertices.slice(),ib=indices.slice(),bound=cones(vertices,indices);
 assert.equal(bound.normalized,true);assert.equal(bound.array.BYTES_PER_ELEMENT,1);
 assert.deepEqual(vertices,before);assert.deepEqual(indices,ib);
 let certified=0,fallback=0;
 const n=new THREE.Vector3(1,1,1).normalize();
 for(const scale of [[1,1,1],[.3,2,1.1],[-.7,1.4,2]])for(let t=0;t<240;t++){
  const modelView=new THREE.Matrix4().compose(new THREE.Vector3(2,-1,3),new THREE.Quaternion().setFromEuler(new THREE.Euler(.2,.5,-.4)),new THREE.Vector3(...scale));
  const normalMatrix=new THREE.Matrix3().getNormalMatrix(modelView);
  const eyeView=new THREE.Vector3(Math.sin(t*1.37),Math.cos(t*.71),Math.sin(t*.91)).normalize();
  const eye=eyeView.clone().applyMatrix3(normalMatrix.clone().transpose()).normalize(),facing=n.dot(eye);
  if(Math.abs(facing)>bound.array[0]/255){
   certified++;
   for(const face of [[0,0,1],[0,1,0],[1,0,0]])assert.equal(Math.sign(new THREE.Vector3(...face).dot(eye)),Math.sign(facing));
  }else fallback++;
 }
 assert.ok(certified>20&&fallback>20,'exercise both certified hemispheres and silhouette fallback');
 const invalid=vertices.slice();invalid.set([-1,-1,-1],3);
 assert.equal(cones(invalid,indices).array[0],255,'inverted normals cannot certify');
 assert.equal(cones(vertices,new Uint32Array([0,0,0])).array[0],255,'unused/degenerate corners retain both hemispheres');
 const thin=new Float32Array([0,0,0,0,0,1,0,0,1,0,0,0,0,1,0,0,1,1e-7,0,0,0,1,0,0]);
 assert.deepEqual(Array.from(cones(thin,new Uint32Array([0,1,2])).array),[255,255,255]);
 assert.equal(cones(vertices,[0,1,-1]),null);assert.equal(cones(vertices,[0,1,99]),null);assert.equal(cones(vertices,[0,1]),null);
});

test('normal-cone hemisphere reuse preserves transparent FrontSide and BackSide passes',async()=>{
 const {display,nativeNormalCones:cones}=await fixture();display.dispose();
 const v=new Float32Array([0,0,0,0,0,1,0,0,1,0,0,0,0,1,1,0,0,1,0,0,0,1,0,1]);
 const bound=cones(v,new Uint32Array([0,1,2])).array[0]/255;
 let front=0,back=0;
 for(const flip of [1,-1])for(let i=0;i<720;i++){
  const eye=new THREE.Vector3(Math.sin(i*.71),Math.cos(i*.43),Math.sin(i*.37)).normalize();
  const authored=new THREE.Vector3(0,0,1),facing=authored.dot(eye),passFacing=flip*facing;
  if(Math.abs(passFacing)<=bound)continue;
  const transformed=authored.clone().multiplyScalar(flip);
  const optimized=transformed.clone().multiplyScalar(passFacing<0?-1:1);
  const glFrontFacing=flip*eye.z>0;
  const expected=transformed.clone().multiplyScalar(glFrontFacing?1:-1);
  assert.ok(optimized.distanceTo(expected)<1e-12);
  if(glFrontFacing)front++;else back++;
  if(flip<0&&facing<0)assert.ok(optimized.z<0,'BackSide must not flip the already transformed normal twice');
 }
 assert.ok(front>100&&back>100);
});

test('cone shader falls back at silhouettes, unusual cameras and missing attributes',async()=>{
 const {display,specializeNativeSourceAmbient:specialize}=await fixture(),mesh=display.group.children[0];
 assert.deepEqual(Array.from(mesh.material.defaultAttributeValues.nativeNormalCone),[1]);
 const attr=mesh.geometry.getAttribute('nativeNormalCone');assert.ok(attr);attr.onUploadCallback();assert.equal(attr.array,null);
 const shader={vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader,envMap:true,normalMap:false,envMapCubeUVHeight:1024};
 assert.equal(specialize(shader,true,true),true);
 assert.match(shader.vertexShader,/abs\(nativeFacing\)>nativeNormalCone/);
 assert.ok(shader.vertexShader.includes('#ifdef FLIP_SIDED\nnativeFacing=-nativeFacing;\n#endif'));
 assert.ok(shader.vertexShader.indexOf('nativeFacing=-nativeFacing;')<shader.vertexShader.indexOf('bool nativeSingle='),'apply the BackSide convention before selecting an environment hemisphere');
 assert.match(shader.vertexShader,/determinant\(mat3\(viewMatrix\)\)>0.0/);
 assert.match(shader.vertexShader,/if\(!nativeSingle\)\{vNativeIrradianceBack=getIBLIrradiance/);
 assert.match(shader.fragmentShader,/gl_FrontFacing\?vNativeRadianceFront:vNativeRadianceBack/);
 display.dispose();
});

test('native diffuse ambient keeps unapproved normal maps, unsupported and unfamiliar shader layouts on their original path',async()=>{
 const {display,specializeNativeSourceAmbient:specialize}=await fixture();display.dispose();
 const source=()=>({vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader,envMap:true,normalMap:false,envMapCubeUVHeight:1024});
 for(const change of [{normalMap:true},{envMap:false},{envMapCubeUVHeight:null},{envMapCubeUVHeight:768},{vertexShader:'void main(){}'},{fragmentShader:'void main(){}'}]){
  const shader=Object.assign(source(),change),before={...shader};assert.equal(specialize(shader),false);assert.deepEqual(shader,before);
 }
 const shader=source();assert.equal(specialize(shader),true);
 assert.match(shader.vertexShader,/vNativeIrradianceFront=getIBLIrradiance\(normalize\(transformedNormal\)\)/);
 assert.match(shader.vertexShader,/vNativeIrradianceBack=getIBLIrradiance\(-normalize\(transformedNormal\)\)/,'DoubleSide back faces need the opposite environment hemisphere');
 assert.match(shader.fragmentShader,/gl_FrontFacing\?vNativeIrradianceFront:vNativeIrradianceBack/);
 assert.ok(shader.fragmentShader.includes('getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )'),'view-dependent specular remains per pixel');
 assert.ok(shader.fragmentShader.includes('#include <shadowmap_pars_fragment>'),'shadow sampling is unchanged');
 const broad=source();assert.equal(specialize(broad,true),true);
 assert.match(broad.vertexShader,/nativeView=isOrthographic\?vec3\(0.0,0.0,1.0\):normalize\(-mvPosition.xyz\)/,'both camera types use the production view direction');
 assert.match(broad.fragmentShader,/gl_FrontFacing\?vNativeRadianceFront:vNativeRadianceBack/);
 const missing=source();missing.vertexShader=missing.vertexShader.replace('#include <project_vertex>','');const before={...missing};
 assert.equal(specialize(missing,true),false);assert.deepEqual(missing,before,'unsupported source layout fails open before mutating either stage');
 const mapped=Object.assign(source(),{normalMap:true}),unchanged={...mapped};
 assert.equal(specialize(mapped,true,true),false);assert.deepEqual(mapped,unchanged,'normal maps retain all pixel-frequency IBL, even with cones enabled');

});

test('native glass retains pixel-frequency reflections while matte source surfaces interpolate the broad lobe',async()=>{
 const {display}=await fixture(),matte=display.group.children[0].material;
 const compile=mat=>{const shader={vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader,envMap:true,normalMap:false,envMapCubeUVHeight:1024};mat.onBeforeCompile(shader);return shader;};
 assert.match(compile(matte).fragmentShader,/vNativeRadianceFront/);
 const vertices=new Float32Array([0,0,0,0,1,0,0,0,1,0,0,0,1,0,1,0,0,0,1,0,1,0,0,1]);
 const data={vertices,indices:new Uint32Array([0,1,2]),manifest:{materials:{glass:{}},objects:[{active:true,glass:true,material:'glass',vo:0,vc:3,io:0,ic:3}]}};
 const glass=await fixture(data),shader=compile(glass.display.group.children[0].material);
 assert.doesNotMatch(shader.vertexShader,/vNativeRadiance/);
 assert.ok(shader.fragmentShader.includes('getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )'));
 glass.display.dispose();display.dispose();
});

test('matte stage light moves to the vertices; shadows, glass, normal maps and other light setups do not',async()=>{
 const {display}=await fixture(),mat=display.group.children[0].material;
 const compile=(material,change={})=>{const shader={vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader,envMap:true,normalMap:!!material.normalMap,envMapCubeUVHeight:1024,...change};material.onBeforeCompile(shader);return shader;};
 const {vertexShader,fragmentShader}=compile(mat);
 assert.match(mat.customProgramCacheKey(),/-vl$/);
 assert.match(vertexShader,/vNativeDirect\.zw=nativeLight\(-nativeFrontNormal/,'silhouette vertices light both sides');
 assert.ok(vertexShader.indexOf('bool nativeSingle=')<vertexShader.indexOf('vNativeDirect.xy='));
 assert.ok(vertexShader.indexOf('uniform float roughness;')<vertexShader.indexOf('vec2 nativeLight('),'GLSL needs the uniform before its use');
 assert.match(fragmentShader,/nativeDirect\*=getShadow\(directionalShadowMap\[0\]/,'the shadow stays per pixel');
 assert.match(fragmentShader,/gl_FrontFacing\?vNativeDirect\.xy:vNativeDirect\.zw/);
 // The original per-pixel block survives as the fallback for any other light setup.
 const fallback=fragmentShader.slice(fragmentShader.indexOf('#else\n',fragmentShader.indexOf('vec2 nativeDirect=')));
 for(const chunk of ['lights_physical_fragment','lights_fragment_begin','lights_fragment_end'])assert.ok(fallback.includes('#include <'+chunk+'>'),chunk);
 for(const source of [vertexShader,fragmentShader])assert.match(source,/#if NUM_DIR_LIGHTS == 1 && NUM_HEMI_LIGHTS == 1 && NUM_POINT_LIGHTS == 0/);
 assert.doesNotMatch(compile(mat,{envMap:false}).fragmentShader,/vNativeDirect/);
 for(const change of [m=>{m.normalMap=new THREE.Texture();},m=>{m.roughnessMap=new THREE.Texture();},m=>{m.metalness=.1;},m=>{m.roughness=.24;}]){
  const f=await fixture(),m=f.display.group.children[0].material;change(m);
  assert.doesNotMatch(compile(m).fragmentShader,/vNativeDirect/);assert.doesNotMatch(m.customProgramCacheKey(),/-vl$/);f.display.dispose();
 }
 const low=await fixture(null,{},'low');assert.doesNotMatch(compile(low.display.group.children[0].material).fragmentShader,/vNativeDirect/);low.display.dispose();
 display.dispose();
});

test('the arena draws before its scenery and cut-outs; blended, underlay and unordered meshes keep their place',async()=>{
 const {display,orderNativeDraws:order}=await fixture();
 const mk=(params,data={},renderOrder=0)=>{const m=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshStandardMaterial(params));Object.assign(m.userData,data);m.renderOrder=renderOrder;return m;};
 const scenery={nativeObject:{background:true}},arena={nativeObject:{}},group=new THREE.Group();
 group.add(mk({},arena),mk({},scenery),mk({alphaTest:.3},arena),mk({alphaTest:.3},scenery),mk({transparent:true},scenery),mk({transparent:true,alphaTest:.3},arena),mk({depthWrite:false},scenery),mk({alphaTest:.3},arena,1));
 order(group);
 assert.deepEqual(group.children.map(m=>m.renderOrder),[0,.125,.1875,.1875,0,0,0,1]);
 assert.ok(group.children.every(m=>m.renderOrder<.25||m.renderOrder===1),'before the surrounding world, which starts at 0.25');
 order(group);assert.equal(group.children[1].renderOrder,.125,'idempotent');
 assert.equal(display.group.children[0].renderOrder,0);display.dispose();
});

test('source materials preserve pixel-frequency IBL for normal maps at every strength and encoding',async()=>{
 const {display}=await fixture(),mat=display.group.children[0].material;
 mat.normalMap=new THREE.Texture();
 for(const type of [THREE.TangentSpaceNormalMap,THREE.ObjectSpaceNormalMap])for(const scale of [0,.1,.28,-.28,.5,1]){
  mat.normalMapType=type;mat.normalScale.set(scale,scale);
  const shader={vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader,envMap:true,normalMap:true,envMapCubeUVHeight:1024};
  mat.onBeforeCompile(shader);
  assert.doesNotMatch(shader.vertexShader,/vNativeIrradiance|vNativeRadiance/);
  assert.ok(shader.fragmentShader.includes('#include <normal_fragment_maps>'));
  assert.ok(shader.fragmentShader.includes('#include <lights_fragment_maps>'));
 }
 mat.normalMap.dispose();display.dispose();
});

test('baked native display preserves vertex positions and follows changing parent transforms without local recomposition', async () => {
  const { display, vertices } = await fixture();
  const scene = new THREE.Scene(), parent = new THREE.Group();
  scene.add(parent); parent.add(display.group);
  const mesh = display.group.children[0];
  const position = mesh.geometry.getAttribute('position');
  let compositions = 0;
  const update = mesh.updateMatrix;
  mesh.updateMatrix = function () { compositions++; return update.call(this); };
  for (let frame = 0; frame < 12; frame++) {
    parent.position.set(frame * 0.25, 2 - frame * 0.1, -3);
    parent.rotation.set(frame * 0.01, frame * 0.03, -frame * 0.02);
    parent.scale.set(1 + frame * 0.01, 0.8, 1.2);
    scene.updateMatrixWorld();
    assert.deepEqual(mesh.matrixWorld.elements, parent.matrixWorld.elements);
    for (let i = 0; i < position.count; i++) {
      const actual = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const expected = new THREE.Vector3().fromArray(vertices, i * 8).applyMatrix4(parent.matrixWorld);
      assert.deepEqual(actual.toArray(), expected.toArray());
    }
  }
  assert.equal(compositions, 0);
  display.dispose();
});

test('native display selects exact index width with the WebGL2 primitive restart boundary',async()=>{
 const {display,compactNativeIndices}=await fixture();display.dispose();
 for(const values of [[],[0,1,2],[65532,65533,65534],[65533,65534,65535],[65534,65535,65536],[4294967295,0,1]]){
  const source=new Uint32Array(values),before=source.slice(),result=compactNativeIndices(source),narrow=values.every(i=>i<65535);
  assert.equal(result.BYTES_PER_ELEMENT,narrow?2:4);
  assert.deepEqual(Array.from(result),values);assert.deepEqual(source,before);
  if(!narrow)assert.equal(result,source,'unsafe index arrays must retain original storage');
 }
});

test('native display reads actual index slices, preserves source values and releases uploaded narrowed arrays',async()=>{
 const vertices=new Float32Array(6*8);for(let i=0;i<6;i++){vertices[i*8]=i;vertices[i*8+4]=1;}
 const indices=new Uint32Array([65536,0,1,2,3,4,5,65535]);
 const data={vertices,indices,manifest:{materials:{},objects:[{active:true,name:'slice',material:'plain',vo:0,vc:6,io:1,ic:6,collidable:true}]}};
 const {display}=await fixture(data),attr=display.group.children[0].geometry.index;
 assert.equal(attr.array.BYTES_PER_ELEMENT,2);assert.deepEqual(Array.from(attr.array),[0,1,2,3,4,5]);
 assert.equal(attr.array.byteLength,12);assert.deepEqual(Array.from(indices),[65536,0,1,2,3,4,5,65535]);
 attr.onUploadCallback();assert.equal(attr.array,null,'narrowed CPU buffer follows existing release-on-upload ownership');display.dispose();
});

function cullingMesh(){
 const positions=[];
 // Separate local triangles plus a large boundary-crossing triangle. A
 // centroid-only bound would incorrectly drop its visible corner.
 for(const x of [0,100,-100])positions.push(x-1,-1,-10,x+1,-1,-10,x,1,-10);
 positions.push(-1,0,-8,110,0,-8,110,1,-8);
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geometry.setIndex(Array.from({length:12},(_,i)=>i));geometry.computeBoundingSphere();
 return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());
}
function view(x=0){
 const c=new THREE.PerspectiveCamera(50,1,.1,60);c.position.x=x;c.lookAt(x,0,-10);c.updateMatrixWorld();return c;
}

test('native display tile selection retains every intersecting triangle, exact index order and baked attributes',async()=>{
 const {display,installNativeDisplayCulling}=await fixture();display.dispose();
 const mesh=cullingMesh(),g=mesh.geometry,source=Array.from(g.index.array),attributes=g.attributes;
 const before=Float32Array.from(g.attributes.position.array),culler=installNativeDisplayCulling(mesh,16,1);
 assert.ok(culler.tiles>=3);
 const originalSphere=g.boundingSphere.clone(),parent=new THREE.Group();parent.add(mesh);
 for(const scale of [1,.7,2])for(const turn of [0,.2,-.5])for(const x of [0,100,-100,20]){
  parent.position.set(2,1,-3);parent.scale.setScalar(scale);parent.rotation.y=turn;parent.updateMatrixWorld();
  const camera=view(x),matrix=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld);
  const frustum=new THREE.Frustum().setFromProjectionMatrix(matrix);
  culler.select(camera);
  const selected=Array.from(g.index.array.slice(0,g.drawRange.count));
  assert.deepEqual(selected,[...selected].sort((a,b)=>a-b),'original triangle and corner order');
  for(let t=0;t<source.length;t+=3){
   const box=new THREE.Box3();for(let k=0;k<3;k++)box.expandByPoint(new THREE.Vector3().fromBufferAttribute(g.attributes.position,source[t+k]));
   if(frustum.intersectsBox(box))assert.ok(selected.includes(source[t]),'a potentially visible source triangle was omitted');
   const present=selected.includes(source[t]);for(let k=0;k<3;k++)assert.equal(selected.includes(source[t+k]),present,'triangles remain whole');
  }
  assert.equal(g.attributes,attributes);assert.deepEqual(g.attributes.position.array,before);assert.deepEqual(g.boundingSphere,originalSphere);
 }
 culler.dispose();g.dispose();mesh.material.dispose();
});

test('native display handles alternating colour/reflection/shadow cameras and preserves pending index uploads',async()=>{
 const {display,installNativeDisplayCulling}=await fixture();display.dispose();
 const mesh=cullingMesh(),g=mesh.geometry,colour=view(),reflection=view(100),shadow=view(-100);
 const beforeRender=mesh.onBeforeRender,beforeShadow=mesh.onBeforeShadow,culler=installNativeDisplayCulling(mesh,16,1);
 const select=camera=>{mesh.onBeforeRender(null,null,camera);return Array.from(g.index.array.slice(0,g.drawRange.count));};
 const main=select(colour);assert.ok(main.includes(0));assert.ok(!main.includes(3));
 const version=g.index.version;select(colour);assert.equal(g.index.version,version,'identical view does not upload');
 const pending=g.index.updateRanges.map(r=>({...r}));
 const reflected=select(reflection);assert.ok(reflected.includes(3));
 mesh.onBeforeShadow(null,mesh,colour,shadow);
 const shadowed=Array.from(g.index.array.slice(0,g.drawRange.count));assert.ok(shadowed.includes(6));assert.ok(!shadowed.includes(0));
 assert.deepEqual(select(colour),main);
 for(const r of pending)assert.ok(g.index.updateRanges.some(next=>next.start<=r.start&&next.start+next.count>=r.start+r.count),'unconsumed writes survive camera changes');
 g.index.clearUpdateRanges();g.index.onUploadCallback();assert.ok(g.index.array,'dynamic selections retain CPU storage');
 culler.dispose();assert.equal(mesh.onBeforeRender,beforeRender);assert.equal(mesh.onBeforeShadow,beforeShadow);
 g.dispose();mesh.material.dispose();
});

test('occlusion certificates require full box containment, depth separation and finite positive clip W',async()=>{
 const {display,nativeTriangleOccludesBox:occludes}=await fixture();display.dispose();
 const tri=[[-.9,-.9,-.5],[.9,-.9,-.5],[0,.9,-.5]],box=[[-.05,-.05,.2],[.05,.05,.3]],project=v=>[...v,1];
 assert.equal(occludes(tri,box,project,1024,768),true);
 assert.equal(occludes([tri[0],tri[2],tri[1]],box,project,1024,768),true);
 assert.equal(occludes(tri,[[.8,.8,.2],[.9,.9,.3]],project,1024,768),false);
 assert.equal(occludes(tri,[[-.05,-.05,-.6],[.05,.05,-.4]],project,1024,768),false);
 assert.equal(occludes(tri,box,v=>[...v,-1],1024,768),false);
 assert.equal(occludes([tri[0],tri[0],tri[2]],box,project,1024,768),false);
 assert.equal(occludes(tri,box,v=>[v[0],v[1],NaN,1],1024,768),false);
});
test('cache ordering preserves exact oriented triangles and only accepts modeled improvement',async()=>{
 const {display,nativeCacheReorder:reorder,nativeCacheMisses:misses}=await fixture();display.dispose();
 const rows=[];for(let r=0;r<8;r++)for(let j=0;j<12;j++)rows.push(j*3,j*3+1,j*3+2);
 const index=Uint32Array.from(rows),original=index.slice(),result=reorder(index);
 assert.ok(result);assert.deepEqual(index,original);assert.ok(misses(result.index,16)<misses(index,16));assert.ok(misses(result.index,32)<=misses(index,32));
 const triangles=a=>Array.from({length:a.length/3},(_,i)=>Array.from(a.slice(i*3,i*3+3)).join(',')).sort();
 assert.deepEqual(triangles(result.index),triangles(index));
 assert.equal(reorder(new Uint32Array([0,1,2])),null);
});
test('lighting reuse retains original computation and refuses unfamiliar layouts',async()=>{
 const {display,nativeReuseInkLighting:rewrite}=await fixture();display.dispose();
 const f='void main() {\nvec3 Tf = normalize(vFaceTan - vWNorm * dot(vFaceTan, vWNorm)), Bf = cross(vWNorm, Tf);\ngInkCol = inkCol;\nvec3 T = normalize(vFaceTan - vWNorm * dot(vFaceTan, vWNorm));\n  vec3 Bt = cross(vWNorm, T);\nfloat a=dot(gInkCol, LW);\n}';
 const out=rewrite(f);
 assert.notEqual(out,f);assert.match(out,/iwFaceT=Tf;iwFaceB=Bf;/);assert.match(out,/vec3 T=iwFaceT;vec3 Bt=iwFaceB;/);
 assert.match(out,/float a=iwInkLuma;/);assert.equal(rewrite('void main() {}'),'void main() {}');
});

test('screen coverage grid never fills uncovered cells, gaps or nearer geometry',async()=>{
 const {display,nativeOcclusionGrid:grid}=await fixture();display.dispose();
 const project=v=>[...v,1],tri=[[-.95,-.95,-.6],[.95,-.95,-.6],[0,.95,-.6]];
 const a=grid([tri],project,1024,768);
 assert.ok(a.covered>0);
 assert.equal(a.hidden([[-.04,-.04,.1],[.04,.04,.2]]),true);
 assert.equal(a.hidden([[-.04,-.04,-.8],[.04,.04,-.7]]),false);
 assert.equal(a.hidden([[.8,.8,.1],[.85,.85,.2]]),false);
 assert.equal(a.hidden([[-1.1,-.05,.1],[-.95,.05,.2]]),false);
 const b=grid([[[-.99,-.95,-.4],[-.12,-.95,-.4],[-.55,.95,-.4]],[[.12,-.95,-.5],[.99,-.95,-.5],[.55,.95,-.5]]],project,1024,768);
 assert.equal(b.hidden([[-.58,-.1,.2],[-.52,.1,.3]]),true);
 assert.equal(b.hidden([[.52,-.1,.2],[.58,.1,.3]]),true);
 assert.equal(b.hidden([[-.58,-.1,.2],[.58,.1,.3]]),false,'holes between occluders must remain open');
 assert.equal(grid([tri],v=>[...v,-1],1024,768).covered,0);
 assert.equal(grid([tri],v=>[v[0],v[1],1.1,1],1024,768).covered,0);
});
test('composed guarded halo and normal tangent reuse retain the degenerate-frame fallback',async()=>{
 const {display,nativeReuseInkLighting:rewrite}=await fixture();display.dispose();
 const halo='vec3 Tf0 = vFaceTan - vWNorm * dot(vFaceTan, vWNorm); float TfL = dot(Tf0, Tf0);\n        vec3 Tf = TfL > 1e-6 ? Tf0 * inversesqrt(TfL) : normalize(cross(abs(vWNorm.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), vWNorm));\n        vec3 Bf = cross(vWNorm, Tf);';
 const normal='vec3 T0 = vFaceTan - vWNorm * dot(vFaceTan, vWNorm); float TL = dot(T0, T0);\n  vec3 T = TL > 1e-6 ? T0 * inversesqrt(TL) : normalize(cross(abs(vWNorm.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), vWNorm));\n  vec3 Bt = cross(vWNorm, T);';
 const input='void main() {\ngInkCol = inkCol;\nif(halo>0.0){'+halo+'}\n'+normal+'\nfloat a=dot(gInkCol, LW);\n}';
 const output=rewrite(input);
 assert.match(output,/iwTL > 1e-6 \? iwT0 \* inversesqrt\(iwTL\)/);
 assert.match(output,/vec3 Tf=iwFaceT,Bf=iwFaceB;/);assert.match(output,/vec3 T=iwFaceT;vec3 Bt=iwFaceB;/);
 assert.equal((output.match(/normalize\(cross\(abs\(vWNorm.y\)/g)||[]).length,1);
 assert.equal((output.match(/iwInkLuma=dot\(gInkCol,/g)||[]).length,1);
});

test('exact shared-edge convex walls certify cells across the diagonal but not disconnected walls',async()=>{
 const {display,nativeOcclusionGrid:grid}=await fixture();display.dispose();
 const a=[-.9,-.9,-.4],b=[.9,-.9,-.4],c=[.9,.9,-.4],d=[-.9,.9,-.4],project=v=>[...v,1],box=[[-.3,-.3,.1],[.3,.3,.2]];
 const whole=grid([[a,b,c],[a,c,d]],project,1024,768);
 assert.equal(whole.mergedQuads,1);assert.equal(whole.hidden(box),true);
 const gap=grid([[a,b,c],[[a[0]-.01,a[1],a[2]],[c[0],c[1]+.01,c[2]],d]],project,1024,768);
 assert.equal(gap.mergedQuads,0);assert.equal(gap.hidden(box),false);
 const sameSide=grid([[a,b,c],[a,c,[.5,-.5,-.4]]],project,1024,768);
 assert.equal(sameSide.mergedQuads,0);
});

test('cache sharing preserves full vertex records and exact primitive order',async()=>{
 const {display,nativeCacheShareVertices:share}=await fixture();display.dispose();
 const base=[1,2,3,0,1,0,0,0],other=[2,2,3,0,1,0,1,0],third=[1,2,4,0,1,0,0,1];
 const vertices=new Float32Array([...base,...other,...third,...base,...other,...third]);
 const original=new Uint32Array([0,1,2,3,4,5]),cones=new Uint8Array([1,2,3,1,2,3]);
 const result=share(original,vertices,cones);
 assert.ok(result);assert.deepEqual(Array.from(result.index),[0,1,2,0,1,2]);
 assert.deepEqual(Array.from(original),[0,1,2,3,4,5]);
 for(let i=0;i<original.length;i++){
  const before=original[i],after=result.index[i];
  assert.deepEqual(vertices.slice(before*8,before*8+8),vertices.slice(after*8,after*8+8));
  assert.equal(cones[before],cones[after]);
 }
 const distinct=vertices.slice();distinct[3*8+6]=-0;
 const signed=share(original,distinct,cones);assert.ok(signed);assert.equal(signed.index[3],3);
 const differentCone=cones.slice();differentCone[4]=99;
 const separate=share(original,vertices,differentCone);assert.ok(separate);assert.equal(separate.index[4],4);
 assert.equal(share(original,vertices,new Uint8Array([1,2,3,4,5,6])),null);
 const invalid=vertices.slice();invalid[0]=NaN;assert.equal(share(original,invalid,cones),null);
});

test('coverage rejection skips remaining corner projection without weakening depth or raster margins',async()=>{
 const {display,nativeOcclusionGrid:grid}=await fixture();display.dispose();
 let calls=0;const project=v=>{calls++;return [...v,1];};
 const g=grid([[[-.95,-.95,-.6],[.95,-.95,-.6],[0,.95,-.6]]],project,1024,768);
 calls=0;assert.equal(g.hidden([[.8,.8,.1],[.85,.85,.2]]),false);assert.equal(calls,1);
 calls=0;assert.equal(g.hidden([[-.04,-.04,-.8],[.04,.04,-.7]]),false);assert.equal(calls,1);
 calls=0;assert.equal(g.hidden([[-.04,-.04,.1],[.04,.04,.2]]),true);assert.equal(calls,8);
 assert.equal(g.hidden([[-.04,-.04,.1],[1,.04,.2]]),false);
});

test('prepared authored edge topology handles changing clip validity without stale occlusion',async()=>{
 const {display,nativeOcclusionGrid:grid,prepareNativeOcclusionTopology:prepare}=await fixture();display.dispose();
 const a=[-.9,-.9,-.4],b=[.9,-.9,-.4],c=[.9,.9,-.4],d=[-.9,.9,-.4],e=[0,.8,-.2];
 const triangles=[[a,b,c],[a,c,d],[a,c,e]],topology=prepare(triangles);
 const middle=[[-.2,-.2,.2],[.2,.2,.4]];
 for(const project of [v=>[...v,1],v=>v===e?[...v,-1]:[...v,1],v=>v===d?[...v,-1]:[...v,1]]){
  const cached=grid(null,project,1024,768,64,48,topology);
  const fresh=grid(triangles.filter(tri=>tri.every(v=>project(v)[3]>0)),project,1024,768);
  assert.equal(cached.mergedQuads,fresh.mergedQuads);assert.equal(cached.covered,fresh.covered);
  for(let y=-.8;y<.8;y+=.1)for(let x=-.8;x<.8;x+=.1){
   const box=[[x,y,.1],[x+.03,y+.03,.2]];
   assert.equal(cached.hidden(box),fresh.hidden(box));
  }
 }
 const clipped=v=>v===e?[...v,-1]:[...v,1];
 const wall=grid(null,clipped,1024,768,64,48,topology);
 assert.equal(wall.mergedQuads,1);assert.equal(wall.hidden(middle),true);
 assert.equal(grid(null,v=>[...v,1],1024,768,64,48,topology).mergedQuads,0);
});


test('exact display compaction preserves bitwise corner attributes, cone values and winding',async()=>{
 const {display,compactNativeDisplayGeometry:compact}=await fixture();display.dispose();
 const row=[0,0,0,0,1,0,0,0],b=[1,0,0,0,1,0,1,0],c=[0,0,1,0,1,0,0,1];
 const v=new Float32Array([...row,...b,...c,...row,...b,...c,...row,...row,...row]);
 v[7*8]=-0;
 const idx=new Uint32Array([0,2,1,3,5,4,6,7,8]),cone=new Uint8Array([10,20,30,10,20,30,11,10,10]);
 const g=new THREE.BufferGeometry(),inter=new THREE.InterleavedBuffer(v,8);
 for(const [name,size,offset] of [['position',3,0],['normal',3,3],['uv',2,6]])g.setAttribute(name,new THREE.InterleavedBufferAttribute(inter,size,offset));
 g.setAttribute('nativeNormalCone',new THREE.BufferAttribute(cone,1,true));g.setIndex(new THREE.BufferAttribute(idx,1));
 g.computeBoundingSphere();const originalSphere=g.boundingSphere.clone();
 const proof=compact(g);assert.ok(proof&&proof.after<proof.before);
 const bits=new Uint32Array(v.buffer),after=new Uint32Array(g.attributes.position.data.array.buffer),ni=g.index.array;
 for(let k=0;k<idx.length;k++){
  assert.deepEqual(Array.from(after.subarray(ni[k]*8,ni[k]*8+8)),Array.from(bits.subarray(idx[k]*8,idx[k]*8+8)));
  assert.equal(g.attributes.nativeNormalCone.array[ni[k]],cone[idx[k]]);
 }
 assert.ok(g.boundingSphere.equals(originalSphere));
 assert.equal(ni[0],ni[3]);assert.notEqual(ni[0],ni[6]);assert.notEqual(ni[0],ni[7]);g.dispose();
});
test('opaque material fingerprint preserves future high profile and channel identity',async()=>{
 const {display,nativeOpaqueMaterialFingerprint:fp}=await fixture();display.dispose();
 const a={albedo:'a.png',maps:{normal:'n.png',roughness:'r.png'},channels:{roughness:'r'}};
 assert.equal(fp(a),fp({...a,maps:{roughness:'r.png',normal:'n.png'}}));
 assert.notEqual(fp(a),fp({...a,channels:{roughness:'g'}}));
 assert.notEqual(fp(a),fp({...a,maps:{normal:'different.png',roughness:'r.png'}}));
 assert.notEqual(fp({tint:'#000000'}),fp({tint:'#ffffff'}));
});

test('optional native display optimization shares compatible opaque materials without crossing spatial cells',async()=>{
 const row=(x,y,z)=>[x,y,z,0,1,0,0,0];
 const objects=[],vv=[],ii=[];
 for(const [i,x,material] of [[0,1,'a'],[1,3,'b'],[2,70,'a'],[3,75,'b']]){
  objects.push({name:'object'+i,active:true,material,vo:vv.length/8,vc:4,io:ii.length,ic:6,collidable:true});
  vv.push(...row(x,0,0),...row(x,0,1),...row(x+1,0,0),...row(x,0,0));
  ii.push(0,1,2,3,1,2);
 }
 const data={vertices:new Float32Array(vv),indices:new Uint32Array(ii),manifest:{materials:{a:{tint:'#ffffff'},b:{tint:'#ffffff'}},objects}};
 const original=await fixture(data),candidate=await fixture(data,{optimization:true});
 assert.equal(candidate.display.optimizationMetrics.materialAliases,1);
 assert.equal(candidate.display.group.children.length,2);
 assert.equal(candidate.display.group.children[0].material,candidate.display.group.children[1].material);
 assert.equal(candidate.display.optimizationMetrics.verticesRemoved,4);
 assert.equal(candidate.display.group.children.reduce((n,m)=>n+m.geometry.index.count,0),ii.length);
 assert.deepEqual(Array.from(data.indices),ii);
 original.display.dispose();candidate.display.dispose();
});

test('native render admission permits only the measured source and iPad high profile',async()=>{
 const {display,nativeRenderOptimizationAdmitted:admit}=await fixture();display.dispose();
 const sha='27f6ed7271c652d7a2f6306ed7ebd9ea46076affd9edecb30d5a607ba4a520ad',mobile={ios:true,ipad:true,touch:true};
 assert.equal(admit('mako',sha,'high',mobile),true);
 assert.equal(admit('mako',sha,'high',mobile,true),false);
 for(const stage of ['eeltail','bluefin','robo','undertow','wahoo','airport','hammerhead','humpback','museum','barnacle','sturgeon','urchin','inkblot','mincemeat','manta','hagglefish','flounder','scorch','umami','crableg','shipshape','brinewater'])
  assert.equal(admit(stage,sha,'high',mobile,false),false,stage);
 for(const q of ['low','medium','ultra',undefined])assert.equal(admit('mako',sha,q,mobile),false);
 for(const m of [undefined,{}, {...mobile,ios:false},{...mobile,touch:false},{...mobile,ipad:false}])assert.equal(admit('mako',sha,'high',m),false);
 assert.equal(admit('mako','different','high',mobile),false);
});

test('narrow index compaction rejects WebGL2 restart sentinel before rewriting attributes',async()=>{
 const {display,compactNativeDisplayGeometry:compact}=await fixture();display.dispose();
 const g=new THREE.BufferGeometry(),inter=new THREE.InterleavedBuffer(new Float32Array(65536*8),8);
 for(const [name,size,offset] of [['position',3,0],['normal',3,3],['uv',2,6]])g.setAttribute(name,new THREE.InterleavedBufferAttribute(inter,size,offset));
 const index=new THREE.BufferAttribute(new Uint16Array([0,1,65535]),1);g.setIndex(index);
 assert.equal(compact(g),null);assert.equal(g.index,index);assert.equal(g.attributes.position.data,inter);g.dispose();
});

test('specializeNativeSourceLowLambert strips dfgLUT and GGX specular while preserving shadows and alpha',async()=>{
 const {display,specializeNativeSourceLowLambert:specialize}=await fixture();display.dispose();
 const shader={fragmentShader:'#include <common>\n#include <lights_physical_pars_fragment>\n#include <lights_fragment_begin>\n#include <lights_fragment_maps>\n#include <lights_fragment_end>\n#include <alphamap_fragment>'};
 assert.equal(specialize(shader),true);
 assert.equal(shader.fragmentShader.includes('dfgLUT'),false);
 assert.equal(shader.fragmentShader.includes('multiScatteringCompensation'),false);
 assert.equal(shader.fragmentShader.includes('#undef RE_Direct'),true);
 assert.equal(shader.fragmentShader.includes('#undef RE_IndirectSpecular'),true);
 assert.equal(shader.fragmentShader.includes('RE_Direct_NativeLow'),true);
 assert.equal(shader.fragmentShader.includes('RE_IndirectDiffuse_NativeLow'),true);
 assert.equal(shader.fragmentShader.includes('irradiance += iblIrradiance;'),true);
 assert.equal(shader.fragmentShader.includes('getShadow('),true);
 assert.equal(shader.fragmentShader.includes('#include <alphamap_fragment>'),true);
 // Unfamiliar layout returns false without mutating shader
 const unfamiliar={fragmentShader:'#include <common>\nvoid main(){}'};
 assert.equal(specialize(unfamiliar),false);
 assert.equal(unfamiliar.fragmentShader,'#include <common>\nvoid main(){}');
});

test('low quality updateTextures preserves MeshStandardMaterial handle and toggles program cache key',async()=>{
 const row=(x,y,z)=>[x,y,z,0,1,0,0,0];
 const data={
  vertices:new Float32Array([...row(0,0,0),...row(1,0,0),...row(0,0,1),...row(2,0,0),...row(3,0,0),...row(2,0,1)]),
  indices:new Uint32Array([0,1,2,3,4,5]),
  manifest:{
   materials:{wall:{tint:'#ffffff',maps:{normal:'n.png',roughness:'r.png'}},window:{tint:'#aaddff'}},
   objects:[
    {name:'wall0',active:true,material:'wall',vo:0,vc:3,io:0,ic:3,collidable:true},
    {name:'win0',active:true,material:'window',glass:true,vo:3,vc:3,io:3,ic:3,collidable:false},
   ],
  },
 };
 const {display}=await fixture(data,{},'low');
 const wallMesh=display.group.children.find(c=>c.name==='wall0');
 const glassMesh=display.group.children.find(c=>c.name==='win0');
 const wallMat=wallMesh.material;
 assert.ok(wallMat.isMeshStandardMaterial);
 assert.equal(wallMat.customProgramCacheKey(),'native-ambient-low-v1-g');
 assert.equal(glassMesh.material.customProgramCacheKey().startsWith('native-ambient-v5-'),true);
 const normalTex=new THREE.Texture();
 const highMap=new Map([['n.png',normalTex]]);
 display.updateTextures(highMap,'high');
 assert.equal(wallMesh.material,wallMat);
 assert.equal(wallMat.normalMap,normalTex);
 assert.equal(wallMat.customProgramCacheKey().startsWith('native-ambient-v5-'),true);
 display.updateTextures(new Map(),'balanced');
 assert.equal(wallMesh.material,wallMat);
 assert.equal(wallMat.normalMap,null);
 assert.equal(wallMat.customProgramCacheKey().startsWith('native-ambient-v5-'),true);
 display.updateTextures(new Map(),'low');
 assert.equal(wallMesh.material,wallMat);
 assert.equal(wallMat.customProgramCacheKey(),'native-ambient-low-v1-g');
 display.dispose();
 // Direct high -> low transition with normalMap and roughnessMap loaded
 const roughTex=new THREE.Texture();
 const directHigh=await fixture(data,{},'high');
 const hMesh=directHigh.display.group.children.find(c=>c.name==='wall0');
 const hMat=hMesh.material;
 directHigh.display.updateTextures(new Map([['n.png',new THREE.Texture()],['r.png',roughTex]]),'high');
 assert.ok(hMat.normalMap);assert.equal(hMat.roughnessMap,roughTex);
 assert.equal(hMat.customProgramCacheKey().startsWith('native-ambient-v5-'),true);
 directHigh.display.updateTextures(new Map(),'low');
 assert.equal(hMesh.material,hMat);
 assert.equal(hMat.normalMap,null);assert.equal(hMat.roughnessMap,null);
 assert.equal(hMat.customProgramCacheKey(),'native-ambient-low-v1-g');
 directHigh.display.dispose();
});

test('low quality aliases opaque materials without cell splitting, raises batch limit to 4096 tris and culling threshold to 2048 tris',async()=>{
 const makeTriMesh=(offsetX,triCount)=>{
  const vv=[],ii=[];
  for(let t=0;t<triCount;t++){
   const x=offsetX+(t%32)*0.2,z=Math.floor(t/32)*0.2;
   const b=vv.length/8;
   vv.push(x,0,z,0,1,0,0,0, x+0.15,0,z,0,1,0,1,0, x,0,z+0.15,0,1,0,0,1);
   ii.push(b,b+1,b+2);
  }
  return {vv,ii};
 };
 const vv=[],ii=[],objects=[];
 const pushObj=(name,material,offsetX,triCount)=>{
  const m=makeTriMesh(offsetX,triCount);
  objects.push({name,active:true,material,vo:vv.length/8,vc:m.vv.length/8,io:ii.length,ic:m.ii.length,collidable:true});
  vv.push(...m.vv);ii.push(...m.ii);
 };
 // Two identical opaque materials in distant spatial cells (x=0 vs x=80), each 600 tris (above 512, below 4096)
 pushObj('a0','matA',0,600);
 pushObj('b0','matB',80,600);
 // One 1024-tri dynamic (unbatched) opaque mesh: culled on high (>=512), NOT culled on low (<2048)
 pushObj('dyn1024','matC',10,1024);
 objects[2].dynamic=true;
 const data={
  vertices:new Float32Array(vv),
  indices:new Uint32Array(ii),
  manifest:{materials:{matA:{tint:'#cccccc'},matB:{tint:'#cccccc'},matC:{tint:'#888888'}},objects},
 };
 const high=await fixture(data,{},'high');
 const low=await fixture(data,{},'low');
 // On high: matA & matB stay separate (2 draws) + dyn1024 (1 draw) = 3 draws; dyn1024 gets tile culler
 assert.equal(high.display.group.children.length,3);
 assert.equal(high.display.group.children.find(c=>c.name==='dyn1024').userData.nativeTileCuller,true);
 // On low: matA & matB alias and batch across distant cells into 1 draw + dyn1024 (1 draw) = 2 draws; dyn1024 skips tile culler
 assert.equal(low.display.group.children.length,2);
 const batched=low.display.group.children.find(c=>c.name!=='dyn1024');
 assert.equal(batched.geometry.index.count,1200*3);
 assert.equal(low.display.group.children.find(c=>c.name==='dyn1024').userData.nativeTileCuller,false);
 high.display.dispose();
 low.display.dispose();
});

test('every quality culls the off-screen tiles of a static cutout object without changing its triangle order',async()=>{
 const vv=[],ii=[],objects=[];
 const add=(name,material,extra={})=>{
  const vo=vv.length/8,io=ii.length;
  for(let t=0;t<3000;t++){
   const x=(t%3-1)*100+(t%50)*.1,y=(t%40)*.1,b=vv.length/8-vo;
   vv.push(x,y,-10,0,0,1,0,0, x+.1,y,-10,0,0,1,1,0, x,y+.1,-10,0,0,1,0,1);
   ii.push(b,b+1,b+2);
  }
  objects.push({name,active:true,material,vo,vc:9000,io,ic:9000,collidable:false,...extra});
 };
 add('cutout','shelf');add('moving','moving',{movable:true});add('glass','window',{glass:true});add('hugging','hugging',{inkUnderlayMask:new Uint8Array(3000).fill(1)});
 const data={vertices:new Float32Array(vv),indices:new Uint32Array(ii),manifest:{materials:{shelf:{hasAlpha:true},moving:{hasAlpha:true},window:{hasAlpha:true},hugging:{hasAlpha:true}},objects}};
 const camera=new THREE.PerspectiveCamera(50,1,.1,60);camera.lookAt(0,0,-10);camera.updateMatrixWorld();
 for(const quality of ['low','medium','high']){
  const {display}=await fixture(data,{},quality),mesh=name=>display.group.children.find(c=>c.name===name),cutout=mesh('cutout'),g=cutout.geometry;
  assert.equal(cutout.material.alphaTest,.3);assert.equal(cutout.material.transparent,false);
  const source=Array.from(g.index.array);
  cutout.onBeforeRender(null,null,camera,g,cutout.material,null);
  const drawn=Array.from(g.index.array.slice(0,g.drawRange.count));
  assert.deepEqual(drawn,source.filter(v=>Math.floor(v/3)%3===1),quality+' draws exactly the visible tiles in source order');
  // Ambient occlusion must still skip cutouts.
  cutout.onBeforeRender(null,{overrideMaterial:{}},camera,g,cutout.material,null);assert.equal(g.drawRange.count,0);
  cutout.onBeforeRender(null,{},camera,g,cutout.material,null);assert.equal(g.drawRange.count,drawn.length);
  for(const name of ['moving','glass','hugging'])assert.equal(mesh(name).userData.nativeTileCuller,false,name);
  display.dispose();
 }
});

test('low quality disables receiveShadow on background meshes while keeping high unchanged',async()=>{
 const row=(x,y,z)=>[x,y,z,0,1,0,0,0];
 const data={
  vertices:new Float32Array([...row(0,0,0),...row(1,0,0),...row(0,0,1),...row(2,0,0),...row(3,0,0),...row(2,0,1)]),
  indices:new Uint32Array([0,1,2,3,4,5]),
  manifest:{
   materials:{bg:{tint:'#cccccc'},fg:{tint:'#888888'}},
   objects:[
    {name:'bg0',active:true,background:true,material:'bg',vo:0,vc:3,io:0,ic:3,collidable:false},
    {name:'fg0',active:true,background:false,material:'fg',vo:3,vc:3,io:3,ic:3,collidable:true},
   ],
  },
 };
 const high=await fixture(data,{},'high');
 const low=await fixture(data,{},'low');
 assert.equal(high.display.group.children.find(c=>c.name==='bg0').receiveShadow,true);
 assert.equal(high.display.group.children.find(c=>c.name==='fg0').receiveShadow,true);
 assert.equal(low.display.group.children.find(c=>c.name==='bg0').receiveShadow,false);
 assert.equal(low.display.group.children.find(c=>c.name==='fg0').receiveShadow,true);
 // In-place updateTextures (browser-converted stages) also toggles background receiveShadow
 low.display.updateTextures(new Map(),'high');
 assert.equal(low.display.group.children.find(c=>c.name==='bg0').receiveShadow,true);
 low.display.updateTextures(new Map(),'low');
 assert.equal(low.display.group.children.find(c=>c.name==='bg0').receiveShadow,false);
 high.display.dispose();
 low.display.dispose();
});

test('bgShadowKey isolates bg-out/fg/bg-in on non-prebuilt displays and preserves prebuilt draw parity on high',async()=>{
 const row=(x,y,z)=>[x,y,z,0,1,0,0,0];
 const tri=(x,z)=>[...row(x,0,z),...row(x+1,0,z),...row(x,0,z+1)];
 const bounds={minX:-10,maxX:10,minY:-5,maxY:5,minZ:-10,maxZ:10};
 const data={
  vertices:new Float32Array([
   ...tri(0,0),       // bgIn (inside shadow frustums)
   ...tri(500,500),   // bgOut (far outside shadow frustums)
   ...tri(1,1),       // fgSame (same material, non-collidable foreground)
   ...tri(2,0),       // bgIn2 (same material, second item for multi-item batch)
  ]),
  indices:new Uint32Array([0,1,2, 0,1,2, 0,1,2, 0,1,2]),
  manifest:{
   bounds,
   materials:{shared:{tint:'#cccccc'}},
   objects:[
    {name:'bgIn',active:true,background:true,material:'shared',vo:0,vc:3,io:0,ic:3,collidable:false},
    {name:'bgOut',active:true,background:true,material:'shared',vo:3,vc:3,io:3,ic:3,collidable:false},
    {name:'fgSame',active:true,background:false,material:'shared',vo:6,vc:3,io:6,ic:3,collidable:false},
    {name:'bgIn2',active:true,background:true,material:'shared',vo:9,vc:3,io:9,ic:3,collidable:false},
   ],
  },
 };
 // Non-prebuilt (browser-converted): bgIn+bgIn2 (multi-item batch, key=2), fgSame (key=1), bgOut (key=0) = 3 draws
 const nonPreLow=await fixture(data,{prebuilt:false},'low');
 assert.equal(nonPreLow.display.group.children.length,3);
 const bgInBatch=nonPreLow.display.group.children.find(c=>c.name==='bgIn');
 const bgOutMesh=nonPreLow.display.group.children.find(c=>c.name==='bgOut');
 const fgMesh=nonPreLow.display.group.children.find(c=>c.name==='fgSame');
 assert.equal(bgInBatch.userData.nativeBatchedObjects?.length,2);
 assert.equal(bgInBatch.receiveShadow,false);
 assert.equal(bgOutMesh.receiveShadow,false);
 assert.equal(fgMesh.receiveShadow,true);
 // Switching to high toggles ONLY bgInBatch; bgOut stays false, fg stays true
 nonPreLow.display.updateTextures(new Map(),'high');
 assert.equal(bgInBatch.receiveShadow,true);
 assert.equal(bgOutMesh.receiveShadow,false);
 assert.equal(fgMesh.receiveShadow,true);
 // Switching back to low disables ONLY bgInBatch
 nonPreLow.display.updateTextures(new Map(),'low');
 assert.equal(bgInBatch.receiveShadow,false);
 assert.equal(bgOutMesh.receiveShadow,false);
 assert.equal(fgMesh.receiveShadow,true);
 nonPreLow.display.dispose();

 // Prebuilt on high: bgIn+bgIn2+fgSame merge into 1 draw (receiveShadow=true), bgOut stays separate (receiveShadow=false) = 2 draws
 const preHigh=await fixture(data,{prebuilt:true},'high');
 assert.equal(preHigh.display.group.children.length,2);
 const merged=preHigh.display.group.children.find(c=>c.receiveShadow===true);
 assert.equal(merged.userData.nativeBatchedObjects?.length,3);
 assert.equal(preHigh.display.group.children.find(c=>c.name==='bgOut').receiveShadow,false);
 preHigh.display.dispose();
});

test('low quality excludes dynamic/alpha materials from aliasOpaque and honors 2048-4096 single-item batch culling',async()=>{
 const makeTriMesh=(offsetX,triCount)=>{
  const vv=[],ii=[];
  for(let t=0;t<triCount;t++){
   const x=offsetX+(t%64)*1.0,z=Math.floor(t/64)*1.0;
   const b=vv.length/8;
   vv.push(x,0,z,0,1,0,0,0, x+0.15,0,z,0,1,0,1,0, x,0,z+0.15,0,1,0,0,1);
   ii.push(b,b+1,b+2);
  }
  return {vv,ii};
 };
 const vv=[],ii=[],objects=[];
 const pushObj=(name,material,offsetX,triCount,extra={})=>{
  const m=makeTriMesh(offsetX,triCount);
  objects.push({name,active:true,material,vo:vv.length/8,vc:m.vv.length/8,io:ii.length,ic:m.ii.length,collidable:true,...extra});
  vv.push(...m.vv);ii.push(...m.ii);
 };
 // 2500-tri static opaque mesh: single-item batch on low (2048 <= 2500 < 4096), MUST get tile culler
 pushObj('mid2500','mMid',0,2500);
 // Dynamic object using mDyn MUST prevent mDyn from aliasing with mStatic even if tints match
 pushObj('dyn0','mDyn',50,10,{dynamic:true});
 pushObj('stat0','mStatic',60,10);
 const data={
  vertices:new Float32Array(vv),
  indices:new Uint32Array(ii),
  manifest:{materials:{mMid:{tint:'#999999'},mDyn:{tint:'#cccccc'},mStatic:{tint:'#cccccc'}},objects},
 };
 const low=await fixture(data,{prebuilt:false},'low');
 const mid=low.display.group.children.find(c=>c.name==='mid2500');
 assert.equal(mid.userData.nativeTileCuller,true);
 const dyn=low.display.group.children.find(c=>c.name==='dyn0');
 const stat=low.display.group.children.find(c=>c.name==='stat0');
 assert.notEqual(dyn.material,stat.material);
 low.display.dispose();
});

test('biasObjects do not exclude non-bias siblings from aliasOpaque and allow same-biasSuffix aliasing & static batching while preserving polygonOffset',async()=>{
 const row=(x,y,z)=>[x,y,z,0,1,0,0,0];
 const tri=(x,z)=>[...row(x,0,z),...row(x+1,0,z),...row(x,0,z+1)];
 const data={
  vertices:new Float32Array([
   ...tri(0,0),   // biasObj1 (airport biasObject, matA)
   ...tri(3,0),   // biasObj2 (airport biasObject, matB, same tint & same -1/-1 bias)
   ...tri(6,0),   // nonBiasSibling (shares matA, no bias)
   ...tri(9,0),   // otherNormal (matC, same tint, no bias)
  ]),
  indices:new Uint32Array([0,1,2, 0,1,2, 0,1,2, 0,1,2]),
  manifest:{
   id:'airport',
   materials:{matA:{tint:'#bbbbbb'},matB:{tint:'#bbbbbb'},matC:{tint:'#bbbbbb'}},
   objects:[
    {name:'Fld_Propeller00_pPlane1844_1__FloorLine04',active:true,collidable:true,material:'matA',vo:0,vc:3,io:0,ic:3},
    {name:'Fld_Propeller00_vinyl4_1__SheetVinyl',active:true,collidable:true,material:'matB',vo:3,vc:3,io:3,ic:3},
    {name:'nonBiasSibling',active:true,collidable:true,material:'matA',vo:6,vc:3,io:6,ic:3},
    {name:'otherNormal',active:true,collidable:true,material:'matC',vo:9,vc:3,io:9,ic:3},
   ],
  },
 };

 // On low (aliasOpaque=true):
 // - biasObj1 + biasObj2 alias & batch together with polygonOffset (-1, -1) preserved
 // - nonBiasSibling + otherNormal alias & batch together without polygonOffset (matA was NOT excluded!)
 const low=await fixture(data,{prebuilt:true},'low');
 assert.equal(low.display.group.children.length,2,'2 draws: 1 biased batch + 1 non-biased batch');
 const biasedMesh=low.display.group.children.find(m=>m.material.polygonOffset===true);
 const normalMesh=low.display.group.children.find(m=>m.material.polygonOffset!==true);
 assert.ok(biasedMesh&&normalMesh,'biased and non-biased objects must never merge');
 assert.equal(biasedMesh.material.polygonOffsetFactor,-1);
 assert.equal(biasedMesh.material.polygonOffsetUnits,-1);
 assert.equal(biasedMesh.userData.nativeBatchedObjects?.length,2);
 assert.equal(normalMesh.userData.nativeBatchedObjects?.length,2);
 low.display.dispose();

 // On high (aliasOpaque=false): same material + same biasSuffix still batches statically
 const dataSameMat={
  ...data,
  manifest:{
   ...data.manifest,
   objects:[
    {name:'Fld_Propeller00_pPlane1844_1__FloorLine04',active:true,collidable:true,material:'matA',vo:0,vc:3,io:0,ic:3},
    {name:'Fld_Propeller00_vinyl4_1__SheetVinyl',active:true,collidable:true,material:'matA',vo:3,vc:3,io:3,ic:3},
    {name:'nonBiasSibling',active:true,collidable:true,material:'matA',vo:6,vc:3,io:6,ic:3},
   ],
  },
 };
 const high=await fixture(dataSameMat,{prebuilt:true},'high');
 assert.equal(high.display.group.children.length,2,'2 draws on high: 2 same-bias objects batched + 1 non-bias sibling');
 const highBiased=high.display.group.children.find(m=>m.material.polygonOffset===true);
 const highNormal=high.display.group.children.find(m=>m.material.polygonOffset!==true);
 assert.equal(highBiased.userData.nativeBatchedObjects?.length,2);
 assert.equal(highNormal.name,'nonBiasSibling');
 high.display.dispose();
});

test('zfShifted browser-direct objects reuse padded o.bounds and o.boundingSphere without vertex rescan',async()=>{
 const data={
  vertices:new Float32Array([
   0,0,0,0,1,0,0,0,
   2,0,0,0,1,0,1,0,
   0,0,2,0,1,0,0,1,
  ]),
  indices:new Uint32Array([0,1,2]),
  manifest:{
   id:'airport',
   sourceMode:'browser-direct',
   materials:{matA:{tint:'#cccccc'}},
   objects:[{
    name:'Fld_Propeller00_pPlane1844_1__FloorLine04',
    active:true,collidable:true,material:'matA',vo:0,vc:3,io:0,ic:3,
    bounds:[[0,0,0],[2,0,2]],
    boundingSphere:{center:[1,0,1],radius:1.5},
   }],
  },
 };
 const res=await fixture(data,{prebuilt:true},'high');
 const mesh=res.display.group.children[0];
 // normalBias=0.004 + ZF_SHIFT_BOUND_PAD(0.005) => pad=0.009, reused from prepared radius 1.5
 const expectedPad=0.009;
 assert.ok(Math.abs(mesh.geometry.boundingSphere.radius-(1.5+expectedPad))<1e-6);
 assert.ok(Math.abs(mesh.geometry.boundingBox.min.x-(-expectedPad))<1e-6);
 assert.ok(Math.abs(mesh.geometry.boundingBox.max.x-(2+expectedPad))<1e-6);
 res.display.dispose();
});

test('nativeReuseInkLighting defers iwInkLuma computation to just before #include <lights_fragment_maps> when present',async()=>{
 const {display,nativeReuseInkLighting:rewrite}=await fixture();display.dispose();
 const input='void main() {\ngInkCol = inkCol;\nfloat midWork = 1.0;\n#include <lights_fragment_maps>\nfloat a=dot(gInkCol, LW);\nfloat b=dot(gInkCol, LW);\n}';
 const out=rewrite(input);
 const lumaIdx=out.indexOf('iwInkLuma=dot(gInkCol,');
 const midIdx=out.indexOf('float midWork = 1.0;');
 const mapsIdx=out.indexOf('#include <lights_fragment_maps>');
 assert.ok(lumaIdx>midIdx&&lumaIdx<mapsIdx,'iwInkLuma must be computed after midWork and immediately before #include <lights_fragment_maps>');
 assert.equal((out.match(/iwInkLuma=dot\(gInkCol,/g)||[]).length,1);
 assert.equal((out.match(/iwInkLuma/g)||[]).length,4,'1 decl + 1 assign + 2 uses');
});

test('nativeReuseInkLighting defers iwInkLuma to INK_LIGHT_MAPS comment when #include <lights_fragment_maps> is already expanded',async()=>{
 const {display,nativeReuseInkLighting:rewrite}=await fixture();display.dispose();
 const input='void main() {\ngInkCol = inkCol;\nfloat midWork = 1.0;\n// ink keeps its hue in shade: the blue sky\'s ambient is applied hue-neutral to the pigment\nfloat a=dot(gInkCol, LW);\nfloat b=dot(gInkCol, LW);\n}';
 const out=rewrite(input);
 const lumaIdx=out.indexOf('iwInkLuma=dot(gInkCol,');
 const midIdx=out.indexOf('float midWork = 1.0;');
 const mapsIdx=out.indexOf('// ink keeps its hue in shade:');
 assert.ok(lumaIdx>midIdx&&lumaIdx<mapsIdx,'iwInkLuma must be computed after midWork and immediately before INK_LIGHT_MAPS comment');
 assert.equal((out.match(/iwInkLuma=dot\(gInkCol,/g)||[]).length,1);
 assert.equal((out.match(/iwInkLuma/g)||[]).length,4,'1 decl + 1 assign + 2 uses');
});

test('standalone vertex compaction preserves indexed corners without opting into material batching',async()=>{
 const row=(x,z)=>[x,0,z,0,1,0,x,z];
 const data={vertices:Float32Array.from([...row(0,0),...row(0,1),...row(1,0),...row(1,0),...row(0,1),...row(1,1)]),
  indices:new Uint32Array([0,1,2,3,4,5]),manifest:{materials:{floor:{}},objects:[
   {active:true,name:'floor',material:'floor',vo:0,vc:6,io:0,ic:6,collidable:true}]}};
 const {display}=await fixture(data,{compactVertices:true});
 const g=display.group.children[0].geometry;
 assert.equal(display.optimizationMetrics,null);
 assert.ok(display.group.userData.nativePerfMetrics.compactedVertexBytes>0);
 assert.equal(g.attributes.position.count,4);
 const out=g.attributes.position.data.array;
 const corners=Array.from(g.index.array,i=>Array.from(out.subarray(i*8,i*8+8))).flat();
 assert.deepEqual(corners,Array.from(data.vertices));
 display.dispose();
});

test('face layers survive compaction, keep adjacent triangle attributes and never mutate the stage',async()=>{
 const o={active:true,name:'slab',material:'stone',vo:0,vc:4,io:0,ic:9,collidable:true};
 const vertices=new Float32Array([0,0,0,0,1,0,0,0, 2,0,0,0,1,0,1,0, 0,0,2,0,1,0,0,1, 2,0,2,0,1,0,1,1]);
 const indices=new Uint32Array([0,2,1, 1,2,3, 0,2,1]);
 const original=vertices.slice(),originalIndex=indices.slice();
 const zf={...nativeZFighting,*prepareNativeZFightingPlanSteps(){
  return {layers:new Map([[o,[0,9,257,527]]]),stats:{},overrideByObject:new Map(),hiddenObjects:new Set(),biasByObject:new Map()};
 }};
 for(const compactVertices of [false,true]){
  const {display}=await fixture({vertices,indices,manifest:{objects:[o],materials:{},geometry:{bakedDedup:true}}},{compactVertices},'high',zf);
  const g=display.group.children[0].geometry;
  assert.equal(g.index.count,6);
  for(let i=0;i<6;i++){
   const index=g.index.array[i];
   assert.equal(g.attributes.nativeFaceLayer.array[index],i<3?0:1);
   const data=g.attributes.position.data.array;
   assert.deepEqual(Array.from(data.subarray(index*8,index*8+8)),Array.from(vertices.subarray(indices[i]*8,indices[i]*8+8)));
  }
  assert.deepEqual(vertices,original);assert.deepEqual(indices,originalIndex);
  display.dispose();
 }
});

test('ink underlay filtering remaps only ordinary face layers and preserves the depth-free part',async()=>{
 const o={active:true,name:'tile',material:'stone',vo:0,vc:4,io:0,ic:9,inkUnderlayMask:new Uint8Array([0,1,0])};
 const vertices=new Float32Array([0,0,0,0,1,0,0,0, 2,0,0,0,1,0,1,0, 0,0,2,0,1,0,0,1, 2,0,2,0,1,0,1,1]);
 const indices=new Uint32Array([0,2,1, 1,2,3, 0,2,1]);
 const zf={...nativeZFighting,*prepareNativeZFightingPlanSteps(){
  return {layers:new Map([[o,[0,9,257,525]]]),stats:{},overrideByObject:new Map(),hiddenObjects:new Set(),biasByObject:new Map()};
 }};
 const {display}=await fixture({vertices,indices,manifest:{objects:[o],materials:{},geometry:{bakedDedup:true}}},{compactVertices:true},'high',zf);
 const [main,low]=display.group.children,g=main.geometry;
 assert.equal(low.material.depthWrite,false);
 assert.equal(low.geometry.attributes.nativeFaceLayer,undefined);
 assert.equal(low.geometry.index.count,3);
 assert.equal(g.index.count,6);
 for(let i=0;i<6;i++)assert.equal(g.attributes.nativeFaceLayer.getX(g.index.array[i]),i<3?0:13);
 display.dispose();
});

test('a static strip outside the frustum skips submission but translated and moving strips keep Three culling', async () => {
 const vertices = new Float32Array([2,-12,-5,0,0,1,0,0, 3,-12,-5,0,0,1,1,0, 2,12,-5,0,0,1,0,1]);
 const o = { name:'rail', active:true, material:'rail', vo:0, vc:3, io:0, ic:3, collidable:true, bounds:[[2,-12,-5],[3,12,-5]] };
 const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,10);
 const f = new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix);
 for (const dynamic of [false,true]) {
  const {display} = await fixture({vertices,indices:new Uint32Array([0,1,2]),manifest:{sourceMode:'browser-direct',materials:{},objects:[{...o,dynamic}]}});
  const mesh=display.group.children[0];
  assert.equal(f.intersectsObject(mesh),true);
  assert.equal(mesh.intersectsFrustum(f),dynamic);
  display.group.position.x=-2.5;
  display.group.updateMatrixWorld(true);
  assert.equal(mesh.intersectsFrustum(f),true);
  display.dispose();
 }
});
