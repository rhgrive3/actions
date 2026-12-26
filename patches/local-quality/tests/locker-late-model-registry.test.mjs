
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {adaptBuildSource} from '../../../scripts/inkwave-source-composition.mjs';
const source = rel => fs.readFileSync(new URL('../../../inkwave-public/' + rel, import.meta.url), 'utf8');
const built = adaptBuildSource('src/ui/menus.js', source('src/ui/menus.js'));
const pull = (s,a,b) => {const i=s.indexOf(a),j=s.indexOf(b,i+1);if(i<0||j<0)throw Error(a);return s.slice(i,j);};
const grp=pull(built,'const LOCKER_TABS = [','const MENU_DESC =');
const styleBlock=pull(built,'  _style() {','  /** Squidkid name field');
const lockerBlock=pull(built,'  _scr_locker() {','  // ================================================================ SCREEN: loadout');
const bindBlock=pull(built,'  _bind(el, opts = {}) {','  /** Pointer micro-interactions:');
const nameLabels=source('src/game/player-look-labels.js').replaceAll('export ','');
const stockCatalogue=source('src/game/character-style.js').replaceAll('export ','');
function ambient() {
  const look = new Function(stockCatalogue+'\nreturn {resolveStyle,withCharacterSpecies,randomStyle,HAIR_STYLES,HAIR_STYLE_NAMES,OCTOLING_HAIR_NAMES,SPECIES,SPECIES_NAMES,HATS,HAT_NAMES,IRIS,IRIS_NAMES,BROWS,BROW_NAMES,SKIN_TONES,SKIN_NAMES,OUTFITS,OUTFIT_NAMES,PRESETS};')();
  const labels = new Function(nameLabels+'\nreturn {PACK_HAIR_STYLES,NATIVE_PACK_HAIR_SLOTS,playerHairLabel,playerSpeciesLabel};')();
  const registryText = source('src/game/octoling-local-model.js').replaceAll('export ','');
  const registry = new Function(registryText+'\nreturn {registerLocalReferenceHeadInstaller,hasLocalReferenceHair,hasLocalReferenceHeadInstaller,watchLocalReferenceHeadInstallers:typeof watchLocalReferenceHeadInstallers!=="undefined"?watchLocalReferenceHeadInstallers:undefined};')();
  return {look,labels,registry};
}
const hasClass=(e,k)=>e.classList.contains(k.replace('.',''));
function rig({style, device='touch', preloaded=false}={}) {
  const save=[], show=[], render=[], photos=[], focus=[], {look,labels,registry}=ambient();
  const G={teamColors:[0x33aa],game:{showcase:{
    showLocker(...args){show.push(args);},
    setStyle(...args){render.push(args);},
    portrait(){throw Error('catalogue must remain 2D');},
    hide(){},
  }}};
  const profile={name:'Player',style:style || look.resolveStyle({species:'inkling',hair:0})};
  const h=(tag,props,...kids)=>{
    const E=new EventTarget();
    E.tagName=tag.toUpperCase();E.attrs={...props};E.parent=null;
    const classes=new Set((props?.class||'').split(' ').filter(Boolean));const m=new Map();
    E.classList={add:(...a)=>a.forEach(x=>classes.add(x)),remove:(...a)=>a.forEach(x=>classes.delete(x)),contains:x=>classes.has(x),toggle(x,v){const k=v??!classes.has(x);k?classes.add(x):classes.delete(x);return k;}};
    E.style={getPropertyValue:k=>m.get(k)||'',setProperty:(k,v)=>m.set(k,v)};
    E.dataset={};E.children=[];
    E.contains=q=>E===q||E.children.some(x=>x.contains(q));
    Object.defineProperty(E,'parentNode',{get(){return E.parent;}});
    Object.defineProperty(E,'isConnected',{get(){return E===body||!!E.parent?.isConnected;}});
    Object.defineProperty(E,'innerHTML',{set(){for(const x of E.children)x.parent=null;E.children=[];}});
    const match=(el,sel)=>sel[0]==='.'?hasClass(el,sel):sel==='img'?el.tagName==='IMG':false;
    E.querySelectorAll=sel=>E.children.flatMap(x=>[...(match(x,sel)?[x]:[]),...x.querySelectorAll(sel)]);
    E.querySelector=sel=>E.querySelectorAll(sel)[0]||null;
    E.closest=sel=>match(E,sel)?E:E.parent?.closest(sel)||null;
    E.append=(...els)=>{for(const x of els.flat(Infinity)){if(!x?.contains)continue;x.parent=E;E.children.push(x);}};
    E.appendChild=x=>(E.append(x),x);
    E.replaceChildren=(...children)=>{E.innerHTML='';E.append(...children);};
    E.setAttribute=(k,v)=>E.attrs[k]=v;
    E.getBoundingClientRect=()=>({top:0,bottom:20,left:0,right:20,width:20,height:20});
    E.scrollHeight=E.clientHeight=30;E.offsetWidth=20;E.offsetLeft=0;
    E.append(...kids);if(tag==='img')photos.push(E);
    return E;
  };
  const body=h('div'), document={activeElement:null};
  const names=['G','document','LOOK','LANG','PACK_HAIR_STYLES','NATIVE_PACK_HAIR_SLOTS','playerHairLabel','playerSpeciesLabel',
  'hasLocalReferenceHair','hasLocalReferenceHeadInstaller','watchLocalReferenceHeadInstallers',
  'h','GLYPHS','padGlyph','prefersReducedMotion','restartAnim','splatSVG','esc','tr','clamp','SQUID','skinSwatch','irisSwatch','safeCall','fnv','setTimeout','lockerMetaUrl'];
  const locker=lockerBlock.replaceAll('import.meta.url','lockerMetaUrl');
  const Menu=new Function(...names,grp+'\nreturn class {'+styleBlock+locker+bindBlock+'\n};')(
    G,document,look,'en',labels.PACK_HAIR_STYLES,labels.NATIVE_PACK_HAIR_SLOTS,labels.playerHairLabel,labels.playerSpeciesLabel,
    registry.hasLocalReferenceHair,registry.hasLocalReferenceHeadInstaller,registry.watchLocalReferenceHeadInstallers,
    h,{check:'check',reset:'reset'},()=>'',()=>true,()=>{},()=>'',String,
    (v,o)=>!o?v:v.replace('{n}',o.n).replace('{i}',o.i), (n,a,b)=>Math.min(b,Math.max(a,n)),'',()=>'',()=>'',fn=>fn(),()=>7,()=>0,
    'https://example.invalid/src/ui/menus.js');
  const m=new Menu();
  m.api={setProfileStyle(style){profile.style=style;save.push(style);}};
  m._profile=()=>profile;m._loadout=()=>({weapon:'shooter'});m._sfx=m._fx=m._burstAt=m._back=m._fitAll=()=>{};
  m._accent=()=>[0x33aa];m._hint=()=>'';m._header=()=>h('header');m._nameRow=()=>h('div');m._panel=(c,...x)=>h('div',{class:c},...x);
  m._prompts=()=>h('div',{class:'iw-prompts'},h('span'),h('span',{},h('span',{class:'iw-padg'})));
  m._btn=({id,accept})=>m._bind(h('button'),{id,accept});m._binds=new Map();
  m._input=device;
  m._setFocus=x=>{m._focus=x;focus.push(x?.dataset.id);m._scr?.onFocus(x);};
  const install=(species='inkling')=>registry.registerLocalReferenceHeadInstaller(species,()=>{});
  const open=()=>{
    m.current='locker';m._scr=m._scr_locker();body.appendChild(m._scr.el);m._setFocus(m._scr.initial());m._scr.afterMount();
    const scr=m._scr;
    return {
      scr,
      cards:section=>scr.el.querySelectorAll('.iw-ltile').filter(x=>x._sec.key===section),
      photoKeys:section=>scr.el.querySelectorAll('.iw-ltile').filter(x=>x._sec.key===section).map(x=>new URL(x.querySelector('img').attrs.src).pathname.split('/').at(-1)),
    };
  };
  const leave=()=>{const s=m._scr;m.current='main';s.destroy();m._scr=null;};
  if(preloaded)install();
  return {open,leave,m,profile,save,show,render,photos,focus,install};
}

