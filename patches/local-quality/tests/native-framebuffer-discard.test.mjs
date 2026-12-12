import test from 'node:test';
import assert from 'node:assert/strict';
import {discardNativeReflectionDepth,beginNativeShadowColorOmission,configureNativeShadowDrawBuffers,finishNativeShadowColorOmission} from '../resource-budget.mjs';
import {readFileSync} from 'node:fs';
import {adaptResourceSource} from '../resource-adapter.mjs';
test('only the bound color-only-consumer reflection depth may be discarded',()=>{
 const fbo={},calls=[],texture={},target={texture,samples:0,depthBuffer:true,stencilBuffer:false},gl={DRAW_FRAMEBUFFER:1,DRAW_FRAMEBUFFER_BINDING:2,DEPTH_ATTACHMENT:3,getParameter:()=>fbo,invalidateFramebuffer:(...a)=>calls.push(a)},r={getRenderTarget:()=>target,getContext:()=>gl,properties:{get:()=>({__webglFramebuffer:fbo})}};
 assert.equal(discardNativeReflectionDepth(r,target,texture),true);assert.deepEqual(calls,[[1,[3]]]);
 for(const patch of [{samples:4},{depthTexture:{}},{depthBuffer:false},{stencilBuffer:true},{isWebGLCubeRenderTarget:true}]){const old={...target};Object.assign(target,patch);assert.equal(discardNativeReflectionDepth(r,target,texture),false);for(const k of Object.keys(patch))delete target[k];Object.assign(target,old);}
 assert.equal(discardNativeReflectionDepth(r,target,{}),false);
 gl.getParameter=()=>({});assert.equal(discardNativeReflectionDepth(r,target,texture),false);assert.equal(calls.length,1);
});

test('PCF shadow omission is scoped and cached, never touches depth or another target',()=>{
 const calls=[],texture={generateMipmaps:false},depthTexture={isDepthTexture:true,compareFunction:515};
 const target={isWebGLRenderTarget:true,texture,textures:[texture],depthBuffer:true,depthTexture,stencilBuffer:false,samples:0};
 const props={},r={properties:{get:()=>props},getRenderTarget:()=>target,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,setRenderTarget:(...args)=>calls.push(args),getContext:()=>({isContextLost:()=>false})};
 const buffers=[36064],none=0;
 assert.equal(configureNativeShadowDrawBuffers(target,buffers,none),null);
 assert.equal(beginNativeShadowColorOmission(r,target,false),null);
 for(const patch of [{samples:4},{depthTexture:null},{depthTexture:{isDepthTexture:true,compareFunction:null}},{depthBuffer:false},{stencilBuffer:true},{isWebGLCubeRenderTarget:true},{textures:[texture,{}]},{texture:{generateMipmaps:true}}]){
  const old={...target};Object.assign(target,patch);
  assert.equal(beginNativeShadowColorOmission(r,target,true),null);
  for(const k of Object.keys(patch))delete target[k];Object.assign(target,old);
 }
 props.__hasExternalTextures=true;assert.equal(beginNativeShadowColorOmission(r,target,true),null);delete props.__hasExternalTextures;
 const token=beginNativeShadowColorOmission(r,target,true);
 assert.ok(token);assert.equal(target._iwNativeShadowColorOmissionActive,true);
 assert.equal(configureNativeShadowDrawBuffers(target,buffers,none),true);
 assert.deepEqual(buffers,[none]);
 assert.equal(configureNativeShadowDrawBuffers(target,buffers,none),false,'unchanged NONE state must not reissue drawBuffers');
 assert.equal(configureNativeShadowDrawBuffers({},buffers,none),null);
 finishNativeShadowColorOmission(r,target,token,true);
 assert.equal(target._iwNativeShadowColorOmissionActive,undefined);
 assert.equal(target._iwNativeShadowColorOmission,true);
 assert.equal(configureNativeShadowDrawBuffers(target,buffers,none),null,'ordinary Three branch restores the attachment on binding');
 assert.equal(calls.length,0);
 const retry=beginNativeShadowColorOmission(r,target,true);
 finishNativeShadowColorOmission(r,target,retry,false);
 assert.equal(target._iwNativeShadowColorOmissionActive,undefined);
 assert.deepEqual(calls,[[target,0,0]]);
 assert.equal(target.depthTexture,depthTexture);
});
test('pinned Three source contains all scoped shadow buffer patch points',()=>{
 const source=readFileSync(new URL('../../../inkwave-public/vendor/three/build/three.module.js',import.meta.url),'utf8');
 const patched=adaptResourceSource('vendor/three/build/three.module.js',source,(code,from,to,label)=>{
  assert.equal(code.split(from).length,2,label);return code.replace(from,to);
 });
 assert.match(patched,/const nativeColorToken = beginNativeShadowColorOmission/);
 assert.match(patched,/finishNativeShadowColorOmission\( renderer, shadow.map, nativeColorToken, nativeColorCompleted \)/);
 assert.match(patched,/configureNativeShadowDrawBuffers\( renderTarget, drawBuffers, gl.NONE \)/);
 assert.match(patched,/framebufferBound \|\| renderTarget\?\._iwNativeShadowColorOmission === true/);
 assert.match(patched,/renderer\.clear\( false, true, true \)/);
});
