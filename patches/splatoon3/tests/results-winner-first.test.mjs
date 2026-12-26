// #941: the Turf War results scoreboard is winner-first (S3 WIN! block above LOSE...).
// Runs the actual composed Menus._scr_results; the DOM builder `h` and unrelated art/audio helpers are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { presentResultPodium } from '../../local-quality/result-continuation.mjs';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { adaptSource } from '../adapter.mjs';
import { RankedEngine, isRankedMode } from '../runtime/ranked/engine.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource } from '../../local-quality/adapter.mjs';

const root = new URL('../../../', import.meta.url);
const read = rel => fs.readFileSync(new URL('inkwave-public/' + rel, root), 'utf8');
const compose = (rel, code = read(rel)) => adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, code))));
function method(code, start, end) { const a = code.indexOf(start), b = code.indexOf(end, a); assert(a >= 0 && b > a); return code.slice(a, b); }

// Any helper the results screen reaches for that this test does not model is a callable, chainable inert stub.
const inert = () => new Proxy(function () {}, {
  get: (_t, key) => key === Symbol.toPrimitive ? () => '' : inert(),
  apply: () => inert(),
});
class Node {
  constructor(tag, attrs, kids) {
    this.tag = tag; this.attrs = attrs || {}; this.children = []; this.names = new Set(String(this.attrs.class || '').split(/\s+/).filter(Boolean));
    this.classList = { add: n => this.names.add(n), remove: n => this.names.delete(n), contains: n => this.names.has(n), toggle() {} };
    this.style = { setProperty() {} }; this.dataset = {}; this.isConnected = true;
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) this.children.push(kid);
  }
  has(name) { return this.names.has(name); }
  find(name) { return this.has(name) ? this : this.children.map(c => c instanceof Node ? c.find(name) : null).find(Boolean) || null; }
  all(name) { return [...(this.has(name) ? [this] : []), ...this.children.flatMap(c => c instanceof Node ? c.all(name) : [])]; }
  text() { return this.children.map(c => c instanceof Node ? c.text() : String(c)).join(''); }
  addEventListener() {} appendChild(n) { this.children.push(n); return n; } querySelector() { return inert(); }
  get firstElementChild() { return this.children[0]; }
}
function results(source, data, helpers = {}) {
  const code = `(() => { class Menus {${method(source, "  _scr_results() {", "\n  _demoResults")}} return Menus; })()`;
  const globals = {
    h: (tag, attrs, ...kids) => new Node(tag, attrs, kids),
    isRankedMode, playModeName: id => id, tu: text => text, tr: (text, values = {}) => text.replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m),
    pct: (a, b) => [a, b], toHex: c => c, clamp: (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v)), fmtInt: v => String(v),
    prefersReducedMotion: () => true, easeOutCubic: v => v, TEAM_NAMES: ['Alpha', 'Bravo'], TEAM_PALETTES: [{ a: '#f80', b: '#25f' }],
    computeAwards: () => ({ byPlayer: [], match: [] }), PROGRESSION: { xpWin: 0, xpLose: 0, xpPerTurfPoint: 0, xpPerSplat: 0, xpForLevel: () => 1 },
    Math, String, Number, Array, Object, Promise, Set, ...helpers,
  };
  // Instantiate lazily, defining each unmodelled free identifier as an inert stub until the whole method builds.
  for (let guard = 0; guard < 200; guard++) {
    const Menus = vm.runInNewContext(code, globals);
    const menus = Object.assign(Object.create(Menus.prototype), {
      _results: data, _weapons: () => ({}), _panel: (_c, ...k) => new Node('div', {}, k), _btn: () => new Node('button', {}, []),
      _prompts: () => new Node('div', {}, []), _sfx() {}, _openModal() {}, _closeModal() {}, api: {},
    });
    try { return menus._scr_results().el; }
    catch (e) {
      const m = /^(\w+) is not defined/.exec(e.message);
      if (!m) throw e;
      globals[m[1]] = inert();
    }
  }
  throw new Error('results fixture did not converge');
}
const players = [
  { name: 'A1', team: 0, turf: 500, weapon: 'shooter', isSelf: true }, { name: 'A2', team: 0, turf: 900, weapon: 'roller' },
  { name: 'B1', team: 1, turf: 700, weapon: 'charger' }, { name: 'B2', team: 1, turf: 300, weapon: 'blaster' },
];
const order = screen => screen.find('iw-res__teams').children.map(t => ({
  win: t.has('is-win'), lose: t.has('is-lose'), side: t.has('iw-ttable--a') ? 0 : 1,
  rows: t.all('iw-prow__nm').map(n => n.text()),
}));

