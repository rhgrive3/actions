import { installTeamSignals } from './team-signals.mjs';
import { installS3ReticleLook } from './s3-reticle-look.mjs';
import {recordSpecialDeviceAction} from '../../network-replication/special-device-contact-proof.mjs';
import {bindCatalogueActionPayload} from '../../network-replication/catalogue-action-receipt.mjs';
import { admitDeviceHit } from '../../network-replication/combat-provenance.mjs';
import { isNativeDeviceProbe,withNativeDeviceProbe } from '../../network-replication/native-device-probe.mjs';
import {deferNativeDeviceHit} from '../../network-replication/device-hit-pending.mjs';
import {observeNativeSpecialUse,admitCatalogueSpecial,flushCatalogueSpecials,captureLegacySpecialFrames,withNativeSpecialPlayback,noteNativeSpecialPlayback} from './special-replay-admission.mjs';
import { syncCatalogueKitIcons, bindCatalogueKitIconFocus } from './ui-kit-icons.mjs';
import { hasPendingSubBirthCommit, replayWithSubBirthCommit } from '../../network-replication/sub-birth-commit.mjs';
import { cataloguePayload } from './catalogue-payload.mjs';
export { cataloguePayload } from './catalogue-payload.mjs';
import { recordCatalogueSubBirth } from '../../network-replication/kit-paint-admission.mjs';
import { beakonActorKey } from './all-subs.mjs';
import { observeBeakonTick, withBeakonUseAdmission, clearBeakonUseAdmission } from './beakon-use-admission.mjs';
// catalogue-loadout
// Prototype loadout selection. Choices belong to the actor; shared tuning and
// other players' equipment remain immutable. Native main IDs stay on the wire.
export const CATALOGUE_STORAGE = 'inkwave.catalogue-kit.v1';
export const SUB_NAMES = Object.freeze({ bomb:'スプラッシュボム', suction:'キューバンボム', burst:'クイックボム', curling:'カーリングボム', autobomb:'ロボットボム', fizzy:'タンサンボム', torpedo:'トーピード', inkMine:'トラップ', toxicMist:'ポイズンミスト', pointSensor:'ポイントセンサー', splashWall:'スプラッシュシールド', sprinkler:'スプリンクラー', beakon:'ジャンプビーコン', angleShooter:'ラインマーカー' });
export const SPECIAL_NAMES = Object.freeze({ trizooka:'ウルトラショット', bubbler:'グレートバリア', zipcaster:'ショクワンダー', tentaMissiles:'マルチミサイル', inkjet:'ジェットパック', storm:'アメフラシ', booyahBomb:'ナイスダマ', ultraStamp:'ウルトラハンコ', killerWail:'メガホンレーザー5.1ch', inkVac:'キューインキ', crabTank:'カニタンク', reefslider:'サメライド', tripleInkstrike:'トリプルトルネード', tacticooler:'エナジースタンド', superChump:'デコイチラシ', krakenRoyale:'テイオウイカ', splattercolorScreen:'スミナガシート', waveBreaker:'ホップソナー', tripleSplashdown:'ウルトラチャクチ' });

const CATALOGUE_HELP={tacticooler:'サブを構えて離すとスタンドを投げる。接地後、ヒト状態で近づくとドリンクを受け取る。',tentaMissiles:'照準を合わせて射撃でロックした相手へ発射。',inkjet:'射撃でインク弾、ジャンプで上昇、イカで降下。終了後に発動地点へ戻る。',booyahBomb:'ナイスで充電し、満充電後にサブで投げる。N・パッド下・画面のナイスでも応援できる。',ultraStamp:'射撃を押し続けて連打、ジャンプして射撃で空中振り、サブを構えて離すとハンコを投げる。',zipcaster:'サブで伸びて移動、射撃でメインウェポン。終了後に発動地点へ戻る。',killerWail:'照準で敵を追うレーザーをロック。発動中もメインを使用できる。',crabTank:'射撃で連射、サブで砲撃、イカで球体移動。',reefslider:'走行後に爆発。射撃で早めに停止・爆発。',tripleInkstrike:'6秒以内にサブを構えて離し、3個のマーカーを投げる。発動中はイカになれない。',superChump:'照準で着地点を指定し、射撃でデコイを発射。',krakenRoyale:'イカのまま移動し、ジャンプで攻撃、射撃を溜めて突進。',splattercolorScreen:'サブを構えて離すと前進するシートを投げる。敵が横切るとダメージと視界効果。',waveBreaker:'サブを構えて離すと設置。3回の波が敵をマーキングし、ジャンプで避けられる。',tripleSplashdown:'本体と2つの拳が落下して爆発。拳は別々に壊せる。スーパージャンプ中は本体のみ。'};

