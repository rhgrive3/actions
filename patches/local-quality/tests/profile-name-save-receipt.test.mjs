import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { makeUiTranslator, UI_EN, UI_JA } from '../../splatoon3/runtime/ui-strings.mjs';

const data = path => readFileSync(new URL('../../../inkwave-public/src/' + path, import.meta.url), 'utf8');
const main = adaptBuildSource('src/main.js', data('main.js'));
const menus = adaptBuildSource('src/ui/menus.js', data('ui/menus.js'));
const measure = (src, from, to) => {
  const i = src.indexOf(from), j = src.indexOf(to, i + from.length);
  assert.ok(i >= 0 && j > i, from);
  return src.slice(i, j);
};
const mainCode = measure(main, '  _menuApi() {', '\n  _setSettings(');
const nameCode = measure(menus, '  _nameRow() {', '\n  _scr_locker()');
const forwardCode = measure(menus, '  handleKey(e) {', '\n  _modalBlocksKeys()');
const jsonWriter = main.match(/^function saveJSON.*$/m)?.[0];
const safeCall = data('ui/ui-util.js').match(/^export (function safeCall.*)$/m)?.[1];
assert.ok(jsonWriter && safeCall, 'exercise the composed writer and real call result');

function rig(lang = 'en') {
  const key = 'inkwave.profile', profile = { name:'Player', xp:100, matches:5, wins:2, ink:297,
    weapon:'shooter', style:{hair:1} };
  const settings = {quality:'high'}, local = {...profile};
  let denyRead = false, denyWrite = false, raw = JSON.stringify(profile), writes = 0, reads = 0;
  const log = { sounds:[], toasts:[], changes:[] }, document = {activeElement:null};
  const h = (tag, attrs) => {
    const classes = new Set(), listeners = new Map();
    return {tagName:tag.toUpperCase(), value:attrs?.value, dataset:{},
      classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},
      addEventListener:(event,fn)=>listeners.set(event,fn), select(){},
      focus(){document.activeElement=this;listeners.get('focus')?.();},
      blur(){document.activeElement=null;listeners.get('blur')?.();},
      key(key,opts={},forward){const e={key,code:key,...opts,
        preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
        if(forward)forward(e);else listeners.get('keydown')?.(e);return e;}
    };
  };
  const storage = {
    getItem(k){assert.equal(k,key);reads++;if(denyRead)throw Error('SecurityError');return raw;},
    setItem(k,v){assert.equal(k,key);writes++;if(denyWrite)throw Object.assign(Error('full'),{name:'QuotaExceededError'});raw=v;}
  };
  const source = `${jsonWriter}\n${safeCall}\n({ Game:class{${mainCode}}, Menus:class{${nameCode}${forwardCode}} })`;
  const {Game,Menus} = vm.runInNewContext(source,{
    VERSION:'test', WEAPONS:{}, WEAPON_ORDER:[], SPECIALS:{}, SUB:{}, MAPS:[], DIFFICULTY:{},
    localStorage:storage, h, GLYPHS:{}, LANG:lang, document, setTimeout:()=>0, console,
    tu:makeUiTranslator(text=>(lang==='ja'?UI_JA:UI_EN)[text]??text,UI_JA,lang==='ja'),
    restartAnim:(el,c)=>el.classList.add(c), PROGRESSION:{xpForLevel:()=>0},
  });
  const game = Object.assign(new Game(),{profile:local,settings});
  const api = game._menuApi(), menus = Object.assign(new Menus(),{
    api, current:'locker', _profile:()=>api.getProfile(),
    el:{contains:el=>el===document.activeElement}, _bind(){}, _setFocus(){},
    _sfx:e=>log.sounds.push(e), toast:(t,o)=>log.toasts.push([t,o.kind]),
  });
  function mount(screen='locker') {
    menus.current=screen; const row=menus._nameRow(), input=row._input;
    row._onChange=n=>log.changes.push(n);
    return {row,input,submit(value,button='Enter',forwarded=false){
      input.focus();input.value=value;
      if(button===null){input.blur();return;}
      return input.key(button,{},forwarded ? e=>menus.handleKey(e):undefined);
    }};
  }
  return {profile,game,settings,api,local,mount,log,
    get stored(){return JSON.parse(raw);}, get reads(){return reads;}, get writes(){return writes;},
    denyReads:(v=true)=>{denyRead=v;}, denyWrites:(v=true)=>{denyWrite=v;},
    setStored:v=>{raw=JSON.stringify(v);}, setRaw:v=>{raw=v;}};
}

