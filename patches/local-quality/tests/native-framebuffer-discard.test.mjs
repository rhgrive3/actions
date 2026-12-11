import test from 'node:test';
import assert from 'node:assert/strict';
import {discardNativeReflectionDepth} from '../resource-budget.mjs';
test('only the bound color-only-consumer reflection depth may be discarded',()=>{
 const fbo={},calls=[],texture={},target={texture,samples:0,depthBuffer:true,stencilBuffer:false},gl={DRAW_FRAMEBUFFER:1,DRAW_FRAMEBUFFER_BINDING:2,DEPTH_ATTACHMENT:3,getParameter:()=>fbo,invalidateFramebuffer:(...a)=>calls.push(a)},r={getRenderTarget:()=>target,getContext:()=>gl,properties:{get:()=>({__webglFramebuffer:fbo})}};
 assert.equal(discardNativeReflectionDepth(r,target,texture),true);assert.deepEqual(calls,[[1,[3]]]);
 for(const patch of [{samples:4},{depthTexture:{}},{depthBuffer:false},{stencilBuffer:true},{isWebGLCubeRenderTarget:true}]){const old={...target};Object.assign(target,patch);assert.equal(discardNativeReflectionDepth(r,target,texture),false);for(const k of Object.keys(patch))delete target[k];Object.assign(target,old);}
 assert.equal(discardNativeReflectionDepth(r,target,{}),false);
 gl.getParameter=()=>({});assert.equal(discardNativeReflectionDepth(r,target,texture),false);assert.equal(calls.length,1);
});