let choicesText=null,choicesCache={};
function readChoices() {
  try {
    const text=globalThis.localStorage?.getItem(CATALOGUE_STORAGE)||'{}';
    if(text!==choicesText){const v=JSON.parse(text);choicesCache=v&&typeof v==='object'&&!Array.isArray(v)?v:{};choicesText=text;}
    return choicesCache;
  } catch { return {}; }
}
export function validateCatalogueChoice(choice, SUB, SPECIALS) {
  return !!choice && typeof choice.sub==='string' && typeof choice.special==='string'
    && Object.hasOwn(SUB,choice.sub) && Object.hasOwn(SPECIALS,choice.special)
    && Object.hasOwn(SUB_NAMES,choice.sub) && Object.hasOwn(SPECIAL_NAMES,choice.special);
}
export function applyCatalogueChoice(actor, choice, api) {
  if (!validateCatalogueChoice(choice,api.SUB,api.SPECIALS) || !actor?.weapon) return false;
  const base=api.WEAPONS[actor.weaponId];
  if (!base) return false;
  const changedSub=actor.weapon.sub!==choice.sub;
  const canonical=choice.sub===base.sub&&choice.special===base.special;
  const status=canonical?base.kitStatus:'prototype-custom-kit',reference=canonical?base.kitReference:null;
  const cost=base.specialCost/(actor.s3?.modifiers?.specialCharge||1);
  const previous=actor.s3CatalogueChoice;
  if(canonical)actor.s3CatalogueChoice=null;
  else if(!previous||previous.weaponId!==actor.weaponId||previous.sub!==choice.sub||previous.special!==choice.special)
    actor.s3CatalogueChoice={weaponId:actor.weaponId,sub:choice.sub,special:choice.special};
  if(!changedSub&&actor.weapon.special===choice.special&&actor.weapon.specialCost===cost&&actor.weapon.kitStatus===status&&actor.weapon.kitReference===reference)return true;
  actor.weapon={...actor.weapon,sub:choice.sub,special:choice.special,specialCost:cost,kitStatus:status,kitReference:reference};
  // Native throw resolution caches the selected sub on runner.reset. Keep
  // its release spec coherent, but never reset a held action every frame.
  if(changedSub)actor.weaponRunner?.reset?.();
  return true;
}
export function installCatalogueLoadout(api) {
  const {Actor,Menus,G,SUB,SPECIALS}=api;
  function restore(a) {
    const choice=a.isLocal?readChoices()[a.weaponId]:a.s3CatalogueChoice;
    if(choice&&(!choice.weaponId||choice.weaponId===a.weaponId))applyCatalogueChoice(a,choice,api);
    else if(choice)a.s3CatalogueChoice=null;
  }
  for(const method of ['reset','setWeapon','s3RefreshGear']) {
    const native=Actor.prototype[method];
    if(!native)continue;
    Actor.prototype[method]=function(...args){const result=native.apply(this,args);restore(this);return result;};
  }
  // Conditional gear refresh may rebuild specialCost while a custom kit is
  // equipped. Preserve the native multiplier on every owner's fixed update.
  const update=Actor.prototype.update;
  Actor.prototype.update=function(...args){restore(this);const result=update.apply(this,args);restore(this);return result;};
  const render=Menus.prototype._scr_loadout;
  Menus.prototype._scr_loadout=function(...args){
    const screen=render.apply(this,args), body=screen.el.querySelector('.iw-loadout__body')||screen.el;
    const panel=document.createElement('fieldset');panel.className='s3-catalogue';
    // Layout and look: .s3-gear .s3-catalogue in ui.css (game panel, 44px controls).
    const legend=document.createElement('legend');legend.textContent='本家セット / カスタム';panel.append(legend);
    const note=document.createElement('p');note.textContent='標準はスプラトゥーン3 Ver.11.3.0のブキセット。変更するとカスタムになります。各技の挙動には未検証部分があります。';panel.append(note);
    const selectors={};
    for(const [field,names,registry,title] of [['sub',SUB_NAMES,SUB,'サブウェポン'],['special',SPECIAL_NAMES,SPECIALS,'スペシャル']]){
      const label=document.createElement('label');label.textContent=title+' ';
      const select=document.createElement('select');select.setAttribute('aria-label',title);
      for(const [id,name] of Object.entries(names)){if(!registry[id])throw new Error('Missing playable catalogue entry: '+id);const o=document.createElement('option');o.value=id;o.textContent=name;select.append(o);}
      select.addEventListener('keydown',e=>e.stopPropagation());
      select.addEventListener('change',()=>save());selectors[field]=select;label.append(select);panel.append(label);
    }
    const help=document.createElement('p');help.setAttribute('aria-live','polite');panel.append(help);
    const gear=screen.el.querySelector('details.s3-gear');
    const reset=document.createElement('button');reset.type='button';reset.textContent='標準セットに戻す';
    const ownsReset=()=>this.current==='loadout'&&this._scr===screen&&!this._modal&&(!gear||gear.open);
    reset.addEventListener('keydown',e=>{
      if (!['Enter', 'NumpadEnter', ' ', 'Tab'].includes(e.key)) return;
      // The native button keeps its default. A retired panel can still have
      // browser focus while an outgoing transition removes its DOM.
      e.stopPropagation();
      if (e.key!=='Tab'&&!ownsReset()) e.preventDefault();
    });
    reset.addEventListener('click',()=>{if(ownsReset())save(true);});panel.append(reset);
    if(gear){const summary=gear.querySelector('summary');if(summary)summary.textContent='サブ・スペシャル・ギア';gear.insertBefore(panel,summary?.nextSibling||null);}else body.append(panel);
    const current=()=>this.api.getLoadout?.().weapon||this._loadout().weapon;
    function sync(){const id=current(),base=api.WEAPONS[id],saved=readChoices()[id];if(!base)return;
      const choice=validateCatalogueChoice(saved,SUB,SPECIALS)&&(saved.sub!==base.sub||saved.special!==base.special)?saved:null;
      selectors.sub.value=choice?.sub||base.sub;selectors.special.value=choice?.special||base.special;
      const sub=SUB[selectors.sub.value],sp=SPECIALS[selectors.special.value];
      // The detail chips belong to the shown weapon; while another weapon is previewed (compare)
      // they must keep that weapon's own kit instead of the equipped weapon's choice.
      const chips=body.querySelector('.iw-wd.is-compare')?[]:body.querySelectorAll('.iw-kit');
      if(chips[0]?.querySelector('b'))chips[0].querySelector('b').textContent=sub?.name||'';
      if(chips[1]?.querySelector('b'))chips[1].querySelector('b').textContent=sp?.name||'';
      syncCatalogueKitIcons(chips, selectors.sub.value, selectors.special.value, api);
      const previous=screen._equippedKit;
      if(previous?.id!==id||previous.sub!==selectors.sub.value||previous.special!==selectors.special.value){
        screen._equippedKit={id,sub:selectors.sub.value,special:selectors.special.value,api};
        screen._zevantEquipped?.(true);
      }
      note.textContent=(choice?'カスタムセット':'本家標準セット（Ver.11.3.0）')+' / 必要スペシャルポイント: '+base.specialCost+'p。技の挙動には未検証部分があります。';
      help.textContent=(sub?.blurb||'サブボタンを押して構え、離すと使用。')+' '+(CATALOGUE_HELP[selectors.special.value]||sp?.blurb||'ゲージが満タンでスペシャルボタン。');
    }
    function save(standard=false){const id=current(),choices={...readChoices()},base=api.WEAPONS[id],choice={sub:selectors.sub.value,special:selectors.special.value};
      if(standard||!validateCatalogueChoice(choice,SUB,SPECIALS)||(choice.sub===base.sub&&choice.special===base.special))delete choices[id];else choices[id]=choice;
      try{globalThis.localStorage?.setItem(CATALOGUE_STORAGE,JSON.stringify(choices));}catch{}
      const actor=G.match?.local||G.local;if(actor?.isLocal&&(!G.match||G.match.attract)){actor.s3CatalogueChoice=null;actor.setWeapon(actor.weaponId);}
      sync();
    }
    bindCatalogueKitIconFocus(screen, sync);
    // Screen listeners are removed together with their screen DOM.
    body.addEventListener('click',()=>queueMicrotask(sync));
    sync();
    return screen;
  };
}

