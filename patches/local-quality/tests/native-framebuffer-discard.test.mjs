import test from 'node:test';
import assert from 'node:assert/strict';
import {discardCanvasDepth,discardNativeReflectionDepth,discardNativeShadowColor} from '../resource-budget.mjs';
test('only the bound color-only-consumer reflection depth may be discarded',()=>{
 const fbo={},calls=[],texture={},target={texture,samples:0,depthBuffer:true,stencilBuffer:false},gl={DRAW_FRAMEBUFFER:1,DRAW_FRAMEBUFFER_BINDING:2,DEPTH_ATTACHMENT:3,getParameter:()=>fbo,invalidateFramebuffer:(...a)=>calls.push(a)},r={getRenderTarget:()=>target,getContext:()=>gl,properties:{get:()=>({__webglFramebuffer:fbo})}};
 assert.equal(discardNativeReflectionDepth(r,target,texture),true);assert.deepEqual(calls,[[1,[3]]]);
 for(const patch of [{samples:4},{depthTexture:{}},{depthBuffer:false},{stencilBuffer:true},{isWebGLCubeRenderTarget:true}]){const old={...target};Object.assign(target,patch);assert.equal(discardNativeReflectionDepth(r,target,texture),false);for(const k of Object.keys(patch))delete target[k];Object.assign(target,old);}
 assert.equal(discardNativeReflectionDepth(r,target,{}),false);
 gl.getParameter=()=>({});assert.equal(discardNativeReflectionDepth(r,target,texture),false);assert.equal(calls.length,1);
});

test('PCF shadow discard preserves sampled depth and refuses uncertain targets',()=>{
 const fbo={},calls=[],depthTexture={isDepthTexture:true,compareFunction:515};
 const target={texture:{generateMipmaps:false},depthBuffer:true,depthTexture,stencilBuffer:false,samples:0};
 const gl={DRAW_FRAMEBUFFER:1,DRAW_FRAMEBUFFER_BINDING:2,COLOR_ATTACHMENT0:3,DEPTH_ATTACHMENT:4,getParameter:()=>fbo,invalidateFramebuffer:(...a)=>calls.push(a)};
 const r={getRenderTarget:()=>target,getContext:()=>gl,properties:{get:()=>({__webglFramebuffer:fbo})}};
 assert.equal(discardNativeShadowColor(r,target,true),true);
 assert.deepEqual(calls,[[1,[3]]]);
 assert.equal(discardNativeShadowColor(r,target,false),false);
 for(const patch of [{samples:4},{depthTexture:null},{depthTexture:{isDepthTexture:true,compareFunction:null}},{depthBuffer:false},{stencilBuffer:true},{isWebGLCubeRenderTarget:true},{texture:{generateMipmaps:true}}]){
  const old={...target};Object.assign(target,patch);
  assert.equal(discardNativeShadowColor(r,target,true),false);
  for(const k of Object.keys(patch))delete target[k];Object.assign(target,old);
 }
 gl.getParameter=()=>({});assert.equal(discardNativeShadowColor(r,target,true),false);
 assert.equal(calls.length,1,'never invalidate the sampled depth');
});

test('the canvas depth is dropped only after a composer that finished on the canvas',()=>{
 const calls=[],gl={FRAMEBUFFER:1,DEPTH:2,STENCIL:3,invalidateFramebuffer:(...a)=>calls.push(a)};
 let target=null;const r={getRenderTarget:()=>target,getContext:()=>gl};
 assert.equal(discardCanvasDepth(r,{renderToScreen:true}),true);assert.deepEqual(calls,[[1,[2,3]]]);
 assert.equal(discardCanvasDepth(r,{renderToScreen:false}),false);
 target={};assert.equal(discardCanvasDepth(r,{renderToScreen:true}),false);target=null;
 r.xr={isPresenting:true};assert.equal(discardCanvasDepth(r,{renderToScreen:true}),false);delete r.xr;
 gl.isContextLost=()=>true;assert.equal(discardCanvasDepth(r,{renderToScreen:true}),false);
 assert.equal(calls.length,1);
});

test('the unused shadow colour is one channel, and the depth the shaders sample is unchanged',async()=>{
 const {readFileSync}=await import('node:fs'),{adaptBuildSource}=await import('../../../scripts/inkwave-source-composition.mjs');
 const rel='vendor/three/build/three.module.js',source=readFileSync(new URL('../../../inkwave-public/'+rel,import.meta.url),'utf8'),code=adaptBuildSource(rel,source);
 assert.ok(code.includes('shadow.map = new WebGLRenderTarget( _shadowMapSize.x, _shadowMapSize.y, { format: RedFormat } );'));
 assert.ok(code.includes('shadow.map.texture.format === RedFormat && discardNativeShadowColor('));
 const depth='shadow.map.depthTexture = new DepthTexture( _shadowMapSize.x, _shadowMapSize.y, UnsignedIntType );';
 assert.ok(source.includes(depth)&&code.includes(depth));
 assert.ok(code.includes('shadowMap = light.shadow.map.depthTexture || light.shadow.map.texture;'),'PCF reads depth, never this colour');
});
