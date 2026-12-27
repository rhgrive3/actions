import * as THREE from 'three';
import { B2B_PUSH, prepareNativeZFightingPlanSteps, NATIVE_INK_TOPOLOGY_PROFILES } from './native-zfighting.mjs';
import {consumeNativeWork,consumeNativeWorkAsync,makeNativeInkPose,nativeInkPoseKey,NATIVE_INK_POSE_GLSL} from './native-work.mjs';
import { createLevelMaterial } from '../../../src/world/levelMaterial.js';
import { enableNativePaintDetail } from './native-paint-detail.mjs';

export function specializeNativeSourceAmbient(shader,roughSpecular=false,facingCones=false){
 const height=shader.envMapCubeUVHeight;
 // Diffuse sky lighting is broad, but a normalScale bound cannot prove the
 // sampled normal's Z component. Preserve pixel-frequency lighting for every
 // normal map; specialize only source materials with no normal map.
 if(!shader.envMap||shader.normalMap||!Number.isFinite(height)||height<=0)return false;
 const common='#include <common>',normal='#include <normal_vertex>',maps='#include <lights_fragment_maps>';
 if(!shader.vertexShader?.includes(common)||!shader.vertexShader.includes(normal)||!shader.fragmentShader?.includes(common)||!shader.fragmentShader.includes(maps))return false;
 if((roughSpecular||facingCones)&&!shader.vertexShader.includes('#include <project_vertex>'))return false;
 const mip=Math.log2(height)-2,width=3*Math.max(2**mip,7*16);
 if(!Number.isInteger(mip))return false;
 const varying='varying vec3 vNativeIrradianceFront,vNativeIrradianceBack;\n'+
  (roughSpecular?'varying vec3 vNativeRadianceFront,vNativeRadianceBack;\n':'');
 shader.vertexShader=shader.vertexShader.replace(common,common+'\n'+varying+(facingCones?'attribute float nativeNormalCone;\n':'')+
  '#define ENVMAP_TYPE_CUBE_UV\n#define CUBEUV_TEXEL_WIDTH '+(1/width)+'\n#define CUBEUV_TEXEL_HEIGHT '+(1/height)+'\n#define CUBEUV_MAX_MIP '+mip.toFixed(1)+'\n'+
  '#include <envmap_common_pars_fragment>\n#include <cube_uv_reflection_fragment>\n#include <envmap_physical_pars_fragment>\n'+(roughSpecular?'uniform float roughness;\n':''))
  .replace(normal,normal+(facingCones?'':'\nvNativeIrradianceFront=getIBLIrradiance(normalize(transformedNormal));\nvNativeIrradianceBack=getIBLIrradiance(-normalize(transformedNormal));\n'));
 if(facingCones)shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',
  '#include <project_vertex>\nvec3 nativeView=isOrthographic?vec3(0.0,0.0,1.0):normalize(-mvPosition.xyz);\n'+
  // The normal cone covers every triangle sharing this vertex. Outside that
  // cone's silhouette band, all those primitives have the same facing, so
  // the opposite hemisphere can never be consumed by the fragment shader.
  // Transform the eye into object space with the transposed normal matrix;
  // this also preserves the proof under nonuniform parent scaling.
  'float nativeFacing=clamp(dot(normalize(objectNormal),normalize(nativeView*normalMatrix)),-1.0,1.0);\n'+
  'bool nativeConeSafe=projectionMatrix[0][0]>0.0&&projectionMatrix[1][1]>0.0&&projectionMatrix[0][1]==0.0&&projectionMatrix[1][0]==0.0&&determinant(mat3(viewMatrix))>0.0;\n'+
  // Transparent DoubleSide materials also render with BackSide/FLIP_SIDED.
  // Three reverses both the transformed normal and front-face convention then.
  '#ifdef FLIP_SIDED\nnativeFacing=-nativeFacing;\n#endif\n'+
  'bool nativeSingle=nativeConeSafe&&abs(nativeFacing)>nativeNormalCone;\n'+
  'vec3 nativeNormal=normalize(transformedNormal)*(nativeSingle&&nativeFacing<0.0?-1.0:1.0);\n'+
  'vNativeIrradianceFront=getIBLIrradiance(nativeNormal);vNativeIrradianceBack=vNativeIrradianceFront;\n'+
  (roughSpecular?'vNativeRadianceFront=getIBLRadiance(nativeView,nativeNormal,roughness);vNativeRadianceBack=vNativeRadianceFront;\n':'')+
  'if(!nativeSingle){vNativeIrradianceBack=getIBLIrradiance(-normalize(transformedNormal));\n'+
  (roughSpecular?'vNativeRadianceBack=getIBLRadiance(nativeView,-normalize(transformedNormal),roughness);\n':'')+'}\n');
 else if(roughSpecular)shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',
  '#include <project_vertex>\nvec3 nativeView=isOrthographic?vec3(0.0,0.0,1.0):normalize(-mvPosition.xyz);\n'+
  'vNativeRadianceFront=getIBLRadiance(nativeView,normalize(transformedNormal),roughness);\n'+
  'vNativeRadianceBack=getIBLRadiance(nativeView,-normalize(transformedNormal),roughness);\n');
 let lighting=THREE.ShaderChunk.lights_fragment_maps.replace('getIBLIrradiance( geometryNormal )','(gl_FrontFacing?vNativeIrradianceFront:vNativeIrradianceBack)');
 if(roughSpecular)lighting=lighting.replace('getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )','(gl_FrontFacing?vNativeRadianceFront:vNativeRadianceBack)');
 shader.fragmentShader=shader.fragmentShader.replace(common,common+'\n'+varying)
  .replace(maps,lighting);
 return true;
}

export function specializeNativeSourceLowLambert(shader){
 const pars='#include <lights_physical_pars_fragment>';
 const begin='#include <lights_fragment_begin>';
 const end='#include <lights_fragment_end>';
 if(!shader.fragmentShader?.includes(pars)||!shader.fragmentShader.includes(begin)||!shader.fragmentShader.includes(end))return false;
 const dfgBlock=[
  '#ifdef STANDARD',
  '\tfloat dotNVms = saturate( dot( geometryNormal, geometryViewDir ) );',
  '\tmaterial.dfg = texture2D( dfgLUT, vec2( material.roughness, dotNVms ) ).rg;',
  '\t#if ( NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0 || NUM_POINT_LIGHTS > 0 || NUM_SPOT_LIGHTS > 0 )',
  '\t\tfloat EssMs = material.dfg.x + material.dfg.y;',
  '\t\tmaterial.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / EssMs - 1.0 );',
  '\t#endif',
  '#endif',
 ].join('\n');
 const beginChunk=THREE.ShaderChunk.lights_fragment_begin;
 if(!beginChunk?.includes(dfgBlock))return false;
 const endChunk=THREE.ShaderChunk.lights_fragment_end;
 if(!endChunk?.includes('RE_IndirectDiffuse('))return false;
 const lowBegin=beginChunk.replace(dfgBlock,'');
 const lambertGuard='#if defined( LAMBERT ) || defined( PHONG )\n\t\tirradiance += iblIrradiance;\n\t#endif';
 const lowEnd=endChunk.includes(lambertGuard)
  ?endChunk.replace(lambertGuard,'irradiance += iblIrradiance;')
  :endChunk.replace('RE_IndirectDiffuse(','irradiance += iblIrradiance;\nRE_IndirectDiffuse(');
 const lowPars=pars+'\n'+[
  '#undef RE_Direct',
  '#undef RE_IndirectDiffuse',
  '#undef RE_IndirectSpecular',
  'void RE_Direct_NativeLow( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {',
  '\tfloat dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
  '\tvec3 irradiance = dotNL * directLight.color;',
  '\treflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
  '}',
  'void RE_IndirectDiffuse_NativeLow( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {',
  '\treflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
  '}',
  '#define RE_Direct RE_Direct_NativeLow',
  '#define RE_IndirectDiffuse RE_IndirectDiffuse_NativeLow',
 ].join('\n');
 shader.fragmentShader=shader.fragmentShader
  .replace(pars,lowPars)
  .replace(begin,lowBegin)
  .replace(end,lowEnd);
 return true;
}

// Matte source surfaces have one roughness, no normal map and no metal, so every
// light term is either a constant times the albedo or a broad highlight. Evaluate
// those terms once per vertex with Three's own formulas and leave the fragment
// with the texture, the shadow and one multiply-add. Runs after
// specializeNativeSourceAmbient(shader,true,true), whose environment samples and
// front/back selection it reuses. Any other light setup keeps the original path.
const NATIVE_VERTEX_LIGHT_SETUP='NUM_DIR_LIGHTS == 1 && NUM_HEMI_LIGHTS == 1 && NUM_POINT_LIGHTS == 0 && NUM_SPOT_LIGHTS == 0 && NUM_RECT_AREA_LIGHTS == 0 && NUM_SUN_LIGHTS == 0 && ! defined( USE_LIGHT_PROBES ) && ! defined( USE_LIGHT_PROBES_GRID )';
export function specializeNativeVertexLight(shader){
 const vertexPars='#include <envmap_physical_pars_fragment>\nuniform float roughness;\n',vertexEnd='#include <fog_vertex>';
 const start='#include <lights_physical_fragment>',end='#include <lights_fragment_end>',common='#include <common>';
 const vertex=shader.vertexShader,fragment=shader.fragmentShader;
 if(!vertex?.includes('vNativeRadianceBack=')||!vertex.includes(vertexPars)||!vertex.includes(vertexEnd)||!fragment?.includes('vNativeRadianceFront'))return false;
 const from=fragment.indexOf(start),to=fragment.indexOf(end,from);
 if(from<0||to<0||!fragment.includes(common))return false;
 // x,y: front diffuse/highlight factor of the key light; z,w: the same for the back face.
 const varying='#if '+NATIVE_VERTEX_LIGHT_SETUP+'\n#define NATIVE_VERTEX_LIGHT\nvarying vec4 vNativeDirect;\n#endif\n';
 shader.vertexShader=vertex.replace(vertexPars,vertexPars+varying+[
  '#ifdef NATIVE_VERTEX_LIGHT',
  'uniform vec3 ambientLightColor;uniform sampler2D dfgLUT;',
  'struct DirectionalLight{vec3 direction;vec3 color;};uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];',
  'struct HemisphereLight{vec3 direction;vec3 skyColor;vec3 groundColor;};uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];',
  // In: environment irradiance/radiance for this side. Out: albedo factor / added highlight.
  'vec2 nativeLight(vec3 n,vec3 v,inout vec3 irradiance,inout vec3 radiance){',
  ' const float f0=0.04;float rough=min(max(roughness,0.0525),1.0),a2=pow2(pow2(rough));',
  ' float dotNV=saturate(dot(n,v));vec2 fab=textureLod(dfgLUT,vec2(rough,dotNV),0.0).rg;',
  ' float single=f0*fab.x+fab.y,ems=1.0-fab.x-fab.y,favg=f0+(1.0-f0)*0.047619;',
  ' float multi=single*favg/(1.0-ems*favg)*ems,keep=(1.0-single-multi)*RECIPROCAL_PI;',
  ' vec3 hemi=mix(hemisphereLights[0].groundColor,hemisphereLights[0].skyColor,0.5*dot(n,hemisphereLights[0].direction)+0.5);',
  ' radiance=radiance*single+irradiance*(multi*RECIPROCAL_PI);irradiance=(irradiance+hemi+ambientLightColor)*keep;',
  ' vec3 l=directionalLights[0].direction,h=normalize(l+v);float dotNL=saturate(dot(n,l)),dotVH=saturate(dot(v,h));',
  ' float fresnel=exp2((-5.55473*dotVH-6.98316)*dotVH),f=f0*(1.0-fresnel)+fresnel;',
  ' float gv=dotNL*sqrt(a2+(1.0-a2)*pow2(dotNV)),gl=dotNV*sqrt(a2+(1.0-a2)*pow2(dotNL));',
  ' float d=pow2(saturate(dot(n,h)))*(a2-1.0)+1.0;',
  ' float ggx=f*(0.5/max(gv+gl,EPSILON))*(RECIPROCAL_PI*a2/pow2(d));',
  ' return dotNL*vec2(RECIPROCAL_PI*(1.0-f),ggx*(1.0+f0*(1.0/(fab.x+fab.y)-1.0)));',
  '}',
  '#endif\n'].join('\n'))
  .replace(vertexEnd,[
  '#ifdef NATIVE_VERTEX_LIGHT',
  'vec3 nativeFrontNormal=nativeSingle?nativeNormal:normalize(transformedNormal);',
  'vNativeDirect.xy=nativeLight(nativeFrontNormal,nativeView,vNativeIrradianceFront,vNativeRadianceFront);',
  'if(nativeSingle){vNativeDirect.zw=vNativeDirect.xy;vNativeIrradianceBack=vNativeIrradianceFront;vNativeRadianceBack=vNativeRadianceFront;}',
  'else vNativeDirect.zw=nativeLight(-nativeFrontNormal,nativeView,vNativeIrradianceBack,vNativeRadianceBack);',
  '#endif',vertexEnd].join('\n'));
 shader.fragmentShader=(fragment.slice(0,from)+[
  '#ifdef NATIVE_VERTEX_LIGHT',
  'vec2 nativeDirect=gl_FrontFacing?vNativeDirect.xy:vNativeDirect.zw;',
  '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0',
  'if(receiveShadow&&nativeDirect.x>0.0)nativeDirect*=getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,directionalLightShadows[0].shadowIntensity,directionalLightShadows[0].shadowBias,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);',
  '#endif',
  'reflectedLight.directDiffuse=diffuseColor.rgb*directionalLights[0].color*nativeDirect.x;',
  'reflectedLight.directSpecular=directionalLights[0].color*nativeDirect.y;',
  'reflectedLight.indirectDiffuse=diffuseColor.rgb*(gl_FrontFacing?vNativeIrradianceFront:vNativeIrradianceBack);',
  'reflectedLight.indirectSpecular=gl_FrontFacing?vNativeRadianceFront:vNativeRadianceBack;',
  '#else\n'].join('\n')+fragment.slice(from,to+end.length)+'\n#endif'+fragment.slice(to+end.length))
  .replace(common,common+'\n'+varying);
 return true;
}

// Conservative per-vertex cone around its authored normal. A byte rounded
// upward includes every incident geometric normal plus a numerical margin.
// Inverted normals, thin/invalid triangles and unused vertices keep both
// hemispheres. Source vertices, normals, UVs and triangle order stay intact.
export function nativeNormalCones(vertices,indices){return consumeNativeWork(nativeNormalConeSteps(vertices,indices));}
function* nativeNormalConeSteps(vertices,indices){
 const count=vertices.length/8;if(!Number.isSafeInteger(count)||indices.length%3)return null;
 const bounds=new Float32Array(count),seen=new Uint8Array(count);
 for(let t=0;t<indices.length;t+=3){
  if(t&&t%768===0)yield;
  const a=indices[t],b=indices[t+1],c=indices[t+2];if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||!Number.isSafeInteger(c)||a<0||b<0||c<0||a>=count||b>=count||c>=count)return null;
  const ai=a*8,bi=b*8,ci=c*8,ux=vertices[bi]-vertices[ai],uy=vertices[bi+1]-vertices[ai+1],uz=vertices[bi+2]-vertices[ai+2],
   vx=vertices[ci]-vertices[ai],vy=vertices[ci+1]-vertices[ai+1],vz=vertices[ci+2]-vertices[ai+2],x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,cross=x*x+y*y+z*z;
  if(cross===0)continue;
  const thin=!Number.isFinite(cross)||cross<=1e-10*(ux*ux+uy*uy+uz*uz)*(vx*vx+vy*vy+vz*vz);
  for(let k=0;k<3;k++){
   const index=indices[t+k],i=index*8,nx=vertices[i+3],ny=vertices[i+4],nz=vertices[i+5],length=nx*nx+ny*ny+nz*nz,dot=x*nx+y*ny+z*nz;
   const sine=thin||!(length>0)||!Number.isFinite(length)||!(dot>0)?1:Math.sqrt(Math.max(0,1-Math.min(1,dot*dot/(cross*length))));
   bounds[index]=Math.max(bounds[index],sine);seen[index]=1;
  }
 }
 const bytes=new Uint8Array(count);for(let i=0;i<count;i++){bytes[i]=seen[i]?Math.min(255,Math.ceil((bounds[i]+.008)*255)):255;if(i&&i%1024===0)yield;}
 return new THREE.BufferAttribute(bytes,1,true);
}

export function specializeNativeInkSurface(fragment){
 const originalStart=fragment.indexOf('  float big = fbm(');
 const start=originalStart>=0?originalStart:fragment.indexOf('  float big, fine;');
 const end=fragment.indexOf('  // ---- wet ink',start);
 const split=fragment.indexOf('    float halo = smoothstep(',end);
 const signature='TexlibSample texlibSample(sampler2DArray tA, sampler2DArray tN, sampler2DArray tO, vec2 uv, float layer, int mode, int sym) {';
 const gradient='  vec2 gx = dFdx(uv), gy = dFdy(uv);';
 if(start<0||end<start||split<end||fragment.split(signature).length!==2||fragment.split(gradient).length!==2)return fragment;
 const surface=fragment.slice(start,end),setupStart=surface.indexOf('#ifdef USE_TEXLIB\n  {'),setupEnd=surface.indexOf('    TexlibSample ts = texlibSample(');
 if(setupStart<0||setupEnd<setupStart)return fragment;
 const uvSetup=surface.slice(setupStart,setupEnd)+
  '    gNativeBaseDx=dFdx(tuv);gNativeBaseDy=dFdy(tuv);\n  }\n#endif\n';
 const specializedSurface=surface
  .replace('    TexlibSample ts = texlibSample(','    gNativeNormalOnly = gInk >= 1.0 && int(tl.z) != TEXLIB_HEX;\n    TexlibSample ts = texlibSample(')
  .replace('    ts.normal = vec3(ts.normal.x','    gNativeNormalOnly = false;\n    ts.normal = vec3(ts.normal.x');
 // Evaluate every texture coordinate derivative before the paint-dependent
 // branch; textureGrad inside texlibSample can then run on a partial quad.
 const reordered=fragment.slice(0,start)+uvSetup+fragment.slice(end,split)+
  '    if(amt>0.002||l2.a>0.002){\n    if(gInk<1.0||gInkKeep>0.0||gTexKeep>0.0){\n'+specializedSurface+'    }\n    }\n'+fragment.slice(split);
 const tapDecl='void texlib_tap(';
 const withNormalOnly=reordered.includes(tapDecl)
  ? reordered.replace(tapDecl,'bool gNativeNormalOnly=false;\n'+tapDecl)
  : reordered.replace(signature,'bool gNativeNormalOnly=false;\n'+signature);
 return withNormalOnly
  .replace(signature,'vec2 gNativeBaseDx=vec2(0.0),gNativeBaseDy=vec2(0.0);\n'+signature)
  .replace('  a = textureGrad(tA, p, M * gx, M * gy);','  a = gNativeNormalOnly ? vec4(0.0) : textureGrad(tA, p, M * gx, M * gy);')
  .replace('  o = textureGrad(tO, p, M * gx, M * gy);','  o = gNativeNormalOnly ? vec4(1.0, 0.8, 0.0, 0.5) : textureGrad(tO, p, M * gx, M * gy);')
  .replace(gradient,'  vec2 gx = gNativeBaseDx, gy = gNativeBaseDy;');
}