// catalogue-network
const packetLife=a=>Math.max(a?.net?.lastLife||0,a?.netLife||0);
const packetSafe=n=>Number.isSafeInteger(n)&&n>=0&&n<1e9;
const categories=['sub','special'];
// Catalogue packets use the same sequenced owner timeline as native attacks.
// Array vectors stay arrays, instead of silently disappearing in packEvent.
export function installCatalogueNetwork(api,{replaySub,replaySpecial,replaySplashdown}) {
  const {G,NetMatch,on}=api;
  for(const category of categories)on('all:'+category,event=>{
    const nm=G.netm,actor=event.actor||nm?.byNid?.get(event.actorId),payload=cataloguePayload(event);
    if(!nm||nm.match!==G.match||nm.mute||!actor||actor.remote||actor.owner!==nm.myId
      ||nm.byNid?.get(actor.nid)!==actor||!payload)return;
    const row=nm._rec(['ac',category,actor.nid,packetLife(actor),payload]);
    if(category==='sub'&&payload.phase==='spawn')recordCatalogueSubBirth(nm,event.paintSource,row);
  });
  const replaySpecialPayload=payload=>{
    recordSpecialDeviceAction(G.netm,payload.actor,payload);
    if(payload.id==='booyahBomb'&&payload.action==='activate')payload.actor.s3CatalogueBooyah={activation:payload.activation};
    if(payload.id==='booyahBomb'&&payload.action==='end')payload.actor.s3CatalogueBooyah=null;
    return payload.id==='tripleSplashdown'?replaySplashdown(api,payload):replaySpecial(api,payload);
  };
  const play=NetMatch.prototype._play;
  const playEvent=NetMatch.prototype._playEvent;
  NetMatch.prototype._playEvent=function(name,payload,from){
    const result=playEvent.apply(this,arguments);
    noteNativeSpecialPlayback(this,name,payload,from);
    return result;
  };
  NetMatch.prototype._play=function(from,event){
    if(event?.[1]!=='ac'){
      if(event?.[1]!=='ev'||event[2]!=='special:use')return play.call(this,from,event);
      const previous=this.peers?.get(from)?._lastEventSeq||0;
      return withNativeSpecialPlayback(this,from,event,()=>{
        const result=play.call(this,from,event);
        if(observeNativeSpecialUse(this,from,event,previous))flushCatalogueSpecials(this,api);
        return result;
      });
    }
    if(![6,8].includes(event.length)||!Number.isFinite(event[0])||!categories.includes(event[2])||!packetSafe(event[3])||!packetSafe(event[4]))return;
    const actor=this.byNid?.get(event[3]),payload=cataloguePayload(event[5]);
    if(!actor?.remote||actor.owner!==from||packetLife(actor)!==event[4]||!payload)return;
    const seq=event._netSeq??(event.length===8?event[7]:null),tick=event._netTick??(event.length===8?event[6]:null);
    if(seq!==null&&(!packetSafe(seq)||seq<1||!packetSafe(tick)||seq<=(this.peers?.get(from)?._lastEventSeq||0)))return;
    // Production always supplies the ordered envelope. Legacy direct fixtures
    // are duplicate-guarded by their sender/time/serial instead.
    const key=from+':'+(seq??JSON.stringify(event));
    const seen=this._catalogueSeen||(this._catalogueSeen=new Set());if(seen.has(key))return;
    seen.add(key);while(seen.size>512)seen.delete(seen.values().next().value);
    play.call(this,from,event);
    payload.actor=actor;
    bindCatalogueActionPayload(this,event,payload,actor);
    const id=payload.subId||payload.id;
    const objectHit=payload.phase==='objectHit'||payload.action==='objectHit';
    if(event[2]==='sub'&&['spawn','deploy'].includes(payload.phase)&&(!Object.hasOwn(api.SUB,id)||actor.weapon?.sub!==id))return;
    if(!objectHit&&event[2]==='special'&&!Object.hasOwn(api.SPECIALS,id))return;
    if(event[2]==='special'&&!admitCatalogueSpecial(this,from,actor,event,payload,api,replaySpecialPayload))return;
    if(event[2]==='sub'&&payload.phase==='beakonUseProposal')return withBeakonUseAdmission(this,from,event,payload,()=>replaySub(api,payload));
    if(event[2]==='sub')return hasPendingSubBirthCommit(this,event)
      ? replayWithSubBirthCommit(this,from,event,report=>replaySub(api,payload,report))
      : replaySub(api,payload);
    return replaySpecialPayload(payload);
  };
  // Tick sidecars give a newly joined peer the selected pair before its queued
  // events play, without inventing alternate main IDs or changing packActor.
  const send=NetMatch.prototype._sendTick;
  NetMatch.prototype._sendTick=function(...args){
    const transport=this.s?.tr;if(!transport?.broadcast)return send.apply(this,args);
    const broadcast=transport.broadcast;
    transport.broadcast=message=>{
      if(message?.k==='t'){
        message.ck={};for(const a of this.byNid.values())if(!a.remote&&a.owner===this.myId)
          message.ck[a.nid]=[packetLife(a),a.weapon.sub,a.weapon.special];
      }
      return broadcast.call(transport,message);
    };
    try{return send.apply(this,args);}finally{transport.broadcast=broadcast;}
  };
  const tick=NetMatch.prototype._tick;
  NetMatch.prototype._tick=function(from,message){
    const last=this.peers?.get(from)?.lastTs??-Infinity;
    const result=observeBeakonTick(this,from,message,()=>tick.call(this,from,message));
    captureLegacySpecialFrames(this,from,message,last);
    // Sidecars follow the native accepted watermark, including clock rejection.
    if(!Number.isFinite(message?.ts)||message.ts<=last||this.peers?.get(from)?.lastTs!==message.ts||!message.ck||typeof message.ck!=='object'||Array.isArray(message.ck))return result;
    for(const [nid,pair]of Object.entries(message.ck)){
      const actor=this.byNid?.get(Number(nid));
      if(!actor?.remote||actor.owner!==from||!Array.isArray(pair)||pair.length!==3||pair[0]!==packetLife(actor))continue;
      const choice={sub:pair[1],special:pair[2]};
      if(validateCatalogueChoice(choice,api.SUB,api.SPECIALS))applyCatalogueChoice(actor,choice,api);
    }
    flushCatalogueSpecials(this,api);
    return result;
  };
  const dispose=NetMatch.prototype.dispose;
  NetMatch.prototype.dispose=function(...args){clearBeakonUseAdmission(this);return dispose.apply(this,args);};
}