test('negative control: native results always render team 0 first, even when team 1 won', () => {
  const [first, second] = order(results(read('src/ui/menus.js'), { win: false, percents: [40, 60], players }));
  assert.deepEqual([first.side, first.lose], [0, true]);
  assert.deepEqual([second.side, second.win], [1, true]);
});

test('#941: the winning squad is the first table for every local side and outcome', () => {
  const source = compose('src/ui/menus.js');
  for (const [win, selfTeam] of [[true, 0], [false, 0], [true, 1], [false, 1]]) {
    const roster = players.map(p => ({ ...p, isSelf: p.name === (selfTeam ? 'B1' : 'A1') }));
    const winTeam = win ? selfTeam : 1 - selfTeam;
    const percents = winTeam ? [40, 60] : [60, 40];
    const [first, second] = order(results(source, { win, percents, players: roster }));
    assert.deepEqual([first.side, first.win, first.lose], [winTeam, true, false], `win=${win} self=${selfTeam}`);
    assert.deepEqual([second.side, second.win, second.lose], [1 - winTeam, false, true], `win=${win} self=${selfTeam}`);
  }
});

test('#941: team ids, per-team player order (turf descending) and coverage pairing are unchanged', () => {
  const screen = results(compose('src/ui/menus.js'), { win: false, percents: [40, 60], teamNames: ['Orange', 'Blue'], players });
  const [win, lose] = order(screen);
  assert.deepEqual(win.rows, ['B1', 'B2']);
  assert.deepEqual(lose.rows, ['A2', 'A1']);
  const names = screen.find('iw-cover__names').children;
  assert(names[0].has('ta') && names[0].text().startsWith('Orange'));
  assert(names[1].has('tb') && names[1].text().includes('Blue'));
});

test('#941: the connection fails closed on upstream drift and double application', () => {
  const raw = read('src/ui/menus.js');
  assert.throws(() => adaptSource('src/ui/menus.js', raw.replace('table(0), table(1)', 'table(0),table(1)')), /winner-first Turf results order|match HUD conflict|patch conflict/);
  assert.throws(() => adaptSource('src/ui/menus.js', adaptSource('src/ui/menus.js', raw)), /winner-first Turf results order|match HUD conflict|patch conflict/);
});


test('match producer, results bar and award margin agree on low absolute percentages', () => {
  const source = rel => adaptBuildSource(rel, read(rel));
  const pct = vm.runInNewContext('(' + method(source('src/ui/ui-util.js'), 'function pct(', '\n// ----') + ')');
  const award = method(source('src/ui/menu-art.js'), 'function computeAwards(', '\n/** Big stamped medal');
  const computeAwards = vm.runInNewContext('(' + award + ')', {
    MATCH_TAGS: { close: {id:'close',label:'Close'}, landslide: {id:'landslide',label:'Landslide'} },
    tr: (str,args) => args ? str.replace('{n}', args.n) : str,
  });
  const menus = source('src/ui/menus.js'), main = source('src/main.js');
  const producers = [...main.matchAll(/percentUnit: 'points', percents: \[cov\[0\] \* 100, cov\[1\] \* 100\]/g)];
  assert.equal(producers.length, 3, 'judge and both match results explicitly declare their unit');
  for (const record of producers) {
    const payload = vm.runInNewContext('({' + record[0] + '})', {cov:[.008,.005]});
    const screen = results(menus, {win:true, ...payload, players:[]}, {pct,computeAwards,isRankedMode:()=>false});
    const bar = screen.find('iw-cover');
    assert.equal(bar.attrs.style['--pa'], '0.0080'); assert.equal(bar.attrs.style['--pb'], '0.0050');
    const labels = screen.find('iw-cover__names').children.map(side => side.children.find(c => c.tag === 'b').textContent);
    assert.deepEqual(labels, ['0.8%', '0.5%']);
    assert.match(screen.find('iw-res__tag--close').text(), /0\.3%/);
    assert.equal(screen.find('iw-res__tag--landslide'), null);
  }
  const old = results(menus, {win:true,percents:[.489,.431],players:[]}, {pct,computeAwards,isRankedMode:()=>false});
  assert.equal(old.find('iw-cover').attrs.style['--pa'],'0.4890');
});