// Experimental paths remain off unless explicitly selected for paired replay.
export function nativePerfExperiment(name){
 const search=globalThis.location?.search;
 return typeof search==='string'&&new URLSearchParams(search).get('nativePerfExperiment')?.split(',').includes(name)===true;
}
export function nativePerfDisabled(name){
 const search=globalThis.location?.search;
 return typeof search==='string'&&new URLSearchParams(search).get('nativePerfDisable')?.split(',').includes(name)===true;
}

// three.js sorts opaque meshes by material, so distant scenery was often shaded
// first and then painted over by the arena in front of it. Draw the arena, then
// the stage's own scenery, then cut-outs (their discard defeats hidden-surface
// removal on tile GPUs), all before the surrounding world at 0.25. Opaque depth
// testing keeps the image; blended meshes and ink underlays keep their order.
export function orderNativeDraws(group){
 for(const mesh of group.children){
  const mat=mesh.material;
  if(!mesh.isMesh||mesh.renderOrder!==0||!mat||Array.isArray(mat)||mat.transparent||mat.depthWrite===false||mat.depthTest===false)continue;
  if(mat.alphaTest>0)mesh.renderOrder=.1875;
  else if(mesh.userData.nativeObject?.background)mesh.renderOrder=.125;
 }
}
// A conservative same-camera single-triangle occlusion certificate.
// All eight corners of the target box must project strictly inside an
// unclipped opaque triangle, and even its farthest depth must be nearer
// than the target's nearest depth. No temporal query or guessed visibility.
export function nativeTriangleOccludesBox(triangle,box,project,width,height){
 if(!(width>0&&height>0))return false;
 const p=triangle.map(v=>project(v));
 if(p.some(v=>!v||!v.every(Number.isFinite)||v[3]<=0||Math.abs(v[2])>=1))return false;
 const area=(p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[1][1]-p[0][1])*(p[2][0]-p[0][0]);
 if(!Number.isFinite(area)||Math.abs(area)<1e-6)return false;
 const sign=Math.sign(area),far=Math.max(...p.map(v=>v[2])),margin=4/Math.min(width,height);
 for(let i=0;i<8;i++){
  const q=project([box[i&1?1:0][0],box[i&2?1:0][1],box[i&4?1:0][2]]);
  if(!q||!q.every(Number.isFinite)||q[3]<=0||Math.abs(q[2])>=1||q[2]<=far+0.0001)return false;
  for(let e=0;e<3;e++){
   const a=p[e],b=p[(e+1)%3],dx=b[0]-a[0],dy=b[1]-a[1];
   if(sign*(dx*(q[1]-a[1])-dy*(q[0]-a[0]))<=margin*Math.hypot(dx,dy))return false;
  }
 }
 return true;
}
function nativeStaticOpaque(mesh){
 const mat=mesh.material,objects=mesh.userData.nativeBatchedObjects||[mesh.userData.nativeObject];
 return !!mat&&mat.visible===true&&mat.side===THREE.DoubleSide&&mat.depthFunc===THREE.LessEqualDepth&&!mat.polygonOffset&&!mat.clippingPlanes?.length&&mat.opacity===1&&mat.depthWrite&&mat.depthTest&&!mat.transparent&&!mat.alphaTest&&!mat.alphaMap&&!mesh.userData.nativeInkUnderlay&&
  objects.every(o=>o&&!o.dynamic&&!o.movable&&!o.animated&&!o.inkUnderlayMask);
}
// Conservative software coverage: a cell is covered only if every corner
// (plus a raster margin) is inside a real opaque triangle. Multiple triangles
// may certify different cells. The stored depth is the farthest vertex, not
// an optimistic interpolated value. Holes and near-plane crossings fail open.
// Authored edge connectivity is camera independent. Prepare it only when
// the set of eligible static occluders changes, not on every camera movement.
export function prepareNativeOcclusionTopology(triangles){
 const records=[],edgeMap=new Map();
 for(const tri of triangles){
  const keys=tri.map(v=>v.join(','));
  if(new Set(keys).size!==3)continue;
  const index=records.length;records.push(tri);
  for(let i=0;i<3;i++){
   const j=(i+1)%3,k=(i+2)%3,key=JSON.stringify([keys[i],keys[j]].sort());
   const entry={index,i,j,k,a:keys[i]};
   const list=edgeMap.get(key);if(list)list.push(entry);else edgeMap.set(key,[entry]);
  }
 }
 return {records,edgeGroups:[...edgeMap.values()].filter(list=>list.length>=2)};
}
export function nativeOcclusionGrid(triangles,project,width,height,cols=64,rows=48,prepared=null){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||!Number.isInteger(cols)||!Number.isInteger(rows)||cols<=0||rows<=0||cols*rows>65536)throw new RangeError('Invalid occlusion grid');
 const depth=new Float64Array(cols*rows).fill(Infinity),mx=4/width,my=4/height;
 const valid=p=>p&&p.every(Number.isFinite)&&p[3]>0&&p[2]>-1&&p[2]<1;
 const cellX=x=>Math.floor((x+1)*cols*.5),cellY=y=>Math.floor((y+1)*rows*.5);
 const topology=prepared??prepareNativeOcclusionTopology(triangles),polys=[],projected=topology.records.map(tri=>{
  const p=tri.map(project);if(!p.every(valid))return null;
  polys.push(p);return p;
 });
 const xEdges=Float64Array.from({length:cols+1},(_,i)=>2*i/cols-1);
 const yEdges=Float64Array.from({length:rows+1},(_,i)=>2*i/rows-1);
 let mergedQuads=0;
 // A near-plane rejection can change edge multiplicity. Count only the
 // currently valid projected triangles exactly as the original grid did.
 for(const list of topology.edgeGroups){
  let first=null,second=null,multiple=false;
  for(const edge of list){
   if(!projected[edge.index])continue;
   if(!first)first=edge;else if(!second)second=edge;else{multiple=true;break;}
  }
  if(!first||!second||multiple)continue;
  const resolve=e=>{const p=projected[e.index];return {a:e.a,pa:p[e.i],pb:p[e.j],pc:p[e.k]};};
  const a=resolve(first),b=resolve(second),ba=b.a===a.a?b.pa:b.pb,bb=b.a===a.a?b.pb:b.pa;
  if(!a.pa.every((v,i)=>v===ba[i])||!a.pb.every((v,i)=>v===bb[i]))continue;
  const poly=[a.pa,a.pc,a.pb,b.pc];
  let sign=0,convex=true;
  for(let i=0;i<4;i++){
   const x=poly[i],y=poly[(i+1)%4],z=poly[(i+2)%4],turn=(y[0]-x[0])*(z[1]-y[1])-(y[1]-x[1])*(z[0]-y[0]);
   if(!Number.isFinite(turn)||Math.abs(turn)<1e-6||(sign&&Math.sign(turn)!==sign)){convex=false;break;}sign=Math.sign(turn);
  }
  if(convex){polys.push(poly);mergedQuads++;}
 }
 const farthest=p=>Math.max(...p.map(v=>v[2]));
 const ordered=polys.map(p=>({p,far:farthest(p)})).sort((a,b)=>a.far-b.far);
 for(const {p,far:rawFar} of ordered){
  const a=p[0],b=p[1],c=p[2],area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  if(!Number.isFinite(area)||Math.abs(area)<1e-6)continue;
  const sign=Math.sign(area),far=rawFar+0.0001;
  const loX=Math.max(0,cellX(Math.min(...p.map(v=>v[0])))),hiX=Math.min(cols-1,cellX(Math.max(...p.map(v=>v[0]))));
  const loY=Math.max(0,cellY(Math.min(...p.map(v=>v[1])))),hiY=Math.min(rows-1,cellY(Math.max(...p.map(v=>v[1]))));
  const edges=p.map((v,i)=>{const w=p[(i+1)%p.length],dx=w[0]-v[0],dy=w[1]-v[1];return [v[0],v[1],dx,dy,Math.abs(dx)*my+Math.abs(dy)*mx+1e-9];});
  for(let y=loY;y<=hiY;y++)for(let x=loX;x<=hiX;x++){
   const k=y*cols+x;if(depth[k]<=far)continue;
   const x0=xEdges[x],x1=xEdges[x+1],y0=yEdges[y],y1=yEdges[y+1];
   let covered=true;
   for(const [ax,ay,dx,dy,margin] of edges){
    const sx=sign*(-dy)>=0?x0:x1,sy=sign*dx>=0?y0:y1;
    if(sign*(dx*(sy-ay)-dy*(sx-ax))<=margin){covered=false;break;}
   }
   if(covered)depth[k]=far;
  }
 }
 return {mergedQuads,covered:depth.reduce((n,d)=>n+(Number.isFinite(d)?1:0),0),hidden(box){
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity;
  for(let i=0;i<8;i++){
   const p=project([box[i&1?1:0][0],box[i&2?1:0][1],box[i&4?1:0][2]]);
   if(!valid(p)||p[0]<-1||p[0]>1||p[1]<-1||p[1]>1)return false;
   // Every projected corner belongs to the final conservative rectangle.
   // An uncovered or too-near corner cell disproves the certificate before
   // projecting the remaining corners. Clamp exact positive viewport edges.
   const cx=Math.min(cols-1,Math.max(0,cellX(p[0]))),cy=Math.min(rows-1,Math.max(0,cellY(p[1])));
   if(!(depth[cy*cols+cx]<p[2]))return false;
   x0=Math.min(x0,p[0]);x1=Math.max(x1,p[0]);y0=Math.min(y0,p[1]);y1=Math.max(y1,p[1]);z0=Math.min(z0,p[2]);
  }
  // Include the target raster margin, and do not claim offscreen boxes.
  if(x0<-1||x1>1||y0<-1||y1>1)return false;
  const a=Math.max(0,cellX(x0-mx)),b=Math.min(cols-1,cellX(x1+mx)),c=Math.max(0,cellY(y0-my)),d=Math.min(rows-1,cellY(y1+my));
  if(a>b||c>d)return false;
  for(let y=c;y<=d;y++)for(let x=a;x<=b;x++)if(!(depth[y*cols+x]<z0))return false;
  return true;
 }};
}
function* installNativeOcclusion(group,metrics){
 // All source indices are still intact before the first draw. Retain only
 // the largest source triangles from at most eight static meshes; those
 // meshes remain ordinary frustum-culled occluders, never occlusion targets.
 const candidates=[];
 for(const mesh of group.children){
  if(!nativeStaticOpaque(mesh)||mesh.geometry.index?.count<3)continue;
  const g=mesh.geometry,p=g.getAttribute('position'),idx=g.index.array,top=[];
  if(!p?.array||!idx)continue;
  for(let i=0;i<idx.length;i+=3){
   if(i&&i%768===0)yield;
   const a=idx[i],b=idx[i+1],c=idx[i+2],ax=p.getX(a),ay=p.getY(a),az=p.getZ(a),bx=p.getX(b),by=p.getY(b),bz=p.getZ(b),cx=p.getX(c),cy=p.getY(c),cz=p.getZ(c);
   const ux=bx-ax,uy=by-ay,uz=bz-az,vx=cx-ax,vy=cy-ay,vz=cz-az,size=(uy*vz-uz*vy)**2+(uz*vx-ux*vz)**2+(ux*vy-uy*vx)**2;
   if(!(size>4)||!Number.isFinite(size)||(top.length===24&&size<=top[23].size))continue;
   top.push({size,triangle:i/3,tri:[[ax,ay,az],[bx,by,bz],[cx,cy,cz]]});top.sort((a,b)=>b.size-a.size);if(top.length>24)top.pop();
  }
  if(top.length)candidates.push({mesh,top,size:top[0].size});
 }
 candidates.sort((a,b)=>b.size-a.size);
 const sources=candidates.slice(0,8),occluderMeshes=new Set(sources.map(o=>o.mesh));
 metrics.occluders=sources.reduce((n,o)=>n+o.top.length,0);
 metrics.occluderMeshes=sources.length;metrics.coveredCells=0;metrics.mergedOccluderQuads=0;metrics.occludedTiles=0;metrics.activeOccludedIndices=0;
 for(const {mesh,top} of sources){const tileOf=mesh.userData.nativeOcclusionTileOf;if(tileOf){const protectedTiles=new Set(top.map(t=>tileOf[t.triangle]));mesh.userData.nativeOcclusionProtected=protectedTiles;}}
 for(const mesh of group.children)delete mesh.userData.nativeOcclusionTileOf;
 const identity=new THREE.Matrix4(),view=new THREE.Matrix4(),point=new THREE.Vector4(),last=new Float64Array(16);
 let cacheCamera=null,cacheTarget=null,cacheMask=-1,cacheWidth=0,cacheHeight=0,grid=null,topology=null,topologyMask=-1;
 const project=v=>{point.set(v[0],v[1],v[2],1).applyMatrix4(view);return point.w>0?[point.x/point.w,point.y/point.w,point.z/point.w,point.w]:null;};
 const query=(renderer,scene,camera)=>{
  const target=renderer?.getRenderTarget?.(),vp=target?.viewport;
  if(!target?.stencilBuffer||target.scissorTest||renderer.clippingPlanes?.length||renderer.xr?.isPresenting||
     scene?.overrideMaterial||camera?.reversedDepth||camera?.coordinateSystem!==THREE.WebGLCoordinateSystem||
     !group.matrixWorld.equals(identity)||!group.visible||group.parent!==scene||
     (vp&&(vp.x!==0||vp.y!==0||vp.z!==target.width||vp.w!==target.height)))return null;
  let mask=0;for(let i=0;i<sources.length;i++){const o=sources[i].mesh;if(o.visible&&o.layers.test(camera.layers)&&o.matrixWorld.equals(identity)&&nativeStaticOpaque(o))mask|=1<<i;}
  if(!mask)return null;
  view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  let same=cacheCamera===camera&&cacheTarget===target&&cacheMask===mask&&cacheWidth===target.width&&cacheHeight===target.height;
  if(same)for(let i=0;i<16;i++)if(!Object.is(last[i],view.elements[i])){same=false;break;}
  if(!same){
   cacheCamera=camera;cacheTarget=target;cacheMask=mask;cacheWidth=target.width;cacheHeight=target.height;last.set(view.elements);
   if(topologyMask!==mask){const triangles=[];for(let i=0;i<sources.length;i++)if(mask&(1<<i))for(const t of sources[i].top)triangles.push(t.tri);topology=prepareNativeOcclusionTopology(triangles);topologyMask=mask;}
   // Bind this grid's projection permanently: later reflection/scene camera
   // changes must not alter a cached visibility certificate.
   const matrix=view.clone(),p=new THREE.Vector4(),fixed=v=>{p.set(v[0],v[1],v[2],1).applyMatrix4(matrix);return p.w>0?[p.x/p.w,p.y/p.w,p.z/p.w,p.w]:null;};
   grid=nativeOcclusionGrid(null,fixed,target.width,target.height,64,48,topology);metrics.coveredCells=Math.max(metrics.coveredCells,grid.covered);metrics.mergedOccluderQuads=Math.max(metrics.mergedOccluderQuads,grid.mergedQuads);
  }
  return grid?.covered?grid:null;
 };
 for(const mesh of group.children){
  if((occluderMeshes.has(mesh)&&!mesh.userData.nativeTileCuller)||!nativeStaticOpaque(mesh)||!mesh.geometry.boundingSphere)continue;
  const g=mesh.geometry,s=g.boundingSphere,c=s.center,r=s.radius;
  if(!Number.isFinite(r))continue;
  const box=g.boundingBox?[g.boundingBox.min.toArray(),g.boundingBox.max.toArray()]:[[c.x-r,c.y-r,c.z-r],[c.x+r,c.y+r,c.z+r]];
  const boxQuery=(renderer,scene,camera)=>mesh.matrixWorld.equals(identity)&&nativeStaticOpaque(mesh)?query(renderer,scene,camera):null;
  if(mesh.userData.nativeTileCuller){
   mesh.userData.nativeOcclusionQuery=boxQuery;mesh.userData.nativeOcclusionMetrics=metrics;continue;
  }
  const before=mesh.onBeforeRender,after=mesh.onAfterRender;
  let saved=null;
  mesh.onBeforeRender=function(renderer,scene,camera,...args){
   if(saved!==null){g.setDrawRange(g.drawRange.start,saved);saved=null;}
   before.call(this,renderer,scene,camera,...args);
   const grid=boxQuery(renderer,scene,camera);
   if(grid?.hidden(box)){saved=g.drawRange.count;const count=Math.min(saved,g.index?.count||0);metrics.occludedDraws++;metrics.occludedIndices+=count;metrics.activeOccludedIndices+=count;g.setDrawRange(g.drawRange.start,0);}
  };
  mesh.onAfterRender=function(...args){if(saved!==null){g.setDrawRange(g.drawRange.start,saved);saved=null;}return after.apply(this,args);};
 }
}

// Bounded index-cache experiment: reorder triangles only inside short
// opaque-source blocks and only when both simulated LRU caches improve.
// Exact triangle winding and multiplicity are retained; coplanar draw-order
// effects remain an explicit image-gate risk, so this is never default.
export function nativeCacheMisses(index,size){
 const cache=[];let misses=0;
 for(const v of index){const at=cache.indexOf(v);if(at<0){misses++;if(cache.length===size)cache.pop();}else cache.splice(at,1);cache.unshift(v);}
 return misses;
}
// Preserve the primitive sequence exactly. Identical complete vertex
// records may share a vertex invocation, but different normals, UVs,
// normal-cone certificates or even signed zero must never be merged.
export function nativeCacheShareVertices(index,vertices,cones=null){
 return consumeNativeWork(nativeCacheShareVertexSteps(index,vertices,cones));
}
function* nativeCacheShareVertexSteps(index,vertices,cones=null){
 if(!ArrayBuffer.isView(index)||Object.prototype.toString.call(vertices)!=='[object Float32Array]'||vertices.length%8||index.length%3||index.length<3)return null;
 const count=vertices.length/8;
 if(cones!==null&&(Object.prototype.toString.call(cones)!=='[object Uint8Array]'||cones.length!==count))return null;
 const words=new Uint32Array(vertices.buffer,vertices.byteOffset,vertices.length);
 const mapped=new Uint32Array(count),keys=new Map(),output=new index.constructor(index.length);
 let changed=0;
 for(let i=0;i<index.length;i++){
  if(i&&i%1536===0)yield;
  const v=index[i];if(!Number.isInteger(v)||v<0||v>=count)return null;
  let id=mapped[v];
  if(id===0){
   const off=v*8;
   for(let k=0;k<8;k++)if(!Number.isFinite(vertices[off+k]))return null;
   let key='';
   for(let k=0;k<8;k++)key+=words[off+k].toString(16)+',';
   if(cones!==null)key+=cones[v];
   const existing=keys.get(key);id=existing??(v+1);if(existing===undefined)keys.set(key,id);
   mapped[v]=id;
  }
  output[i]=id-1;if(output[i]!==v)changed++;
 }
 if(!changed)return null;
 const before16=nativeCacheMisses(index,16),before32=nativeCacheMisses(index,32),after16=nativeCacheMisses(output,16),after32=nativeCacheMisses(output,32);
 if(after16>=before16||after32>before32)return null;
 return {index:output,before16,before32,after16,after32,changed};
}
export function nativeCacheReorder(index){return consumeNativeWork(nativeCacheReorderSteps(index));}
function* nativeCacheReorderSteps(index){
 if(index.length<288||index.length%3||!ArrayBuffer.isView(index))return null;
 const before16=nativeCacheMisses(index,16),before32=nativeCacheMisses(index,32);
 let best=null;
 // Greedy adjacency traversal; bounded block and candidate fan-out keep
 // load-time work finite. Preserve every oriented triangle and duplicate.
 for(const blockTriangles of [128,512]){
  const output=new index.constructor(index.length);
  for(let off=0;off<index.length;off+=blockTriangles*3){
   if(off)yield;
   const n=Math.min(blockTriangles,(index.length-off)/3),adj=new Map(),done=new Uint8Array(n),seen=new Uint32Array(n),cache=[];
   for(let t=0;t<n;t++)for(let k=0;k<3;k++){const v=index[off+t*3+k];let a=adj.get(v);if(!a)adj.set(v,a=[]);a.push(t);}
   let first=0;
   for(let w=0;w<n;w++){
    while(done[first])first++;
    let pick=first,score=-1;const epoch=w+1;
    for(const v of cache){const list=adj.get(v);let remaining=64;for(let i=0;i<list.length&&remaining;i++){
     const t=list[i];if(done[t]||seen[t]===epoch)continue;seen[t]=epoch;remaining--;
     let s=0;for(let k=0;k<3;k++){const at=cache.indexOf(index[off+t*3+k]);if(at>=0)s+=32-at;}
     if(s>score||(s===score&&t<pick)){score=s;pick=t;}
    }}
    done[pick]=1;
    for(let k=0;k<3;k++){const v=index[off+pick*3+k];output[off+w*3+k]=v;const at=cache.indexOf(v);if(at>=0)cache.splice(at,1);cache.unshift(v);if(cache.length>16)cache.pop();}
   }
  }
  const after16=nativeCacheMisses(output,16),after32=nativeCacheMisses(output,32);
  if(after16>=before16||after32>before32)continue;
  if(!best||after16+after32<best.after16+best.after32)best={index:output,before16,after16,before32,after32};
 }
 return best;
}