// catalogue-base-kits
// Original/base variants in WeaponInfoMain 11.3.0. The separate registry lets
// the existing three-kit acceptance receipts retain their original denominator.
export const ADDITIONAL_BASE_KITS=Object.freeze({
  dualies:{main:'Maneuver_Normal_00',sub:'suction',special:'crabTank',specialCost:200},
  blaster:{main:'Blaster_Middle_00',sub:'autobomb',special:'bubbler',specialCost:190},
  splatling:{main:'Spinner_Standard_00',sub:'sprinkler',special:'waveBreaker',specialCost:210},
  slosher:{main:'Slosher_Strong_00',sub:'bomb',special:'tripleInkstrike',specialCost:220},
});
export function completeBaseKits({WEAPONS,SUB,SPECIALS}){
  for(const [main,k]of Object.entries(ADDITIONAL_BASE_KITS))if(!WEAPONS[main]||!SUB[k.sub]||!SPECIALS[k.special])throw new Error('Incomplete base kit '+main);
  for(const [main,k]of Object.entries(ADDITIONAL_BASE_KITS)){
    const w=WEAPONS[main];
    Object.assign(w,{sub:k.sub,special:k.special,specialCost:k.specialCost,kitReference:k.main,
      kitStatus:'verified-base-kit',kitVerifiedSlots:['sub','special'],kitMissingSlots:{}});
    // PR1188 first installs only the mechanics available at that stage. Once
    // the complete catalogue is present, remove the no-longer-true labels.
    for(const stale of [
      'Original INKWAVE kit (not a verified Splatoon 3 kit).',
      'Partial Splatoon 3 kit: verified 11.3.0 slots installed; unsupported slots retain original INKWAVE mechanics.',
      '11.3.0 kit slots installed (mechanics may use explicitly labelled calibrations).'
    ])w.blurb=w.blurb?.replace(stale,'');
    w.blurb=w.blurb?.trim();
  }
}

// catalogue-splashdown
import {gearCurve} from './gear.mjs';
import {tripleSlamFistCenters,tripleSlamFistDamage,tripleSlamFistStamps,FIST_FLAT_IMPACT} from './triple-slam-fists.mjs';
import {createInkFist,disposeSpecialModel} from './special-motion.mjs';
// SpPogo, separate from the original INKWAVE Tidal Slam. Sources are the
// 11.3.0 WeaponSpPogo table and Nintendo 7.2/9.3/11.3 changes. Vertical
// rise height and intermediate path are a collision-aware calibration.
export const SPLASHDOWN=Object.freeze({id:'tripleSplashdown',name:'Triple Splashdown',
  riseFrames:60,playerProtectedFrame:50,fistProtectedFrame:55,travelFrames:15,
  fistHp:100,fistDistance:6.54,nearRadius:6.4,farRadius:9.6,paintRadius:10,
  blurb:'Jump and strike with two independently breakable ink fists. During a Super Jump, only the player strikes.',
  status:'11.3.0 endpoints/timing; collision/vertical trajectory/paint clustering calibrated'});