const chosen = { species:'inkling',hair:0,skin:2,eyes:3,brows:0,outfit:1,hat:1,
  referenceHair:'012',referenceHairSpecies:'inkling',referenceHairFallback:0 };
const card = (v,slot) => v.cards('hair').find(x=>x._sec.pack?.[x._i]?.slot===slot);

for (const device of ['touch','kbm']) test('live Locker adds late Inkling PNG choices without changing saved look ('+device+')', () => {
  const f=rig({style:chosen, device});
  const v=f.open();
  const original=v.cards('hair');
  assert.equal(original.length,8);
  assert.match(v.photoKeys('hair')[0],/^stock-/);
  const oldFocus=original[1]; // native slot 1 corresponds to reference slot 007
  f.m._setFocus(oldFocus);
  const keepSpecies=v.cards('species'),keepPresets=v.cards('_presets');
  f.install();
  assert.equal(v.cards('hair').length,16);
  assert.equal(f.m._focus,card(v,'007'));
  assert.equal(v.cards('hair').filter(x=>x.classList.contains('is-on'))[0],card(v,'012'));
  assert.match(v.photoKeys('hair')[0],/^pack-inkling-hair-012\.png$/);
  assert.deepEqual(v.cards('species'),keepSpecies);
  assert.deepEqual(v.cards('_presets'),keepPresets);
  assert.equal(v.cards('hair')[0].parent.parent.querySelector('.iw-lsec__title').children[1].textContent,'16 OPTIONS');
  assert.equal(f.profile.style,chosen);assert.equal(f.save.length,0);assert.equal(f.render.length,0);
  assert.equal(f.show.length,1,'no second pedestal request on catalogue availability');
  card(v,'015').dispatchEvent(new Event('click'));
  assert.equal(f.profile.style.referenceHair,'015');
  assert.equal(f.profile.style.hat,chosen.hat);
  assert.equal(f.profile.style.outfit,chosen.outfit);
  assert.equal(f.save.length,1);assert.equal(f.render.length,1);
  f.leave();
  const reopened = f.open();
  assert.equal(reopened.cards('hair').find(x=>x.classList.contains('is-on')),card(reopened,'015'));
});

