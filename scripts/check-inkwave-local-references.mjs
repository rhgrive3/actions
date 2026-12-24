import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {BUILD_ONLY_PATCH_MODULES} from './lib/inkwave-build-only-modules.mjs';

// Reviewed source-relative imports already use the published src/patches layout.
// These immutable source/target pins do not authorize arbitrary missing imports.
export const SOURCE_SITE_REFERENCES = Object.freeze([
  {
    "source": "inkwave-public/src/game/nav.js",
    "ref": "../../patches/native-stages/runtime/engine.mjs",
    "target": "patches/native-stages/runtime/engine.mjs",
    "inputKey": "native-stages/runtime/engine.mjs",
    "sourceInputKey": "upstream/src/game/nav.js",
    "sourceSha256": "c74024c814873f4287e80a9c8032f62ad2f511350d7b7db63e85a4c7e8b8a2cd",
    "targetSha256": "0dc171a349bf134015d26bd314de1a40e76f80654db7db9284037bfbb3399b4c"
  },
  {
    "source": "inkwave-public/src/world/maps.js",
    "ref": "../../patches/practice-range/stage/layout.mjs",
    "target": "patches/practice-range/stage/layout.mjs",
    "inputKey": "practice-range/stage/layout.mjs",
    "sourceInputKey": "upstream/src/world/maps.js",
    "sourceSha256": "13a5f9649819036bd896ca665541aaf7c2615980a707401f99ec1680696d1519",
    "targetSha256": "020d45e10967e00270b2dfe10e29de0c61a9e5e80ef8ce01a5c16a78249a0eb2"
  },
  {
    "source": "inkwave-public/src/world/maps.js",
    "ref": "../../patches/native-stages/runtime/registry.mjs",
    "target": "patches/native-stages/runtime/registry.mjs",
    "inputKey": "native-stages/runtime/registry.mjs",
    "sourceInputKey": "upstream/src/world/maps.js",
    "sourceSha256": "13a5f9649819036bd896ca665541aaf7c2615980a707401f99ec1680696d1519",
    "targetSha256": "5eaa9132beca15ac3e5ba9ea9769258bce73bc295ee5331e757465836e1495f1"
  },
  {
    "source": "inkwave-public/src/world/maps.js",
    "ref": "../../patches/splatoon3/stage/scorch-layout.mjs",
    "target": "patches/splatoon3/stage/scorch-layout.mjs",
    "inputKey": "patch/stage/scorch-layout.mjs",
    "sourceInputKey": "upstream/src/world/maps.js",
    "sourceSha256": "13a5f9649819036bd896ca665541aaf7c2615980a707401f99ec1680696d1519",
    "targetSha256": "898f0f021e4c2c38dd060598f1d27f3cafc45430788b6f0db560d6f502a1d9c0"
  },
  {
    "source": "inkwave-public/src/world/stages/surfaces.js",
    "ref": "../../../patches/practice-range/stage/surfaces.mjs",
    "target": "patches/practice-range/stage/surfaces.mjs",
    "inputKey": "practice-range/stage/surfaces.mjs",
    "sourceInputKey": "upstream/src/world/stages/surfaces.js",
    "sourceSha256": "e62996527e177450d2060ff00518ee602b7006d918bc68485f7679b4cb2f38fd",
    "targetSha256": "4754a45da6fe0cfe8eaeb3c3f1c9b7df848e2e1a89dea89e9f09ac2e12a557a5"
  },
  {
    "source": "inkwave-public/src/world/stages/index.js",
    "ref": "../../../patches/practice-range/stage/props.mjs",
    "target": "patches/practice-range/stage/props.mjs",
    "inputKey": "practice-range/stage/props.mjs",
    "sourceInputKey": "upstream/src/world/stages/index.js",
    "sourceSha256": "28db2307f3df512fa28b9b2c13d4b29143c933823437bd7646b23f520e619574",
    "targetSha256": "7e2f44a39a28683c5e51b411ad0f9f31d77b765fb94fa921f408aee33d169674"
  },
  {
    "source": "inkwave-public/src/world/stages/index.js",
    "ref": "../../../patches/practice-range/stage/surfaces.mjs",
    "target": "patches/practice-range/stage/surfaces.mjs",
    "inputKey": "practice-range/stage/surfaces.mjs",
    "sourceInputKey": "upstream/src/world/stages/index.js",
    "sourceSha256": "28db2307f3df512fa28b9b2c13d4b29143c933823437bd7646b23f520e619574",
    "targetSha256": "4754a45da6fe0cfe8eaeb3c3f1c9b7df848e2e1a89dea89e9f09ac2e12a557a5"
  },
  {
    "source": "inkwave-public/src/world/stages/index.js",
    "ref": "../../../patches/practice-range/stage/layout.mjs",
    "target": "patches/practice-range/stage/layout.mjs",
    "inputKey": "practice-range/stage/layout.mjs",
    "sourceInputKey": "upstream/src/world/stages/index.js",
    "sourceSha256": "28db2307f3df512fa28b9b2c13d4b29143c933823437bd7646b23f520e619574",
    "targetSha256": "020d45e10967e00270b2dfe10e29de0c61a9e5e80ef8ce01a5c16a78249a0eb2"
  },
  {
    "source": "inkwave-public/src/world/stages/index.js",
    "ref": "../../../patches/practice-range/stage/murals.mjs",
    "target": "patches/practice-range/stage/murals.mjs",
    "inputKey": "practice-range/stage/murals.mjs",
    "sourceInputKey": "upstream/src/world/stages/index.js",
    "sourceSha256": "28db2307f3df512fa28b9b2c13d4b29143c933823437bd7646b23f520e619574",
    "targetSha256": "fd228b4b15569278271cf9b180cb424f457bbe347db7cfa2d395e64c802ac2e5"
  },
  {
    "source": "inkwave-public/src/world/stages/range-data.js",
    "ref": "../../../patches/practice-range/stage/layout.mjs",
    "target": "patches/practice-range/stage/layout.mjs",
    "inputKey": "practice-range/stage/layout.mjs",
    "sourceInputKey": "upstream/src/world/stages/range-data.js",
    "sourceSha256": "659cc654b16f1defa8cc83fe5dd53195e39936f3c8fd99161c829e6206ca0d46",
    "targetSha256": "020d45e10967e00270b2dfe10e29de0c61a9e5e80ef8ce01a5c16a78249a0eb2"
  },
  {
    "source": "inkwave-public/src/world/stages/range-data.js",
    "ref": "../../../patches/practice-range/stage/props.mjs",
    "target": "patches/practice-range/stage/props.mjs",
    "inputKey": "practice-range/stage/props.mjs",
    "sourceInputKey": "upstream/src/world/stages/range-data.js",
    "sourceSha256": "659cc654b16f1defa8cc83fe5dd53195e39936f3c8fd99161c829e6206ca0d46",
    "targetSha256": "7e2f44a39a28683c5e51b411ad0f9f31d77b765fb94fa921f408aee33d169674"
  },
  {
    "source": "inkwave-public/src/world/stages/range-data.js",
    "ref": "../../../patches/practice-range/stage/surfaces.mjs",
    "target": "patches/practice-range/stage/surfaces.mjs",
    "inputKey": "practice-range/stage/surfaces.mjs",
    "sourceInputKey": "upstream/src/world/stages/range-data.js",
    "sourceSha256": "659cc654b16f1defa8cc83fe5dd53195e39936f3c8fd99161c829e6206ca0d46",
    "targetSha256": "4754a45da6fe0cfe8eaeb3c3f1c9b7df848e2e1a89dea89e9f09ac2e12a557a5"
  },
  {
    "source": "inkwave-public/src/world/stages/range-data.js",
    "ref": "../../../patches/practice-range/stage/murals.mjs",
    "target": "patches/practice-range/stage/murals.mjs",
    "inputKey": "practice-range/stage/murals.mjs",
    "sourceInputKey": "upstream/src/world/stages/range-data.js",
    "sourceSha256": "659cc654b16f1defa8cc83fe5dd53195e39936f3c8fd99161c829e6206ca0d46",
    "targetSha256": "fd228b4b15569278271cf9b180cb424f457bbe347db7cfa2d395e64c802ac2e5"
  },
  {
    "source": "inkwave-public/local-hair/game-boot.mjs",
    "ref": "../patches/loading-cache/runtime/startup.mjs",
    "target": "patches/loading-cache/runtime/startup.mjs",
    "inputKey": "loading-cache/runtime/startup.mjs",
    "sourceInputKey": "upstream/local-hair/game-boot.mjs",
    "sourceSha256": "15fade306572486eecea4c2998dd4309888b5656659b4f2ebffb93f14f979ae7",
    "targetSha256": "db53bb7eb7555dd86b844b02cc137844d35dabcb58a93f9a96bcd7da387e0490"
  },
  {
    "source": "inkwave-public/src/game/showcase.js",
    "ref": "../../patches/splatoon3/runtime/weapon-appearance.mjs",
    "target": "patches/splatoon3/runtime/weapon-appearance.mjs",
    "inputKey": "patch/runtime/weapon-appearance.mjs",
    "sourceInputKey": "upstream/src/game/showcase.js",
    "sourceSha256": "6b14a68d47f2bce2f538b45b5ca1ad2e3bdb6c8496f4bf2c8362ef640739417b",
    "targetSha256": "4fef8568c3735a8e26d375a0d0c184cfdd22fcbf42937704c5dc4a2417b18bfc"
  },
  {
    "source": "inkwave-public/src/dev/profile-lab-child.mjs",
    "ref": "../../patches/splatoon3/runtime/clock.mjs",
    "target": "patches/splatoon3/runtime/clock.mjs",
    "inputKey": "patch/runtime/clock.mjs",
    "sourceInputKey": "upstream/src/dev/profile-lab-child.mjs",
    "sourceSha256": "f1343750165a19873a4a0da49c1a2704d1e925760d6102a7702cee8a12ed678e",
    "targetSha256": "24f76cd3764943599d02022ea35a382e21ba6bfbf1c104dbed8dcaaf070b88e8"
  }
]);
const digest = b => createHash('sha256').update(b).digest('hex');
function contained(root, candidate) {
  const rel = path.relative(fs.realpathSync(root), fs.realpathSync(candidate));
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('Reference escapes repository: ' + candidate);
  return candidate;
}
export function verifyMappedReference(repo, source, ref, site = null) {
  const row = SOURCE_SITE_REFERENCES.find(r => r.source === source && r.ref === ref);
  if (!row) throw Error('Unknown source/site reference: ' + source + ' -> ' + ref);
  const virtual = path.posix.normalize(path.posix.join(path.posix.dirname(source.slice('inkwave-public/'.length)), ref));
  if (virtual !== row.target || !virtual.startsWith('patches/') || BUILD_ONLY_PATCH_MODULES.has(virtual)) throw Error('Invalid runtime mapping: ' + virtual);
  for (const [p, sha] of [[source,row.sourceSha256],[virtual,row.targetSha256]]) {
    const file=contained(repo,path.join(repo,p));
    const realRel=path.relative(fs.realpathSync(repo),fs.realpathSync(file)).split(path.sep).join('/');
    if (BUILD_ONLY_PATCH_MODULES.has(realRel)) throw Error('Runtime imports build-only source transformer: '+realRel);
    if (!fs.statSync(file).isFile() || digest(fs.readFileSync(file)) !== sha) throw Error('Pinned reference source mismatch: ' + p);
  }
  if (site) {
    const m=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json'),'utf8'));
    const revision=m.build?.revision;
    if (!/^[a-f0-9]{64}$/.test(revision||'')) throw Error('Invalid emitted revision');
    if (m.files?.[row.sourceInputKey] !== row.sourceSha256 || m.files?.[row.inputKey] !== row.targetSha256) throw Error('Reference input manifest mismatch: ' + virtual);
    for (const rel of [virtual,'_versions/'+revision+'/'+virtual]) {
      const file=contained(site,path.join(site,rel));
      if (!/^[a-f0-9]{64}$/.test(m.artifacts?.[rel]||'') || digest(fs.readFileSync(file)) !== m.artifacts[rel]) throw Error('Reference emitted artifact mismatch: ' + rel);
    }
  }
  return {...row, emittedVerified:Boolean(site)};
}
export function checkLocalReferences(repo, {site=null}={}) {
  const root=path.join(repo,'inkwave-public'), missing=[], mapped=[];let inspected=0;
  function walk(dir) { return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]); }
  for (const p of walk(root)) {
    const ext=path.extname(p);if (!['.js','.mjs','.html','.css'].includes(ext)||!fs.statSync(p).isFile()) continue;
    const s=fs.readFileSync(p,'utf8'),refs=new Set();inspected++;
    if (['.js','.mjs'].includes(ext)) {
      for (const match of s.matchAll(/(?:from\s*|import\s*\()\s*["']([^"']+)["']/g)) refs.add(match[1]);
      for (const match of s.matchAll(/import\s*["']([^"']+)["']/g)) refs.add(match[1]);
    } else {
      for(const match of s.matchAll(/(?:src|href)=["']([^"']+)["']/g))refs.add(match[1]);
      for(const match of s.matchAll(/@import\s+(?:url\()?["']?([^"'\)\s]+)/g))refs.add(match[1]);
    }
    for (const ref of refs) {
      if (/^(?:https?:|data:|blob:|#)/.test(ref)||ref==='three'||ref.startsWith('three/addons/'))continue;
      if (!/^(?:\.\.?\/|\/)/.test(ref)&&['.js','.mjs'].includes(ext))continue;
      const q=(ref.startsWith('/')?path.join(root,ref.slice(1)):path.resolve(path.dirname(p),ref)).split(/[?#]/)[0];
      try {
        const source=path.relative(repo,p).split(path.sep).join('/');
        if(SOURCE_SITE_REFERENCES.some(row=>row.source===source&&row.ref===ref)) {
          const receipt=verifyMappedReference(repo,source,ref,site);
          if(fs.existsSync(q))throw Error('Unexpected source/site shadow: '+q);
          mapped.push(receipt);
        } else if (fs.existsSync(q)) {
          contained(repo,q);
          if(!fs.statSync(q).isFile())throw Error('Reference is not a file: '+q);
          const rel=path.relative(fs.realpathSync(repo),fs.realpathSync(q)).split(path.sep).join('/');
          if(BUILD_ONLY_PATCH_MODULES.has(rel))throw Error('Runtime imports build-only source transformer: '+rel);
        } else mapped.push(verifyMappedReference(repo,path.relative(repo,p).split(path.sep).join('/'),ref,site));
      } catch(e) {missing.push({source:path.relative(repo,p),ref,error:e.message});}
    }
  }
  if(missing.length)throw Error(missing.map(r=>'MISSING '+r.source+' '+r.ref+' '+r.error).join('\n'));
  return {status:'passed',inspected,mapped,emittedVerified:Boolean(site)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const repo=path.resolve(process.argv[2]||'.');const i=process.argv.indexOf('--site');
  console.log(JSON.stringify(checkLocalReferences(repo,{site:i<0?null:path.resolve(process.argv[i+1])}),null,2));
}
