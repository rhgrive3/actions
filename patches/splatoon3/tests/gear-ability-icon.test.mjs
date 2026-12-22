import test from 'node:test';
import assert from 'node:assert/strict';
import { ABILITIES } from '../runtime/gear.mjs';
import { GEAR_ABILITY_ICON_IDS, gearAbilityIcon, renderGearAbilityIcon } from '../runtime/gear-ability-icon.mjs';

test('every canonical ability and unset option has its own static vector icon', ()=>{
  assert.deepEqual(new Set(GEAR_ABILITY_ICON_IDS), new Set(Object.keys(ABILITIES)));
  const marks = GEAR_ABILITY_ICON_IDS.map(id=>gearAbilityIcon(id));
  assert.equal(new Set(marks).size, marks.length);
  for (const [i,svg] of marks.entries()) {
    assert.match(svg,/viewBox="0 0 32 32"/,GEAR_ABILITY_ICON_IDS[i]);
    assert.match(svg,/aria-hidden="true" focusable="false"/);
    assert.match(svg,/<(?:path|rect|circle) /);
    assert.match(svg,/<\/svg>$/);
    assert.doesNotMatch(svg,/<(?:text|image|foreignObject|script|style|use)\b|\bhref\s*=|\bon\w+\s*=/i);
  }
});

test('unsupported/malicious IDs cannot produce markup; fallback is plain text', ()=>{
  const doc = {createElementNS(){}};
  const span = {ownerDocument:doc,innerHTML:'',textContent:''};
  assert.equal(renderGearAbilityIcon(span,'runSpeed','fallback'),true);
  assert.equal(span.innerHTML,gearAbilityIcon('runSpeed'));
  for(const bad of ['constructor','__proto__','<img src=x onerror=alert(1)>',null]){
    assert.equal(gearAbilityIcon(bad),'');
    assert.equal(renderGearAbilityIcon(span,bad,'<safe fallback>'),false);
    assert.equal(span.textContent,'<safe fallback>');
  }
  // A legacy DOM fixture deliberately lacking SVG/innerHTML still receives
  // the same marker, including Unicode characters.
  const fixture = {};
  assert.equal(renderGearAbilityIcon(fixture,'swimSpeed','イカ'),false);
  assert.equal(fixture.textContent,'イカ');
});
