import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fixture } from '../../splatoon3/tests/source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import {prepareNativeStageBuild} from '../../../scripts/lib/inkwave-native-stages.mjs';
// Rendering tests exercise emitted owners without importing unrelated native
// rule helpers that the production build legitimately removes as unreachable.
const RENDER_EXPORTS=`
 export {NativeLevel} from './patches/native-stages/runtime/native-level.mjs';
 export {NativeInkMesh,partitionNativeInk} from './patches/native-stages/runtime/native-ink-chunks.mjs';
 export {nativeInkGeometry,nativeInkMaterial,nativeDisplay} from './patches/native-stages/runtime/native-render.mjs';
`;
function exposeBundledRendering(source){
 const position=marker=>{
  const matches=[...source.matchAll(marker)];
  assert.equal(matches.length,1,'unique emitted native owner marker: '+marker);
  return matches[0].index;
 };
 const functionBefore=marker=>{
  const declarations=[...source.slice(0,position(marker)).matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)];
  assert.ok(declarations.length,'emitted function owner: '+marker);return declarations.at(-1)[1];
 };
 // A self-reference in static create() gives the class expression an
 // internal name. Export its top-level binding in either emitted form.
 const classes=[...source.slice(0,position(/native-game-ink/g)).matchAll(/\bvar\s+([A-Za-z_$][\w$]*)=class(?:\s+[A-Za-z_$][\w$]*)?\s+extends\b/g)];
 assert.ok(classes.length,'emitted ink mesh owner');
 // Export existing bundle bindings only inside this VM. No shipped helper
 // body is replaced, reconstructed or substituted by authored source.
 return source+'\nexport{'+[
  classes.at(-1)[1]+' as NativeInkMesh',
  // The assignment identifies partitioning. A later coverage check uses ===.
  functionBefore(/userData\.nativeTile=(?!=)/g)+' as partitionNativeInk',
  functionBefore(/"nativeFaceSize",2/g)+' as nativeInkGeometry',functionBefore(/native-ink-overlay-v/g)+' as nativeInkMaterial',
  functionBefore(/native-source-display/g)+' as nativeDisplay',
 ].join(',')+'};\n';
}
export async function nativeFixture(options={}){
 const prepared=prepareNativeStageBuild(process.env.INKWAVE_NATIVE_STAGE_ASSETS||null);
 // Use the builder's real sealed catalog, including independent definitions.
 // The checked-in placeholder intentionally contains no enabled native stages.
 const adaptRuntime=(rel,source)=>rel==='patches/native-stages/runtime/build-config.mjs'
  ? `export const nativeStageBuild = ${JSON.stringify(prepared.config)};`
  : adaptBuildSource(rel,source);
 const emitted=!!process.env.INKWAVE_BUILT_SITE;
 return fixture({fullRuntime:true,realProjectiles:true,includeCharacter:!!options.includeCharacter,adaptNative:adaptBuildSource,adaptRuntime,
 adaptEmittedRuntime:(rel,source)=>options.renderOnly&&rel==='patches/native-stages/runtime/engine.mjs'?exposeBundledRendering(source):source,
 extraExports:options.renderOnly?(emitted?`export {NativeLevel,NativeInkMesh,partitionNativeInk,nativeInkGeometry,nativeInkMaterial,nativeDisplay} from './patches/native-stages/runtime/engine.mjs';`:RENDER_EXPORTS):`
 export {nativeStageBuild} from './patches/native-stages/runtime/build-config.mjs';
 export {nativeStageRuleStatus} from './patches/native-stages/runtime/rule-availability.mjs';
 export {NATIVE_MAPS,UNAVAILABLE_NATIVE_STAGES} from './patches/native-stages/runtime/registry.mjs';
 export {TIDEWATER} from './inkwave-public/src/world/maps.js';
 export { NativeLevel,NativePhysics } from './patches/native-stages/runtime/engine.mjs';
 export {Match} from './inkwave-public/src/game/match.js';
 export {installRankedBots} from './patches/splatoon3/runtime/ranked/bots.mjs';
 export {RankedEngine} from './patches/splatoon3/runtime/ranked/engine.mjs';
 export { BotBrain } from './inkwave-public/src/game/bots.js';
 export { nativePaintGoalIds } from './patches/native-stages/runtime/engine.mjs';
 export { NavGraph } from './inkwave-public/src/game/nav.js';
 export { nativeRankedStage } from './patches/native-stages/runtime/native-ranked.mjs';
 export { nativeClimbTransition,updateNativeClimb,nativeClimbTravelForm } from './patches/native-stages/runtime/engine.mjs';
 export {nativeWallApproachTransition,nativeApproachJumpTransition,updateNativeApproach,nativeApproachEdgeAllowed} from './patches/native-stages/runtime/engine.mjs';
 export {nativeJumpAttachTransition,updateNativeJumpAttach} from './patches/native-stages/runtime/engine.mjs';
 export { nativeDropClearance,nativeDropTransition,nativeDropTravelForm,updateNativeDrop } from './patches/native-stages/runtime/engine.mjs';
 export {nativeSurgeTransition,updateNativeSurge} from './patches/native-stages/runtime/engine.mjs';
 export {nativeOrdinaryJumpInput,nativeOrdinaryJumpCommitted} from './patches/native-stages/runtime/native-jump-input.mjs';
 export { nativeSourceWaypointReached,nativeOpenFloorPassed,nativeSourceTravelInput,nativeSourceFootSupported } from './patches/native-stages/runtime/native-bot-support.mjs';
 export {nativeCombatWet,nativeCombatPathGoal} from './patches/native-stages/runtime/engine.mjs';

 export {nativeSourceGroundedForm} from './patches/native-stages/runtime/native-bot-form.mjs';

 export { NativeInkMesh,partitionNativeInk } from './patches/native-stages/runtime/native-ink-chunks.mjs';
 export { nativeInkGeometry,nativeInkMaterial,nativeDisplay } from './patches/native-stages/runtime/native-render.mjs';
 `});
}
export function readStage(root,id){
 const names={vertices:Float32Array,indices:Uint32Array,triangles:Float32Array,normals:Float32Array,flags:Uint32Array,objectIds:Uint32Array,nodes:Float32Array,order:Uint32Array,triangleFace:Int32Array,mask:Uint8Array},files={triangles:'collision',objectIds:'objects',nodes:'bvh'},dir=path.join(root,id);
 const data={manifest:JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'))};
 for(const [name,Type] of Object.entries(names)){const b=fs.readFileSync(path.join(dir,(files[name]||name)+'.bin'));data[name]=new Type(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));}
 return data;
}
