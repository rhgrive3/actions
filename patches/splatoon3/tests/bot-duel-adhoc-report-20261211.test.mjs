// PR #2110 review (Devin, inkwave-bot-duel-adhoc.yml): the ad-hoc A/B report must not judge on the
// matches that happen to be present. A failed shard drops its seeds from both variants, and a base
// branch that moves mid-run mixes commits; either must withhold the verdict.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adhocReport } from '../../../scripts/benchmarks/bot-duel-adhoc-report.mjs';

const BASE = 'a'.repeat(40);
const CAND = 'c'.repeat(40);
const r = (weapon, seed, t) => ({
  matchId: `${weapon}__s${seed}_t${t}_nss`, weapon, opponent: 'o', noSubSpecial: true, stage: 'depot', seed, subjectTeam: t,
  difficulty: 'normal', targetKills: 5, maxSeconds: 300, winner: 'O', durationSec: 60,
  side: { X: { kills: 1, deaths: 5, combatVolleyHits: 1, combatVolleys: 2, cpuMs: 1 } },
});

function shards(layout) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-'));
  for (const [shard, v, sha, rows] of layout) {
    fs.mkdirSync(path.join(dir, `adhoc-${shard}`, v), { recursive: true });
    fs.writeFileSync(path.join(dir, `adhoc-${shard}`, v, `duel-${shard}.json`), JSON.stringify({ sha, results: rows }));
  }
  return dir;
}
const both = (seed) => [r('w', seed, 0), r('w', seed, 1)];
const OPTS = { baseSha: BASE, candSha: CAND, weapons: ['w'], seeds: [1, 2], sides: [0, 1], noSubSpecial: true };

test('complete shards: no problems', () => {
  const dir = shards([[0, 'base', BASE, both(1)], [0, 'cand', CAND, both(1)], [1, 'base', BASE, both(2)], [1, 'cand', CAND, both(2)]]);
  assert.deepEqual(adhocReport(dir, OPTS).problems, []);
});

test('a shard lost from both variants is reported as missing seeds', () => {
  const dir = shards([[0, 'base', BASE, both(1)], [0, 'cand', CAND, both(1)]]);
  const { problems, missing } = adhocReport(dir, OPTS);
  assert.deepEqual(missing.base, ['w s2 t0', 'w s2 t1']);
  assert.deepEqual(missing.cand, ['w s2 t0', 'w s2 t1']);
  assert.equal(problems.length, 2);
});

test("weapons 'all' is checked against the weapons any shard ran", () => {
  const dir = shards([[0, 'base', BASE, both(1)], [0, 'cand', CAND, both(1)], [1, 'base', BASE, both(2)], [1, 'cand', CAND, [r('w', 2, 0)]]]);
  const { missing } = adhocReport(dir, { ...OPTS, weapons: ['all'] });
  assert.deepEqual(missing.cand, ['w s2 t1']);
});

test('mixed base commits across shards are refused', () => {
  const dir = shards([[0, 'base', BASE, both(1)], [0, 'cand', CAND, both(1)], [1, 'base', 'b'.repeat(40), both(2)], [1, 'cand', CAND, both(2)]]);
  assert.throws(() => adhocReport(dir, OPTS), /mixed SHAs/);
});

test('a base commit other than the resolved one is reported', () => {
  const other = 'b'.repeat(40);
  const dir = shards([[0, 'base', other, both(1)], [0, 'cand', CAND, both(1)], [1, 'base', other, both(2)], [1, 'cand', CAND, both(2)]]);
  assert.match(adhocReport(dir, OPTS).problems.join('\n'), /base ran b+, requested a+/);
});

test('no shard output at all is not a pass', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-empty-'));
  assert.ok(adhocReport(dir, OPTS).problems.includes('no results'));
});