const valid=n=>Number.isFinite(n),safe=n=>Number.isSafeInteger(n)&&n>=0;
const life=a=>Math.max(a?.netLife||0,a?.net?.lastLife||0);
const array=v=>[v.x,v.y,v.z].map(n=>Math.round(n*100)/100);
const INSTALL=Symbol.for('inkwave.catalogue.splashdown');
function serial(a){a._splashdownSerial=(a._splashdownSerial||0)%999999999+1;return a._splashdownSerial;}
function remove(f,G){if(!f.mesh)return;disposeSpecialModel(f.mesh);f.mesh=null;}
function net(api,a,action,activation,pos,extra={}){
  if(!a.remote)api.emit('all:special',{actor:a,id:SPLASHDOWN.id,activation,action,pos:array(pos),seed:activation,...extra});
}
// The attack owns its visible fist for its entire life. A visible collision
// box formerly waited for the optional VFX update to replace it, exposing the
// box at activation, with VFX disabled, and after FX.clear().
function visual(api,pos,owner){if(!api.G.scene)return null;const m=createInkFist(owner.color||api.G.teamColors?.[owner.team],api.THREE);m.name='splashdown-fist-model';m.position.copy(pos);api.G.scene.add(m);return m;}
function poseFist(f,time){if(!f.mesh)return;
  const elapsed=Math.max(0,f.age-SPLASHDOWN.travelFrames/60),fall=Math.max(0,Math.min(1,(elapsed-1)/(FIST_FLAT_IMPACT-1-SPLASHDOWN.travelFrames/60)));
  const side=f.index?1:-1,pop=Math.max(0,Math.min(1,f.age/.18));
  f.mesh.position.copy(f.pos);f.mesh.rotation.set(-.25-(Math.PI/2-.25)*fall,f.yaw,side*.1,'YXZ');
  f.mesh.scale.set((side<0?1.1:-1.1)*pop,1.1*pop,1.1*pop);f.mesh.userData.energy.material.uniforms.age.value=time||0;
}
function spawnFists(api,owner,origin,yaw,activation,ghost=false){
  const p=api.G.projectiles;if(!p)return;
  const targets=tripleSlamFistCenters(origin,yaw);
  for(let index=0;index<2;index++){
    const target=nativeFistTarget(api,origin,targets[index]),start=origin.clone();start.y+=1;
    const f={owner,activation,index,yaw,sourceLife:life(owner),origin:origin.clone(),start,target,pos:start.clone(),age:0,hp:100,ghost,dead:false};
    f.mesh=visual(api,f.pos,owner);poseFist(f,api.G.time);(p._catalogueFists||=[]).push(f);
  }
}
function nativeFistTarget(api,origin,point){
 const target=new api.THREE.Vector3(point.x,point.y,point.z),start=origin.clone();start.y+=1;
 // At 2m clearance fists pass low cover, but stop at tall walls. Every
 // endpoint is projected onto the surface under that particular fist.
 const topStart=start.clone().add(new api.THREE.Vector3(0,1,0)),topEnd=target.clone();topEnd.y=topStart.y;
 if(api.G.physics?.segment){const h=api.G.physics.segment(topStart,topEnd,new api.Hit());if(h.hit)target.copy(h.point).addScaledVector(h.normal,.2);}
 const probe=target.clone();probe.y+=8;
 const floor=api.G.physics?.raycast?.(probe,new api.THREE.Vector3(0,-1,0),20,new api.Hit());if(floor?.hit)target.y=floor.point.y;
 return target;
}
// A plan contains only projected static faces and geometry. Prepare one
// stamp per simulation tick, staggered between the body and the two fists.
// No LOS, damage, random numbers, ownership or ink is committed in flight.
const slamPreparation = new WeakMap();
function stampPosition(THREE,pos,s) {
  return new THREE.Vector3(Math.round((pos.x+s.dx)*100)/100,Math.round((pos.y+.12)*100)/100,Math.round((pos.z+s.dz)*100)/100);
}
function stampSeed(activation,index,s) {
  return ((activation*31+(index+2)*101+Math.round(s.dx*100)+Math.round(s.dz*100))>>>0)%1000/1000;
}
function prepareBurst(api,owner,flight,pos,index) {
  const {G,THREE}=api;
  if(owner.remote||G.netm||!G.level?.native||!G.paint?._prepareSlamStamp||
      G.level.blocks.length!==G.level.staticBlockCount)return;
  let plan=slamPreparation.get(flight);
  if(!plan){
    const radius=gearCurve(owner.s3?.abilityPoints?.specialPower||0,10,11,12);
    plan={radius,stamps:tripleSlamFistStamps(radius),points:[]};
    slamPreparation.set(flight,plan);
  }
  const s=plan.stamps[plan.points.length];
  if(!s)return;
  const at=stampPosition(THREE,pos,s);
  plan.points.push(at);
  G.paint._prepareSlamStamp(at,stampSeed(flight.activation,index,s));
}
function burst(api,owner,pos,activation,index=-1,flight){
  const {G,THREE}=api;
  const ap=owner.s3?.abilityPoints?.specialPower||0,scale=gearCurve(ap,1,1.05,1.1),paintRadius=gearCurve(ap,10,11,12);
  G.fx?.explosion?.(pos,owner.color,9.6*scale);
  if(owner.remote)return;
  const plan=slamPreparation.get(flight);
  const stamps=plan?.radius===paintRadius?plan.stamps:tripleSlamFistStamps(paintRadius);
  let area=0;
  for(let i=0;i<stamps.length;i++){
    const s=stamps[i],actual=stampPosition(THREE,pos,s),prepared=plan?.points[i];
    const at=prepared&&prepared.x===actual.x&&prepared.y===actual.y&&prepared.z===actual.z?prepared:actual;
    if(G.physics?.los&&!G.physics.los(pos,at))continue;
    const seed=stampSeed(activation,index,s);
    area+=G.paint?.splat?.(at,3.74,owner.team,{seed,claimOwner:owner,claimMode:'no-special'})||0;
  }
  owner.addTurfNoSpecial?.(area);
  const spent=new Set();
  for(const v of G.actors||[]){if(!v.alive||v.team===owner.team)continue;const to=v.pos.clone();to.y+=.7;
    const damage=tripleSlamFistDamage(to.distanceTo(pos),scale);if(!damage||G.physics?.los&&!G.physics.los(pos,to))continue;
    const p={owner,team:owner.team,prev:pos,pos:to,vel:to.clone().sub(pos),damage,type:'blast',wid:'tripleSplashdown',s3AllSpecial:'tripleSplashdown',ghost:false};
    const barrier=G.projectiles.kitDefenseCandidate?.(p);if(barrier){const key=barrier.domeId||barrier;if(!spent.has(key)){barrier.onHit();spent.add(key);}continue;}
    G.projectiles.applyHit(owner,v,damage,'tripleSplashdown');
  }
  G.boss?.splash?.(owner,pos,9.6*scale,220,60,'tripleSplashdown');
  net(api,owner,'impact',activation,pos,{index});
}
function fistsStep(api,dt){const list=api.G.projectiles?._catalogueFists||[];
  for(let i=list.length-1;i>=0;i--){const f=list[i];if(f.legacySlam)continue;f.age+=dt;
    if(f.dead||f.hp<=0||f.age>2.5){remove(f,api.G);list.splice(i,1);continue;}
    const travel=.25,elapsed=f.age-travel;
    if(elapsed<0)f.pos.copy(f.start).lerp(f.target,Math.min(1,f.age/travel));
    else{const y=elapsed<1?6.5*Math.sin(Math.min(1,elapsed)*Math.PI/2):Math.max(0,6.5-39*(elapsed-1));f.pos.copy(f.target);f.pos.y+=y+1;}
    if(!f.ghost&&f.age>=.48+.36*f.index&&f.age<FIST_FLAT_IMPACT)prepareBurst(api,f.owner,f,f.target,f.index);
    poseFist(f,api.G.time);
    // 87F is the published flat-ground observation, not an extracted falling
    // law. Keep the attack and its visible model on the same bounded clock.
    if(f.age+1e-10>=FIST_FLAT_IMPACT){if(!f.ghost)burst(api,f.owner,f.target,f.activation,f.index,f);remove(f,api.G);list.splice(i,1);}
  }
}
function hitFist(api,f,shooter,damage){if(f.dead||f.age-.25>=55/60||shooter.team===f.owner.team||!valid(damage)||damage<=0)return false;
  const amount=damage*(shooter.s3?.modifiers?.objectShredder?1.1:1);
  if(f.ghost){if(!f.legacySlam)net(api,shooter,'objectHit',f.activation,f.pos,{ownerNid:f.owner.nid,ownerLife:f.sourceLife,index:f.index,damage:amount});return true;}
  f.hp-=amount;if(f.hp<=0){f.dead=true;if(!f.legacySlam)net(api,f.owner,'fistGone',f.activation,f.pos,{index:f.index});}return true;
}
export function replaySplashdown(api,event){
  if(!event?.actor||event.id!=='tripleSplashdown'||!safe(event.activation)||!Array.isArray(event.pos)||event.pos.length!==3||!event.pos.every(valid))return false;
  const pos=new api.THREE.Vector3(...event.pos),actor=event.actor,list=api.G.projectiles?._catalogueFists||[];
  if(event.action==='objectHit'){
    const target=api.G.netm?.byNid?.get(event.ownerNid);if(!target||target.remote||event.ownerLife!==life(target)||!valid(event.damage)||event.damage<=0||event.damage>2200)return false;
    const f=list.find(f=>f.owner===target&&f.activation===event.activation&&f.index===event.index);if(!f)return false;
    const admitted=admitDeviceHit(api.G.netm,actor,f,event.damage/(actor.s3?.modifiers?.objectShredder?1.1:1),null,event);
    if(!admitted){deferNativeDeviceHit(api.G.netm,actor,event,()=>replaySplashdown(api,event));return false;}
    return !!admitted&&hitFist(api,f,actor,admitted.damage);
  }
  if(event.action==='activate'&&!event.superJump){if(!valid(event.yaw))return false;
    if(list.some(f=>f.owner===actor&&f.activation===event.activation))return false;
    spawnFists(api,actor,pos,event.yaw,event.activation,true);return true;}
  if(event.action==='fistGone'){const f=list.find(f=>f.owner===actor&&f.activation===event.activation&&f.index===event.index);if(f)f.dead=true;return !!f;}
  if(event.action==='impact'){const ap=actor.s3?.abilityPoints?.specialPower||0,scale=gearCurve(ap,1,1.05,1.1);api.G.fx?.explosion?.(pos,actor.color,9.6*scale);return true;}return false;
}
const splashdownDeviceContacts=new WeakMap();
export function installCatalogueSplashdown(api){
  const {Actor,Projectiles,SPECIALS,G,THREE,PLAYER}=api;if(Actor.prototype[INSTALL])return;
  Object.defineProperty(Actor.prototype,INSTALL,{value:true});SPECIALS.tripleSplashdown={...SPLASHDOWN};
  Projectiles.prototype.nativeSpecialSplashdownDeviceContact=function(actor,payload,target,receipt,use,claimTime,options={}){
    if(payload.id!=='tripleSplashdown'||payload.action!=='impact'||!Number.isInteger(payload.index)||payload.index< -1||payload.index>1)return null;
    const activation=(options.actions||[]).find(r=>r.payload.id==='tripleSplashdown'&&r.payload.action==='activate'&&r.payload.activation===payload.activation);
    if(!activation||!Array.isArray(activation.payload.pos)||!activation.payload.pos.every(valid)||!valid(activation.payload.yaw))return null;
    const a=activation.payload,snap=activation.receipt.snapshot,origin=new THREE.Vector3(...a.pos),lag=Math.max(0,activation.receipt.packetTime-activation.receipt.time);
    const lift=a.superJump?0:6.5*Math.sin(Math.min(1,lag)*Math.PI/2);
    if(Math.hypot(origin.x-snap.x,origin.z-snap.z)>.05||!a.superJump&&Math.abs(origin.y+lift-snap.y)>.06)return null;
    const frame=receipt.tick-activation.receipt.tick,wire=new THREE.Vector3(...payload.pos);let at;
    if(payload.index>=0){
      if(a.superJump||Math.abs(frame-Math.round(FIST_FLAT_IMPACT*60))>1)return null;
      at=nativeFistTarget(api,origin,tripleSlamFistCenters(origin,a.yaw)[payload.index]);
      if(at.distanceTo(wire)>.025)return null;
    }else{
      if(a.superJump?!(use.previousSnapshot?.f&32768):frame<60)return null;
      at=new THREE.Vector3(receipt.snapshot.x,receipt.snapshot.y,receipt.snapshot.z);
      if(wire.distanceTo(at)>.035||!a.superJump&&!(receipt.snapshot.f&16)&&frame<=135)return null;
    }
    const scale=gearCurve(use.specialPowerAP||0,1,1.05,1.1),key=`special:${use.seq}:pogo:${payload.index}`;
    if(options.consumedKeys?.has(key))return null;
    const sealed=splashdownDeviceContacts.get(use)?.get(payload.index);if(sealed)return sealed.get(target)||null;
    const contacts=new Map();
    for(const victim of G.actors||[]){
      if(!victim.alive||victim.team===actor.team)continue;
      const to=victim.pos.clone();to.y+=.7;
      const damage=tripleSlamFistDamage(to.distanceTo(at),scale);if(!damage||G.physics?.los&&!G.physics.los(at,to))continue;
      const p={owner:actor,team:actor.team,prev:at,pos:to,vel:to.clone().sub(at),damage,type:'blast',wid:'tripleSplashdown',s3AllSpecial:'tripleSplashdown',ghost:true};
      const barrier=withNativeDeviceProbe(p,()=>this.kitDefenseCandidate?.(p));
      const device=barrier?.object||barrier?.damageTarget;
      if(device&&!contacts.has(device))contacts.set(device,{damage,projectile:p,cause:'Pogo',contactKey:key});
    }
    const contact=contacts.get(target);if(!contact)return null;
    return {...contact,commit(){
      let indexes=splashdownDeviceContacts.get(use);if(!indexes){indexes=new Map();splashdownDeviceContacts.set(use,indexes);}
      // Native remote barriers remain ghosts through this whole burst. The
      // first accepted claim fixes that instantaneous roster before HP changes.
      const previous=indexes.get(payload.index);if(previous&&previous!==contacts)return false;
      indexes.set(payload.index,contacts);return true;
    }};
  };
  const nativeStart=Actor.prototype._startSpecial,nativeUpdate=Actor.prototype._updateSpecial;
  const _splashUp=new THREE.Vector3(0,1,0),_splashFrom=new THREE.Vector3();
  function start(actor,superJump=false){if(actor.remote||!actor.alive||!actor.specialReady?.())return false;
    const activation=serial(actor),origin=actor.pos.clone(),yaw=actor.aimYaw;
    nativeStart.call(actor);actor.specialActive={id:'tripleSplashdown',age:0,phase:superJump?'drop':'rise',activation,origin,superJump,armor:false};
    actor.special=actor.specialCost();
    actor.weaponRunner?.reset?.();actor._setClimb?.(false);actor.form='kid';actor.grounded=false;actor.superJumpState=null;
    actor.character?.trigger?.(superJump?'special_slam':'special_leap');actor.vel.set(0,superJump?-39:0,0);
    if(!superJump)spawnFists(api,actor,origin,yaw,activation);
    net(api,actor,'activate',activation,origin,{yaw,superJump});return true;
  }
  Actor.prototype._startSpecial=function(...args){if(this.weapon?.special!=='tripleSplashdown')return nativeStart.apply(this,args);return start(this);};
  Actor.prototype._updateSpecial=function(dt,...args){const s=this.specialActive;if(s?.id!=='tripleSplashdown')return nativeUpdate.call(this,dt,...args);
    s.age+=dt;const oldY=this.pos.y;
    // Retain a gauge remainder while vulnerable, so native Special Saver can
    // operate on a cancelled activation. No turf from these blasts refills it.
    this.special=this.specialCost()*Math.max(0,1-s.age/(70/60));
    if(!s.superJump&&s.age>=.1&&s.age<1)prepareBurst(api,this,s,s.origin,-1);
    if(!s.superJump&&s.age<1){
      const wantY=s.origin.y+6.5*Math.sin(s.age*Math.PI/2);
      let targetY=s.maxRiseY!==undefined?Math.min(wantY,s.maxRiseY):wantY;
      if(targetY>oldY&&G.physics?.raycast){
        const height=PLAYER?.height??1.45,radius=(PLAYER?.radius??.38)*.85;
        const startY=oldY+Math.min(height*.5,.6),probeDist=targetY+height-startY+.05;
        if(probeDist>0){
          const hit=this._splashCeilHit||(this._splashCeilHit={hit:false,point:new THREE.Vector3(),normal:new THREE.Vector3(),dist:0});
          const offsets=[[0,0],[radius,0],[-radius,0],[0,radius],[0,-radius]];
          let ceilingY=Infinity;
          for(let i=0;i<offsets.length;i++){
            _splashFrom.set(this.pos.x+offsets[i][0],startY,this.pos.z+offsets[i][1]);
            const r=G.physics.raycast(_splashFrom,_splashUp,probeDist,hit,false);
            if(r?.hit&&Number.isFinite(r.point?.y))ceilingY=Math.min(ceilingY,r.point.y-height-.02);
          }
          if(ceilingY<Infinity){
            const capped=Math.max(oldY,ceilingY);
            s.maxRiseY=s.maxRiseY!==undefined?Math.min(s.maxRiseY,capped):capped;
            if(targetY>s.maxRiseY)targetY=s.maxRiseY;
          }
        }
      }
      this.pos.y=targetY;this.vel.y=0;
    }else{
      this.vel.y=-39;
      if(s.phase!=='drop'){s.phase='drop';this.character?.trigger?.('special_slam');}
      const drop=Math.max(0,-this.vel.y*dt);
      if(drop>.2&&G.physics?.groundProbe&&this.ground){
        const foot=PLAYER?.footRadius??.24,steps=Math.min(12,Math.ceil(drop/.2)),subDt=dt/steps;
        for(let i=0;i<steps;i++){
          const stepY=this.pos.y;
          this.pos.addScaledVector(this.vel,subDt);
          G.physics.groundProbe(this.pos.x,this.pos.y,this.pos.z,Math.max(0,stepY-this.pos.y)+.02,.02,foot,this.ground,false);
          this._railFeet?.(this.ground,this.pos.y-.02,stepY+.02);
          if(this.ground.hit&&this.ground.y>=this.pos.y-.02&&this.ground.y<=stepY+.02){
            this.pos.y=this.ground.y;break;
          }
        }
      }else this.pos.addScaledVector(this.vel,dt);
    }
    this._resolve?.(false,oldY,false);
    if(!s.superJump&&s.age<1&&this.contacts?.ceiling){
      s.maxRiseY=s.maxRiseY!==undefined?Math.min(s.maxRiseY,this.pos.y):this.pos.y;
    }
    if(s.phase==='drop'&&(this.grounded||s.age>2.25)){burst(api,this,this.pos,s.activation,-1,s);this.specialActive=null;this.special=0;this.invuln=Math.max(this.invuln||0,.3);}
  };
  const damage=Actor.prototype.damage;
  Actor.prototype.damage=function(...args){const s=this.specialActive;if(s?.id==='tripleSplashdown'&&(s.superJump||s.age>=50/60))return false;return damage.apply(this,args);};
  const jump=Actor.prototype._updateSuperJump;
  if(jump)Actor.prototype._updateSuperJump=function(dt,...args){if(this.weapon?.special==='tripleSplashdown'&&this.superJumpState?.phase==='flight'&&this.intent.special&&this.specialReady?.())return start(this,true);return jump.call(this,dt,...args);};
  const update=Projectiles.prototype.update,clear=Projectiles.prototype.clear,candidate=Projectiles.prototype.kitDefenseCandidate;
  Projectiles.prototype.update=function(dt,...args){const r=update.call(this,dt,...args);if(valid(dt)&&dt>0)fistsStep(api,dt);return r;};
  Projectiles.prototype.clear=function(...args){for(const f of this._catalogueFists||[])remove(f,G);this._catalogueFists=[];return clear.apply(this,args);};
  Projectiles.prototype.kitDefenseCandidate=function(p){let best=candidate?.call(this,p);if(!p?.owner||p.ghost&&!isNativeDeviceProbe(p)||!p.prev||!p.pos)return best;
    if(!this._catalogueFists?.length)return best;
    const delta=p.pos.clone().sub(p.prev),length=delta.length();if(!length)return best;delta.divideScalar(length);
    for(const f of this._catalogueFists||[]){if(f.dead||f.owner.team===p.team||f.age-.25>=55/60)continue;
      const to=f.pos.clone().sub(p.prev),at=Math.max(0,Math.min(length,to.dot(delta))),point=p.prev.clone().addScaledVector(delta,at);
      if(point.distanceTo(f.pos)>1+(p.size||0)||best&&best.distance<=at)continue;
      best={damageTarget:f,distance:at,point,onHit:()=>hitFist(api,f,p.owner,p.damage||0)};
    }return best;};
}

