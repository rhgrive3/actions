# INKWAVE Bot AI Independent Validation Protocol & Baseline Report (2026-12-08)

- **Branch**: `bot/independent-validation-20261208`
- **Baseline Commit**: `cfd3aebd5eb436e4b8dc03fd277c0c9ca16877ae` (PR `#2088`)
- **Comparison Commits**: `08632b1cf` (PR `#2086`), `d01b3dbc6` (PR `#2087`)
- **Environment**: Linux x64, 2 CPU cores (`nproc=2`), 7.8 GiB RAM, Node `v18.20.4`

## 1. Zero-Conflict Architecture

To prevent merge conflicts with parallel tracks A (`bot/charger-deep-audit-20261208`, 7 chargers) and B (`bot/noncharger-deep-audit-20261208`, 10 non-chargers), this validation suite makes **zero modifications** to product weapon AI (`patches/splatoon3/runtime/*`, `inkwave-public/src/game/bots.js`), existing tests (`patches/splatoon3/tests/*`), or existing benchmarks (`scripts/benchmarks/bot-4v4-paint.mjs`).

All validation infrastructure lives in dedicated files:
- `scripts/benchmarks/lib/bot-validation-cohorts.mjs` — `WEAK_17_2088_IDS` (7 chargers + 10 non-chargers), `REVERTED_6_2088_IDS`, 66-weapon catalog, Ranked 4-mode schedule, SHA-256 `dev`/`holdout-20261208` disjoint seed generator, `PRE_REGISTERED_CRITERIA`, and `verifyScheduleIntegrity`.
- `scripts/benchmarks/lib/bot-trace.mjs` — Opt-in 90s read-only behavior tracer (`TracingHeadlessPaint` for `neutral`/`enemy`/`ally` pre-impact paint breakdown, 8 behavior events + `blindTargetLeakTicks`, `effectiveUptimeTicks`, 45s/90s split, 15s buckets, `s3ReleaseHold` 1-frame grace, `s3-charger-pencil` `rounds`, `charger_scope` fallback). Zero `Math.random()` consumption and zero product state mutations.
- `scripts/benchmarks/lib/bot-validation-stats.mjs` — Per-weapon and cohort aggregation, fixed baseline vs same-match dynamic `shooter` denominator separation, K/D 4 aggregations (`kdSumRatio`, `kdGeoMean`, `kdMedian`, `kdArithmeticMean`) with separate kills/deaths, stratified Cluster Paired Bootstrap by match-pair `blockId`, sample adequacy / MDE (`inconclusive` gate), 2×2 Ablation interaction $I = \Delta_{AB} - (\Delta_A + \Delta_B)$, full negative results reporting, CSV/JSON exporters.
- `scripts/benchmarks/bot-validation-harness.mjs` — Deterministic runner (`ensureWebCrypto()` fixing Node v18 `globalThis.crypto` fallback to `Math.random()`, per-match `G.projectiles` reset, `runMatchCore` vs `runMatchTraced` strictly isolated, `tick=2700` 45s snapshot, dynamic stage-aware worker pool capped at 2 on 2-core hosts, `--mode abba-cpu` with `workers=1` and `trace=false`, Ranked 4-mode support).
- `scripts/benchmarks/bot-validation-ablation.mjs` — Compare (`--mode compare`) and Ablation (`--mode ablation`) CLI producing JSON, multi-row CSV, and Markdown reports with zero cherry-picking.
- `scripts/tests/bot-validation-audit.test.mjs`, `scripts/tests/bot-validation-stats-ablation.test.mjs`, `scripts/tests/bot-validation-harness.test.mjs` — Independent verification and anti-cheat audit suites.

## 2. Pre-Registered Evaluation Criteria & Holdout Separation

