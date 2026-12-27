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

// Each import has its own module instance, as in two tabs. The Storage mock
// intentionally permits a second writer during recovery, between separate calls.
async function sharedSafety(run) {
  const [a, b] = await Promise.all([1, 2].map(i => import('../../local-quality/context-loss.mjs?tab=' + i)));
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map(), resumedPrefix = TIER_KEY + '.resumed.';
  let clock = at, beforeWrite = null, denied = null, deniedRead = null;
  const store = {
    get length() { return values.size; },
    key: i => [...values.keys()][i] ?? null,
    getItem(k) { if (deniedRead?.(k)) throw Error('blocked'); return values.get(k) ?? null; },
    setItem(k, v) {
      beforeWrite?.(k);
      if (denied?.(k)) throw Error('quota exceeded');
      values.set(k, String(v));
    },
    removeItem: k => values.delete(k),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  function canvas(mod, { hidden = false, sinceShown = null, native = true } = {}) {
    const surface = new EventTarget(), doc = { hidden };
    const stop = mod.watchNativeContextLoss(surface, () => native, {
      env: { document: doc }, now: () => clock, shownAt: () => sinceShown === null ? null : clock - sinceShown,
    });
    return {
      lose: () => surface.dispatchEvent(new Event('webglcontextlost')),
      resume: () => surface.__nativeGpuResumed?.(),
      callback: () => surface.__nativeGpuResumed,
      stop,
    };
  }
  try {
    await run({
      a, b, store, tier: () => a.nativeGpuTier(store, clock), raw: () => store.getItem(TIER_KEY), canvas, resumedPrefix,
      advance: ms => { clock += ms; }, before: fn => { beforeWrite = fn; }, deny: fn => { denied = fn; }, denyRead: fn => { deniedRead = fn; },
      receipts: () => [...values.keys()].filter(k => k.startsWith(resumedPrefix)),
    });
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
}

test('a background, recent foreground return, or non-native recovery never writes a tier rollback', async () => {
  for (const options of [{ hidden: true }, { sinceShown: 2500 }, { native: false }])
    await sharedSafety(({ a, b, raw, tier, canvas, receipts }) => {
      const inactive = canvas(a, options), front = canvas(b);
      inactive.lose(); assert.equal(tier(), 0);
      front.lose(); const loss = raw(); assert.equal(tier(), 1);
      inactive.resume(); assert.equal(tier(), 1); assert.equal(raw(), loss); assert.equal(receipts().length, 0);
    });
});

test('identical-time saturated losses are distinct; each recovery takes back only its own successful step', async () => {
  await sharedSafety(({ a, b, store, canvas, raw, tier }) => {
    store.setItem(TIER_KEY, JSON.stringify({ v: 2, tier: 1, at: at - 5000 }));
    const left = canvas(a), right = canvas(b);
    left.lose(); const l = raw(); assert.equal(tier(), 2);
    right.lose(); const r = raw(); assert.equal(tier(), 2);
    assert.notEqual(l, r);
    left.resume(); assert.equal(tier(), 2); assert.equal(raw(), r);
    right.resume(); assert.equal(tier(), 1); assert.equal(raw(), r);
  });
});

test('two live tabs restore in reverse order without copying an old tier over a newer loss', async () => {
  await sharedSafety(({ a, b, raw, tier, canvas, advance }) => {
    const left = canvas(a), right = canvas(b);
    left.lose(); assert.equal(tier(), 1);
    advance(33); right.lose(); assert.equal(tier(), 2); const r = raw();
    right.resume(); assert.equal(tier(), 1); assert.equal(raw(), r);
    left.resume(); assert.equal(tier(), 0); assert.equal(raw(), r);
  });
});

test('a concurrent loss during receipt storage is never overwritten by the older recovery', async () => {
  await sharedSafety(({ a, b, raw, tier, before, canvas, resumedPrefix }) => {
    const left = canvas(a), right = canvas(b);
    left.lose(); const first = raw();
    let second;
    before(key => {
      if (!key.startsWith(resumedPrefix)) return;
      before(null); right.lose(); second = raw();
    });
    left.resume(); assert.notEqual(first, second); assert.equal(raw(), second); assert.equal(tier(), 2);
    right.resume(); assert.equal(tier(), 0); assert.equal(raw(), second);
  });
});

test('an outdated or repeated callback, deletion, and blocked writes cannot remove a newer safety step', async () => {
  await sharedSafety(({ a, b, raw, tier, deny, canvas, advance, receipts, resumedPrefix }) => {
    const left = canvas(a), right = canvas(b);
    left.lose(); const old = left.callback(); advance(10);
    left.lose(); old(); assert.equal(tier(), 2); assert.equal(receipts().length, 0);
    const active = left.callback(); left.resume(); assert.equal(tier(), 1); assert.equal(receipts().length, 1);
    advance(10); right.lose(); const newest = raw(); assert.equal(tier(), 2);
    active(); assert.equal(raw(), newest); assert.equal(tier(), 2); assert.equal(receipts().length, 1);
    deny(k => k.startsWith(resumedPrefix)); right.resume();
    assert.equal(raw(), newest); assert.equal(tier(), 2); assert.equal(receipts().length, 1);
    deny(k => k === TIER_KEY); right.lose();
    assert.equal(right.callback(), null); assert.equal(raw(), newest);
    deny(null); right.lose(); const ended = right.callback(); right.stop(); ended();
    assert.equal(tier(), 2); assert.equal(receipts().length, 1);
  });
});

test('successful single-tab recovery keeps bounded receipts and does not touch unrelated storage', async () => {
  await sharedSafety(({ a, store, canvas, tier, advance, receipts }) => {
    const tab = canvas(a);
    store.setItem('unrelated', 'keep');
    for (let i = 0; i < 80; i++) {
      advance(15000); tab.lose(); assert.equal(tier(), 1);
      tab.resume(); assert.equal(tier(), 0);
    }
    assert.ok(receipts().length <= 32); assert.equal(store.getItem('unrelated'), 'keep');
    advance(15 * 86400000); tab.lose(); assert.equal(tier(), 1); tab.resume(); assert.equal(tier(), 0);
    assert.equal(receipts().length, 1);
  });
});

test('unreadable recovery receipt cannot silently lower an observed native tier', async () => {
  await sharedSafety(({ a, b, canvas, tier, denyRead, resumedPrefix }) => {
    const left = canvas(a), right = canvas(b);
    left.lose(); left.resume(); assert.equal(tier(), 0);
    right.lose(); assert.equal(tier(), 1); right.resume(); assert.equal(tier(), 0);
    denyRead(k => k.startsWith(resumedPrefix));
    assert.equal(tier(), 1, 'keep the persisted safe tier when we cannot verify recovery');
  });
});

test('a malformed or unrelated resume receipt cannot cancel a valid native tier', async () => {
  const id = '1'.repeat(32), day = 86400000;
  await sharedSafety(({ store, tier, resumedPrefix, advance }) => {
    advance(20 * day);
    const now = at + 20 * day, lossAt = now - 2 * day;
    const old = JSON.stringify({ v: 2, tier: 1, at: lossAt - 25 });
    const receipt = { v: 1, at: lossAt, resumedAt: lossAt + 1, previous: old };
    store.setItem(TIER_KEY, JSON.stringify({ v: 2, tier: 2, at: lossAt, id }));
    const key = resumedPrefix + id;
    for (const bad of [
      { at: lossAt, previous: 'garbage' }, { previous: null },
      { at: lossAt - 20 * day, previous: null }, { at: lossAt + 20 * day, previous: null },
      { at: lossAt, previous: '7' }, { ...receipt, v: 2 },
      { ...receipt, at: lossAt - 1 }, { ...receipt, resumedAt: lossAt - 1 }, { ...receipt, resumedAt: now + 1 },
      { ...receipt, previous: 'garbage' }, { ...receipt, previous: '7' }, { ...receipt, previous: null },
      { ...receipt, previous: JSON.stringify({ v: 2, tier: 3, at: lossAt - 1 }) },
      { ...receipt, previous: JSON.stringify({ v: 2, tier: 1, at: lossAt + 1 }) },
      { ...receipt, previous: JSON.stringify({ v: 2, tier: 1, at: lossAt - 14 * day - 1 }) },
      { ...receipt, previous: JSON.stringify({ v: 2, tier: 1, at: lossAt, id }) },
      { ...receipt, previous: JSON.stringify({ v: 2, tier: 1, at: lossAt, id: 'invalid' }) },
    ]) {
      store.setItem(key, JSON.stringify(bad));
      assert.equal(tier(), 2, JSON.stringify(bad));
    }
    store.setItem(key, JSON.stringify(receipt)); assert.equal(tier(), 1);
    // The previous save was still valid at the loss, but then expired.
    for (const age of [13, 14]) {
      store.setItem(key, JSON.stringify({ ...receipt, previous: JSON.stringify({ v: 2, tier: 1, at: lossAt - age * day }) }));
      assert.equal(tier(), 0);
    }
  });
});

test('legacy tiers load normally, but clock rewind cannot activate a future recovery receipt', async () => {
  await sharedSafety(({ a, store, canvas, tier, advance, receipts }) => {
    const tab = canvas(a);
    store.setItem(TIER_KEY, JSON.stringify({ v: 2, tier: '1', at: at - 100 }));
    assert.equal(tier(), 1);
    tab.lose(); assert.equal(tier(), 2); advance(10); tab.resume(); assert.equal(tier(), 1);
    advance(-5); assert.equal(tier(), 2, 'a future resume timestamp is not a verified recovery');
    advance(-10); assert.equal(tier(), 2, 'legacy tier age condition remains unchanged');
    tab.lose(); assert.equal(tier(), 2); advance(-1); tab.resume();
    assert.equal(receipts().length, 1, 'rollback never stores a new receipt if the clock moved backwards');
  });
});

test('an overlong but structurally valid receipt chain retains a conservative safe tier', async () => {
  await sharedSafety(({ store, tier, resumedPrefix }) => {
    const id = i => i.toString(16).padStart(32, '0');
    const loss = i => JSON.stringify({ v: 2, tier: i === 1 ? 1 : 2, at: at - 200 + i, id: id(i) });
    for (let i = 1; i <= 40; i++)
      store.setItem(resumedPrefix + id(i), JSON.stringify({ v: 1, at: at - 200 + i, resumedAt: at - 200 + i, previous: i > 1 ? loss(i - 1) : null }));
    store.setItem(TIER_KEY, loss(2)); assert.equal(tier(), 0, 'short valid chain resolves');
    store.setItem(TIER_KEY, loss(40)); assert.equal(tier(), 2, 'overflow must not be treated as a return to defaults');
  });
});