export function nativeReuseInkLighting(fragment){
 const unique=a=>fragment.split(a).length===2;
 const main='void main() {',color='gInkCol = inkCol;';
 const plainHalo='vec3 Tf = normalize(vFaceTan - vWNorm * dot(vFaceTan, vWNorm)), Bf = cross(vWNorm, Tf);';
 const plainNormal='vec3 T = normalize(vFaceTan - vWNorm * dot(vFaceTan, vWNorm));\n  vec3 Bt = cross(vWNorm, T);';
 const guardedHalo='vec3 Tf0 = vFaceTan - vWNorm * dot(vFaceTan, vWNorm); float TfL = dot(Tf0, Tf0);\n        vec3 Tf = TfL > 1e-6 ? Tf0 * inversesqrt(TfL) : normalize(cross(abs(vWNorm.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), vWNorm));\n        vec3 Bf = cross(vWNorm, Tf);';
 const guardedNormal='vec3 T0 = vFaceTan - vWNorm * dot(vFaceTan, vWNorm); float TL = dot(T0, T0);\n  vec3 T = TL > 1e-6 ? T0 * inversesqrt(TL) : normalize(cross(abs(vWNorm.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), vWNorm));\n  vec3 Bt = cross(vWNorm, T);';
 if(!unique(main)||!unique(color))return fragment;
 const declarations='vec3 iwFaceT=vec3(0.0),iwFaceB=vec3(0.0); float iwInkLuma=0.0;';
 let out=fragment;
 if(unique(guardedHalo)&&unique(guardedNormal)&&fragment.indexOf(color)<fragment.indexOf(guardedHalo)){
  // Production adapters use a lazy, guarded halo tangent and an identical
  // guarded normal tangent. Compute the latter exactly once before both uses.
  const common=guardedNormal.replaceAll(/\bT0\b/g,'iwT0').replaceAll(/\bTL\b/g,'iwTL').replace('vec3 T =','iwFaceT =').replace('vec3 Bt = cross(vWNorm, T);','iwFaceB = cross(vWNorm, iwFaceT);');
  out=out.replace(color,color+'\n'+common).replace(guardedHalo,'vec3 Tf=iwFaceT,Bf=iwFaceB;').replace(guardedNormal,'vec3 T=iwFaceT;vec3 Bt=iwFaceB;');
 }else if(unique(plainHalo)&&unique(plainNormal)&&fragment.indexOf(plainHalo)<fragment.indexOf(color)){
  out=out.replace(plainHalo,plainHalo+' iwFaceT=Tf;iwFaceB=Bf;').replace(plainNormal,'vec3 T=iwFaceT;vec3 Bt=iwFaceB;');
 }
 if(out.includes('dot(gInkCol, LW)')){const maps='#include <lights_fragment_maps>',mapsExpanded="// ink keeps its hue in shade: the blue sky's ambient is applied hue-neutral to the pigment",lumaStmt='iwInkLuma=dot(gInkCol,vec3(0.2126,0.7152,0.0722));',firstDot=out.indexOf('dot(gInkCol, LW)'),colorEnd=out.indexOf(color),lumaAnchor=unique(maps)&&colorEnd<out.indexOf(maps)&&out.indexOf(maps)<firstDot?maps:(unique(mapsExpanded)&&colorEnd<out.indexOf(mapsExpanded)&&out.indexOf(mapsExpanded)<firstDot?mapsExpanded:null);out=out.replaceAll('dot(gInkCol, LW)','iwInkLuma');out=lumaAnchor?out.replace(lumaAnchor,lumaStmt+'\n'+lumaAnchor):out.replace(color,color+' '+lumaStmt);}
 return out===fragment?fragment:out.replace(main,declarations+'\n'+main);
}

// Solid ink (gInk == 1) is most of what the overlay shades. INK_LIGHTS leaves
// it a base coat of F0 0.0012 / F90 0.02 under a glossy clear coat that uses the
// very same normal, so the base coat's own environment and DFG reads change the
// result by well under one percent. Solid pixels take them from the clear
// coat's reads (same mirror direction) and share one set of light angles. Ink
// edges, where the stage surface shows through, keep Three's full material.
export function specializeNativeInkLight(fragment){
 const chunks=THREE.ShaderChunk,once=a=>out.split(a).length===2;
 const pars='#include <lights_physical_pars_fragment>',begin='#include <lights_fragment_begin>',end='#include <lights_fragment_end>',maps='#include <lights_fragment_maps>';
 let out=fragment;
 const dfgRead='material.dfg = texture2D( dfgLUT, vec2( material.roughness, dotNVms ) ).rg;',compensation='material.multiScatteringCompensation = 1.0 + material.specularColorBlended * ( 1.0 / EssMs - 1.0 );';
 const lightBegin=chunks.lights_fragment_begin,lightEnd=chunks.lights_fragment_end;
 if(!once(pars)||!once(begin)||!once(end)||!once('clearcoatNormal = normal;')||lightBegin?.split(dfgRead).length!==2||lightBegin.split(compensation).length!==2||!lightEnd)return fragment;
 if(once(maps))out=out.replace(maps,chunks.lights_fragment_maps);
 const baseRead='vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );';
 const coatRead=/(clearcoatRadiance \+= getIBLRadiance\( geometryViewDir, geometryClearcoatNormal, material\.clearcoatRoughness \);)/g;
 if(!once(baseRead)||out.match(coatRead)?.length!==1)return fragment;
 return out.replace(baseRead,'vec3 iblRadiance = vec3( 0.0 );\n\t\tif ( gInk < 1.0 ) iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );')
  .replace(coatRead,'{ $1 iwInkMirror = clearcoatRadiance; }')
  .replace(begin,lightBegin.replace(dfgRead,'material.dfg = vec2( 1.0, 0.0 );\n\tif ( gInk < 1.0 ) material.dfg = textureLod( dfgLUT, vec2( material.roughness, dotNVms ), 0.0 ).rg;'))
  .replace(end,[
   'if ( gInk < 1.0 ) {',lightEnd,'} else {',
   ' vec2 iwCoat = textureLod( dfgLUT, vec2( material.clearcoatRoughness, dotNVms ), 0.0 ).rg;',
   ' vec3 iwBase = material.specularColor * iwCoat.x + material.specularF90 * iwCoat.y;',
   ' clearcoatSpecularIndirect += clearcoatRadiance * ( material.clearcoatF0 * iwCoat.x + material.clearcoatF90 * iwCoat.y );',
   ' reflectedLight.indirectSpecular += iwInkMirror * iwBase;',
   ' reflectedLight.indirectDiffuse += ( irradiance + iblIrradiance ) * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - iwBase );',
   '}'].join('\n'))
  .replace(pars,pars+'\n'+[
   'vec3 iwInkMirror = vec3( 0.0 );',
   '#undef RE_Direct',
   // RE_Direct_Physical with geometryClearcoatNormal == geometryNormal.
   'void RE_Direct_NativeInk( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {',
   ' vec3 halfDir = normalize( directLight.direction + geometryViewDir );',
   ' float dotNL = saturate( dot( geometryNormal, directLight.direction ) ), dotNV = saturate( dot( geometryNormal, geometryViewDir ) );',
   ' float dotNH = saturate( dot( geometryNormal, halfDir ) ), dotVH = saturate( dot( geometryViewDir, halfDir ) );',
   ' vec3 irradiance = dotNL * directLight.color;',
   ' float coat = pow2( material.clearcoatRoughness ), base = pow2( material.roughness );',
   ' clearcoatSpecularDirect += irradiance * F_Schlick( material.clearcoatF0, material.clearcoatF90, dotVH ) * ( V_GGX_SmithCorrelated( coat, dotNL, dotNV ) * D_GGX( coat, dotNH ) );',
   ' reflectedLight.directSpecular += irradiance * F_Schlick( material.specularColorBlended, material.specularF90, dotVH ) * ( V_GGX_SmithCorrelated( base, dotNL, dotNV ) * D_GGX( base, dotNH ) ) * material.multiScatteringCompensation;',
   ' reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F_Schlick( material.specularColor, material.specularF90, dotVH ) );',
   '}',
   '#define RE_Direct RE_Direct_NativeInk'].join('\n'));
}