test('other species/duplicate registrations leave the active hair catalog and photos untouched', () => {
  const f=rig({device:'touch'}), v=f.open(), options=v.cards('hair');
  f.install('octoling');
  assert.deepEqual(v.cards('hair'),options);
  f.install('inkling');
  assert.equal(v.cards('hair').length,16);
  const after=v.cards('hair'), created=f.photos.length;
  f.install('inkling');
  assert.deepEqual(v.cards('hair'),after);
  assert.equal(f.photos.length,created);
  assert.equal(f.render.length,0);assert.equal(f.save.length,0);
});
test('Octoling changes 8 stock images to the same 8 available reference slots without touching equipment', () => {
  const f=rig({style:{...chosen,species:'octoling',referenceHair:'000',referenceHairSpecies:'octoling'}});
  const v=f.open();
  assert.equal(v.photoKeys('hair').length,8);
  assert.match(v.photoKeys('hair')[0],/^stock-octoling/);
  f.install('octoling');
  assert.equal(v.photoKeys('hair').length,8);
  assert.match(v.photoKeys('hair')[0],/^pack-octoling-hair-004\.png$/);
  assert.equal(f.save.length,0);assert.equal(f.render.length,0);
});
test('registration while the face tab is active keeps its card/input owners; normal hair-tab return uses the pack', () => {
  const f=rig(), v=f.open();
  v.scr.onNav('tab_next');const eyes=v.cards('eyes'),brows=v.cards('brows');assert(eyes.length&&brows.length);
  f.install();
  assert.deepEqual(v.cards('eyes'),eyes);assert.deepEqual(v.cards('brows'),brows);
  v.scr.onNav('tab_prev');
  assert.equal(v.cards('hair').length,16);
  assert.equal(f.save.length,0);assert.equal(f.render.length,0);
});
test('a detached old hair callback cannot save a style after the catalog changes', () => {
  const f=rig(),v=f.open(),retired=v.cards('hair')[3];
  f.install();
  assert.equal(retired.isConnected,false);
  retired.dispatchEvent(new Event('click'));
  assert.equal(f.save.length,0);
  assert.equal(f.render.length,0);
});
test('untaken native/ready catalogs and a locker retired before registration do not get new work', () => {
  const ready=rig({preloaded:true}),live=ready.open();assert.equal(live.cards('hair').length,16);
  const readyCards=live.cards('hair');ready.install();assert.deepEqual(live.cards('hair'),readyCards);
  const f=rig(),old=f.open(),before=old.cards('hair');f.leave();f.install();
  assert.deepEqual(old.cards('hair'),before);
  assert.equal(f.save.length,0);assert.equal(f.render.length,0);
  assert.equal(f.open().cards('hair').length,16);
});

test('late registration cannot steal a touch that began on a native hair tile; normal tab change uses the new pack', () => {
  const f=rig(),v=f.open(),nativeCards=v.cards('hair'), pending=nativeCards[3];
  pending.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'touch'}));
  f.install();
  assert.deepEqual(v.cards('hair'),nativeCards,'contact and visible menu must remain connected until an ordinary tab change');
  assert.equal(f.save.length,0);assert.equal(f.render.length,0);
  pending.dispatchEvent(new Event('click'));
  assert.equal(f.profile.style.hair,3,'exact same original native intent');
  assert.equal(f.save.length,1);assert.equal(f.render.length,1);
  v.scr.onNav('tab_next');v.scr.onNav('tab_prev');
  assert.equal(v.cards('hair').length,16);
  assert.equal(f.save.length,1);assert.equal(f.render.length,1,'opening the pack cannot create extra right poses');
  assert.equal(card(v,'001').classList.contains('is-on'),true,'current native pick maps to its exact reference slot');
});
