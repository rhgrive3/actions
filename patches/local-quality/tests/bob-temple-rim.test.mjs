import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { adaptBobTempleRim } from '../bob-temple-rim-adapter.mjs';
import { replaceOnce } from '../adapter.mjs';
import { BUILD_ONLY_PATCH_MODULES } from '../../../scripts/lib/inkwave-build-only-modules.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const material = 'src/game/character-mats.js';
const moduleName = 'bob-temple-rim-adapter.mjs';
const sourceKey = 'local-quality/' + moduleName;
const runtimeKey = 'patches/' + sourceKey;
const sha = data => createHash('sha256').update(data).digest('hex');
test('Bob temple rim owner has one keyed material anchor and rejects duplicate or missing inputs', () => {
  const anchor = '                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.34, 0.316, 0.301), tc, 0.09), 0.78 * underside);';
  assert.equal(adaptBobTempleRim('src/game/character-geo.js','opaque',replaceOnce),'opaque');
  assert.match(adaptBobTempleRim(material,anchor,replaceOnce),/float templeX/);
  for (const input of ['none',anchor+'\n'+anchor]) assert.throws(()=>adaptBobTempleRim(material,input,replaceOnce),/Bob temple lip/);
});

test('Bob temple rim participates in exact build identity without being served', async () => {
  assert.ok(BUILD_ONLY_PATCH_MODULES.has(runtimeKey));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'iw-rim-id-'));
  try {
    fs.mkdirSync(path.join(tmp,'patches'));
    fs.cpSync(path.join(root,'patches/local-quality'),path.join(tmp,'patches/local-quality'),{recursive:true});
    for(const entry of fs.readdirSync(path.join(root,'patches'),{withFileTypes:true}))if(entry.name!=='local-quality')
      fs.symlinkSync(path.join(root,'patches',entry.name),path.join(tmp,'patches',entry.name),entry.isDirectory()?'dir':'file');
    const { qualityIdentity }=await import(pathToFileURL(path.join(tmp,'patches/local-quality/adapter.mjs')));
    const build=fs.readFileSync(path.join(root,'scripts/build-inkwave.mjs'),'utf8');
    const merge=build.match(/for \(const \[file, hash\] of Object\.entries\(identity\.build\.quality\)\) identity\.files\['local-quality\/' \+ file\] = hash;/)?.[0];
    const hash=build.match(/identity\.inputHash = sha256\(JSON\.stringify\(identity\.files\)\);/)?.[0];
    assert.ok(merge&&hash,'execute the current production identity statements');
    const trace=Function('identity','sha256',merge+'\n'+hash+'\nreturn identity;');
    const receipt=()=>trace({build:{quality:qualityIdentity()},files:{}},sha);
    const f=path.join(tmp,runtimeKey);const exact=fs.readFileSync(f);
    const prior=receipt();
    assert.equal(prior.files[sourceKey],sha(exact));
    fs.appendFileSync(f,'\n// isolated identity mutation\n');
    assert.notEqual(receipt().inputHash,prior.inputHash);
    fs.writeFileSync(f,exact);
    assert.deepEqual(receipt(),prior);
    if(process.env.INKWAVE_BUILT_SITE){
      const site=process.env.INKWAVE_BUILT_SITE;
      const manifest=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json')));
      assert.equal(manifest.files[sourceKey],sha(exact));
      assert.equal(manifest.inputHash,sha(JSON.stringify(manifest.files)));
      assert.ok(!Object.hasOwn(manifest.artifacts,runtimeKey));
      assert.ok(!fs.existsSync(path.join(site,runtimeKey)));
      for(const v of fs.readdirSync(path.join(site,'_versions')))
        assert.ok(!fs.existsSync(path.join(site,'_versions',v,runtimeKey)),'build-only owner must not ship in any version');
    }
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
});