// The rim between two splats of one team reads mip 1 at four points, and the
// atlas pages have no mips: each point averages four bilinear reads, 16 in all.
// The rim already spans a bilinear footprint, so read each point once. Skip
// fragments without ink, where the slope is multiplied by zero.
export function specializeNativeInkContour(fragment){
 const from=/if \(near > 0\.0 && (abs\(l2\.b \/ max\(l2\.a, 1e-3\) - tone\) > 0\.0015\) \{\s*vec2 du = [^\n]*\n)(\s*vec4 t0 = iwPaintLod\([^\n]*\n\s*vec4 t2 = iwPaintLod\([^\n]*\n)/g;
 if(!fragment.includes('vec4 iwPaintSample0(vec2 uv){')||fragment.match(from)?.length!==1)return fragment;
 return fragment.replace(from,(_,condition,reads)=>'if (gInk > 0.0 && near > 0.0 && '+condition+reads.replace(/iwPaintLod\(([^,()]*), 1\.0\)/g,'iwPaintSample0($1)'));
}

// Every inked fragment walks all live ripples (up to 24 in a fight) although
// most fragments have none near. File the ripples into 32 slabs along x and 32
// along z, one bit per packed row; a fragment visits only the rows set in both
// of its slabs, in the original order. The rows, the reach test and the sums are
// unchanged, and a slab only ever holds rows too many, so the result is too.
export const NATIVE_RIPPLE_SLABS=32;
export function nativeRippleSlabs(U,out=new Uint32Array(68)){
 const N=NATIVE_RIPPLE_SLABS,f=nativeRippleFloats(out),rows=U.uRip.value,reach=U.uRipR.value,n=Math.min(U.uRipActiveCount.value,rows.length);
 out.fill(0);if(!(n>0))return out;
 let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
 for(let i=0;i<n;i++){const r=Math.sqrt(reach[i]),{x,z}=rows[i];x0=Math.min(x0,x-r);x1=Math.max(x1,x+r);z0=Math.min(z0,z-r);z1=Math.max(z1,z+r);}
 // An unbounded or broken row (reach 1e30, NaN): every fragment visits every row.
 const width=x1-x0,depth=z1-z0,size=Math.max(width,depth);
 if(!(size<1e4&&Math.abs(x0)<1e4&&Math.abs(z0)<1e4)){out.fill(n>=32?0xffffffff:2**n-1,4);return out;}
 // Fit the short axis of a narrow trail to reject more distant fragments.
 // Keep square cells for scattered ripples to avoid packing more slab entries.
 const trail=size>=3*Math.min(width,depth);
 const dx=Math.max((trail?width:size)/(N-2),.05),dz=Math.max((trail?depth:size)/(N-2),.05);
 // f holds float32 values, the same ones the shader compares against. Start a
 // margin early so that a fragment on the rim cannot round to slab -1.
 f[0]=x0-dx;f[1]=z0-dz;f[2]=1/dx;f[3]=1/dz;
 for(let i=0;i<n;i++){
  const r=Math.sqrt(reach[i]),bit=1<<i;
  for(let a=0;a<2;a++){
   const c=a?rows[i].z:rows[i].x,scale=f[2+a],from=Math.max(0,Math.floor((c-r-f[a])*scale-.02)),to=Math.min(N-1,Math.floor((c+r-f[a])*scale+.02));
   for(let k=from;k<=to;k++)out[4+a*N+k]|=bit;
  }
 }
 return out;
}
const RIPPLE_FLOATS=new WeakMap();
function nativeRippleFloats(out){let f=RIPPLE_FLOATS.get(out);if(!f)RIPPLE_FLOATS.set(out,f=new Float32Array(out.buffer,out.byteOffset,4));return f;}
export function specializeNativeInkRipples(fragment,uniforms){
 const loop=/for \(int i = 0; i < (\d+); i\+\+\) \{\n#ifndef INK_RIPPLE_FULL_TABLE\n\s*if \(i >= uRipActiveCount\) break;\n#endif\n(?=\s*vec4 Pr = uRip\[i\];\n\s*vec3 D = vWPos - Pr\.xyz;\n\s*if \(dot\(D, D\) > uRipR\[)/g;
 const declaration='uniform vec4 uRipR[6];',U=uniforms;
 if(!U?.uRip?.value||!U.uRipR?.value||U.uRipActiveCount?.packed!==true||U.uRip.value.length>24||fragment.match(loop)?.length!==1||fragment.split(declaration).length!==2)return fragment;
 // Read at upload, when this draw's packed rows are final.
 const words=new Uint32Array(68);
 U.uNativeRipSlabs={get value(){return nativeRippleSlabs(U,words);}};
 return fragment.replace(declaration,declaration+'\n'+[
  'uniform highp uvec4 uNativeRipSlabs[17];',
  'uint nativeRippleRows(){',
  ' vec4 grid=uintBitsToFloat(uNativeRipSlabs[0]);',
  ' ivec2 slab=ivec2(clamp(floor((vWPos.xz-grid.xy)*grid.zw),-1.0,32.0));',
  ' if(min(slab.x,slab.y)<0||max(slab.x,slab.y)>31)return 0u;',
  ' return uNativeRipSlabs[1+(slab.x>>2)][slab.x&3]&uNativeRipSlabs[9+(slab.y>>2)][slab.y&3];',
  '}'].join('\n'))
  .replace(loop,(_,count)=>`uint nativeRows = nativeRippleRows();
    for (int nativeRow = 0; nativeRow < ${count}; nativeRow++) {
      if (nativeRows == 0u) break;
      uint nativeBit = nativeRows & (~nativeRows + 1u); nativeRows ^= nativeBit;
      int i = int(floatBitsToUint(float(nativeBit)) >> 23) - 127;   // index of the lowest set bit
`);
}

const NATIVE_INK_LITE=[['ink-light',specializeNativeInkLight],['ink-contour',specializeNativeInkContour],['ink-ripples',specializeNativeInkRipples]];

export function nativeInkMaterial(paint, murals, texlib, {logicalLift=false,logicalPose=null}={}){
 const detail=enableNativePaintDetail(paint);
 const reuseLighting=!nativePerfDisabled('lighting');
 const mat=createLevelMaterial(paint.texture,paint.size,murals,{paint,texlib,nativeInkOverlay:true});
 if(detail)mat.userData.nativePaintDetail=detail;
 mat.transparent=true;mat.depthWrite=false;mat.alphaToCoverage=false;mat.polygonOffset=true;mat.polygonOffsetFactor=-2;mat.polygonOffsetUnits=-2;
 const compile=mat.onBeforeCompile;
 mat.onBeforeCompile=shader=>{
  compile(shader);
  // These channels are constants in nativeInkGeometry's vertex shader, but
  // varyings hide that fact from the fragment compiler. Expose the same exact
  // values so it can remove procedural stage patterns and mural branches
  // that the native overlay can never use. Size and wall orientation remain
  // interpolated as before; paint, lighting and derivative order are intact.
  shader.fragmentShader=shader.fragmentShader
   .replace(/\bvFaceData\.x\b/g,'0.0').replace(/\bvFaceData\.y\b/g,'1.0')
   .replace(/\bvFaceFlags\.y\b/g,'0.0').replace(/\bvFaceFlags\.z\b/g,'(-1.0)');
  shader.fragmentShader=specializeNativeInkSurface(shader.fragmentShader);
  if(reuseLighting){const original=shader.fragmentShader;shader.fragmentShader=nativeReuseInkLighting(original);mat.userData.nativeLightingApplied=shader.fragmentShader!==original;mat.userData.nativeLightingBasis=shader.fragmentShader.includes('vec3 T=iwFaceT;vec3 Bt=iwFaceB;');mat.userData.nativeLightingLuma=shader.fragmentShader.includes('iwInkLuma=dot(gInkCol,');}
  // Ink shading uses dFdx/fwidth. Discarding at the start of a non-uniform
  // fragment quad makes those derivatives undefined at the ink edge. Evaluate
  // shading first, then suppress unpainted fragments before writing colour.
  // When detail is active, diffuseColor.a *= gInk already zeroes unpainted
  // fragments (gInk == 0.0 for amt < 0.015), avoiding a redundant iwPaintSample.
  shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
   detail?'diffuseColor.a *= gInk;\n#include <opaque_fragment>':'if (texture2D(uPaint, vPaintUv).a < 0.015) discard;\ndiffuseColor.a *= gInk;\n#include <opaque_fragment>');
  // This overlay never writes depth. A zero-alpha fragment preserves the
  // destination colour/alpha just like discard, including alpha-to-coverage.
  // Avoid shader kills so early stencil rejection can skip physical shading;
  // reflection targets without stencil keep the same transparent result.
  shader.fragmentShader=shader.fragmentShader.replace(/\bdiscard\s*;/g,'diffuseColor.a = 0.0;');
  if(detail){
   Object.assign(shader.uniforms,detail.uniforms);shader.fragmentShader=detail.decorate(shader.fragmentShader);
   // Detail pages are matched by the vertex's static plane group, never by distance.
   shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float nativeDetailPlane;\nvarying float vNativeDetailPlane;')
    .replace('#include <project_vertex>','#include <project_vertex>\nvNativeDetailPlane = nativeDetailPlane;');
   shader.vertexShader=detail.decoratePageMaskVertex?.(shader.vertexShader)||shader.vertexShader;
  }
  const applied=[];
  for(const [name,specialize] of NATIVE_INK_LITE){
   if(nativePerfDisabled(name))continue;
   const before=shader.fragmentShader;shader.fragmentShader=specialize(before,shader.uniforms);
   if(shader.fragmentShader!==before)applied.push(name);
  }
  mat.userData.nativeInkLite=applied;
  let logical='transformed';
  if(logicalLift&&!logicalPose?.dense){
   shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float nativeInkLift;');
   logical='(transformed - vec3(0.0, nativeInkLift, 0.0))';
  }
  if(logicalPose?.dense){
   shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 nativeInkLogicalXYZ;');
   logical='nativeInkLogicalXYZ';
  }else if(logicalPose){
   Object.assign(shader.uniforms,logicalPose.uniforms);
   shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\n'+NATIVE_INK_POSE_GLSL)
    .replace('vFaceFlags = vec3(nativeWall, 0.0, -1.0);','vFaceFlags = vec3(mod(nativeWall,2.0), 0.0, -1.0);');
   logical='iwNativeInkLogical('+logical+', nativeWall)';
  }
  if(logical!=='transformed')shader.vertexShader=shader.vertexShader.replace(
    'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    'vWPos = (modelMatrix * vec4('+logical+', 1.0)).xyz;');
 };
 mat.defaultAttributeValues={...mat.defaultAttributeValues,color:[1,1,1],lightUv:[-1,-1]};
 mat.userData.nativeInkLogicalLift=logicalLift;mat.userData.nativeInkLogicalPose=logicalPose;
 mat.userData.nativeLightingReuse=reuseLighting;
 mat.customProgramCacheKey=()=> 'native-ink-overlay-v12'+(logicalLift?'-logical-lift':'')+(logicalPose?(logicalPose.dense?'-pose-dense':'-pose-indexed'):'')+(detail?'-detail':'')+(reuseLighting?'-reuse-lighting':'')+(detail?.vertexPageMask?'-page-mask':'')+NATIVE_INK_LITE.map(([name])=>nativePerfDisabled(name)?'-no-'+name:'').join('')+(mat.userData?.iwInkShadingLiteKey?.()||'');return mat;
}

// A render-bias patch can move an opaque terrain triangle off its collision
// plane. Carry the display transform only across the exact same authored
// triangle and source object; leave unrelated covers and ambiguous duplicates
// alone. These transient lookups are used only while constructing ink geometry.
const inkTriangleKey=(v,a,b,c)=>[v[a],v[a+1],v[a+2],v[b],v[b+1],v[b+2],v[c],v[c+1],v[c+2]].join(',');

// Baked correspondence is deliberately sparse and double-admitted: the
// authenticated stage hash and visible same-owner triangles must agree before
// any chart is used. No searching the stage at runtime or guessed stage lift.
const inkTopologies=new WeakMap();
function nativeInkTopologyForDisplay(data,zfPlan,ghostObjects){
 const {manifest:m,vertices,indices}=data;
 const p=Object.hasOwn(NATIVE_INK_TOPOLOGY_PROFILES,m.id)?NATIVE_INK_TOPOLOGY_PROFILES[m.id]:null;
 if(!p||data.sourceMetrics?.sourceStageSha256!==p.stageSha)return null;
 for(const {owner,name,display} of p.owners){
  const o=m.objects[owner],src=m.materials[o?.material];
  if(!o?.active||!o.collidable||!o.paintable||!src||o.grate||o.glass||o.background||
     o.dynamic||o.movable||o.animated||o.inkUnderlayMask||src.hasAlpha||src.maps?.opacity||
     zfPlan.hiddenObjects.has(name)||zfPlan.overrideByObject.has(name)||zfPlan.biasByObject.has(name)||
     ghostObjects.has(name)||o.name!==name)return null;
  for(const [t,expected] of display){
   if(t*3+3>o.ic)return null;
   for(let k=0;k<3;k++){
    const i=(o.vo+indices[o.io+t*3+k])*8;
    for(let j=0;j<3;j++)if(vertices[i+j]!==expected[k*3+j])return null;
   }
  }
 }
 return p;
}

export function bindNativeInkTopology(level,profile){
 inkTopologies.delete(level);
 const d=level.data;
 if(!profile||!Object.hasOwn(NATIVE_INK_TOPOLOGY_PROFILES,d.manifest.id)||
    NATIVE_INK_TOPOLOGY_PROFILES[d.manifest.id]!==profile||d.sourceMetrics?.sourceStageSha256!==profile.stageSha)return false;
 const byFace=new Map();
 for(const {owner,rows} of profile.owners)for(const [t,id,source,parts] of rows){
   const f=level.faces[id];
   if(!f?.turf||!f.paintable||!f.triangles.includes(t)||d.objectIds[t]!==owner||
      !source.every((v,j)=>v===d.triangles[t*9+j]))return false;
   let row=byFace.get(id);if(!row)byFace.set(id,row=new Map());
   row.set(t,parts);
 }
 inkTopologies.set(level,byFace);
 return true;
}
// Compare same-winding duplicates independently of the starting corner.
// Reverse-facing authored pairs are expected and are not duplicate floors.
const inkCompareVertex=(v,a,b)=>v[a]-v[b]||v[a+1]-v[b+1]||v[a+2]-v[b+2];
const inkCyclicKey=(v,a,b,c)=>{
 if(inkCompareVertex(v,a,b)<=0&&inkCompareVertex(v,a,c)<=0)return inkTriangleKey(v,a,b,c);
 return inkCompareVertex(v,b,c)<=0?inkTriangleKey(v,b,c,a):inkTriangleKey(v,c,a,b);
};
// Reproduce the separator's Float32 geometric normal and rounded corner
// before checking a subsequent authored, per-vertex normal bias. No complete
// pre-bias vertex buffer is copied or retained for this verification.
const inkB2BOffset=(v,a,b,c)=>{
 const ax=v[b]-v[a],ay=v[b+1]-v[a+1],az=v[b+2]-v[a+2];
 const bx=v[c]-v[a],by=v[c+1]-v[a+1],bz=v[c+2]-v[a+2];
 const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx,len=Math.hypot(x,y,z);
 if(!(len>2e-6))return null;
 const inv=1/len;
 return [Math.fround(x*inv)*B2B_PUSH,Math.fround(y*inv)*B2B_PUSH,Math.fround(z*inv)*B2B_PUSH];
};
function* nativeInkB2BFloorPositionsSteps(vertices,indices,o,changed,normalBias=0){
 const moved=changed.b2bShiftedSlots, v=changed.vb, ib=changed.ib;
 if(moved.length*3!==o.ic)return null;
 const candidates=new Map(), verticesByX=new Map();
 const remember=src=>{
  const x=vertices[src],y=vertices[src+1];
  let byY=verticesByX.get(x);if(!byY)verticesByX.set(x,byY=new Map());
  let byZ=byY.get(y);if(!byZ)byY.set(y,byZ=new Set());
  byZ.add(vertices[src+2]);
 };
 const mayMatch=src=>verticesByX.get(vertices[src])?.get(vertices[src+1])?.has(vertices[src+2]);
 let copied=o.vc;
 for(let t=0;t<moved.length;t++){
  if(t&&t%256===0)yield;
  const i=t*3,j=o.io+i;
  const a=indices[j],b=indices[j+1],c=indices[j+2],shifted=moved[t];
  if(shifted){
   // Independently verify the recorded final slot and original-corner copy.
   if(ib[i]!==copied||ib[i+1]!==copied+1||ib[i+2]!==copied+2)return null;
   copied+=3;
  }else{
   if(ib[i]!==a||ib[i+1]!==b||ib[i+2]!==c)return null;
   if(!normalBias)continue;
  }
  const a0=(o.vo+a)*8,b0=(o.vo+b)*8,c0=(o.vo+c)*8;
  const pa=ib[i]*8,pb=ib[i+1]*8,pc=ib[i+2]*8;
  const b2bOffset=normalBias&&shifted?inkB2BOffset(vertices,a0,b0,c0):null;
  if(normalBias&&shifted&&!b2bOffset)return null;
  let upward=true;
  for(let k=0;k<3;k++){
   const src=k===0?a0:k===1?b0:c0,dst=k===0?pa:k===1?pb:pc;
   for(let f=3;f<8;f++)if(vertices[src+f]!==v[dst+f])return null;
   if(normalBias){
    const nx=vertices[src+3],ny=vertices[src+4],nz=vertices[src+5],len=Math.hypot(nx,ny,nz);
    // A degenerate normal depends on bias's neighboring-face fallback. No
    // exact local per-corner proof is attempted for such a triangle.
    if(!(len>1e-4)){upward=false;continue;}
    const factor=normalBias/len;
    for(let f=0;f<3;f++){
     const before=shifted?Math.fround(vertices[src+f]+b2bOffset[f]):vertices[src+f];
     if(Math.fround(before+vertices[src+3+f]*factor)!==v[dst+f])return null;
    }
   }
   const dx=v[dst]-vertices[src],dy=v[dst+1]-vertices[src+1],dz=v[dst+2]-vertices[src+2];
   if(!(dy>.002&&Math.hypot(dx,dy,dz)<=(shifted?B2B_PUSH:0)+normalBias+.0002))upward=false;
  }
  if(!upward)continue;
  const key=inkCyclicKey(vertices,a0,b0,c0);
  if(candidates.has(key))candidates.set(key,null);
  else candidates.set(key,{from:inkTriangleKey(vertices,a0,b0,c0),occurrences:0,
    posed:[v[pa],v[pa+1],v[pa+2],v[pb],v[pb+1],v[pb+2],v[pc],v[pc+1],v[pc+2]]});
  remember(a0);remember(b0);remember(c0);
 }
 if(v.length!==copied*8||!candidates.size)return null;
 // Also inspect unmoved copies of the candidate source triangles. A cyclic
 // same-winding duplicate is ambiguous even if only one render slot moved.
 for(let i=0;i<o.ic;i+=3){
  if(i&&i%768===0)yield;
  const a=(o.vo+indices[o.io+i])*8;
  if(!mayMatch(a))continue;
  const b=(o.vo+indices[o.io+i+1])*8,c=(o.vo+indices[o.io+i+2])*8;
  if(!mayMatch(b)||!mayMatch(c))continue;
  const entry=candidates.get(inkCyclicKey(vertices,a,b,c));
  if(entry)entry.occurrences++;
 }
 const positions=new Map();
 for(const entry of candidates.values())if(entry?.occurrences===1)positions.set(entry.from,entry.posed);
 return positions.size?positions:null;
}
function* nativeInkDisplayPositionsSteps(data,plan){
 const {manifest:m,vertices,indices}=data;
 if(!plan.overrideByObject.size)return null;
 const offsets=new Map();
 for(let oi=0;oi<m.objects.length;oi++){
  const o=m.objects[oi], src=m.materials[o.material]||{};
  // Match nativeDisplay's actual material pass, not source OBJ metadata:
  // o.alpha can remain true for authored materials whose decoded alpha is solid.
  if(!o.active||!o.collidable||!o.paintable||o.grate||o.glass||o.background||o.dynamic||o.movable||o.animated||src.hasAlpha||src.maps?.opacity||plan.hiddenObjects.has(o.name))continue;
  const authoredBias=plan.biasByObject.get(o.name)?.normalBias;
  const normalBias=authoredBias>0?authoredBias:0;
  const changed=plan.overrideByObject.get(o.name);
  // Neither case guesses a correspondence through removed/split triangles.
  if(!changed||changed.dropped||changed.ib.length!==o.ic)continue;
  if(changed.b2bShiftedSlots){
   // Verify the actual composed pose, not a blanket offset. Authored bias
   // alone retains its existing path; combined verification covers only the
   // shallow intended floor adjustment and rejects other render classes.
   // .008 is the largest authored bias in the admitted stage profiles.
   if(normalBias<=.008&&!o.inkUnderlayMask&&!/_Water$/.test(o.material||'')){
    const positions=yield* nativeInkB2BFloorPositionsSteps(vertices,indices,o,changed,normalBias);
    if(positions)offsets.set(oi,positions);
   }
   continue;
  }
  if(!(normalBias>0))continue;
  // Authored normal bias retains the original indices and vertex slots.
  if(changed.vb.length!==o.vc*8)continue;
  const byTriangle=new Map();
  for(let i=0;i<o.ic;i+=3){
   if(i&&i%768===0)yield;
   const a=indices[o.io+i],b=indices[o.io+i+1],c=indices[o.io+i+2];
   if(changed.ib[i]!==a||changed.ib[i+1]!==b||changed.ib[i+2]!==c)continue;
   const from=inkTriangleKey(vertices,(o.vo+a)*8,(o.vo+b)*8,(o.vo+c)*8);
   const v=changed.vb, va=a*8,vb=b*8,vc=c*8;
   const posed=[v[va],v[va+1],v[va+2],v[vb],v[vb+1],v[vb+2],v[vc],v[vc+1],v[vc+2]];
   const prev=byTriangle.get(from);
   if(prev===undefined)byTriangle.set(from,posed);
   else if(prev&&!prev.every((value,k)=>value===posed[k]))byTriangle.set(from,null);
  }
  if(byTriangle.size)offsets.set(oi,byTriangle);
 }
 return offsets.size?offsets:null;
}
export function nativeInkGeometry(level,paint,options){return consumeNativeWork(nativeInkGeometrySteps(level,paint,options));}
nativeInkGeometry.create=(level,paint,options)=>consumeNativeWorkAsync(nativeInkGeometrySteps(level,paint,options),options);
function* nativeInkGeometrySteps(level,paint,{inkDisplayPositions=null,inkRasterPositions=null,retainInkRasterPositions=false}={}){
  // Repacking keeps only the resolved single-triangle poses from pure display
  // bias; independent topology mappings use an authenticated level WeakMap.
  const poses=inkRasterPositions??(retainInkRasterPositions&&inkDisplayPositions?new Map():null);
  // The source triangle/paint order is fixed. Allocate final GPU attributes once:
  // temporary JS number arrays used to double peak memory on large OBJ stages.
  const specs=[['position',3],['normal',3],['paintUv',2],['faceUv',2],
    ['nativeFaceSize',2],['nativeWall',1],['faceTan',3]];
  const correspondence=inkTopologies.get(level);
  const spans=correspondence?new Map():null;
  let count=0;
  for(const f of paint.paintFaces)if(f.atlas&&f.triangles){
    let length=f.triangles.length;
    const mapped=correspondence?.get(f.id);
    if(mapped){
      for(const parts of mapped.values())length+=parts.length-1;
      spans.set(f.id,length);
    }
    count+=length*3;
  }
  if(correspondence)specs.push(['nativeInkLift',1]);
  const arrays=Object.fromEntries(specs.map(([name,size])=>[name,name==='nativeWall'?new Uint8Array(count*size):new Float32Array(count*size)]));
  const {position,normal,paintUv,faceUv,nativeFaceSize,nativeWall,faceTan,nativeInkLift}=arrays;
  // Static detail-page plane group per vertex (0 = coarse atlas only).
  // Read through the detail owner so module stand-ins without detail keep zeros.
  const planes=enableNativePaintDetail.planes?.(level)||null;let maxPlane=0;
  if(planes)for(const plane of planes.values())maxPlane=Math.max(maxPlane,plane.id);
  const detailPlane=maxPlane<65536?new Uint16Array(count):new Float32Array(count);
  specs.push(['nativeDetailPlane',1]);arrays.nativeDetailPlane=detailPlane;
  const triangles=level.data.triangles;
  const previousPose=inkRasterPositions?level._nativeInkLogicalPose:null;
  const poseEntries=previousPose?.entries??new Map(), poseCodes=new Map();
  const canPose=!!(inkDisplayPositions?.size||inkRasterPositions?.size);
  let dense=!!previousPose?.dense,logicalXYZ=dense?new Float32Array(count*3):null;
  let vertex=0;
  for(const f of paint.paintFaces){
    const a=f.atlas;if(!a||!f.triangles)continue;
    const planeId=planes?.get(f)?.id||0,mapped=correspondence?.get(f.id);
    for(const id of f.triangles){
      const at0=id*9, parts=mapped?.get(id);
      const raster=!parts&&f.turf?poses:null,saved=raster?.get(id);
      const byTriangle=!parts&&!saved&&inkDisplayPositions&&f.turf?inkDisplayPositions.get(level.data.objectIds?.[id]):null;
      const posed=saved??byTriangle?.get(inkTriangleKey(triangles,at0,at0+3,at0+6));
      if(posed&&!saved)raster?.set(id,posed);
      for(let i=0,n=parts?.length||1;i<n;i++)for(let k=0;k<3;k++){
        const part=parts?.[i],at=part?k*4:at0+k*3,source=part||triangles;
        const x=source[at],y=source[at+1],z=source[at+2],rx=x-f.origin.x,ry=y-f.origin.y,rz=z-f.origin.z;
        const u=rx*f.u.x+ry*f.u.y+rz*f.u.z,v=rx*f.v.x+ry*f.v.y+rz*f.v.z,i2=vertex*2,i3=vertex*3;
        // Raster depth follows the visible surface. Coarse chart UV and the
        // detail/stencil logical sample retain the old collision-space point.
        const rasterY=part?part[at+3]:posed?posed[k*3+1]:y;
        position[i3]=posed?posed[k*3]:x;position[i3+1]=rasterY;position[i3+2]=posed?posed[k*3+2]:z;
        if(part)nativeInkLift[vertex]=position[i3+1]-Math.fround(y);
        if(dense){logicalXYZ[i3]=x;logicalXYZ[i3+1]=y;logicalXYZ[i3+2]=z;}
        else if(canPose&&posed){
          const correction=nativeInkPoseKey(x,y,z,position[i3],position[i3+1],position[i3+2]);
          if(correction){
           const key=correction.join(',');let code=poseEntries.get(key);
           if(code===undefined){
            if(previousPose)throw Error('Native paint pose palette changed during atlas repack');
            code=poseEntries.size+1;poseEntries.set(key,code);
           }
           poseCodes.set(vertex,code);
          }
        }
        normal[i3]=f.n.x;normal[i3+1]=f.n.y;normal[i3+2]=f.n.z;
        paintUv[i2]=(a.x+a.pad+u*a.ppm)/paint.size;
        paintUv[i2+1]=(a.y+a.pad+v*a.ppm)/paint.size;
        faceUv[i2]=u;faceUv[i2+1]=v;
        nativeFaceSize[i2]=f.su;nativeFaceSize[i2+1]=f.sv;
        nativeWall[vertex]=f.wall?1:0;
        faceTan[i3]=f.u.x;faceTan[i3+1]=f.u.y;faceTan[i3+2]=f.u.z;
        detailPlane[vertex]=planeId;
        vertex++;
        if(vertex%768===0)yield;
      }
    }
  }
  const g=new THREE.BufferGeometry();
  const logicalPose=previousPose??(poseCodes.size?makeNativeInkPose(THREE,poseEntries):null);
  if(logicalPose?.dense){
   // Exact fallback for unusually many distinct offsets; ordinary stages
   // never allocate it, and a quality rebuild keeps the same shader variant.
   if(!dense){
    logicalXYZ=position.slice();
    for(let v=0;v<count;v++)if(nativeInkLift?.[v])logicalXYZ[v*3+1]=position[v*3+1]-nativeInkLift[v];
    const entries=[null,...Array.from(poseEntries.keys(),k=>k.split(',').map(Number))];
    for(const [v,c] of poseCodes){
     const source=entries[c],i=v*3;
     for(let k=0;k<3;k++)logicalXYZ[i+k]=source[3]?source[k]:position[i+k]-source[k];
    }
   }
   specs.push(['nativeInkLogicalXYZ',3]);arrays.nativeInkLogicalXYZ=logicalXYZ;
  }else if(logicalPose){
   const walls=logicalPose.wide?Uint16Array.from(nativeWall):nativeWall;
   for(const [v,c] of poseCodes)walls[v]=2*c+nativeWall[v];
   arrays.nativeWall=walls;
  }
  if(logicalPose)g.userData.nativeInkLogicalPose=logicalPose;
  if(spans)g.userData.nativeInkTopologySpans=spans;
  // BufferAttribute accepts Float32Array without making the second copy that
  // Float32BufferAttribute's constructor would allocate.
  for(const [name,size] of specs)g.setAttribute(name,new THREE.BufferAttribute(arrays[name],size));
  let completed=false;
  try{
    yield* nativeGeometrySphereSteps(g);
    if(retainInkRasterPositions){
      level._nativeInkRasterPositions=poses?.size?poses:null;
      level._nativeInkLogicalPose=logicalPose;
    }else if(!previousPose&&logicalPose?.texture){
      g.addEventListener('dispose',()=>logicalPose.texture.dispose());
    }
    completed=true;return g;
  }
  finally{if(!completed){if(!previousPose)logicalPose?.texture?.dispose();g.dispose();}}
}

// Same Float32 positions, Box3 centre and distance arithmetic as Three's
// BufferGeometry.computeBoundingSphere, split at bounded vertex batches.
function* nativeGeometrySphereSteps(g){
 const position=g.getAttribute('position'),box=new THREE.Box3(),point=new THREE.Vector3();
 for(let i=0;i<position.count;i++){box.expandByPoint(point.fromBufferAttribute(position,i));if(i&&i%1024===0)yield;}
 const sphere=new THREE.Sphere();box.getCenter(sphere.center);let radiusSq=0;
 for(let i=0;i<position.count;i++){point.fromBufferAttribute(position,i);radiusSq=Math.max(radiusSq,sphere.center.distanceToSquared(point));if(i&&i%1024===0)yield;}
 sphere.radius=Math.sqrt(radiusSq);g.boundingSphere=sphere;
 if(!Number.isFinite(sphere.radius))g.computeBoundingSphere();
}
function objectBoundingSphere(g,bounds,prepared,pad=0){return consumeNativeWork(objectBoundingSphereSteps(g,bounds,prepared,pad));}
function* objectBoundingSphereSteps(g,bounds,prepared,pad=0){
 if(!Array.isArray(bounds)||bounds.length!==2||!bounds.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))||bounds[0].some((x,i)=>x>bounds[1][i])){yield* nativeGeometrySphereSteps(g);return;}
 const box=g.boundingBox=new THREE.Box3(new THREE.Vector3(...bounds[0]),new THREE.Vector3(...bounds[1]));
 const sphere=g.boundingSphere=new THREE.Sphere();box.getCenter(sphere.center);
 const hasPrepared=!!(prepared&&Number.isFinite(prepared.radius)&&prepared.radius>=0&&Array.isArray(prepared.center)&&prepared.center.length===3&&prepared.center.every((value,i)=>value===sphere.center.getComponent(i)));
 if(pad>0)box.expandByScalar(pad);
 if(hasPrepared){sphere.radius=prepared.radius+pad;return;}
 const position=g.getAttribute('position'),point=new THREE.Vector3();let radiusSq=0;
 for(let i=0;i<position.count;i++){point.fromBufferAttribute(position,i);radiusSq=Math.max(radiusSq,sphere.center.distanceToSquared(point));if(i&&i%1024===0)yield;}
 sphere.radius=Math.sqrt(radiusSq);
 if(!Number.isFinite(sphere.radius))g.computeBoundingSphere();
}

function releaseArray(){this.releasedBytes=this.array?.byteLength||0;this.array=null;}

// GPU-only exact compaction. Collision/chart arrays and exporter object IDs
// are never modified. Include the existing normalized cone byte in the key:
// recomputing cones after welding would change vertex-frequency IBL.
export function compactNativeDisplayGeometry(g){return consumeNativeWork(compactNativeDisplayGeometrySteps(g));}
function* compactNativeDisplayGeometrySteps(g){
 const p=g.getAttribute('position'),n=g.getAttribute('normal'),uv=g.getAttribute('uv'),cone=g.getAttribute('nativeNormalCone'),index=g.index;
 const inter=p?.data,source=inter?.array,original=index?.array;
 if(!source||!original||inter.stride!==8||n?.data!==inter||uv?.data!==inter||p.offset!==0||n.offset!==3||uv.offset!==6||
  Object.prototype.toString.call(source)!=='[object Float32Array]'||p.normalized||n.normalized||uv.normalized||p.count!==source.length/8||Object.keys(g.attributes).some(k=>!['position','normal','uv','nativeNormalCone'].includes(k))||
  (cone&&(!cone.array||cone.array.BYTES_PER_ELEMENT!==1||!cone.normalized||cone.count!==p.count)))return null;
 // A bounded open-addressed numeric table avoids one allocated string and
 // Map entry per vertex (a major transient heap cost on mobile). Store the
 // first encountered compact index + 1; collisions always compare all nine
 // fields, including the signed-zero bits and the authored cone byte.
 const maxUnique=Math.min(p.count,original.length);
 if(maxUnique<1||maxUnique>1048576||!['[object Uint16Array]','[object Uint32Array]'].includes(Object.prototype.toString.call(original)))return null;
 let capacity=2;while(capacity<maxUnique*2)capacity*=2;
 const bits=new Uint32Array(source.buffer,source.byteOffset,source.length),remap=new Int32Array(p.count).fill(-1);
 const table=new Uint32Array(capacity),unique=new Uint32Array(maxUnique),mask=capacity-1;
 const narrow=original.BYTES_PER_ELEMENT===2,next=narrow?new Uint16Array(original.length):new Uint32Array(original.length);
 const coneBytes=cone?.array;let count=0;
 for(let i=0;i<original.length;i++){
  if(i&&i%768===0)yield;
  const old=original[i];if(old>=p.count||(narrow&&old===65535)||old===0xffffffff)return null;
  let mapped=remap[old];
  if(mapped<0){
   const k=old*8,normalCone=coneBytes?coneBytes[old]:255;
   let h=0x811c9dc5;
   for(let j=0;j<8;j++)h=Math.imul(h^bits[k+j],16777619);
   h=Math.imul(h^normalCone,16777619);h^=h>>>16;h=Math.imul(h,0x85ebca6b);h^=h>>>13;h=Math.imul(h,0xc2b2ae35);h^=h>>>16;
   let slot=h&mask,probes=0;
   for(;;){
    const entry=table[slot];
    if(!entry){mapped=count;unique[count++]=old;table[slot]=mapped+1;break;}
    const prior=unique[entry-1],a=prior*8;
    if((!coneBytes||coneBytes[prior]===normalCone)&&bits[a]===bits[k]&&bits[a+1]===bits[k+1]&&bits[a+2]===bits[k+2]&&bits[a+3]===bits[k+3]&&bits[a+4]===bits[k+4]&&bits[a+5]===bits[k+5]&&bits[a+6]===bits[k+6]&&bits[a+7]===bits[k+7]){mapped=entry-1;break;}
    // An unusual collision cluster falls back to the untouched source.
    if(++probes>=64)return null;
    slot=(slot+1)&mask;
   }
   remap[old]=mapped;
  }
  // Explicitly guard the reserved WebGL2 primitive-restart index.
  if(narrow&&mapped>=65535)return null;
  next[i]=mapped;
 }
 if(count>=p.count)return null;
 const packed=narrow?next:compactNativeIndices(next);
 const before=source.byteLength+original.byteLength+(cone?.array.byteLength||0);
 const after=count*(32+(cone?1:0))+packed.byteLength;
 if(after>=before)return null;
 const out=new Float32Array(count*8),outBits=new Uint32Array(out.buffer),nextCone=cone?new Uint8Array(count):null;
 for(let i=0;i<count;i++){if(i&&i%768===0)yield;const old=unique[i];outBits.set(bits.subarray(old*8,old*8+8),i*8);if(nextCone)nextCone[i]=cone.array[old];}
 const nextInter=new THREE.InterleavedBuffer(out,8);nextInter.onUpload(releaseArray);
 g.setAttribute('position',new THREE.InterleavedBufferAttribute(nextInter,3,0));
 g.setAttribute('normal',new THREE.InterleavedBufferAttribute(nextInter,3,3));
 g.setAttribute('uv',new THREE.InterleavedBufferAttribute(nextInter,2,6));
 if(nextCone){const a=new THREE.BufferAttribute(nextCone,1,true);a.onUpload(releaseArray);g.setAttribute('nativeNormalCone',a);}
 g.setIndex(new THREE.BufferAttribute(packed,1));
 // Existing bounds were computed from the full authored stream and remain
 // conservative; do not change culling or shadow eligibility by compaction.
 return {before,after,verticesBefore:p.count,verticesAfter:count};
}

// Admission is source/profile-bound. Mako iPad High passed semantic parity
// with five locally differing RGB pixels in WebKit (owner-approved tolerance).
// Unmeasured stages, device profiles and new source revisions fall back.
export function nativeRenderOptimizationAdmitted(stage,sourceSha256,settingsQuality,mobile,disabled=false){
 return !disabled&&
  stage==='mako'&&sourceSha256==='27f6ed7271c652d7a2f6306ed7ebd9ea46076affd9edecb30d5a607ba4a520ad'&&
  settingsQuality==='high'&&mobile?.ios===true&&mobile?.ipad===true&&mobile?.touch===true;
}

// Include every quality profile's actual texture identity and channel
// policy. No sharing across transparent, cutout or underlay sort groups.
export function nativeOpaqueMaterialFingerprint(src){
 return JSON.stringify([src.albedo||null,src.albedo?null:(src.tint||'#c3c3b8'),src.maps?.opacity||null,
  src.maps?.normal||null,src.maps?.roughness||null,src.maps?.emissive||null,src.channels?.opacity||'g',src.channels?.roughness||'g']);
}

/** Cull whole source triangles inside large, baked opaque objects. One mesh
 * still submits one draw in the original index order. No positions, normals,
 * UVs, materials or collision data change. Tile bounds include every corner
 * of boundary-crossing triangles, rather than just their centroid. */
export function installNativeDisplayCulling(mesh,tileSize=16,minTriangles=512,occlusion=false){return consumeNativeWork(nativeDisplayCullingSteps(mesh,tileSize,minTriangles,occlusion));}
function* nativeDisplayCullingSteps(mesh,tileSize=16,minTriangles=512,occlusion=false){
 const g=mesh.geometry,p=g.getAttribute('position'),source=g.index?.array;
 if(!source||source.length<minTriangles*3||!Number.isFinite(tileSize)||tileSize<=0)return null;
 // A triangle contributes at most one tile. Its count bounds the final 16-bit representation.
 const triangles=source.length/3,TileIds=triangles<=65536?Uint16Array:Uint32Array;
 const tiles=[],byKey=new Map(),ids=new TileIds(triangles);
 // Bypass virtual attribute reads only for ordinary, non-normalized arrays.
 // Half-float, normalized integer and custom accessors retain Three's decoding.
 const proto=p.isInterleavedBufferAttribute?THREE.InterleavedBufferAttribute.prototype:THREE.BufferAttribute.prototype;
 const direct=!p.normalized&&!p.isFloat16BufferAttribute&&ArrayBuffer.isView(p.array)&&
  p.getX===proto.getX&&p.getY===proto.getY&&p.getZ===proto.getZ;
 const array=direct?p.array:null,stride=p.isInterleavedBufferAttribute?p.data.stride:p.itemSize,offset=p.isInterleavedBufferAttribute?p.offset:0;
 for(let t=0;t<ids.length;t++){
  if(t&&t%256===0)yield;
  const at=t*3,a=source[at],b=source[at+1],c=source[at+2],ia=a*stride+offset,ib=b*stride+offset,ic=c*stride+offset;
  const ax=direct?array[ia]:p.getX(a),ay=direct?array[ia+1]:p.getY(a),az=direct?array[ia+2]:p.getZ(a);
  const bx=direct?array[ib]:p.getX(b),by=direct?array[ib+1]:p.getY(b),bz=direct?array[ib+2]:p.getZ(b);
  const cx=direct?array[ic]:p.getX(c),cy=direct?array[ic+1]:p.getY(c),cz=direct?array[ic+2]:p.getZ(c);
  // Keep the original division order at tile boundaries; reciprocal products
  // can move a centroid by one ULP and alter the selected tile.
  const tx=Math.floor(((ax+bx+cx)/3)/tileSize),ty=Math.floor(((ay+by+cy)/3)/tileSize),tz=Math.floor(((az+bz+cz)/3)/tileSize);
  const key=tx>=-512&&tx<512&&ty>=-512&&ty<512&&tz>=-512&&tz<512
   ?(tx+512)|((ty+512)<<10)|((tz+512)<<20):tx+','+ty+','+tz;
  let id=byKey.get(key);
  if(id===undefined){id=tiles.length;byKey.set(key,id);tiles.push({box:new THREE.Box3()});}
  ids[t]=id;
  const {min,max}=tiles[id].box;
  min.x=Math.min(min.x,ax,bx,cx);min.y=Math.min(min.y,ay,by,cy);min.z=Math.min(min.z,az,bz,cz);
  max.x=Math.max(max.x,ax,bx,cx);max.y=Math.max(max.y,ay,by,cy);max.z=Math.max(max.z,az,bz,cz);
 }
 // Small/local objects already have the renderer's per-object culling.
 if(tiles.length<2)return null;
 const tileCount=tiles.length,tileSpheres=new Float64Array(tileCount*4),overallBox=new THREE.Box3(),tmpSphere=new THREE.Sphere();
 const occlusionBoxes=occlusion?tiles.map(({box:b})=>[[b.min.x,b.min.y,b.min.z],[b.max.x,b.max.y,b.max.z]]):null;
 const occlusionCounts=occlusionBoxes?new Uint32Array(tileCount):null;
 if(occlusionCounts)for(const id of ids)occlusionCounts[id]+=3;
 for(let i=0;i<tileCount;i++){
  const box=tiles[i].box;
  box.getBoundingSphere(tmpSphere);
  tmpSphere.radius+=Math.max(1,tmpSphere.radius)*1e-7;
  const j=i*4;
  tileSpheres[j]=tmpSphere.center.x;tileSpheres[j+1]=tmpSphere.center.y;tileSpheres[j+2]=tmpSphere.center.z;tileSpheres[j+3]=tmpSphere.radius;
  overallBox.union(box);
 }
 const overallCenter=overallBox.getCenter(new THREE.Vector3());
 const ox=overallCenter.x,oy=overallCenter.y,oz=overallCenter.z;
 let overallR=0;
 for(let i=0;i<tileCount;i++){
  const j=i*4,dx=tileSpheres[j]-ox,dy=tileSpheres[j+1]-oy,dz=tileSpheres[j+2]-oz;
  overallR=Math.max(overallR,Math.hypot(dx,dy,dz)+tileSpheres[j+3]);
 }
 overallR+=Math.max(1,overallR)*1e-6;
 const tileOf=ids.BYTES_PER_ELEMENT===2||tileCount>65536?ids:new Uint16Array(ids);
 if(occlusion)mesh.userData.nativeOcclusionTileOf=tileOf;
 // Source exporters usually keep neighbouring triangles together. Store
 // their tile runs once so a camera switch can copy contiguous source spans
 // instead of comparing and assigning every index individually. Highly
 // interleaved objects retain the scalar path to avoid many tiny copies.
 const runTiles=[],runStarts=[],runEnds=[];
 for(let start=0;start<tileOf.length;){
  const tile=tileOf[start];let end=start+1;
  while(end<tileOf.length&&tileOf[end]===tile)end++;
  runTiles.push(tile);runStarts.push(start*3);runEnds.push(end*3);start=end;
 }
 const runs=runTiles.length<=tileOf.length/4?{
  tiles:tileOf.constructor.from(runTiles),starts:Uint32Array.from(runStarts),ends:Uint32Array.from(runEnds)
 }:null;
 const createSlot=(initialArray=source.slice())=>{
  const attr=new THREE.BufferAttribute(initialArray,1).setUsage(THREE.DynamicDrawUsage);
  return {
   index:attr,
   visible:new Uint8Array(tileCount).fill(1),
   previousVisible:new Uint8Array(tileCount).fill(1),
   last:new Float64Array(16),
   upload:{start:0,count:0},
   valid:false,
   coordinateSystem:undefined,
   reversedDepth:undefined,
   drawCount:Infinity,
  };
 };
 let scratch=createSlot();
 g.setIndex(scratch.index);
 const view=new THREE.Matrix4(),frustum=new THREE.Frustum();
 const activePlaneNx=new Float64Array(6),activePlaneNy=new Float64Array(6),activePlaneNz=new Float64Array(6),activePlaneC=new Float64Array(6);
 let disposed=false;
 const selectIntoSlot=(slot,camera,occlusionGrid=null)=>{
  if(disposed)return false;
  view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld);
  const e=view.elements;
  let same=slot.valid&&slot.coordinateSystem===camera.coordinateSystem&&slot.reversedDepth===camera.reversedDepth;
  if(same)for(let i=0;i<16;i++)if(!Object.is(e[i],slot.last[i])){same=false;break;}
  if(same&&slot.occlusionGrid===occlusionGrid)return false;
  slot.occlusionGrid=occlusionGrid;
  slot.occludedIndices=0;
  slot.last.set(e);slot.valid=true;slot.coordinateSystem=camera.coordinateSystem;slot.reversedDepth=camera.reversedDepth;
  frustum.setFromProjectionMatrix(view,camera.coordinateSystem,camera.reversedDepth);
  const planes=frustum.planes,visible=slot.visible;
  let activeCount=0,allOut=false;
  for(let k=0;k<6;k++){
   const p=planes[k],nx=p.normal.x,ny=p.normal.y,nz=p.normal.z,c=p.constant;
   const dist=nx*ox+ny*oy+nz*oz+c;
   if(dist<-overallR){allOut=true;break;}
   if(dist<overallR){
    activePlaneNx[activeCount]=nx;activePlaneNy[activeCount]=ny;activePlaneNz[activeCount]=nz;activePlaneC[activeCount]=c;
    activeCount++;
   }
  }
  let changed=false;
  if(allOut){
   for(let i=0;i<tileCount;i++)if(visible[i]!==0){visible[i]=0;changed=true;}
  }else if(activeCount===0){
   for(let i=0;i<tileCount;i++)if(visible[i]!==1){visible[i]=1;changed=true;}
  }else{
   for(let i=0;i<tileCount;i++){
    const j=i*4,cx=tileSpheres[j],cy=tileSpheres[j+1],cz=tileSpheres[j+2],negR=-tileSpheres[j+3];
    let on=1;
    for(let k=0;k<activeCount;k++){
     if(activePlaneNx[k]*cx+activePlaneNy[k]*cy+activePlaneNz[k]*cz+activePlaneC[k]<negR){on=0;break;}
    }
    if(on!==visible[i])changed=true;
    visible[i]=on;
   }
  }
  if(occlusionGrid){
   let excluded=0,indices=0;for(let i=0;i<tileCount;i++)if(visible[i]&&occlusionBoxes){
    if(!mesh.userData.nativeOcclusionProtected?.has(i)&&occlusionGrid.hidden(occlusionBoxes[i])){visible[i]=0;excluded++;indices+=occlusionCounts[i];}
   }
   slot.occludedIndices=indices;
   const metrics=mesh.userData.nativeOcclusionMetrics;
   if(excluded&&metrics){metrics.occludedTiles+=excluded;metrics.occludedDraws++;metrics.occludedIndices+=indices;}
   changed=visible.some((v,i)=>v!==slot.previousVisible[i]);
  }
  if(!changed)return false;
  const target=slot.index.array,previousVisible=slot.previousVisible;
  let count=0,dirtyStart=Infinity,dirtyEnd=0;
  if(runs){
   // An unchanged run prefix already has the same packed source order. Skip
   // whole runs without reading their indices, then coalesce the changed tail.
   let spanStart=-1,spanEnd=0,prefixIntact=true;
   for(let r=0;r<=runs.tiles.length;r++){
    if(r<runs.tiles.length){
     const tile=runs.tiles[r],on=visible[tile];
     if(prefixIntact&&on===previousVisible[tile]){
      if(on)count+=runs.ends[r]-runs.starts[r];
      continue;
     }
     prefixIntact=false;
     if(on){if(spanStart<0)spanStart=runs.starts[r];spanEnd=runs.ends[r];continue;}
    }
    if(spanStart<0)continue;
    let start=spanStart,end=spanEnd;spanStart=-1;
    if(dirtyStart===Infinity){
     while(start<end&&target[count]===source[start]){start++;count++;}
     if(start<end)dirtyStart=count;
    }
    if(start<end){
     // Preserve the unchanged suffix as well. Pending writes from another
     // camera are still merged below, including currently hidden tails.
     let changedEnd=end;
     while(changedEnd>start&&target[count+changedEnd-start-1]===source[changedEnd-1])changedEnd--;
     if(changedEnd>start){target.set(source.subarray(start,changedEnd),count);dirtyEnd=count+changedEnd-start;}
     count+=end-start;
    }
   }
  }else{
   for(let t=0;t<tileOf.length;t++){
    if(!visible[tileOf[t]])continue;
    const at=t*3;
    for(let k=0;k<3;k++){
     const value=source[at+k];
     if(target[count]!==value){dirtyStart=Math.min(dirtyStart,count);dirtyEnd=count+1;target[count]=value;}
     count++;
    }
   }
  }
  previousVisible.set(visible);
  slot.drawCount=count;
  if(dirtyStart<dirtyEnd){
   // A later camera (e.g. a water reflection) may change the selection before
   // an upload. Preserve all pending writes until WebGL consumes the buffer.
   let start=dirtyStart,end=dirtyEnd;
   for(const range of slot.index.updateRanges){start=Math.min(start,range.start);end=Math.max(end,range.start+range.count);}
   slot.upload.start=start;slot.upload.count=end-start;
   slot.index.clearUpdateRanges();slot.index.updateRanges.push(slot.upload);slot.index.needsUpdate=true;
  }
  return true;
 };
 const MAX_CAMERA_SLOTS=4;
 const cameraHits=new WeakMap(),cameraSlots=new Map();
 const select=camera=>{
  if(disposed)return;
  const slot=cameraSlots.get(camera)||(scratch??=createSlot());
  if(g.index!==slot.index)g.index=slot.index;
  selectIntoSlot(slot,camera);
  g.setDrawRange(0,slot.drawCount);
 };
 let fullIndex=null,shadowSlot=null,shadowHits=0,shadowCoordSys,shadowRevDepth;
 const lastShadowView=new Float64Array(16);
 const origDispose=g.dispose;
 g.dispose=function(){
  const extras=scratch?[scratch.index]:[];
  if(fullIndex)extras.push(fullIndex);
  if(shadowSlot)extras.push(shadowSlot.index);
  for(const slot of cameraSlots.values())extras.push(slot.index);
  const tempNames=[];
  for(let i=0;i<extras.length;i++){
   const attr=extras[i];
   if(attr&&attr!==g.index){
    const name='__nativeSubIndex'+i;
    g.attributes[name]=attr;
    tempNames.push(name);
   }
  }
  try{return origDispose.call(this);}
  finally{
   for(const name of tempNames)delete g.attributes[name];
   cameraSlots.clear();scratch=null;shadowSlot=null;fullIndex=null;
   g.dispose=origDispose;
  }
 };
 const beforeRender=mesh.onBeforeRender,beforeShadow=mesh.onBeforeShadow;
 mesh.onBeforeRender=function(r,s,c,geometry,material,group){
  if(!r){
   select(c);
  }else{
   let activeSlot=cameraSlots.get(c);
   if(!activeSlot){
    activeSlot=(scratch??=createSlot());
    if(cameraSlots.size<MAX_CAMERA_SLOTS){
     const hits=(cameraHits.get(c)||0)+1;
     cameraHits.set(c,hits);
     if(hits>=2){
      // Keep the existing index, CPU contents and any pending WebGL upload.
      // Only another uncached view needs a new scratch buffer.
      cameraSlots.set(c,activeSlot);
      scratch=null;
     }
    }
   }
   selectIntoSlot(activeSlot,c,mesh.userData.nativeOcclusionQuery?.(r,s,c)||null);
   if(activeSlot.occludedIndices&&mesh.userData.nativeOcclusionMetrics)mesh.userData.nativeOcclusionMetrics.activeOccludedIndices+=activeSlot.occludedIndices;
   if(g.index!==activeSlot.index)g.index=activeSlot.index;
   g.setDrawRange(0,activeSlot.drawCount);
  }
  return beforeRender.call(this,r,s,c,geometry,material,group);
 };
 mesh.onBeforeShadow=function(r,o,c,shadowCamera,geometry,material,group){
  if(!r){
   select(shadowCamera);
  }else{
   if(!fullIndex)fullIndex=new THREE.BufferAttribute(source,1);
   if(shadowSlot){
    selectIntoSlot(shadowSlot,shadowCamera);
    if(g.index!==shadowSlot.index)g.index=shadowSlot.index;
    g.setDrawRange(0,shadowSlot.drawCount);
   }else{
    view.multiplyMatrices(shadowCamera.projectionMatrix,shadowCamera.matrixWorldInverse).multiply(mesh.matrixWorld);
    const e=view.elements;
    let same=shadowHits>=1&&shadowCoordSys===shadowCamera.coordinateSystem&&shadowRevDepth===shadowCamera.reversedDepth;
    if(same)for(let i=0;i<16;i++)if(!Object.is(e[i],lastShadowView[i])){same=false;break;}
    if(same){
     shadowSlot=createSlot();
     selectIntoSlot(shadowSlot,shadowCamera);
     if(g.index!==shadowSlot.index)g.index=shadowSlot.index;
     g.setDrawRange(0,shadowSlot.drawCount);
    }else{
     lastShadowView.set(e);shadowHits=1;shadowCoordSys=shadowCamera.coordinateSystem;shadowRevDepth=shadowCamera.reversedDepth;
     if(g.index!==fullIndex)g.index=fullIndex;
     g.setDrawRange(0,Infinity);
    }
   }
  }
  return beforeShadow.call(this,r,o,c,shadowCamera,geometry,material,group);
 };
 return {tiles:tileCount,select,dispose(){disposed=true;mesh.onBeforeRender=beforeRender;mesh.onBeforeShadow=beforeShadow;}};
}

// Display geometry keeps exporter positions/indices/UVs. Background is culled per
// source object. Only GPU texture representations have an explicit quality cap.
// WebGL2 reserves the largest index of each type for primitive restart. Match
// Three's arrayNeedsUint32 boundary, using actual indices rather than metadata
// vertex counts. Geometry order and every numeric index remain unchanged.
// For split objects a duplicate can only be removed if its earlier copy
// survived in this very part. Check only the sparse proposed removals.
function hasOpaqueTwin(vb,ib,mask,t){
 for(let other=0;other<t;other++){
  if(mask[other])continue;
  shift:for(let shift=0;shift<3;shift++){
   for(let k=0;k<3;k++){
    const a=8*ib[t*3+k],b=8*ib[other*3+(k+shift)%3];
    for(let j=0;j<8;j++)if(vb[a+j]!==vb[b+j])continue shift;
   }
   return true;
  }
 }
 return false;
}

// The display compactor keeps triangle order. Apply the sparse offline edits
// after compaction and before tile culling can reorder indices. A face sharing
// vertices with an unmodified neighbour gets private corners only at the seam.
function* applyNativeFaceLayers(g,items,layers,stats,interiors){
 if(!layers||!items.some(item=>layers.has(item.o)||interiors?.has(item.o)))return;
 const source=g.index.array,inter=g.attributes.position.data,cone=g.attributes.nativeNormalCone;
 const depth=new Uint8Array(source.length/3);
 let base=0,removed=0,ranked=0,hidden=0;
 for(const {o,vb,ib,underMask} of items){
  const edits=layers.get(o);
  if(edits){
   if(edits[1]!==ib.length || (underMask&&underMask.length!==ib.length/3))return;
   let cursor=0,skipped=0;
   for(let k=2;k<edits.length;k++){
    const entry=edits[k],face=entry>>>8,layer=entry&255;
    if(face>=ib.length/3||!layer)return;
    if(underMask){
     // The low part has no depth writes. Its original ordinal must neither
     // target the next opaque face nor justify removing an opaque copy.
     if(underMask[face]||(layer===15&&!hasOpaqueTwin(vb,ib,underMask,face)))continue;
     while(cursor<face)if(underMask[cursor++])skipped++;
    }
    const dst=base+face-skipped;
    if(depth[dst])return;
    depth[dst]=layer;
    if(layer===15)removed++;else ranked++;
   }
  }
  const enclosed=interiors?.get(o);
  if(enclosed&&!underMask){
   for(const face of enclosed){
    if(face>=ib.length/3||depth[base+face])return;
    depth[base+face]=15;
    removed++;hidden++;
   }
  }
  base+=underMask?depth.length:ib.length/3;
 }
 if(base!==depth.length||removed===base||!(removed||ranked))return;
 // Key the split by the actual plane, including at smooth-shaded edges.
 // Side-dependent ranks use three normalized signed components packed
 // alongside the layer, with no new attribute slot or lighting change.
 let count=inter.count;
 const assigned=new Uint32Array(count),extra=new Map();
 const index=new Uint32Array(source.length-3*removed);
 let w=0,directional=false;
 for(let i=0;i<source.length;i+=3){
  if(i&&i%1536===0)yield;
  const layer=depth[i/3];if(layer===15)continue;
  let code=layer+1;
  if(layer>=5){
   directional=true;
   const v=inter.array,a=8*source[i],b=8*source[i+1],c=8*source[i+2];
   const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
   const u=v[c]-v[a],s=v[c+1]-v[a+1],t=v[c+2]-v[a+2];
   const nx=y*t-z*s,ny=z*u-x*t,nz=x*s-y*u,k=127/Math.hypot(nx,ny,nz);
   code=(code|((127+Math.round(nx*k))<<8)|((127+Math.round(ny*k))<<16)|((127+Math.round(nz*k))<<24))>>>0;
  }
  for(let j=i;j<i+3;j++){
   const old=source[j];
   if(!assigned[old])assigned[old]=code;
   if(assigned[old]===code)index[w++]=old;
   else{
    const key=old*4294967296+code;
    if(!extra.has(key))extra.set(key,count+extra.size);
    index[w++]=extra.get(key);
   }
  }
 }
 // Keep cone bytes from the complete mesh. Removing faces before cone
 // generation would change vertex lighting even at surviving vertices.
 let remap=null;
 if(removed&&!items.some(item=>item.underMask)){
  remap=new Uint32Array(count);
  let used=0;
  for(let old=0;old<count;old++)if(assigned[old])remap[old]=used++;
  if(used===count)remap=null;
  else{
   for(let j=0;j<index.length;j++){
    if(j&&j%1536===0)yield;
    index[j]=index[j]<count?remap[index[j]]:index[j]-count+used;
   }
   stats.unreferencedVerticesRemoved=(stats.unreferencedVerticesRemoved||0)+count-used;
   count=used;
  }
 }
 if(extra.size||remap){
  const vb=new Float32Array((count+extra.size)*8);
  const normals=cone&&new Uint8Array(count+extra.size);
  if(remap){
   for(let old=0;old<assigned.length;old++){
    if(old&&old%768===0)yield;
    if(!assigned[old])continue;
    const to=remap[old];
    for(let j=0;j<8;j++)vb[to*8+j]=inter.array[old*8+j];
    if(normals)normals[to]=cone.array[old];
   }
  }else{
   vb.set(inter.array);if(normals)normals.set(cone.array);
  }
  for(const [key,slot] of extra){
   const old=Math.floor(key/4294967296),from=remap?remap[old]:old,to=slot-assigned.length+count;
   vb.copyWithin(to*8,from*8,from*8+8);
   if(normals)normals[to]=normals[from];
  }
  // Keep the old buffer intact for a sibling ink underlay.
  const data=new THREE.InterleavedBuffer(vb,8);data.onUpload(releaseArray);
  for(const [name,size,offset] of [['position',3,0],['normal',3,3],['uv',2,6]])
   g.setAttribute(name,new THREE.InterleavedBufferAttribute(data,size,offset));
  if(normals)g.setAttribute('nativeNormalCone',new THREE.BufferAttribute(normals,1,true).onUpload(releaseArray));
 }
 if(ranked){
  const stride=directional?4:1,levels=new Uint8Array((count+extra.size)*stride);
  const write=(i,code)=>{
   const p=i*stride;
   levels[p]=(code&255)-1;
   if(directional){levels[p+1]=code>>>8;levels[p+2]=code>>>16;levels[p+3]=code>>>24;}
  };
  for(let i=0;i<assigned.length;i++)if(assigned[i])write(remap?remap[i]:i,assigned[i]);
  for(const [key,to] of extra)write(to-assigned.length+count,key>>>0);
  g.setAttribute('nativeFaceLayer',new THREE.BufferAttribute(levels,stride).onUpload(releaseArray));
 }
 g.setIndex(new THREE.BufferAttribute(compactNativeIndices(index),1));
 stats.layeredTriangles=(stats.layeredTriangles||0)+ranked;
 stats.identicalTrianglesRemoved=(stats.identicalTrianglesRemoved||0)+removed-hidden;
 stats.interiorTrianglesRemoved=(stats.interiorTrianglesRemoved||0)+hidden;
 stats.splitVertices=(stats.splitVertices||0)+extra.size;
}

export function compactNativeIndices(indices){
 for(let i=indices.length-1;i>=0;i--)if(indices[i]>=65535)return indices;
 return new Uint16Array(indices);
}

const SHADOW_THEMES=[
 {name:'day',sunAz:222,sunEl:39},
 {name:'sunset',sunAz:206,sunEl:15},
 {name:'golden',sunAz:194,sunEl:28},
];
const SHADOW_WATER_Y=-1.6;
const SHADOW_PAD=1;

function buildThemeShadowFrustums(bounds){
 if(!bounds||!Number.isFinite(bounds.minX)||!Number.isFinite(bounds.maxX)||!Number.isFinite(bounds.minZ)||!Number.isFinite(bounds.maxZ))return null;
 const deg=Math.PI/180,m=6,cx=(bounds.minX+bounds.maxX)/2,cz=(bounds.minZ+bounds.maxZ)/2;
 const target=new THREE.Vector3(cx,0,cz),up=new THREE.Vector3(0,1,0),dir=new THREE.Vector3(),pos=new THREE.Vector3(),look=new THREE.Matrix4(),p=new THREE.Vector3();
 return SHADOW_THEMES.map(({sunAz,sunEl})=>{
  const el=sunEl*deg,az=sunAz*deg;
  dir.set(Math.cos(el)*Math.cos(az),Math.sin(el),Math.cos(el)*Math.sin(az)).normalize();
  pos.copy(target).addScaledVector(dir,160);
  look.lookAt(pos,target,up);
  const inv=new THREE.Matrix4().makeTranslation(pos.x,pos.y,pos.z).multiply(look).invert();
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const x of [bounds.minX-m,bounds.maxX+m])for(const y of [SHADOW_WATER_Y-0.3,14])for(const z of [bounds.minZ-m,bounds.maxZ+m]){
   p.set(x,y,z).applyMatrix4(inv);
   if(p.x<minX)minX=p.x;if(p.x>maxX)maxX=p.x;
   if(p.y<minY)minY=p.y;if(p.y>maxY)maxY=p.y;
   if(p.z<minZ)minZ=p.z;if(p.z>maxZ)maxZ=p.z;
  }
  const near=Math.max(0.5,-maxZ-30),far=-minZ+2;
  return {inv,minX:minX-SHADOW_PAD,maxX:maxX+SHADOW_PAD,minY:minY-SHADOW_PAD,maxY:maxY+SHADOW_PAD,minZ:-far-SHADOW_PAD,maxZ:-near+SHADOW_PAD};
 });
}

