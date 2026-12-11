import test from 'node:test';
import assert from 'node:assert/strict';
import {discardNativeSceneDepth} from '../composer-format-adapter.mjs';
test('only bound non-MSAA depth/stencil renderbuffers may be discarded',()=>{
 const fbo={},calls=[],target={samples:0,depthBuffer:true,stencilBuffer:true},gl={DRAW_FRAMEBUFFER:1,DRAW_FRAMEBUFFER_BINDING:2,DEPTH_ATTACHMENT:3,STENCIL_ATTACHMENT:4,getParameter:()=>fbo,invalidateFramebuffer:(...a)=>calls.push(a)},r={getRenderTarget:()=>target,getContext:()=>gl,properties:{get:()=>({__webglFramebuffer:fbo})}};
 assert.equal(discardNativeSceneDepth(r,target),true);assert.deepEqual(calls,[[1,[3,4]]]);
 for(const patch of [{samples:4},{depthTexture:{}},{depthBuffer:false},{isWebGLCubeRenderTarget:true}]){const old={...target};Object.assign(target,patch);assert.equal(discardNativeSceneDepth(r,target),false);for(const k of Object.keys(patch))delete target[k];Object.assign(target,old);}
 gl.getParameter=()=>({});assert.equal(discardNativeSceneDepth(r,target),false);assert.equal(calls.length,1);
});
