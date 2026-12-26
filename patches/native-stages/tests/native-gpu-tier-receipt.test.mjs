import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeGpuTier, lastNativeContextLoss, watchNativeContextLoss } from '../runtime/native-gpu-budget.mjs';

const TIER_KEY = 'inkwave.nativeGpuSafety', at = 30000;
function contextLoss({ initial = 1, read = 'allow', write = 'allow', hidden = false, sinceShown = null, noStorage = false } = {}) {
  const raw = initial ? JSON.stringify({ v: 2, tier: initial, at: at - 1000 }) : null;
  const store = new Map(raw ? [[TIER_KEY, raw]] : []), notes = [];
  let writes = 0, loss;
  const localStorage = {
    getItem(key) {
      if (key === TIER_KEY && read === 'deny') throw new DOMException('Storage is blocked','SecurityError');
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      if (key === TIER_KEY) {
        writes++;
        if (write === 'deny') throw new DOMException('Storage quota','QuotaExceededError');
        if (write === 'ignore') return;
      }
      store.set(key, String(value));
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:noStorage ? undefined : localStorage});
  try {
    const dialog = { querySelector: () => null, insertBefore: note => notes.push(note.textContent) };
    const document = { hidden, querySelector: () => dialog, createElement: () => ({ style: {} }) };
    watchNativeContextLoss({addEventListener(type,fn){assert.equal(type,'webglcontextlost');loss=fn;}},()=>true,{
      env:{document},now:()=>at,shownAt:()=>sinceShown===null ? null : at-sinceShown,
    });
    loss();
    // Same storage lookup used by buildNativeWorld for its next load.
    return { receipt:lastNativeContextLoss(), nextTier:nativeGpuTier(undefined,at+100), notes, writes };
  } finally {
    if(previous) Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  }
}

test('a denied write cannot claim the requested stage as the stored tier',()=>{
  for (const initial of [0,1]) {
    const {receipt,nextTier,notes,writes}=contextLoss({initial,write:'deny'});
    assert.equal(nextTier,initial);
    assert.equal(receipt.tier,initial);
    assert.equal(receipt.tierBefore,initial);
    assert.equal(receipt.requestedTier,initial+1);
    assert.equal(receipt.tierStatus,'write-denied');
    assert.match(notes[0],/保存を確認できませんでした/);
    assert.doesNotMatch(notes[0],/描画負荷を抑える設定を保存しました/);
    assert.equal(writes,1);
  }
});

test('without readable evidence, a write attempt is not a verified reduction',()=>{
  const noStore=contextLoss({noStorage:true});
  assert.equal(noStore.receipt,null);
  assert.equal(noStore.nextTier,0);
  assert.match(noStore.notes[0],/保存を確認できませんでした/);
  const unreadable=contextLoss({read:'deny'});
  assert.equal(unreadable.receipt.tier,null,'not a measured zero');
  assert.equal(unreadable.receipt.tierBefore,null);
  assert.equal(unreadable.receipt.tierStatus,'unconfirmed');
  assert.equal(unreadable.nextTier,0,'world loader still uses its existing safe default');
  assert.match(unreadable.notes[0],/保存を確認できませんでした/);
  const ignored=contextLoss({write:'ignore'});
  assert.equal(ignored.receipt.tier,1);
  assert.equal(ignored.receipt.tierStatus,'unconfirmed');
  assert.equal(ignored.nextTier,1);
});

test('a verified step, an already saturated tier and background losses remain distinct',()=>{
  const advanced=contextLoss();
  assert.equal(advanced.receipt.tier,2);
  assert.equal(advanced.nextTier,2);
  assert.equal(advanced.receipt.tierStatus,'saved');
  assert.match(advanced.notes[0],/描画負荷を抑える設定を保存しました.*段階 2\/2/);
  const saturated=contextLoss({initial:2});
  assert.equal(saturated.nextTier,2);
  assert.equal(saturated.receipt.tierStatus,'already-max');
  assert.match(saturated.notes[0],/すでに最も軽い安全段階/);
  assert.doesNotMatch(saturated.notes[0],/描画負荷を抑える設定を保存しました/);
  for(const background of [{hidden:true},{sinceShown:2000}]){
    const missed=contextLoss(background);
    assert.equal(missed.writes,0);
    assert.equal(missed.nextTier,1);
    assert.equal(missed.receipt.tier,1);
    assert.equal(missed.receipt.requestedTier,null);
    assert.equal(missed.receipt.tierStatus,'skipped-background');
    assert.match(missed.notes[0],/画質は下げません/);
  }
});