- **Tuning / Dev Namespace**: `dev` (used during iterative development and baseline diagnostics).
- **Holdout Namespace**: `holdout-20261208` (SHA-256 disjoint from `dev`, verified 0 collisions; **never** used for tuning).
- **Primary Gates (`PRE_REGISTERED_CRITERIA.primaryGates`)**:
  - `macroDeltaTurfClusterCi95LowGt > 0` (95% stratified cluster paired bootstrap CI lower bound > 0)
  - `teamOwnedCellsClusterCi95LowGt > 0`
  - `significantlyRegressedWeaponsMax === 0`
  - `p25DeltaTurfMin >= 0`
  - `shooterDenominatorAbsDeltaPctMax <= 2.0` (flags denominator contamination H1)
  - `kdSumRatioMinDelta >= -0.02`, `winRateMinDelta >= -0.02`, `survivalRateMinDelta >= -0.02`
  - `abbaCpuRegressionPctMax <= 2.0` (measured via `--mode abba-cpu`, `workers=1`, `trace=false`, steady-state `performance.now()`)
  - Minimum `MIN_PAIRS_FOR_CONCLUSIVE = 16` match-pair blocks (32 appearances/weapon) before any conclusive verdict; 64+ appearances/weapon recommended for final holdout.

## 3. Key Audit Findings on PR #2088 (`cfd3aebd5`)

1. **Cohort & Reference Discrepancy**:
   - `scripts/benchmarks/bot-4v4-declined17.json` (PR `#2066`) only overlaps 4/17 weapons with PR `#2088`'s actual 17 weak weapons (7 chargers + 10 non-chargers).
   - No Splatoon 3 (`stat.ink`) reference paint table exists anywhere in the repository; therefore this harness reports absolute paint (`engineStatsTurf`, `teamOwnedCells`), stratified fixed-baseline `shooter` ratio, and same-match dynamic `shooter` ratio separately without fabricating external reference values.
2. **Node v18 Determinism Bug Fixed in Runner**:
   - On Node `v18.20.4`, `globalThis.crypto` is `undefined`, causing `patches/splatoon3/uuid-random-adapter.mjs` to fall back to `Math.random()` during lazy Three.js object creation, making `workers=1` vs `workers=2` diverge. Injecting `globalThis.crypto ??= webcrypto` in the runner restores 100% bit-exact determinism across worker counts (`workers=1` == `workers=2`) and `trace=false` == `trace=true`.
3. **PR #2088 Test Deletions & Anti-Cheat Audit**:
   - Deleting the `Tri-Stringer (s3-stringer-normal)` isolation test from `bot-ai-stringer.test.mjs` dropped non-target regression coverage (now independently guarded in `scripts/tests/bot-validation-audit.test.mjs`).
   - `patches/splatoon3/runtime/bot-weak-weapon-combat.mjs:265, 307` reads `brain.target?.pos` without checking `ctx.enemyVisible` (`posReads === 2` pinned in `bot-validation-audit.test.mjs` so any new hidden-target read fails immediately).
   - `s3-slosher-washtub` is dual-listed in `UNTOUCHED_PARITY_WEAPON_IDS` (Turf non-target) and `SWARM2_EXTRA_COMBAT_IDS` (Combat target); `charger_scope` is a legacy alias lacking `catalogRecord` (`rangeMax: 27`).
4. **Known Pre-Existing Tower-Related Test Failure (Not Hidden)**:
   - All standalone Tower tests (`ranked-tower*.test.mjs`, 39/39) pass with `--experimental-vm-modules`.
   - `patches/splatoon3/tests/ranked-autonomy-integration.test.mjs` shares a single VM fixture `f` across tests 1–9; running test 5 (Tower) immediately before test 6 (Rainmaker) fails test 6 (`expected native Rainmaker transition rainmaker-pop; observed []`), whereas running test 6 in isolation passes 1/1.

## 4. Baseline Measurements (`#2086` vs `#2088`, 90s 4v4, 34 Matches / 8 Appearances per Weapon, `--split dev`)

