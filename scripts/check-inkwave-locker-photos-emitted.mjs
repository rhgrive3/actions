#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const site=path.resolve(process.argv[2]||'_site');
const manifest=JSON.parse(fs.readFileSync(path.join(site,'inkwave-build.json')));
const root=path.join('patches/local-quality/assets/locker-photos'), names=fs.readdirSync(root);
assert.equal(names.length,200);
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(manifest.inputHash,sha256(JSON.stringify(manifest.files)));
const revision=manifest.build.revision;
assert(/^[a-f\d]{64}$/.test(revision));
const totals={160:0,320:0};
for(const name of names){
 const b=fs.readFileSync(path.join(root,name));
 const key='assets/locker-photos/'+name,hash=sha256(b);
 assert.equal(manifest.build.quality[key],hash,'quality input '+key);
 assert.equal(manifest.files['local-quality/'+key],hash,'game build input '+key);
 for(const tree of ['',path.join('_versions',revision)])
   assert(b.equals(fs.readFileSync(path.join(site,tree,'local-hair/photos',name))),name);
 totals[b.readUInt32BE(16)]+=b.length;
}
for(const p of ['sw.js','inkwave-loading-cache.json']){
 const file=path.join(site,p);if(!fs.existsSync(file))continue;
 assert(!fs.readFileSync(file,'utf8').includes('/local-hair/photos/'),'gallery not a Home/SW cold requirement');
}
console.log(JSON.stringify({revision,totals,files:names.length}));