function isOutsideAllShadowFrustums(frustums,box,sphere){
 if(!frustums)return false;
 const c=new THREE.Vector3();
 for(const f of frustums){
  const e=f.inv.elements;
  if(box){
   box.getCenter(c);
   const hx=(box.max.x-box.min.x)*0.5,hy=(box.max.y-box.min.y)*0.5,hz=(box.max.z-box.min.z)*0.5;
   const lx=e[0]*c.x+e[4]*c.y+e[8]*c.z+e[12],ly=e[1]*c.x+e[5]*c.y+e[9]*c.z+e[13],lz=e[2]*c.x+e[6]*c.y+e[10]*c.z+e[14];
   const ex=Math.abs(e[0])*hx+Math.abs(e[4])*hy+Math.abs(e[8])*hz;
   const ey=Math.abs(e[1])*hx+Math.abs(e[5])*hy+Math.abs(e[9])*hz;
   const ez=Math.abs(e[2])*hx+Math.abs(e[6])*hy+Math.abs(e[10])*hz;
   if(lx+ex<f.minX||lx-ex>f.maxX||ly+ey<f.minY||ly-ey>f.maxY||lz+ez<f.minZ||lz-ez>f.maxZ)continue;
   return false;
  }
  if(sphere&&Number.isFinite(sphere.radius)){
   c.copy(sphere.center).applyMatrix4(f.inv);
   const r=sphere.radius;
   if(c.x+r<f.minX||c.x-r>f.maxX||c.y+r<f.minY||c.y-r>f.maxY||c.z+r<f.minZ||c.z-r>f.maxZ)continue;
   return false;
  }
  return false;
 }
 return true;
}