- **Command (`#2088`)**: `node scripts/benchmarks/bot-validation-harness.mjs --cohort weak17 --split dev --appearances 8 --pairing mixed --seconds 90 --workers 2` (334.89s wall)
- **Command (`#2086`)**: same with `--repo /tmp/inkwave-c/wt-2086` (327.26s wall)
- **Paired Comparison (`#2086` -> `#2088`)**:
  - **Verdict**: `inconclusive` (`ci95_crosses_zero`, 17 pairs, Mean ΔTurf `+25.03 pt`, 95% CI `[-9.17, +63.15]`)
  - **Denominator Audit (H1 Confirmed)**: Same-match `shooter` anchor dropped **`-4.85%`** (`1681.75 -> 1600.24 pt`, `-81.50 pt`), triggering `denominatorShifted = true`.
  - **Distribution (H2 Confirmed)**: Mean `+25.03 pt`, P50 `+6.75 pt`, **P25 `-77.60 pt`**, **P10 `-189.54 pt`**. Worst drops: `s3-brush-mini` (`-253.05 pt`), `s3-charger-longscope` (`-222.18 pt`), `s3-spinner-hyper` (`-175.55 pt`), `s3-brush-normal` (`-114.31 pt`), `shooter` (`-81.50 pt`).
  - **K/D Separation (H3 Confirmed)**: Splats `741 -> 734`, Deaths `751 -> 748`; `kdSumRatio` `0.9867 -> 0.9813`, `kdGeoMean` `0.8493 -> 0.8409`, whereas arithmetic mean rose `0.7835 -> 0.9246` due to low-death outliers.
  - **45s vs 90s (`snapshot45`)**: Δ45s `+14.96 pt`, Δ90s `+25.03 pt` (`flippedNegativeAt90s=false`), though individual weapons such as `charger` (`439.68 pt` in 0–45s vs `+226.15 pt` in 45–90s) and `s3-brush-normal` (`591.33 pt` vs `+240.99 pt`) show sharp second-half paint drop-off.
  - **ABBA CPU (`workers=1`, `trace=false`, 15s smoke × 1 round)**: `#2086` `6.4300 ms/tick` vs `#2088` `6.3339 ms/tick` (`-0.0961 ms/tick`, `-1.49%`; auxiliary `process.cpuUsage()` was `10.4587` vs `10.3273 ms/tick`, confirming 1.63× V8 JIT overcount).
  - **90s Trace Diagnostic Sample (`#2088`, `--trace`, `workers=1`)**: `charger` canceled `25` charges vs `25` fired shots; `charger_scope` canceled `12` charges + `2` charge-deaths vs `38` fired shots; `shooter` overwrote `5560.94` ally area vs `1739.61` claimed turf; `blindTargetLeakTicks` triggered live (`15` on `charger`, `29` on `shooter`, `6` on `s3-brush-normal`, `7` on `s3-stringer-short`).

## 5. Status of Parallel Tracks A & B

As of 2026-12-08, neither `bot/charger-deep-audit-20261208` (A) nor `bot/noncharger-deep-audit-20261208` (B) has been pushed to `origin` or opened as a PR. Once A and/or B arrive, run:

```bash
# 1. Sweep Base, A, B, and merged A+B in independent worktrees (32 or 64 appearances/weapon)
node scripts/benchmarks/bot-validation-harness.mjs --repo <wt> --cohort weak17 --split holdout --appearances 64 --seconds 90 --workers 2 --out-json <out.json> --out-csv <out.csv>

# 2. Compute 2x2 Ablation & negative interactions I = (AB - Base) - ((A - Base) + (B - Base))
node scripts/benchmarks/bot-validation-ablation.mjs --mode ablation --base base.json --a a.json --b b.json --ab ab.json --out-json ablation.json --out-md ablation.md

# 3. Verify CPU with ABBA (workers=1, trace=false)
node scripts/benchmarks/bot-validation-harness.mjs --mode abba-cpu --repo-a <base-wt> --repo-b <cand-wt> --cohort weak17 --split dev --appearances 8 --seconds 45 --out-json abba.json
```