const zonesStage = { id: 'result-flow', zones: [{ center: [0, 0, 0], size: [8, 7] }] };
const tick = 1 / 60;
function playedRankedResult(owner, outcome) {
  const other = 1 - owner;
  const e = new RankedEngine('zones', zonesStage);
  const run = (seconds, a, b) => e.update(seconds, { zoneCoverage: [owner === 0 ? [a, b] : [b, a]] });
  run(outcome === 'knockout' ? 61 : 2, 1, 0);
  if (outcome !== 'knockout') {
    e.time = tick;
    if (outcome === 'overtime') {
      // Losing team legally controls the zone before the horn. These two
      // separate repaints do not depend on any simultaneous threshold timing.
      e.time = 3 * tick;
      run(tick, 0.5, 0.5);
      run(tick, 0, 1);
      run(tick, 0, 1);
      assert.equal(e.overtime, true); assert.equal(e.overtimeTeam, other); assert.equal(e.winner, null);
      run(tick, 0.5, 0.5); run(tick, 1, 0);
      assert.equal(e.reason, 'zones-retaken');
      return e.result();
    }
    run(tick, 1, 0); assert.equal(e.reason, 'time');
  }
  assert.equal(e.knockout, outcome === 'knockout');
  return e.result();
}

async function throughGameJudge(result, selfTeam) {
  const rel = 'src/main.js';
  const source = adaptBuildSource(rel, read(rel));
  const judge = method(source, '  async _judge() {', '  _fade(');
  const G = { teamHex: ['#36b8aa', '#b73056'], teamColors: [{}, {}] };
  const profile = { xp: 0, matches: 0, wins: 0, totalTurf: 0, level: 1 };
  const ctx = {
    G, presentResultPodium, TEAM_NAMES: ['Orange', 'Blue'], PROGRESSION: { xpForLevel: () => 100 },
    WEAPONS: {}, normalizeQueueProfile() {}, settleProgression() {},
    turfPoints: n => n, turfExperience: () => ({ total: 0 }), saveJSON() {},
    // Keep the real result code without scheduling a recording or touching audio.
    setTimeout: () => 1, clearTimeout() {},
  };
  const ActualGame = vm.runInNewContext(`(class Game { ${judge} })`, ctx);
  const roster = players.map(p => ({ ...p, isLocal: p.name === (selfTeam ? 'B1' : 'A1'),
    stats: { turf: p.turf, splats: 1, deaths: 1 }, weaponId: p.weapon, character: { style: {} } }));
  const local = roster.find(a => a.isLocal);
  const match = { result, local, actors: roster, state: 'judge', setState(state) { this.state = state; } };
  let data = null, hudWinner = null, podiumTeam = null, screen = null;
  const game = Object.assign(new ActualGame(), {
    match, profile, palette: { names: ctx.TEAM_NAMES }, mapDef: { name: 'Tidewater' },
    rig: { overview() {} }, hud: { setVisible() {}, judge(d) { hudWinner = d.winner; return Promise.resolve({ winner: d.winner }); } },
    showcase: { showResults(team) { podiumTeam = team; } },
    menus: { showResults(d) { data = d; }, show(name) { screen = name; } }
  });
  await game._judge();
  assert.equal(match.state, 'results');
  assert.equal(hudWinner, result.winner); assert.equal(podiumTeam, result.winner); assert.equal(screen, 'results');
  return data;
}

for (const [owner, outcome] of [[0, 'overtime'], [1, 'overtime'], [0, 'time'], [1, 'knockout']]) {
  test(`ranked final results preserve ${outcome}, team ${owner}`, async () => {
    const authority = playedRankedResult(owner, outcome);
    assert.equal(authority.winner, owner);
    assert.equal(authority.overtime, outcome === 'overtime');
    const data = await throughGameJudge(authority, 1 - owner);
    assert.equal(data.win, false);
    assert.deepEqual([...data.counts], authority.counts); assert.deepEqual([...data.penalties], authority.penalties);
    const rel = 'src/ui/menus.js';
    const screen = results(adaptBuildSource(rel, read(rel)), data);
    assert.equal(order(screen)[0].side, owner);
    assert.equal(screen.find('iw-res__cover'), null, 'ranked never falls back to percentage');
    const panel = screen.find('iw-ranked-result');
    assert.equal(panel.children[0].attrs.style['--team'], data.colors[0]);
    assert.equal(panel.children[1].attrs.style['--team'], data.colors[1]);
    const message = panel.find('iw-ranked-result__call').text();
    const tag = screen.find('iw-ranked-tag').text();
    assert.equal(message, outcome === 'overtime' ? 'OVERTIME RESULT' : outcome === 'knockout'
      ? `KNOCKOUT · ${data.teamNames[owner]} WIN` : 'TIME · LOWEST COUNT WINS');
    assert.ok(tag.includes(outcome === 'overtime' ? 'OVERTIME' : outcome === 'knockout' ? 'KNOCKOUT' : 'COUNT RESULT'));
  });
}