export function nativeMaterialProgramSignature(src,{glass=false,alpha=false,underlay=false}={}){
 const hasAlbedo=src?.albedo?1:0,hasOpacity=src?.maps?.opacity?1:0;
 const opacityCh=hasOpacity&&(src?.channels?.opacity||'g')==='r'?'r':'g';
 const primary=`${glass?1:0}-${underlay?1:0}-${alpha?1:0}-${hasAlbedo}-${hasOpacity}-${opacityCh}`;
 const hasNormal=src?.maps?.normal?1:0,hasRough=src?.maps?.roughness?1:0;
 const roughCh=hasRough&&(src?.channels?.roughness||'g')==='r'?'r':'g';
 const hasEmissive=src?.maps?.emissive?1:0;
 const secondary=`${hasNormal}-${hasRough}-${roughCh}-${hasEmissive}`;
 return `${primary}|${secondary}`;
}

// Exact same-winding duplicate triangle deduplication (Eeltail-only experiment).
// Preserves original vertex attributes, nativeNormalCone values, winding order
// (cyclic rotations only, never sorting vertex IDs so opposite-facing pairs
// remain intact), and original triangle submission order.
function* nativeDeduplicateExactTrianglesSteps(vb,ib,cones){
 const triCount=Math.floor(ib.length/3);
 if(triCount<2)return null;
 const i32=new Int32Array(vb.buffer,vb.byteOffset,vb.length);
 const vCount=Math.floor(vb.length/8);
 const vidOf=new Int32Array(vCount).fill(-1);
 const vidMap=new Map();
 const coneArr=cones?.array||null;
 let nextVid=0;
 const getVid=vi=>{
  const cached=vidOf[vi];
  if(cached>=0)return cached;
  const o=vi*8;
  const n0=i32[o]===-2147483648?0:i32[o],n1=i32[o+1]===-2147483648?0:i32[o+1],n2=i32[o+2]===-2147483648?0:i32[o+2];
  const n3=i32[o+3]===-2147483648?0:i32[o+3],n4=i32[o+4]===-2147483648?0:i32[o+4],n5=i32[o+5]===-2147483648?0:i32[o+5];
  const n6=i32[o+6]===-2147483648?0:i32[o+6],n7=i32[o+7]===-2147483648?0:i32[o+7];
  const key=`${n0},${n1},${n2},${n3},${n4},${n5},${n6},${n7},${coneArr?coneArr[vi]:255}`;
  let id=vidMap.get(key);
  if(id===undefined){id=nextVid++;vidMap.set(key,id);}
  vidOf[vi]=id;
  return id;
 };
 const cmp=(a0,a1,a2,b0,b1,b2)=>a0!==b0?a0-b0:(a1!==b1?a1-b1:a2-b2);
 const seen=new Set();
 const out=new ib.constructor(ib.length);
 let outLen=0;
 for(let t=0;t<triCount;t++){
  if(t&&t%1024===0)yield;
  const k=t*3,a=ib[k],b=ib[k+1],c=ib[k+2];
  const ka=getVid(a),kb=getVid(b),kc=getVid(c);
  let r0=ka,r1=kb,r2=kc;
  if(cmp(kb,kc,ka,r0,r1,r2)<0){r0=kb;r1=kc;r2=ka;}
  if(cmp(kc,ka,kb,r0,r1,r2)<0){r0=kc;r1=ka;r2=kb;}
  const tk=`${r0},${r1},${r2}`;
  if(seen.has(tk))continue;
  seen.add(tk);
  out[outLen++]=a;out[outLen++]=b;out[outLen++]=c;
 }
 if(outLen===ib.length)return null;
 return {indices:out.subarray(0,outLen).slice(),removed:(ib.length-outLen)/3};
}

