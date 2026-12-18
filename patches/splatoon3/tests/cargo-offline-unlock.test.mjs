import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixture } from './source-fixture.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { getNavTopologyCache } from '../runtime/ranked/nav-reachability.mjs';

test('Cargo Terminal is unlocked for offline play and bots while remaining excluded from Boss Battle', async () => {
  const f = await fixture({
    productionComposition: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    extraExports: `
      export { MAPS, OFFLINE_MAPS, mapById, mapOfflineOk, mapNoBots, mapBossOk, noBotsStartBlock } from './inkwave-public/src/config.js';
    `,
  });

  const cargo = f.mapById('cargo');
  assert.ok(cargo, 'cargo must exist in MAPS');
  assert.equal(f.mapOfflineOk('cargo'), true, 'cargo must be playable offline');
  assert.equal(f.mapNoBots('cargo'), false, 'cargo must allow bots');
  assert.equal(f.mapBossOk('cargo'), false, 'cargo must stay excluded from Boss Battle');
  assert.ok(f.OFFLINE_MAPS.some((m) => m.id === 'cargo'), 'OFFLINE_MAPS must include cargo');
  assert.equal(f.noBotsStartBlock({ map: 'cargo', players: [{ team: 0 }] }), null, 'solo/bot online room start must not be blocked on cargo');

  const rawI18n = fs.readFileSync(new URL('../../../inkwave-public/src/i18n.js', import.meta.url), 'utf8');
  const adaptedI18n = adaptBuildSource('src/i18n.js', rawI18n);
  assert.match(adaptedI18n, /cargo:\s*\['カーゴターミナル'/);

  const rawNews = fs.readFileSync(new URL('../../../inkwave-public/src/ui/news.js', import.meta.url), 'utf8');
  const adaptedNews = adaptBuildSource('src/ui/news.js', rawNews);
  assert.match(adaptedNews, /Cargo Terminal.*offline & online/);
  assert.doesNotMatch(adaptedNews, /Cargo Terminal.*online only/);
});

test('Cargo Terminal NavGraph connects both spawn pads and mid inside main SCC', async () => {
  const f = await fixture({
    productionComposition: true,
    adaptNative: adaptBuildSource,
    adaptRuntime: adaptBuildSource,
    extraExports: `
      export { NavGraph } from './inkwave-public/src/game/nav.js';
      export { Level } from './inkwave-public/src/world/level.js';
      export { Physics } from './inkwave-public/src/game/physics.js';
      export { MAP_LAYOUTS } from './inkwave-public/src/world/maps.js';
      export { map3ArtColliders } from './inkwave-public/src/world/stages/map3-art.js';
    `,
  });

  const layout = f.MAP_LAYOUTS.cargo;
  const level = new f.Level(layout, f.map3ArtColliders(layout));
  const nav = new f.NavGraph(level, new f.Physics(level));
  const topo = getNavTopologyCache(nav);

  const s0 = nav.nearest(level.spawnPads[0], 4);
  const s1 = nav.nearest(level.spawnPads[1], 4);
  const mid = nav.nearest({ x: 0, y: 0, z: 0 }, 8);
  assert.ok(s0 >= 0 && topo.mainSccMask[s0] === 1, 'team 0 spawn pad must be in main SCC');
  assert.ok(s1 >= 0 && topo.mainSccMask[s1] === 1, 'team 1 spawn pad must be in main SCC');
  assert.ok(mid >= 0 && topo.mainSccMask[mid] === 1, 'mid must be in main SCC');
});
