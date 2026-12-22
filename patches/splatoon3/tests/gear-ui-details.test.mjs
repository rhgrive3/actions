import test from 'node:test';
import assert from 'node:assert/strict';
import { ABILITIES, abilityPoints, emptyLoadout } from '../runtime/gear.mjs';
import { createGearDetails, gearAbilityMarker } from '../runtime/gear-ui-details.mjs';

// DOM contract test with the small subset used by the presentation module.
// Visual/layout and actual Menus integration are validated separately.
class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = new Map(); this.events = new Map(); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.get(k); }
  append(...els) { this.children.push(...els); }
  addEventListener(type, fn) { this.events.set(type, fn); }
  click() { this.events.get('click')?.(); }
  set textContent(value) { this.ownText = value; this.children = []; }
  get textContent() { return (this.ownText || '') + this.children.map(c => c.textContent).join(''); }
  findAll(pred) { return this.children.flatMap(c => [...(pred(c) ? [c] : []), ...c.findAll(pred)]); }
}
const documentFixture = () => ({head:new Element('head'),createElement:tag=>new Element(tag)});
const slots = card => card.findAll(el=>el.attrs.has('data-gear-slot'));
const detail = (doc, piece, loadout, options={}) => createGearDetails(doc,{piece,part:loadout[piece],abilityNames:ABILITIES,abilityPoints:abilityPoints(loadout),...options});

test('empty allocated slots are explicit and editable, not hidden XP/rarity progression', ()=>{
  const doc=documentFixture(), clicks=[];
  const card=detail(doc,0,emptyLoadout(),{onSlot:i=>clicks.push(i)});
  const controls=slots(card);
  assert.deepEqual(controls.map(c=>c.getAttribute('data-gear-slot')),['0','1','2','3']);
  assert.ok(controls.every(c=>c.tagName==='button'&&c.type==='button'&&c.getAttribute('data-ability')==='none'));
  assert.ok(controls.every(c=>c.textContent.includes('なし')&&c.textContent.includes('未設定')));
  assert.equal(controls[0].className.includes('is-primary'),true);
  assert.equal(controls[0].getAttribute('aria-pressed'),'true');
  assert.ok(controls.slice(1).every(c=>c.getAttribute('aria-pressed')==='false'));
  for(const c of controls)c.click();
  assert.deepEqual(clicks,[0,1,2,3]);
  assert.equal(doc.head.children.length,1);
  detail(doc,1,emptyLoadout());
  assert.equal(doc.head.children.length,1,'one CSS install per document');
  assert.ok(!card.textContent.includes('レア度')&&!card.textContent.includes('XP'));
});

test('slot names and equipped AP use canonical gear records and selected slot', ()=>{
  const doc=documentFixture(), l=emptyLoadout();
  l[0].main='runSpeed'; l[0].subs=['runSpeed','inkRecovery','runSpeed'];
  l[1].main='runSpeed';
  const card=detail(doc,0,l,{activeSlot:3,onSlot(){}});
  const controls=slots(card);
  assert.match(controls[0].textContent,/ヒト移動速度アップ.*10 AP/);
  assert.match(controls[3].textContent,/ヒト移動速度アップ.*3 AP/);
  assert.equal(controls[3].getAttribute('aria-pressed'),'true');
  assert.equal(controls[0].getAttribute('aria-pressed'),'false');
  assert.ok(card.textContent.includes('装備全体の合計：26 AP'));
  assert.equal(controls[2].getAttribute('aria-label'),'アタマ 追加 2：インク回復力アップ（3 AP）');
});

test('Splatfest Tee doubles only canonical active extra slots and fixed mains do not claim stackable AP', ()=>{
  const doc=documentFixture(), l=emptyLoadout();
  l[1]={item:'splatfestTee',main:'abilityDoubler',subs:['runSpeed','runSpeed','none']};
  const card=detail(doc,1,l,{activeSlot:1});
  const controls=slots(card);
  assert.ok(card.textContent.includes('フェスT'));
  assert.ok(controls[0].textContent.includes('倍化')&&!controls[0].textContent.includes('10 AP'));
  assert.match(controls[1].textContent,/ヒト移動速度アップ.*6 AP/);
  assert.ok(controls[3].textContent.includes('未設定'));
  assert.match(card.textContent,/装備全体の合計：12 AP/);
  l[2].main='dropRoller'; const shoes=detail(doc,2,l);
  assert.ok(slots(shoes)[0].textContent.includes('専用'));
  assert.ok(!shoes.textContent.includes('装備全体の合計：'));
  l[1].main='ninjaSquid';
  const normal=detail(doc,1,l,{activeSlot:1});
  assert.match(slots(normal)[1].textContent,/3 AP/);
  assert.ok(!slots(normal)[1].textContent.includes('6 AP'));
  assert.match(normal.textContent,/装備全体の合計：6 AP/);
});

test('cosmetic metadata is shown only when supplied; marker covers every canonical ID', ()=>{
  const doc=documentFixture();
  const card=detail(doc,2,emptyLoadout(),{cosmetic:{name:'Test shoe',brand:'Test brand',rarity:2,style:'Test style'}});
  assert.ok(card.textContent.includes('Test shoe'));
  assert.ok(card.textContent.includes('Test brand'));
  assert.ok(card.textContent.includes('★★☆☆☆'));
  assert.ok(card.textContent.includes('Test style'));
  assert.ok(slots(card).every(c=>c.tagName==='span'),'read-only caller does not create buttons');
  for(const [id,name]of Object.entries(ABILITIES)){
    const {text,group}=gearAbilityMarker(id,name);
    assert.ok(text && [...text].length <= 2, id + ': compact circular marker must not wrap');
    assert.ok(['ink','move','special','fixed','empty'].includes(group),id);
  }
  assert.deepEqual(gearAbilityMarker('none',ABILITIES.none),{text:'–',group:'empty'});
});
