import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';
import { makePaintWorld } from './paint-authority-fixture.mjs';

async function replay(f, { own, pitch }) {
  const { paint, V } = makePaintWorld(f, { cell: 0.125 });
  const { G } = f;
  G.settings = {};
  const a = f.make('s3-brush-normal');
  a.lastFire = 10; a.kidT = 4; a.ink = 20;
  a.pos.set(0, 0, 6);
  a.character.root.position.copy(a.pos);
  a.ground.u = 40; a.ground.v = 11;
  if (own) paint.splat(V(0, 0, 6), 1, 0, { instant: true, seed: 0.5 });
  a._surface();
  assert.equal(a.groundTeam, own ? 1 : 0);

  // Hold position and aim fixed. Do not fake any paint, surface, form or
  // refill after frame zero. Product code resolves each step of that chain.
  const brain = { a, _pathRemaining: () => 12, t: 2 }, move = V();
  const cache = { multiActive: true, effOwn: 0.7, nearOwn: 0.39,
    sampledMidOwn: 0.9, nearUnpainted: true, effEnemy: 0 };
  const result = { paint: null, dive: null, gain: null, target: null, spends: 0 };
  for (let frame = 1; frame <= 180; frame++) {
    a.aimPitch = pitch;
    a.aimPoint.copy(a.pos).add(V(0, pitch < 0 ? 0 : 1.05, pitch < 0 ? 1.3 : 12));
    a.intent.fire = false; a.intent.squid = false; a.intent.move.copy(move);
    f.applyBrushTurfPaint(brain, G, a, 1 / 60, move, false, 0, a.ink / 100,
      { cache, wantPaintNow: true, timeLeft: 30 });
    const ink = a.ink;
    G.time += 1 / 60; a.update(1 / 60); G.projectiles.update(1 / 60);
    if (a.groundTeam === 1) result.paint ??= frame;
    if (a.submerged) {
      assert.equal(a.form, 'squid');
      result.dive ??= frame;
      if (a.ink > ink + 1e-8) result.gain ??= frame;
    }
    if (a.ink < ink - 1e-8) result.spends++;
    if (a.ink >= 64) { result.target = frame; break; }
  }
  return result;
}

test('Octobrush actual paint, squid entry and ink fill on dry ground versus own ink', async t => {
  const options = { fullRuntime: true, productionComposition: true, realProjectiles: true,
    vmMathRandom: () => 0.5,
    extraExports: "export {applyBrushTurfPaint} from './patches/splatoon3/runtime/bot-ai-brush.mjs';" };
  const current = await fixture(options);
  const results = [];
  for (const scene of [{own:false,pitch:0},{own:false,pitch:-0.35},{own:true,pitch:0}]) {
    results.push(await replay(current, scene));
  }
  const [level, down, own] = results;
  t.diagnostic(JSON.stringify({ variant: 'candidate', level, down, own }));
  assert.ok(level.paint < level.dive && level.dive < level.gain && level.gain < level.target);
  assert.ok([level.paint, level.dive, level.gain, level.target, down.gain, down.target].every(Number.isFinite));
  assert.ok(down.spends === 1 && down.gain < level.gain && down.target < level.target);
  assert.deepEqual(own, { paint:1, dive:1, gain:1, target:80, spends:0 });

  // An emitted build supports the current-policy assertion above. Only the
  // source fixture can restore the old dry-ground admission for comparison.
  if (process.env.INKWAVE_BUILT_SITE) return;
  const old = await fixture({ ...options, adaptRuntime(rel, source) {
    if (rel !== 'patches/splatoon3/runtime/bot-ai-brush.mjs') return source;
    const gate = '} else if (inkFrac >= arch.minPaintInk ||';
    assert.equal(source.split(gate).length, 2);
    return source.replace(gate, "} else if ((arch.id !== 'normal' && inkFrac >= arch.minPaintInk) ||");
  } });
  const beforeLevel = await replay(old,{own:false,pitch:0});
  const beforeDown = await replay(old,{own:false,pitch:-0.35});
  t.diagnostic(JSON.stringify({ variant: 'old gate', level: beforeLevel, down: beforeDown }));
  assert.equal(beforeLevel.dive, null);
  assert.equal(beforeLevel.gain, null);
  assert.ok(beforeLevel.spends > 0);
  assert.ok(Number.isFinite(down.target) && Number.isFinite(beforeDown.target) && down.target < beforeDown.target);
  assert.deepEqual(await replay(old,{own:true,pitch:0}), own);
});
