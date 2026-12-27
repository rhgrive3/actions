import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as T from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {discardCanvasDepth,discardNativeReflectionDepth,discardNativeShadowColor} from '../resource-budget.mjs';
const threePath = 'vendor/three/build/three.module.js';
const threeSource = adaptBuildSource(threePath, readFileSync(new URL('../../../inkwave-public/' + threePath, import.meta.url), 'utf8'));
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

test('only directional PCF uses R8 and the comparison depth stays full size', () => {
  // Exercise the actual target construction branch with Three's constructors.
  const start = threeSource.indexOf('if ( shadow.map === null || typeChanged === true )');
  const end = threeSource.indexOf('if ( shadow.map.isWebGLCubeRenderTarget !== true', start);
  assert.ok(start >= 0 && end > start);
  const setup = new vm.Script('do { ' + threeSource.slice(start, end) + ' } while (false)');
  for (const [type, light, expectedFormat] of [
    [T.PCFShadowMap, new T.DirectionalLight(), T.RedFormat],
    [T.PCFShadowMap, new T.SpotLight(), T.RGBAFormat],
    [T.PCFShadowMap, new T.PointLight(), T.RGBAFormat],
    [T.BasicShadowMap, new T.DirectionalLight(), T.RGBAFormat],
    [T.VSMShadowMap, new T.DirectionalLight(), T.RGFormat],
  ]) {
    const shadow = light.shadow;
    setup.runInNewContext({ ...T, type, light, shadow, reversedDepthBuffer: false, _shadowMapSize: new T.Vector2(2048, 2048) });
    assert.equal(shadow.map.texture.format, expectedFormat);
    if (type === T.PCFShadowMap) {
      const depth = shadow.map.depthTexture;
      assert.equal(depth.type, T.UnsignedIntType);
      assert.equal(depth.compareFunction, T.LessEqualCompare);
      assert.equal(depth.minFilter, T.LinearFilter);
      if (light.isDirectionalLight) assert.deepEqual([depth.image.width, depth.image.height], [2048, 2048]);
    }
    shadow.dispose();
  }
});

test('only separate color-only scene resolves skip single-sample depth storage', () => {
  const start = threeSource.indexOf('function setupDepthRenderbuffer( renderTarget )');
  const end = threeSource.indexOf('function rebindTextures(', start);
  assert.ok(start >= 0 && end > start);
  const setup = new vm.Script(threeSource.slice(start, end) + '\nsetupDepthRenderbuffer(target);');
  for (const [changes, separate, expected] of [
    [{}, true, []], [{}, false, ['buffer']], [{ _iwSceneColorOnlyResolve: false }, true, ['buffer']],
    [{ resolveDepthBuffer: true }, true, ['buffer']], [{ resolveStencilBuffer: true }, true, ['buffer']],
    [{ depthTexture: new T.DepthTexture(64, 64) }, true, ['texture']],
  ]) {
    const target = Object.assign(new T.WebGLRenderTarget(64, 64, { samples: 4,
      resolveDepthBuffer: false, resolveStencilBuffer: false }), { _iwSceneColorOnlyResolve: true }, changes);
    const props = { __webglDepthRenderbuffer: separate ? {} : undefined }, calls = [];
    setup.runInNewContext({ target, properties: { get: () => props }, state: { bindFramebuffer() {} },
      _gl: { createRenderbuffer: () => ({}) }, setupRenderBufferStorage: () => calls.push('buffer'),
      setupDepthTexture: () => calls.push('texture') });
    assert.deepEqual(calls, expected);
    assert.equal(props.__boundDepthTexture, target.depthTexture);
  }
});
