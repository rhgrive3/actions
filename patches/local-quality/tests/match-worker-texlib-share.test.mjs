import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { stageMatchWorker } from '../../loading-cache/match-worker-build.mjs';

const three = 'vendor/three/build/three.module.js';
const tex = 'src/world/texlib.js';
const original = 'import * as T from "three"; import {STS} from "./stages/surfaces.js"; export const x=new T.Tex(STS);';
function setup(t, opts = {}) {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(),'inkwave-texlib-share-'));
  t.after(()=>fs.rmSync(tree,{force:true,recursive:true}));
  const write=(rel,body)=>{const file=path.join(tree,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);};
  const read=rel=>fs.readFileSync(path.join(tree,rel),'utf8');
  write('index.html','<script type="importmap">'+JSON.stringify({imports:{three:opts.alias??'./'+three},...opts.map})+'</script>');
  write('patches/splatoon3/bootstrap.mjs','import * as T from "three"; import {x} from "../../'+tex+'"; export const answer = [T,x];');
  write(tex,opts.source??original);
  write('src/world/stages/surfaces.js','export const STS = 42;');
  write(three,'export class Tex { constructor(value) { this.value=value; } }');
  return { tree, read };
}
test('production builds share one texture shader body and resolve the same canonical Three URL',t=>{
  const {tree,read}=setup(t);
  stageMatchWorker(tree,{shareTextureLibrary:true});
  assert.equal(read(tex),original.replace('"three"','"../../'+three+'"'));
  assert.equal(fs.existsSync(path.join(tree,'match-worker',tex)),false);
  assert.match(read('match-worker/patches/splatoon3/bootstrap.mjs'),/from "\.\.\/\.\.\/\.\.\/src\/world\/texlib\.js"/);
});
test('diagnostic builds keep the existing source and mirror unchanged',t=>{
  const {tree,read}=setup(t);
  stageMatchWorker(tree);
  assert.equal(read(tex),original);
  assert.equal(fs.existsSync(path.join(tree,'match-worker',tex)),true);
});
test('refuses a different Three alias, contextual imports, import.meta or scoped maps',t=>{
  for (const opts of [{alias:'./vendor/other.js'}, {map:{scopes:{'./src/world/':{three:'./other.js'}}}},
    {source:original+'\nconsole.log(import.meta.url)'}, {source:original+'\nimport "./ctx.js";'}]) {
    const {tree}=setup(t,opts);
    assert.throws(()=>stageMatchWorker(tree,{shareTextureLibrary:true}),/Texture library Worker share/);
  }
});
