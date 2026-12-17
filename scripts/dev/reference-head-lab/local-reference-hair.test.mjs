import assert from 'node:assert/strict';
import test from 'node:test';
import {
  beginLocalOctolingHead, hasLocalReferenceHair,
  registerLocalOctolingHeadInstaller, registerLocalReferenceHeadInstaller,
} from '../../../inkwave-public/src/game/octoling-local-model.js';

const ink = (referenceHair, referenceHairSpecies = 'inkling') =>
  ({ species: 'inkling', referenceHair, referenceHairSpecies });
const oct = (referenceHair, referenceHairSpecies = 'octoling') =>
  ({ species: 'octoling', referenceHair, referenceHairSpecies });

test('archive slots cover sixteen Inkling and eight Octoling entries without overlap bleed', () => {
  for (let i=0;i<16;i++) assert.ok(hasLocalReferenceHair(ink(String(i).padStart(3,'0'))));
  for (let i=0;i<8;i++) assert.ok(hasLocalReferenceHair(oct(String(i).padStart(3,'0'))));
  for (const v of ['016','099','../001','007/abc',7,null]) assert.equal(hasLocalReferenceHair(ink(v)),false);
  assert.equal(hasLocalReferenceHair(oct('008')),false);
  assert.equal(hasLocalReferenceHair(ink('002','octoling')),false);
  assert.equal(hasLocalReferenceHair(oct('002','inkling')),false);
});

test('stock does not load assets, historical Octoling installer still works, and disposed models never mount', async () => {
  assert.equal(beginLocalOctolingHead({style:oct('002')}),null);
  assert.throws(()=>registerLocalReferenceHeadInstaller('not-a-species',()=>{}),TypeError);
  assert.throws(()=>registerLocalReferenceHeadInstaller('inkling',null),TypeError);
  const seen=[];
  registerLocalOctolingHeadInstaller(c=>seen.push(c.style.species));
  registerLocalReferenceHeadInstaller('inkling',c=>seen.push(c.style.species));
  assert.equal(beginLocalOctolingHead({style:{species:'inkling',hair:2}}),null);
  await beginLocalOctolingHead({style:ink('015')});
  await beginLocalOctolingHead({style:{species:'octoling',hair:4}});
  const c={style:ink('000')};
  const request = beginLocalOctolingHead(c);
  c._sourceMotionDisposed=true;
  await request;
  assert.deepEqual(seen,['inkling','octoling']);
});