// catalogue-vision
// Screen affects the recipient's world view; HUD and input retain their own
// colours. CSS is a prototype presentation of the sourced 360F colour status.
export function catalogueVisionFilter(actor,time) {
  return actor?.alive && Number.isFinite(actor.s3?.splattercolorUntil)
    && actor.s3.splattercolorUntil>time ? 'grayscale(1) brightness(1.4) contrast(.8)' : '';
}
export function installCatalogueVision({G,Actor,CameraRig}) {
  const update=CameraRig.prototype.update;
  CameraRig.prototype.update=function(...args){const result=update.apply(this,args);
    const local=G.match?.local;
    const canvas=G.renderer?.domElement;if(canvas)canvas.style.filter=catalogueVisionFilter(local,G.time);
    const muffled=!!(local?.alive&&Number.isFinite(local.s3?.splattercolorUntil)&&local.s3.splattercolorUntil>G.time);
    G.audio?.setSplattercolorMuffle?.(muffled);
    return result;
  };
  const reset=Actor.prototype.reset;
  Actor.prototype.reset=function(...args){const result=reset.apply(this,args);if(this.s3){this.s3.splattercolorUntil=0;this.s3.splattercolorMarkUntil=0;}return result;};
}

// Reuse both map surfaces and the native keyboard/touch/gamepad destination
// lane. The prefixed identity distinguishes a Beakon from a Great Barrier.
export function installCatalogueBeakonJumps(api) {
 const {G,Actor}=api,bubblerTargets=G.bigBubblerJumpTargets,bubblerJump=Actor.prototype.superJumpToBubbler;
 const identity=o=>'beakon:'+beakonActorKey(o.owner)+':'+String(o.sourceLife);
 const resolve=(target,team)=>(api.getSubBeakons?.(team)||[]).find(o=>identity(o)===target?.id&&o.seq===target.serial);
 Object.defineProperty(G,'bigBubblerJumpTargets',{configurable:true,value:team=>[
  ...(bubblerTargets?.(team)||[]),...(api.getSubBeakons?.(team)||[]).map(o=>({kind:'bubbler',id:identity(o),serial:o.seq,team:o.team,pos:o.pos,beakon:true}))
 ]});
 Object.defineProperty(Actor.prototype,'superJumpToBubbler',{configurable:true,value:function(target){
  if(!target?.id?.startsWith('beakon:'))return bubblerJump?.call(this,target)||false;
  const o=resolve(target,this.team);if(!o||this.remote||(!this.isLocal&&!this.isBot)||!this.canSuperJump?.())return false;
  if(!this.superJump(o.pos.clone()))return false;
  if(api.useSubBeakon?.(this,o,'reserve')===false){this.superJumpState=null;return false;}
  this.superJumpState.beakonTarget={kind:'bubbler',id:target.id,serial:target.serial,team:this.team};
  this.superJumpState.beakonObject=o;
  return true;
 }});
 const update=Actor.prototype._updateSuperJump;
 Actor.prototype._updateSuperJump=function(...args){
  const state=this.superJumpState,target=state?.beakonTarget;
  if(target&&state.phase==='charge'&&!resolve(target,this.team)){api.useSubBeakon?.(this,state.beakonObject,'cancel');this.superJumpState=null;return;}
  const result=update.apply(this,args);
  if(target&&!this.superJumpState&&this.alive&&this.grounded){const o=resolve(target,this.team);if(o)api.useSubBeakon?.(this,o,'land');}
  return result;
 };
 for(const method of ['reset','splat']){const original=Actor.prototype[method];if(original)Actor.prototype[method]=function(...args){const state=this.superJumpState;if(state?.beakonObject)api.useSubBeakon?.(this,state.beakonObject,'cancel');return original.apply(this,args);};}
}

