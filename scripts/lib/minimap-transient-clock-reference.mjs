// QA reference only. No production composer or clock adapter is executed here.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
export const MINIMAP_CLOCK_REFERENCE_SHA256='cc25a186e860e059aaeb0752682d28e8b21186b51a48491a38cbe729732935c0';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function readMinimapClockFixture(packed){
 if(hash(packed)!==MINIMAP_CLOCK_REFERENCE_SHA256)throw Error('Minimap clock reference fixture seal mismatch');
 const spec=JSON.parse(gunzipSync(packed));
 if(spec.schema!==1||spec.changes.length!==2||Object.keys(spec.sources).join(',')!=='baseline,candidate')throw Error('Minimap clock reference schema mismatch');
 return spec;
}
// The reviewed renderer/config-only successor of the clock producer. The full
// historical producer remains pinned by the compressed fixture.
const successor=Object.freeze({
 "sourceCommit": "2d17eb9a02831fd9daad7655cc92fbde8e45a722",
 "sha256": "5612b760fe85c3882882ec497960522226111cf2f7effc4fcdf3a759fc0f2bd8",
 "before": "    patch('    if (qualityChanged) {\\n      this.dynScale = 1;\\n      this._buildComposer();', `    if (qualityChanged) {\n      this.dynScale = 1;\n      // Reuse only an otherwise identical, live pipeline. New quality fields\n      // automatically force rebuilding until their ownership is reviewed.\n      const densityOnly = prevQ && !shadowChanged && !this._contextLost && this.composer &&\n        Object.keys(prevQ).length === Object.keys(this.q).length &&\n        Object.keys(this.q).every(key => key === 'pixelRatio' || prevQ[key] === this.q[key]) &&\n        this._w === window.innerWidth && this._h === window.innerHeight &&\n        typeof this.composer.setPixelRatio === 'function';\n      if (densityOnly) {\n        const mobileCap = this.mobile.touch ? (this.mobile.ios ? 1.2 : 1.35) : Infinity;\n        const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio, mobileCap);\n        this.renderer.setPixelRatio(pr);\n        this.composer.setPixelRatio(pr);\n        this._dpr = window.devicePixelRatio || 1;\n        this._fxaaTexel(this._w, this._h, pr);\n      } else this._buildComposer();`, 'pixel-ratio-only composer continuity');\n    patch('    if (qualityChanged || shadowChanged) {\\n      this.scene?.traverse', '    if (shadowChanged) {\\n      this.scene?.traverse', 'material invalidation follows shadow defines');\n",
 "after": "    patch(`vec2 ts = texelSize * max( shadowRadius * 0.55, 0.6 );\n\\t\\t\\t\\tfloat s9 = 0.0;\n\\t\\t\\t\\tfor ( int sx = -1; sx <= 1; sx ++ ) for ( int sy = -1; sy <= 1; sy ++ ) s9 += texture( shadowMap, vec3( shadowCoord.xy + vec2( float( sx ), float( sy ) ) * ts, shadowCoord.z ) );\n\\t\\t\\t\\tshadow = s9 * ( 1.0 / 9.0 );`, `vec2 ts = texelSize * max( shadowRadius * 0.55, 0.6 );\n\\t\\t\\t\\tshadow = texture( shadowMap, vec3( shadowCoord.xy, shadowCoord.z ) ) * 0.28\n\\t\\t\\t\\t\\t+ texture( shadowMap, vec3( shadowCoord.xy + vec2( -ts.x, -ts.y ), shadowCoord.z ) ) * 0.18\n\\t\\t\\t\\t\\t+ texture( shadowMap, vec3( shadowCoord.xy + vec2(  ts.x, -ts.y ), shadowCoord.z ) ) * 0.18\n\\t\\t\\t\\t\\t+ texture( shadowMap, vec3( shadowCoord.xy + vec2( -ts.x,  ts.y ), shadowCoord.z ) ) * 0.18\n\\t\\t\\t\\t\\t+ texture( shadowMap, vec3( shadowCoord.xy + vec2(  ts.x,  ts.y ), shadowCoord.z ) ) * 0.18;`, 'noise-free 5-tap star PCF shadow filter');\n    patch('    if (qualityChanged) {\\n      this.dynScale = 1;\\n      this._buildComposer();', `    if (qualityChanged) {\n      this.dynScale = 1;\n      // Reuse only an otherwise identical, live pipeline. New quality fields\n      // automatically force rebuilding until their ownership is reviewed.\n      const REUSABLE = new Set(['pixelRatio', 'shadowSize', 'particles', 'paintAtlas', 'reflectionScale', 'reflectionInterval', 'reflectionActors']);\n      const densityOnly = prevQ && !shadowChanged && !this._contextLost && this.composer &&\n        Object.keys(prevQ).length === Object.keys(this.q).length &&\n        Object.keys(this.q).every(key => REUSABLE.has(key) || prevQ[key] === this.q[key]) &&\n        this._w === window.innerWidth && this._h === window.innerHeight &&\n        typeof this.composer.setPixelRatio === 'function';\n      if (densityOnly) {\n        const mobileCap = this.mobile.touch ? (this.mobile.ios ? 1.2 : 1.35) : Infinity;\n        const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio, mobileCap);\n        this.renderer.setPixelRatio(pr);\n        this.composer.setPixelRatio(pr);\n        this.composer.setSize?.(this._w, this._h);\n        this._dpr = window.devicePixelRatio || 1;\n        this._fxaaTexel(this._w, this._h, pr);\n      } else this._buildComposer();`, 'pixel-ratio-only composer continuity');\n    patch('    if (qualityChanged || shadowChanged) {\\n      this.scene?.traverse', '    if (shadowChanged) {\\n      this.scene?.traverse', 'material invalidation follows shadow defines');\n  }\n  if (rel === 'src/config.js') {\n    patch('      shadowSize: Math.min(base.shadowSize, 2048),',\n      \"      shadowSize: Math.min(base.shadowSize, name === 'medium' ? 1024 : 2048),\",\n      'touch medium shadowSize cap 1024');\n"
});
// #2375 shares ordinary gamepad selection with the detached results dialog.
// Admit only its complete source and invert both reviewed hunks to the
// renderer/config successor above before checking the original fixture seal.
const gamepadSuccessor=Object.freeze({
 sourceCommit:'bc7c34aa819ee1c09d868d03c55bc0066bbb5f6f',
 sha256:'20c764997d70ce4a2ef52c7d5467016a30fc9cc211d0dc265cfcba6483774377',
 changes:Object.freeze([
  Object.freeze({
   before:"    } else {\n      for (const p of connectedPads) if (p.mapping === 'standard') { pad = p; break; }\n      if (!pad) pad = connectedPads[0] || null;\n    }`, `    let firstPad = null, firstStandard = null, standardPad = null;\n    let leftPad = null, rightPad = null, leftCount = 0, rightCount = 0;\n    for (const p of pads) {\n      if (!p || !p.connected) continue;\n",
   after:"    } else {\n      for (const p of connectedPads) if (p.mapping === 'standard') { pad = p; break; }\n      if (!pad) pad = connectedPads[0] || null;\n    }`, '    const pad = this.selectGamepad(pads);', 'share the canonical selection with the results dialog');\n    patch('  pollPad() {', `  selectGamepad(pads, previous = this.pad) {\n    let firstPad = null, firstStandard = null, standardPad = null;\n    let leftPad = null, rightPad = null, leftCount = 0, rightCount = 0;\n    for (const p of pads) {\n      if (!p || !p.connected) continue;\n",
  }),
  Object.freeze({
   before:"      }\n    }\n    const pad = standardPad || (leftCount === 1 && rightCount === 1 && leftPad.index !== rightPad.index\n      ? inkwaveJoyConPair(leftPad, rightPad, this.pad) : firstStandard || firstPad);`, 'single-pass Joy-Con candidate selection');\n  }\n  if (rel === 'src/main.js') {\n    patch('    const tA = performance.now();', `    const measureCPU = !!(this.settings?.debugMode || this.platform?.profilerEnabled ||\n",
   after:"      }\n    }\n    const pad = standardPad || (leftCount === 1 && rightCount === 1 && leftPad.index !== rightPad.index\n      ? inkwaveJoyConPair(leftPad, rightPad, previous) : firstStandard || firstPad);\n    return pad;\n  }\n  pollPad() {`, 'single-pass read-only Joy-Con candidate selection');\n  }\n  if (rel === 'src/main.js') {\n    patch('    const tA = performance.now();', `    const measureCPU = !!(this.settings?.debugMode || this.platform?.profilerEnabled ||\n",
  }),
 ]),
});
const fixture=readMinimapClockFixture(fs.readFileSync(new URL('../fixtures/minimap-transient-clock-20261029.json.gz',import.meta.url)));
const once=(source,before,after)=>{const at=source.indexOf(before);if(at<0||source.indexOf(before,at+before.length)!==-1)throw Error('Minimap clock reference requires one complete hunk');return source.slice(0,at)+after+source.slice(at+before.length);};
export function projectMinimapUpdateClock(source,owner){
 const expected=fixture.sources[owner];if(!expected||hash(source)!==expected.legacySha256||source!==expected.legacy)throw Error('Minimap clock legacy full-source admission mismatch');
 let current=source;for(const change of fixture.changes)current=once(current,change.before,change.after);
 if(hash(current)!==expected.currentSha256)throw Error('Minimap clock current full-source admission mismatch');
 if(restoreMinimapCompositeClock(current,owner)!==source)throw Error('Minimap clock inverse mismatch');
 return current;
}
export function restoreMinimapCompositeClock(source,owner){
 const expected=fixture.sources[owner];if(!expected||hash(source)!==expected.currentSha256)throw Error('Minimap clock current full-source admission mismatch');
 let legacy=source;for(const change of [...fixture.changes].reverse())legacy=once(legacy,change.after,change.before);
 if(hash(legacy)!==expected.legacySha256||legacy!==expected.legacy)throw Error('Minimap clock inverse legacy admission mismatch');
 return legacy;
}
// Historical builds without this producer keep their original clock. Current
// builds must bind the complete reviewed producer to their actual input manifest.
export function admitMinimapClockEpoch(sourceHashes,manifest){
 const producer=fixture.producer,declared=manifest.files?.[producer.manifestKey];
 if(declared===undefined){if(sourceHashes[producer.path]!==undefined)throw Error('Minimap clock producer absent from build manifest');return'legacy-composite-credit';}
 if((declared!==producer.sha256&&declared!==successor.sha256&&declared!==gamepadSuccessor.sha256)||sourceHashes[producer.path]!==declared)throw Error('Minimap clock producer input mismatch');
 return fixture.epoch;
}
// Prove that the successor differs only by the exact reviewed non-clock delta.
export function verifyMinimapClockProducer(source){
 const digest=hash(source);
 if(digest===fixture.producer.sha256)return digest;
 let reviewed=source;
 if(digest===gamepadSuccessor.sha256){
  for(const change of [...gamepadSuccessor.changes].reverse())reviewed=once(reviewed,change.after,change.before);
 }else if(digest!==successor.sha256)throw Error('Minimap clock producer source mismatch');
 if(hash(reviewed)!==successor.sha256||hash(once(reviewed,successor.after,successor.before))!==fixture.producer.sha256)throw Error('Minimap clock producer source mismatch');
 return digest;
}
export function minimapClockReferenceFixture(){return structuredClone(fixture);}
export function minimapClockReferenceBinding(){return{epoch:fixture.epoch,fixtureSha256:MINIMAP_CLOCK_REFERENCE_SHA256,producer:{...fixture.producer},sources:Object.fromEntries(Object.entries(fixture.sources).map(([owner,s])=>[owner,{legacySha256:s.legacySha256,currentSha256:s.currentSha256}]))};}