test('quota failure leaves the committed name intact and permits retrying the same normalized draft',()=>{
  const f=rig(), u=f.mount();f.denyWrites();
  u.submit('  新しい   名前  ','NumpadEnter');
  assert.equal(f.local.name,'Player');assert.equal(f.stored.name,'Player');
  assert.equal(u.input.value,'新しい 名前');assert.equal(u.input.dataset.orig,'Player');
  assert.deepEqual(f.log.sounds,['ui_error']);assert.deepEqual(f.log.changes,[]);
  assert.deepEqual(f.log.toasts,[['Could not save the name. Please try again.','error']]);
  assert.equal(u.row.classList.contains('is-saved'),false);
  f.denyWrites(false);u.input.focus();u.input.blur();
  assert.equal(f.stored.name,'新しい 名前');assert.equal(u.input.dataset.orig,'新しい 名前');
  assert.deepEqual(f.log.changes,['新しい 名前']);assert.deepEqual(f.log.sounds,['ui_error','ui_confirm']);
  assert.equal(f.writes,2);
});
test('a failed blur and forwarded retry after reopening the online row still use the committed baseline',()=>{
  const f=rig('ja'), u=f.mount('online');f.denyWrites();
  u.submit('Reopen',null);assert.equal(f.log.changes.length,0);
  assert.match(f.log.toasts[0][0],/保存できません/);
  const remount=f.mount('online');assert.equal(remount.input.value,'Player');
  f.denyWrites(false);remount.submit(' Reopen ','NumpadEnter',true);
  assert.equal(f.stored.name,'Reopen');assert.deepEqual(f.log.changes,['Reopen']);assert.equal(f.writes,2);
});
test('failure after a prior success clears the old confirmation marker and cannot announce the rejected name',()=>{
  const f=rig(),u=f.mount();u.submit('First');assert.equal(u.row.classList.contains('is-saved'),true);
  f.denyWrites();u.submit('Second');
  assert.equal(f.stored.name,'First');assert.equal(f.local.name,'First');assert.equal(u.input.dataset.orig,'First');
  assert.equal(u.row.classList.contains('is-saved'),false);assert.deepEqual(f.log.changes,['First']);
  assert.deepEqual(f.log.sounds,['ui_confirm','ui_error']);
});
test('confirmed names preserve latest persisted profile data, do not replace the live profile and avoid a no-op write',()=>{
  const f=rig(), originalSettings=f.game.settings;
  const latest={...f.profile,xp:620,matches:7,wins:3,ink:901,style:{hair:4},weapon:'roller',forwardFlag:7};
  f.setStored(latest);
  assert.equal(f.api.setProfileName('Local'),true);
  assert.deepEqual(f.stored,{...latest,name:'Local'});
  assert.equal(f.game.profile,f.local);assert.equal(f.game.profile.xp,100);
  assert.equal(f.game.settings,originalSettings);assert.deepEqual(f.game.settings,{quality:'high'});
  f.denyWrites();assert.equal(f.api.setProfileName('Local'),true);assert.equal(f.writes,1);
});
test('denied localStorage reads cannot clobber a profile and invalid/missing records can still migrate',()=>{
  const f=rig();f.denyReads();assert.equal(f.api.setProfileName('Denied'),false);
  assert.equal(f.writes,0);assert.equal(f.local.name,'Player');assert.equal(f.stored.name,'Player');
  for(const raw of ['{','null','[]',null]){
    const g=rig();g.setRaw(raw);assert.equal(g.api.setProfileName('Recovery'),true);
    assert.deepEqual(g.stored,{...g.profile,name:'Recovery'});assert.equal(g.writes,1);
  }
});
test('blank, cancel and composing inputs do not persist or emit confirmation before an ordinary key',()=>{
  const f=rig(),u=f.mount();
  u.submit('   ');assert.equal(u.input.value,'Player');
  u.submit('discard','Escape');assert.equal(u.input.value,'Player');
  u.input.focus();u.input.value='日本語';
  const e=u.input.key('Enter',{isComposing:true});assert.equal(e.stopped,true);assert.equal(e.prevented,undefined);
  assert.equal(f.writes,0);assert.deepEqual(f.log.changes,[]);
  u.input.key('Enter');assert.equal(f.stored.name,'日本語');assert.deepEqual(f.log.changes,['日本語']);
});