export function installCatalogueControls({G,PlayerController,HUD,emit,on}) {
 const update=PlayerController.prototype.update;
 PlayerController.prototype.update=function(...args){
  const result=update.apply(this,args),a=this.a,input=this.input;
  const held=!!(input?.down?.('KeyN')||input?.lastDevice==='pad'&&input?.padButton?.(13));
  const edge=held&&!this._catalogueCheerHeld;this._catalogueCheerHeld=held;
  a.intent.booyah=!!(this.enabled&&a.alive&&!this.mapHeld&&!G.match?.paused&&(edge||a._catalogueCheerPending));a._catalogueCheerPending=false;
  if(a.intent.booyah){
   const serial=a._catalogueCheerSeq=(a._catalogueCheerSeq||0)%999999999+1;
   for(const caster of G.actors||[])if(caster.remote&&caster.team===a.team&&caster.specialActive?.id==='booyahBomb'&&caster.s3CatalogueBooyah){
    emit('all:special',{actor:a,id:'booyahBomb',activation:caster.s3CatalogueBooyah.activation,action:'cheer',ownerNid:caster.nid,ownerLife:packetLife(caster),pos:[a.pos.x,a.pos.y,a.pos.z],seed:serial});
   }
  }
  return result;
 };
 const hudUpdate=HUD.prototype.update;
 HUD.prototype.update=function(...args){const result=hudUpdate.apply(this,args);
  if(!this._catalogueCheer&&globalThis.document){const button=document.createElement('button');button.type='button';button.textContent='ナイス (N / ↓)';button.setAttribute('aria-label','ナイスで応援する');
   button.style.cssText='position:absolute;left:50%;top:100px;transform:translateX(-50%);min-height:44px;padding:8px 16px;border-radius:20px;border:2px solid #fff;background:#161224;color:#fff;font:inherit;pointer-events:auto;z-index:8';
   button.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();const a=G.match?.local;if(a)a._catalogueCheerPending=true;});
   this.el.append(button);this._catalogueCheer=button;
  }
  if(this._catalogueCheer){
   // Touch play covers the screen with the look zone (#iw-mobile-controls,
   // z-index 9000) above the HUD, so a HUD button never receives a tap there.
   // While touch controls are active the same button lives in that layer; its
   // pointerdown stops propagation, so the look/move router never sees it.
   const mobile=G.input?.mobile,touch=!!(mobile?.active&&mobile.root),host=touch?mobile.root:this.el,button=this._catalogueCheer;
   if(host&&button.parentNode!==host)host.append(button);
   const label=touch?'ナイス':'ナイス (N / ↓)';if(button.textContent!==label)button.textContent=label;
  }
  // Touch play has the always-present signal pair (team-signals.mjs) whose
  // ナイス uses this same cheer owner; the Booyah-only button stays for keyboard/pad.
  if(this._catalogueCheer){const me=G.match?.local;const off=!!(G.input?.mobile?.active&&G.input.mobile.root)||!this._visible||!me?.alive||!!G.match?.paused||!(G.actors||[]).some(a=>a.alive&&a.team===me.team&&a.specialActive?.id==='booyahBomb');if(this._catalogueCheer.hidden!==off)this._catalogueCheer.hidden=off;}
  return result;
 };
 // Team signals wrap the controller after this Nice owner (installed here, not
 // in the hash-pinned install.mjs) so they read its intent.booyah edge.
 installTeamSignals({G,PlayerController,HUD,on,emit});
 // Shooter / Dualies reticle look and the world-anchored hit flash (presentation only).
 installS3ReticleLook({G,HUD,on});
}
