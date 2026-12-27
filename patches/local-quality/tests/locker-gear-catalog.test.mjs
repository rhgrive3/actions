import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
import {adaptLockerGearCatalog} from '../locker-gear-catalog-adapter.mjs';
import {BUILD_ONLY_PATCH_MODULES} from '../../../scripts/lib/inkwave-build-only-modules.mjs';
import {qualityIdentity} from '../adapter.mjs';

const root = new URL('../../../', import.meta.url);
const read = file => readFileSync(new URL(file, root),'utf8');

test('character-only locker retains the real gear catalogue and never overwrites a choice on shuffle or preset', () => {
  const rel='src/ui/menus.js', original=read('inkwave-public/'+rel), code=adaptBuildSource(rel,original);
  const start=code.indexOf('  _scr_locker() {'), end=code.indexOf('  // ================================================================ SCREEN: loadout',start);
  const locker=code.slice(start,end);
  assert.match(locker,/LOCKER_TABS\.filter\(t => t.id !== 'hat' && t.id !== 'outfit'\)/);
  assert.match(locker,/const presetStyle = .*hat: style.hat, outfit: style.outfit/);
  assert.match(locker,/const roll = .*hat: style.hat, outfit: style.outfit/);
  assert.match(locker,/sc\.showLocker\(style/);
  assert.match(code,/hat: \{ key: 'hat'.*names: L.HAT_NAMES/);
  assert.match(code,/outfit: \{ key: 'outfit'.*names: L.OUTFIT_NAMES/);
  assert.doesNotMatch(locker,/iw-lgear|gearCandidate/);
});

test('gear is built into the weapon board and only explicit confirmation saves cosmetic state', () => {
  const board=read('patches/local-quality/weapon-board.mjs');
  assert.match(board,/p\.piece === 1 \? 'hat' : 'outfit'/);
  assert.match(board,/iw-wgrid s3-wgrid iw-cosmetic-grid/);
  assert.match(board,/accept: \(\) => previewGear\(i\)/);
  assert.match(board,/id: 'cosmetic-equip'[\s\S]*?menus\._saveStyle\(\{ \.\.\.style, \[key\]: selected \}\)/);
  assert.equal((board.match(/menus\._saveStyle\(/g)||[]).length,1);
  assert.match(board,/id: 'cosmetic-abilities'/);
  assert.match(board,/originalHidden/);
  const css=adaptBuildSource('styles/ui.css',read('inkwave-public/styles/ui.css'));
  assert.match(css,/Loadout cosmetic catalogue/);
  assert.match(css,/\.is-gear-board \.iw-loadout__hero \{ display: none/);
  assert.equal(adaptLockerGearCatalog('src/game/showcase.js','untouched'),'untouched');
  const identity=qualityIdentity();
  for(const basename of ['locker-gear-catalog-adapter.mjs','locker-gear-catalog-style.mjs']){
    assert(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/'+basename));
    assert.match(identity[basename],/^[a-f0-9]{64}$/);
  }
});

test('catalog photos are exactly 31 full-resolution transparent PNGs and have no None image', () => {
  const urls = [ ...Array.from({length:11},(_,i)=>['h', i+1]),
    ...['c','s'].flatMap(c=>Array.from({length:10},(_,i)=>[c,i])) ];
  const expected = urls.map(([c,i])=>c+String(i).padStart(2,'0')+'.png').sort();
  const assets = new URL('inkwave-public/assets/gp/',root);
  assert.deepEqual(readdirSync(assets).sort(), expected);
  for (const file of expected) {
    const bytes = readFileSync(new URL(file,assets));
    assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10],file+' PNG');
    assert.equal(bytes.toString('ascii',12,16),'IHDR');
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20),bytes[24],bytes[25]],[320,320,8,6],file+' RGBA master');
  }
});

test('gear photo errors stay local and reattempt only the explicitly reactivated item', async () => {
  const {runInNewContext}=await import('node:vm');
  const requests=[];
  class Element {
    constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.listeners={};}
    replaceChildren(...nodes){for(const n of this.children)n.parentNode=null;this.children=nodes;for(const n of nodes)n.parentNode=this;}
    set innerHTML(s){this.markup=s;this.replaceChildren();}
    addEventListener(type,cb){this.listeners[type]=cb;}
    emit(type){const cb=this.listeners[type];delete this.listeners[type];cb?.();}
    remove(){const h=this.parentNode;if(h)h.replaceChildren(...h.children.filter(n=>n!==this));}
  }
  class Photo extends Element {
    constructor(w,h){super('img');this.width=w;this.height=h;}
    set src(url){requests.push(url);}
  }
  const folder='https://example.invalid/_versions/reviewed/';
  const src=read('patches/local-quality/loadout-gear-art.mjs')
    .replace("import { isJa } from '../../src/i18n.js';","const isJa = true;")
    .replaceAll("export function ", "function ")
    .replace('import.meta.url',JSON.stringify(folder+'patches/local-quality/loadout-gear-art.mjs'));
  const get=runInNewContext(src+';setGearArt;', {URL,Image:Photo,document:{createElement:t=>new Element(t)}});
  const tile=new Element('span'), preview=new Element('span'), other=new Element('span');
  get(tile,'head',0); assert.match(tile.markup,/<circle/); assert.equal(requests.length,0);
  get(tile,'clothes',1); const retired=tile.children[0]; retired.emit('error');
  get(preview,'clothes',1,true); preview.children[0].emit('error');
  get(other,'clothes',2); other.children[0].emit('error');
  get(preview,'clothes',3,true);
  preview.children[0].emit('load');
  const before=requests.length;
  get(tile,'clothes',1);get(preview,'clothes',1,true);
  assert.equal(preview.children[0].textContent,'画像を表示できません','returning focus restores the failed preview without fetching');
  assert.equal(requests.length,before,'passive focus does not retry');
  get(tile,'clothes',1,false,'activate');get(preview,'clothes',1,true,'activate');
  const restored=tile.children[0]; retired.emit('load');
  assert.equal(tile.children[0],restored,'a retired response cannot replace the current photo');
  assert.deepEqual(requests.slice(before),[folder+'assets/gp/c01.png',folder+'assets/gp/c01.png'],'only explicit target tile and preview each remount once');
  restored.emit('error');preview.children[0].emit('error');
  get(tile,'clothes',1,false,'activate');get(preview,'clothes',1,true,'activate');
  assert.equal(requests.length,before+2,'same mount cannot loop on persistent failure');
  assert.equal(other.children[0].textContent,'画像を表示できません','unrelated tile not touched');
  assert.equal(tile.children[0].tagName,'span','no wrong asset or fallback art');
  get(preview,'head',0,true);
  get(preview,'clothes',1,true,'activate');
  assert.equal(requests.length,before+2,'changing focus cannot reset the retry limit');
  get(preview,'clothes',1,true,'reopen');assert.equal(requests.length,before+3,'explicit reopen is allowed');
  get(preview,'clothes',1,true,'reopen');
  assert.equal(requests.length,before+3,'a pending retry cannot be restarted');
  preview.children[0].emit('load');
  get(preview,'head',0,true);
  get(preview,'clothes',1,true);
  assert.equal(requests.length,before+4,'successful retry clears the error for later previews');
  const board=read('patches/local-quality/weapon-board.mjs');
  assert.match(board,/if \(retry === 'activate'\) setGearArt\(cosmeticTiles\[index\]/,'real board forwards explicit retry to the single selected tile');
  assert.match(board,/setGearArt\(b\.pic, p\.id, menus\._style\(\)\[cosmeticKey\(p\)\], false, 'reopen'\)/,'opening the category can repair the matching dock photo');
  assert.match(board,/previewGear\(f\._cosmeticIndex, null\)/,'passive focus stays passive');
});