/** Split one object's index list by its per-triangle under-ink mask. */
function splitUnderlayIndices(ib,mask){
 let under=0;for(let t=0;t<mask.length;t++)under+=mask[t]?1:0;
 if(!under)return [{ib,underlay:false}];
 const main=new Uint32Array(ib.length-under*3),low=new Uint32Array(under*3);let a=0,b=0;
 for(let t=0;t<mask.length;t++){const k=t*3;if(mask[t]){low[b++]=ib[k];low[b++]=ib[k+1];low[b++]=ib[k+2];}else{main[a++]=ib[k];main[a++]=ib[k+1];main[a++]=ib[k+2];}}
 return main.length?[{ib:main,underlay:false},{ib:low,underlay:true}]:[{ib:low,underlay:true}];
}
const NATIVE_GHOST_PROXY_RE=/(?:CameraWall|BakeDummy|FloorTestField|CarShadow|__Shadow(?:Mtl\d*)?$|__DVWaterVa$|mAurora)/i;
const NATIVE_GHOST_OVERLAY_RE=/(?:__Haze$|__TownNight$)/i;
const NATIVE_GHOST_EXPLODED_RE=/^(?:Obj_District00_Mono[AB]_|Fld_Jyoheki03_(?:BarberPole|Fan|Picture)_Anim|FldObj_JyohekiPlayGroundSeesaw_|FldObj_Kaisou04Ships_containers1_1__Ships$|FldObj_Upland03_Car_Car_(?:Buss|E)__CarsSet$|Obj_Scrap01Guillotine_Hand__Guillotine01$|DObj_Cross00_(?:Car_CarSetCompact__DVCarSet$|DeliveryRobot(?:AndCar)?_(?:Body_low_1|Bowl_low1_1|CarSetCompact)__))/;
export function isNativeGhostVisual(o,mat){
 if(!o||!o.active||o.collidable)return false;
 const name=o.name||'',mname=o.material||'';
 const hasAlbedo=!!(mat&&mat.albedo);
 const hasOpacity=!!(mat&&(mat.hasAlpha||mat.maps?.opacity));
 if(!hasAlbedo&&!hasOpacity&&(NATIVE_GHOST_PROXY_RE.test(name)||NATIVE_GHOST_PROXY_RE.test(mname)))return true;
 if(!hasAlbedo&&NATIVE_GHOST_OVERLAY_RE.test(name))return true;
 if(!hasOpacity&&/__WaveBack$/i.test(name))return true;
 if(/Canola/i.test(name)||/Canola/i.test(mname)){
  if(!hasAlbedo&&!hasOpacity)return true;
  if(!hasOpacity&&(o.ic||0)<=6&&Array.isArray(o.bounds)&&o.bounds.length===2){
   const mn=o.bounds[0],mx=o.bounds[1];
   if(Math.max(mx[0]-mn[0],mx[1]-mn[1],mx[2]-mn[2])>20)return true;
  }
 }
 if(NATIVE_GHOST_EXPLODED_RE.test(name))return true;
 return false;
}
export function nativeDisplay(data,textures,quality,options={}){return consumeNativeWork(nativeDisplaySteps(data,textures,quality,options));}
nativeDisplay.optimizationAdmitted=nativeRenderOptimizationAdmitted;
nativeDisplay.create=(data,textures,quality,options)=>consumeNativeWorkAsync(nativeDisplaySteps(data,textures,quality,options),options);
function* nativeDisplaySteps(data,textures,quality,{optimization=false,compactVertices=false,prebuilt=false,captureInkDisplayPositions=false}={}){
 let liveTextures=textures;
 const {manifest:m,vertices,indices}=data,group=new THREE.Group(),geometries=[],materials=[],cullers=[],bgShadowMeshes=[],cache=new Map();group.name='native-source-display';
 const shadowFrustums=buildThemeShadowFrustums(m.bounds);
 const aliasOpaque=optimization||quality!=='high';
 const baseMinCullTris=quality==='low'?2048:512;
 const occlusion=nativePerfExperiment('occlusion'),cacheOrder=nativePerfExperiment('cache');
 const bakedDedup=m.geometry?.bakedDedup===true,dedupOpaque=!!m.id&&!bakedDedup&&!nativePerfDisabled('native-dedup')&&!nativePerfDisabled('eeltail-dedup'),dedupAlpha=!!m.id&&!bakedDedup&&!nativePerfDisabled('native-dedup-alpha')&&!nativePerfDisabled('eeltail-dedup-alpha');
 const metrics=group.userData.nativePerfMetrics={occlusion,cacheOrder,dedupOpaque,dedupAlpha,dedupRemovedTriangles:0,dedupOpaqueRemoved:0,dedupAlphaRemoved:0,dedupMeshesTouched:0,occluders:0,occludedDraws:0,occludedIndices:0,reorderedMeshes:0,cacheMissesBefore:0,cacheMissesAfter:0};
 const ghostObjects=new Set();
 for(const o of m.objects)if(o.active&&isNativeGhostVisual(o,m.materials[o.material]))ghostObjects.add(o.name);
 const zfPlan=nativePerfDisabled('native-zfighting')?{active:false,hiddenObjects:new Set(),biasByObject:new Map(),overrideByObject:new Map(),stats:{hiddenObjects:0,dedupPairsChecked:0,dedupTrianglesRemoved:0,backToBackTrianglesSeparated:0,biasedObjects:0}}:yield* prepareNativeZFightingPlanSteps(m,vertices,indices,null,{skipBackToBack:ghostObjects,skipOccluders:ghostObjects});
 group.userData.nativeZFightingMetrics=zfPlan.stats;
 let inkDisplayPositions=captureInkDisplayPositions?yield* nativeInkDisplayPositionsSteps(data,zfPlan):null;
 const inkTopology=captureInkDisplayPositions?nativeInkTopologyForDisplay(data,zfPlan,ghostObjects):null;
 const optimizeIndex=function*(g,allowed){
  if(!cacheOrder||!allowed)return;
  metrics.cacheExaminedMeshes=(metrics.cacheExaminedMeshes||0)+1;
  const a=g.attributes,p=a.position,n=a.normal,u=a.uv,c=a.nativeNormalCone;
  if(Object.keys(a).some(k=>!['position','normal','uv','nativeNormalCone'].includes(k))||
     !p?.isInterleavedBufferAttribute||n?.data!==p.data||u?.data!==p.data||
     p.data.stride!==8||p.offset!==0||n.offset!==3||u.offset!==6||
     p.itemSize!==3||n.itemSize!==3||u.itemSize!==2||p.normalized||n.normalized||u.normalized||
     (c&&(c.itemSize!==1||!c.normalized)))return;
  const result=yield* nativeCacheShareVertexSteps(g.index.array,p.data.array,c?.array??null);
  if(result){g.setIndex(new THREE.BufferAttribute(result.index,1));metrics.sharedVertexMeshes=(metrics.sharedVertexMeshes||0)+1;metrics.sharedVertexIndices=(metrics.sharedVertexIndices||0)+result.changed;metrics.cacheMissesBefore+=result.before16;metrics.cacheMissesAfter+=result.after16;}
 };
 let completed=false;
 try{
 const materialSpecs=new Map(),canonical=new Map(),opaqueKeys=new Map(),excludedMaterials=new Set();
 if(aliasOpaque)for(const o of m.objects){
  if(!o.active||ghostObjects.has(o.name)||zfPlan.hiddenObjects.has(o.name))continue;
  const src=m.materials[o.material]||{};
  if(o.glass||/_Water$/.test(o.material)||src.hasAlpha||src.maps?.opacity||o.inkUnderlayMask||o.dynamic||o.movable||o.animated)excludedMaterials.add(o.material);
 }
 const optimizationMetrics={compactedMeshes:0,verticesRemoved:0,bytesSaved:0,materialAliases:0};
 function* compact(g,allowed=true){
  // Exact compaction is independent of the optional batching/material
  // changes. Keep split underlay attributes shared by their original parts.
  if(!allowed)return;
  const result=yield* compactNativeDisplayGeometrySteps(g);
  if(result){optimizationMetrics.compactedMeshes++;optimizationMetrics.verticesRemoved+=result.verticesBefore-result.verticesAfter;optimizationMetrics.bytesSaved+=result.before-result.after;}
 }
 const zfBiasSuffix=o=>{
  const b=zfPlan.biasByObject.get(o.name);
  return b&&(b.polygonOffsetFactor||b.polygonOffsetUnits)?`\u0000zf-bias:${b.polygonOffsetFactor}:${b.polygonOffsetUnits}`:'';
 };
 for(const o of m.objects){
  if(!o.active||ghostObjects.has(o.name)||zfPlan.hiddenObjects.has(o.name))continue;
  const src=m.materials[o.material]||{},glass=o.glass||/_Water$/.test(o.material),alpha=src.hasAlpha||!!src.maps?.opacity;
  const zfBias=zfPlan.biasByObject.get(o.name)||null,biasSuffix=zfBiasSuffix(o);
  const addKey=underlay=>{
   const key=(underlay?o.material+'\u0000ink-underlay':o.material)+biasSuffix;
   if(aliasOpaque&&!glass&&!alpha&&!underlay&&!excludedMaterials.has(o.material)){
    const fp=nativeOpaqueMaterialFingerprint(src)+biasSuffix;
    if(!opaqueKeys.has(fp))opaqueKeys.set(fp,key);
    if(opaqueKeys.get(fp)!==key){if(!canonical.has(key)){canonical.set(key,opaqueKeys.get(fp));optimizationMetrics.materialAliases++;}return;}
   }
   if(!materialSpecs.has(key))materialSpecs.set(key,{key,source:o.material,src,glass,alpha,underlay,zfBias:biasSuffix?zfBias:null,sig:nativeMaterialProgramSignature(src,{glass,alpha,underlay})});
  };
  if(o.inkUnderlayMask){
   let hasMain=false,hasUnder=false;
   for(let t=0;t<o.inkUnderlayMask.length;t++){if(o.inkUnderlayMask[t])hasUnder=true;else hasMain=true;if(hasMain&&hasUnder)break;}
   if(hasMain)addKey(false);if(hasUnder)addKey(true);
  }else addKey(false);
 }
 const sortedMaterialSpecs=[...materialSpecs.values()].sort((a,b)=>a.sig<b.sig?-1:a.sig>b.sig?1:a.key<b.key?-1:a.key>b.key?1:0);
 for(const {key,source,src,glass,alpha,underlay,zfBias} of sortedMaterialSpecs){
  const mat=new THREE.MeshStandardMaterial({color:src.albedo?0xffffff:(src.tint||'#c3c3b8'),map:textures.get(src.albedo)||null,
   side:THREE.DoubleSide,roughness:glass?.24:.78,metalness:glass?.1:0,transparent:glass,opacity:glass?.48:1,depthWrite:!glass,alphaTest:alpha?.3:0});
  mat.alphaMap=textures.get(src.maps?.opacity)||null;
  if(quality==='high'){mat.normalMap=textures.get(src.maps?.normal)||null;mat.normalScale.set(.28,.28);mat.roughnessMap=textures.get(src.maps?.roughness)||null;mat.emissiveMap=textures.get(src.maps?.emissive)||null;if(mat.emissiveMap){mat.emissive.set(0xffffff);mat.emissiveIntensity=.13;}}
  // Carry inferred channels through profile updates: they affect the shader program.
  const channels={opacity:src.channels?.opacity||'g',rough:src.channels?.roughness||'g'};
  // Matte source surfaces can interpolate the broad sky lobe too. Ink and
  // glass retain their view-dependent reflections at full pixel frequency.
  const lowModeState={active:!glass&&quality==='low'};
  const setLowMode=next=>{const v=!glass&&next==='low';if(v===lowModeState.active)return false;lowModeState.active=v;return true;};
  const useLowLambert=()=>lowModeState.active&&!mat.normalMap&&!mat.roughnessMap&&mat.metalness===0;
  const roughSpecular=()=>mat.roughness>=.7&&!mat.roughnessMap&&mat.metalness===0;
  // ?nativePerfDisable=vertex-light restores the per-pixel light for comparison.
  const vertexLight=()=>!glass&&roughSpecular()&&!mat.normalMap&&!nativePerfDisabled('vertex-light');
  const syncChannelProgram=()=>{
    mat.onBeforeCompile=shader=>{
     const low=useLowLambert();
     const ambient=specializeNativeSourceAmbient(shader,low?false:roughSpecular(),true);
     if(low)specializeNativeSourceLowLambert(shader);
     else if(ambient&&vertexLight())specializeNativeVertexLight(shader);
     // Offset only clip Z. Cap the near-camera shift, taper the offset with
     // distance and keep two 24-bit depth increments for distant ties. XY,
     // shadows, lighting, ink and collision still use the original vertices.
     if(shader.vertexShader)shader.vertexShader='attribute vec4 nativeFaceLayer;\n'+shader.vertexShader.replace(
      '#include <project_vertex>',`#include <project_vertex>
float nativeDepthStep = nativeFaceLayer.x;
if(nativeDepthStep >= 5.0) {
  vec3 planeNormal = normalMatrix * (nativeFaceLayer.yzw - vec3(127.0));
  bool front = dot(planeNormal, isOrthographic ? vec3(0.0,0.0,-1.0) : mvPosition.xyz) < 0.0;
  int code = int(nativeDepthStep);
  // Same short codes as faceDepths in scripts/lib/inkwave-face-layers.mjs.
  const ivec2 ranks[10] = ivec2[10](ivec2(0,2),ivec2(2,0),ivec2(1,2),ivec2(2,1),
    ivec2(0,3),ivec2(3,0),ivec2(1,3),ivec2(3,1),ivec2(0,1),ivec2(1,0));
  ivec2 pair = code<15 ? ranks[code-5] : ivec2((code-16)/15,(code-16)%15);
  nativeDepthStep = float(front ? pair.x : pair.y);
}
gl_Position.z += nativeDepthStep * (min(0.00018, 0.002 / max(1.0, gl_Position.w)) + (8.0 / 16777216.0) * gl_Position.w);`);
     if(mat.alphaMap&&channels.opacity==='r')shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>',THREE.ShaderChunk.alphamap_fragment.replace('.g;','.r;'));
     if(mat.roughnessMap&&channels.rough==='r')shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',THREE.ShaderChunk.roughnessmap_fragment.replace('texelRoughness.g','max(texelRoughness.r, 0.55)'));
    };
    mat.customProgramCacheKey=()=>useLowLambert()
     ?`native-ambient-low-v1-${mat.alphaMap&&channels.opacity==='r'?'r':'g'}`
     :`native-ambient-v5-${roughSpecular()?1:0}-${mat.alphaMap&&channels.opacity==='r'?'r':'g'}-${mat.roughnessMap&&channels.rough==='r'?'r':'g'}${vertexLight()?'-vl':''}`;
  };
  syncChannelProgram();
  mat.defaultAttributeValues={...mat.defaultAttributeValues,nativeNormalCone:[1],nativeFaceLayer:[0,0,0,0]};
  mat.name=source;
  if(underlay){mat.depthWrite=false;mat.name+='#ink-underlay';}
  if(zfBias){mat.polygonOffset=true;mat.polygonOffsetFactor=zfBias.polygonOffsetFactor;mat.polygonOffsetUnits=zfBias.polygonOffsetUnits;}
  cache.set(key,{mat,channels,syncChannelProgram,setLowMode,source});materials.push(mat);
 }

 const materialKey=key=>canonical.get(key)||key;
 const ZF_SHIFT_BOUND_PAD=0.005;
 const zfBoundPad=(name,shifted)=>{if(!shifted)return 0;const b=zfPlan.biasByObject.get(name);return b&&b.normalBias>0?Math.max(ZF_SHIFT_BOUND_PAD,b.normalBias+ZF_SHIFT_BOUND_PAD):ZF_SHIFT_BOUND_PAD;};
 const slots=[],activeBatches=new Map(),tmpBox=new THREE.Box3(),tmpCenter=new THREE.Vector3(),tmpPt=new THREE.Vector3();
 for(const o of m.objects){
  if(!o.active||ghostObjects.has(o.name)||zfPlan.hiddenObjects.has(o.name))continue;const src=m.materials[o.material]||{},glass=o.glass||/_Water$/.test(o.material),alpha=src.hasAlpha||!!src.maps?.opacity;
  const zfOverride=zfPlan.overrideByObject.get(o.name)||null;
  const vb=zfOverride?zfOverride.vb:new Float32Array(vertices.buffer,vertices.byteOffset+o.vo*32,o.vc*8);
  const allIndices=zfOverride?zfOverride.ib:new Uint32Array(indices.buffer,indices.byteOffset+o.io*4,o.ic);
  let underMask=o.inkUnderlayMask;
  // An entirely redundant static background mesh has no surviving corners.
  // Omit it before batching, including cutouts with identical opacity maps.
  const edits=zfPlan.layers?.get(o);
  if(edits&&o.background&&!o.collidable&&!underMask&&!glass&&edits[1]===allIndices.length&&
     edits.length===allIndices.length/3+2&&edits.every((code,k)=>k<2||code===(k-2)*256+15)){
   zfPlan.stats.identicalTrianglesRemoved=(zfPlan.stats.identicalTrianglesRemoved||0)+edits.length-2;
   continue;
  }
  if(underMask&&zfOverride?.dropped){
   const filtered=new Uint8Array(Math.floor(allIndices.length/3));
   let dst=0;
   for(let t=0;t<underMask.length&&dst<filtered.length;t++)if(!zfOverride.dropped[t])filtered[dst++]=underMask[t];
   underMask=filtered;
  }
  const vc=Math.floor(vb.length/8),ic=allIndices.length,biasSuffix=zfBiasSuffix(o),objMatKey=materialKey(o.material+biasSuffix);
  const batchable=!glass&&!alpha&&!underMask&&!o.dynamic&&!o.movable&&!o.animated&&vc<65535;
  if(batchable){
   let objBox=null,objSphere=null;
   const zfShifted=!!(zfOverride&&zfOverride.vb.buffer!==vertices.buffer);
   if(m.sourceMode==='browser-direct'&&Array.isArray(o.bounds)&&o.bounds.length===2){
    const pad=zfBoundPad(o.name,zfShifted);
    objBox=tmpBox.set(new THREE.Vector3(...o.bounds[0]),new THREE.Vector3(...o.bounds[1])).clone();
    objSphere=new THREE.Sphere();objBox.getCenter(objSphere.center);
    if(pad>0)objBox.expandByScalar(pad);
    if(o.boundingSphere&&Number.isFinite(o.boundingSphere.radius)){objSphere.radius=o.boundingSphere.radius+pad;}
    else{let r2=0;for(let i=0;i<vc;i++){tmpPt.set(vb[i*8],vb[i*8+1],vb[i*8+2]);r2=Math.max(r2,objSphere.center.distanceToSquared(tmpPt));}objSphere.radius=Math.sqrt(r2);}
   }else{
    tmpBox.makeEmpty();
    for(let i=0;i<vc;i++)tmpBox.expandByPoint(tmpPt.set(vb[i*8],vb[i*8+1],vb[i*8+2]));
    objBox=tmpBox.clone();objSphere=new THREE.Sphere();objBox.getCenter(objSphere.center);
    let r2=0;for(let i=0;i<vc;i++){tmpPt.set(vb[i*8],vb[i*8+1],vb[i*8+2]);r2=Math.max(r2,objSphere.center.distanceToSquared(tmpPt));}
    objSphere.radius=Math.sqrt(r2);
   }
   const subTexelCaster=Number.isFinite(objSphere.radius)&&objSphere.radius<0.025;
   const castShadow=o.collidable&&!subTexelCaster;
   const bgInFrustum=!!o.background&&!isOutsideAllShadowFrustums(shadowFrustums,objBox,objSphere);
   const receiveShadow=!(o.background&&(quality==='low'||!bgInFrustum));
   const cell=optimization?`${Math.floor(objSphere.center.x/32)},${Math.floor(objSphere.center.y/32)},${Math.floor(objSphere.center.z/32)}`:'';
   const shadowKey=prebuilt?(receiveShadow?1:0):(o.background?(bgInFrustum?2:0):1);
   const batchKey=`${objMatKey}\u0000${castShadow?1:0}\u0000${shadowKey}\u0000${alpha?1:0}${optimization?'\u0000'+cell:''}`;
   let batch=activeBatches.get(batchKey);
   if(!batch||batch.vc+vc>=65535){
    batch={materialKey:objMatKey,castShadow,receiveShadow,alpha,vc:0,ic:0,items:[]};
    activeBatches.set(batchKey,batch);
    slots.push({type:'batch',batch});
   }
   batch.items.push({o,vb,ib:allIndices,vc,ic,objBox,objSphere,bgInFrustum});
   batch.vc+=vc;batch.ic+=ic;
   continue;
  }

  // Display-only triangles hugging a paintable surface form a separate part
  // drawn under the ink overlay (native-ink-underlay.mjs); the rest is unchanged.
  const parts=underMask?splitUnderlayIndices(allIndices,underMask):[{ib:allIndices,underlay:false}];
  const inter=new THREE.InterleavedBuffer(vb,8);
  // Bounds are final below and nothing raycasts the display: once the GPU
  // holds the vertices/indices, drop these CPU views (Three's disposeArray).
  inter.onUpload(releaseArray);
  for(const {ib,underlay} of parts){
  const key=(underlay?o.material+'\u0000ink-underlay':o.material)+biasSuffix;
  const mat=cache.get(materialKey(key)).mat;
  const g=new THREE.BufferGeometry();
  geometries.push(g);
  const cones=yield* nativeNormalConeSteps(vb,ib);if(cones){g.setAttribute('nativeNormalCone',cones);cones.onUpload(releaseArray);}
  let drawIb=ib,preDedupTris=Math.floor(ib.length/3),dedupApplied=false;
  if(!glass&&!underlay&&!o.dynamic&&!o.movable&&!o.animated&&((!alpha&&dedupOpaque)||(alpha&&dedupAlpha))){
   const dedupRes=yield* nativeDeduplicateExactTrianglesSteps(vb,ib,cones);
   if(dedupRes){drawIb=dedupRes.indices;dedupApplied=true;metrics.dedupRemovedTriangles+=dedupRes.removed;metrics.dedupMeshesTouched++;if(alpha)metrics.dedupAlphaRemoved+=dedupRes.removed;else metrics.dedupOpaqueRemoved+=dedupRes.removed;}
  }
  const zfShiftedPart=!!(zfOverride&&zfOverride.vb.buffer!==vertices.buffer);
  g.setAttribute('position',new THREE.InterleavedBufferAttribute(inter,3,0));g.setAttribute('normal',new THREE.InterleavedBufferAttribute(inter,3,3));g.setAttribute('uv',new THREE.InterleavedBufferAttribute(inter,2,6));g.setIndex(new THREE.BufferAttribute(compactNativeIndices(drawIb),1));yield* objectBoundingSphereSteps(g,m.sourceMode==='browser-direct'?o.bounds:null,m.sourceMode==='browser-direct'?o.boundingSphere:null,zfBoundPad(o.name,zfShiftedPart));
  const mesh=new THREE.Mesh(g,mat);
  // Exporter positions are already baked; these per-object local transforms
  // stay identity. Skip hundreds of unchanged matrix compositions per frame,
  // while retaining matrixWorld updates for transforms of the parent group.
  mesh.matrixAutoUpdate=false;
  mesh.name=o.name;
  // Keep silhouette and contact shadows: a blanket 0.75m exclusion
  // erased visible railings, poles and gameplay landmarks.
  // Limit omission to genuinely tiny (< 2.5cm radius) native objects.
  const sphere=g.boundingSphere;
  const subTexelCaster=!!sphere&&Number.isFinite(sphere.radius)&&sphere.radius<0.025;
  mesh.castShadow=o.collidable&&!glass&&!alpha&&!subTexelCaster;
  // After the opaque stage it hugs, before the transparent ink overlay.
  if(underlay)mesh.renderOrder=1;
  const bgInFrustum=!glass&&!!o.background&&!isOutsideAllShadowFrustums(shadowFrustums,g.boundingBox,sphere);
  mesh.receiveShadow=glass?false:(o.background?(quality!=='low'&&bgInFrustum):true);
  if(!prebuilt&&bgInFrustum)bgShadowMeshes.push(mesh);
  if(optimization||compactVertices)yield* compact(g,!underMask);
  else yield* optimizeIndex(g,!glass&&!alpha&&!underMask&&!o.dynamic&&!o.movable&&!o.animated);
  if(!underlay&&!glass&&(edits||zfPlan.interiors?.has(o)))
   yield* applyNativeFaceLayers(g,[{o,vb,ib:allIndices,underMask}],zfPlan.layers,zfPlan.stats,zfPlan.interiors);
  const minCullTris=(dedupApplied&&preDedupTris>=baseMinCullTris)?Math.min(baseMinCullTris,Math.floor(drawIb.length/3)):baseMinCullTris;
  const culler=!glass&&(!alpha||(!underMask&&!o.dynamic&&!o.movable&&!o.animated))?yield* nativeDisplayCullingSteps(mesh,16,minCullTris,occlusion&&!alpha):null;
  mesh.userData.nativeTileCuller=!!culler;
  if(culler)cullers.push(culler);else g.index.onUpload(releaseArray);
  if(glass||alpha){
    // GTAO normal/depth override would turn transparent materials opaque.
    // Always restore the exact source draw range for colour rendering.
    const drawStart=g.drawRange.start,drawCount=g.drawRange.count;
    const select=mesh.onBeforeRender;
    mesh.onBeforeRender=function(_renderer,scene,...args){
      if(culler){select.call(this,_renderer,scene,...args);if(scene?.overrideMaterial)g.setDrawRange(0,0);}
      else if(scene?.overrideMaterial)g.setDrawRange(0,0);
      else if(g.drawRange.start!==drawStart||g.drawRange.count!==drawCount)g.setDrawRange(drawStart,drawCount);
    };
  }
  mesh.userData.nativeObject=o;if(underlay)mesh.userData.nativeInkUnderlay=true;slots.push({type:'mesh',mesh});yield;
  }
 }

 for(const slot of slots){
  if(slot.type==='mesh'){group.add(slot.mesh);continue;}
  const {batch}=slot;
  const mat=cache.get(batch.materialKey).mat;
  if(batch.items.length===1){
   const {o,vb,ib}=batch.items[0];
   const inter=new THREE.InterleavedBuffer(vb,8);
   inter.onUpload(releaseArray);
   const g=new THREE.BufferGeometry();
   geometries.push(g);
   const cones=yield* nativeNormalConeSteps(vb,ib);if(cones){g.setAttribute('nativeNormalCone',cones);cones.onUpload(releaseArray);}
   let drawIb=ib,preDedupTris=Math.floor(ib.length/3),dedupApplied=false;
   if((!batch.alpha&&dedupOpaque)||(batch.alpha&&dedupAlpha)){
    const dedupRes=yield* nativeDeduplicateExactTrianglesSteps(vb,ib,cones);
    if(dedupRes){drawIb=dedupRes.indices;dedupApplied=true;metrics.dedupRemovedTriangles+=dedupRes.removed;if(batch.alpha)metrics.dedupAlphaRemoved+=dedupRes.removed;else metrics.dedupOpaqueRemoved+=dedupRes.removed;metrics.dedupMeshesTouched++;}
   }
   g.setAttribute('position',new THREE.InterleavedBufferAttribute(inter,3,0));
   g.setAttribute('normal',new THREE.InterleavedBufferAttribute(inter,3,3));
   g.setAttribute('uv',new THREE.InterleavedBufferAttribute(inter,2,6));
   g.setIndex(new THREE.BufferAttribute(compactNativeIndices(drawIb),1));
   const zfShiftedItem=vb.buffer!==vertices.buffer;
   yield* objectBoundingSphereSteps(g,m.sourceMode==='browser-direct'?o.bounds:null,m.sourceMode==='browser-direct'?o.boundingSphere:null,zfBoundPad(o.name,zfShiftedItem));
   const mesh=new THREE.Mesh(g,mat);
   mesh.matrixAutoUpdate=false;
   mesh.name=o.name;
   mesh.castShadow=batch.castShadow;
   mesh.receiveShadow=batch.receiveShadow;
   if(!prebuilt&&batch.items[0].bgInFrustum)bgShadowMeshes.push(mesh);
   if(optimization||compactVertices)yield* compact(g);else yield* optimizeIndex(g,true);
   yield* applyNativeFaceLayers(g,batch.items,zfPlan.layers,zfPlan.stats,zfPlan.interiors);
   const minCullTris=(dedupApplied&&preDedupTris>=baseMinCullTris)?Math.min(baseMinCullTris,Math.floor(drawIb.length/3)):baseMinCullTris;
   const culler=yield* nativeDisplayCullingSteps(mesh,16,minCullTris,occlusion);
   mesh.userData.nativeTileCuller=!!culler;
   if(culler)cullers.push(culler);else g.index.onUpload(releaseArray);
   mesh.userData.nativeObject=o;
   group.add(mesh);
   yield;
  }else{
   const mergedVb=new Float32Array(batch.vc*8),mergedIb=new Uint16Array(batch.ic);
   let vOff=0,iOff=0;
   for(const {o,vb,ib} of batch.items){
    mergedVb.set(vb,vOff*8);
    for(let k=0;k<ib.length;k++)mergedIb[iOff+k]=ib[k]+vOff;
    vOff+=Math.floor(vb.length/8);iOff+=ib.length;
   }
   const inter=new THREE.InterleavedBuffer(mergedVb,8);
   inter.onUpload(releaseArray);
   const g=new THREE.BufferGeometry();
   geometries.push(g);
   const cones=yield* nativeNormalConeSteps(mergedVb,mergedIb);if(cones){g.setAttribute('nativeNormalCone',cones);cones.onUpload(releaseArray);}
   let drawIb=mergedIb,preDedupTris=Math.floor(mergedIb.length/3),dedupApplied=false;
   if((!batch.alpha&&dedupOpaque)||(batch.alpha&&dedupAlpha)){
    const dedupRes=yield* nativeDeduplicateExactTrianglesSteps(mergedVb,mergedIb,cones);
    if(dedupRes){drawIb=dedupRes.indices;dedupApplied=true;metrics.dedupRemovedTriangles+=dedupRes.removed;if(batch.alpha)metrics.dedupAlphaRemoved+=dedupRes.removed;else metrics.dedupOpaqueRemoved+=dedupRes.removed;metrics.dedupMeshesTouched++;}
   }
   g.setAttribute('position',new THREE.InterleavedBufferAttribute(inter,3,0));
   g.setAttribute('normal',new THREE.InterleavedBufferAttribute(inter,3,3));
   g.setAttribute('uv',new THREE.InterleavedBufferAttribute(inter,2,6));
   g.setIndex(new THREE.BufferAttribute(drawIb,1));
   yield* nativeGeometrySphereSteps(g);
   const mesh=new THREE.Mesh(g,mat);
   mesh.matrixAutoUpdate=false;
   mesh.name=batch.items[0].o.name;
   mesh.castShadow=batch.castShadow;
   mesh.receiveShadow=batch.receiveShadow;
   if(!prebuilt&&batch.items[0].bgInFrustum)bgShadowMeshes.push(mesh);
   if(optimization||compactVertices)yield* compact(g);else yield* optimizeIndex(g,true);
   yield* applyNativeFaceLayers(g,batch.items,zfPlan.layers,zfPlan.stats,zfPlan.interiors);
   const minCullTris=(dedupApplied&&preDedupTris>=baseMinCullTris)?Math.min(baseMinCullTris,Math.floor(drawIb.length/3)):baseMinCullTris;
   const culler=yield* nativeDisplayCullingSteps(mesh,16,minCullTris,occlusion);
   mesh.userData.nativeTileCuller=!!culler;
   if(culler)cullers.push(culler);else g.index.onUpload(releaseArray);
   mesh.userData.nativeObject=batch.items[0].o;
   mesh.userData.nativeBatchedObjects=batch.items.map(item=>item.o);
   group.add(mesh);
   yield;
  }
 }
 if(!nativePerfDisabled('draw-order'))orderNativeDraws(group);
 if(occlusion)yield* installNativeOcclusion(group,metrics);
 completed=true;
 // The rewritten vertices are in the meshes now. The display's own closures would
 // otherwise hold this second copy (11 MB on inkblot) for the whole match.
 zfPlan.overrideByObject.clear();
 if(compactVertices)metrics.compactedVertexBytes=optimizationMetrics.bytesSaved;
 return {group,inkTopology,takeInkDisplayPositions(){const positions=inkDisplayPositions;inkDisplayPositions=null;return positions;},optimizationMetrics:optimization?optimizationMetrics:null,currentTextures(){return liveTextures;},updateTextures(next,quality){
  const bgReceive=quality!=='low';
  for(const mesh of bgShadowMeshes)mesh.receiveShadow=bgReceive;
  for(const [name,{mat,channels,syncChannelProgram,setLowMode,source}] of cache){const src=m.materials[source??name]||{},map=next.get(src.albedo)||null,alpha=next.get(src.maps?.opacity)||null,
   normal=quality==='high'?(next.get(src.maps?.normal)||null):null,rough=quality==='high'?(next.get(src.maps?.roughness)||null):null,emissive=quality==='high'?(next.get(src.maps?.emissive)||null):null;
   const changed=mat.map!==map||mat.alphaMap!==alpha||mat.normalMap!==normal||mat.roughnessMap!==rough||mat.emissiveMap!==emissive;
   const nextOpacity=src.channels?.opacity||'g',nextRough=src.channels?.roughness||'g';
   const channelsChanged=channels.opacity!==nextOpacity||channels.rough!==nextRough;
   const lowChanged=setLowMode?setLowMode(quality):false;
   channels.opacity=nextOpacity;channels.rough=nextRough;
   mat.map=map;mat.alphaMap=alpha;mat.normalMap=normal;mat.normalScale.set(.28,.28);mat.roughnessMap=rough;mat.emissiveMap=emissive;
   mat.emissive.set(emissive?0xffffff:0x000000);mat.emissiveIntensity=.13;
   if(channelsChanged||lowChanged)syncChannelProgram();
   if(changed||channelsChanged||lowChanged)mat.needsUpdate=true;
  }
  if(liveTextures!==next){
   const retained=new Set(next.values());
   for(const t of new Set(liveTextures.values()))if(!retained.has(t)){t.image?.close?.();t.dispose();}
   liveTextures.clear();liveTextures=next;
  }
  next._nativeBorrowed?.clear(); // the new displayed profile now owns all entries
 },dispose(retainedTextures=null,keepTextureMap=false){group.removeFromParent();bgShadowMeshes.length=0;cullers.forEach(c=>c.dispose());geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());for(const t of new Set(liveTextures.values())){if(retainedTextures?.has(t))continue;t.image?.close?.();t.dispose();}if(!keepTextureMap)liveTextures.clear();}};
 }finally{
  if(!completed){group.removeFromParent();cullers.forEach(c=>c.dispose());geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}
 }
}
