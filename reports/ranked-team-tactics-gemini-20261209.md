> **Independent audit correction (2026-12-10):** The original measurements below are historical diagnostics, not certified post-fix results. The old runner omitted actor-motion capture, production soft push and form stabilization and applied delayed paint before the Ranked rule step. Parallel worker process CPU measurements were contaminated by other workers. The reported confidence intervals have not been independently reproduced from preserved raw receipts, and must not be used as an admission gate. Re-run identical base/candidate paired holdout matches using the corrected runner; use single-worker ABBA for process CPU. Parallel receipts now leave process CPU unmeasured. No new full-match measurements are claimed here.

# Ranked Team Tactics Improvement Report (`bot/gemini-team-tactics-20261209`)

## 1. Pinned Commits & Provenance
- `main`: `cfd3aebd5eb436e4b8dc03fd277c0c9ca16877ae`
- PR `#2091` base (`bot/ranked-team-tactics-20261208`): `36b919562bccaef7e7c2c4da8c34796628e556b6`
- PR `#2089` validation harness (`bot/independent-validation-20261208`): `3ac75e314aff9a3487adf0783dfe1e2ca1f84355`
- PR `#2093` read-only composition target (`bot/ranked-navigation-tactics-20261208`): `1b4d655b7b4cdbc9d0f1511d707d7c160807bc58`
- PR `#2094` read-only composition target (`bot/ranked-cover-combat-20261208`): `f636adb0a0487c4a4705ee45fdfca5f2276548a8`
- Final code HEAD prior to report commit: `e550baf0bb2ba3924d54d65b3577d1ad065b3b52`

## 2. Baseline Failure Reproduction (`#2091` vs `main`)
On `#2091` (`36b919562`), unit tests failed 6 assertions that passed on `main` (`cfd3aebd5`):
- `patches/splatoon3/tests/ranked-bots.test.mjs` (5/23 failing):
  - Tower 30Hz/60Hz/120Hz duel tests (`Tower duels keep native fire/release and rider position at 30/60/120 Hz`): failed because `team-tactics-zones-tower.mjs` `isActorOnTower` fell back to geometric distance when `onTower === false` and `getTowerPlan` set `duelMaxDist` below enemy duel distance, suppressing native rider fire/release.
  - Clams duel tests (`Clam collectors, carriers and defenders fight a visible enemy within sixteen metres through the native tail` & `Clam carriers heading for a distant basket duel a visible enemy instead of walking past it`): failed because `team-tactics-rainmaker-clams.mjs` omitted `duelMaxDist` / returned `action: 'carry'` without native duel handoff when `clamThrowAim` was unreachable.
- `patches/splatoon3/tests/ranked-team-tactics.test.mjs` (1/12 failing):
  - `Rainmaker checkpoint transition invalidates the tactical cache within its refresh interval`: failed because `computeSignature` checked `checkpointIndex` as a scalar rather than encoding both teams' `checkpoint.passed` transitions.

## 3. Root-Cause Fixes, CPU Optimizations & Accept/Reject Decisions
### Accepted Changes (in `e550baf0b`)
1. **CPU Hot-Path Optimizations**:
   - Reordered `isExcluded` after distance/score pruning in `findForwardNode` / `findFlankNode` (`team-tactics.mjs`).
   - Added monotonic `sameTickHit` cache in `resolveRankedTeamGoal` gated on `frame`, `nowT`, `engine.revision`, `!G.match?.follower`, `actorsList.length <= 31`, and exact alive/bot/enemy bitmasks + counts.
   - Set `needsBaseGoal: false` in Tower, non-carrier Rainmaker, and Clams (when `state.clams.length > 0`), gated on `callerActor` to preserve call-order invariance.
   - Best-first sorted `selectDistributedClam` with O(1) `nearestPlayable` negative pre-filter and `botGoalRoute` cap (`<= 2`).
   - Cached top-8 A* barrier retreat fallback in `bots.mjs` with null retry if mid-jump.
2. **Zones Fixes (`team-tactics-zones-tower.mjs`, `team-tactics.mjs`, `bots.mjs`)**:
   - Added `zoneOwnerMask` to `computeSignature` for immediate 2-zone single-capture invalidation and retained `ANCHOR_DEFEND` on the owned zone.
   - Non-primary Zones roles use `action: 'defend'` (avoiding the 7.5m raw `paint` quadrant loop); `VANGUARD_ESCORT` uses `'paint'` when `!ownControlled` (empirically selected via `dev` sweep).
   - Fixed `disadvantaged` (`liveAllies < enemyAliveCount`) to avoid `cautiousRetake` on favorable counts (e.g. 2v0 wipeouts).
   - Gated `focusMode` on `!ownControlled && (overtime || urgentRecapture)` so `ownControlled` overtime preserves the 4-role defensive spread.
   - Fixed `hasExplicitAim = Boolean(point(aimGoal?.aim))` in `bots.mjs` so unaimed `defend` enters Layer 2 path-paint instead of shooting own feet.
3. **Tower Fixes (`team-tactics-zones-tower.mjs`, `team-tactics.mjs`, `bots.mjs`)**:
   - `isActorOnTower` honors explicit `onTower === false || _rankedOnTower === false` before geometric fallback (`<= halfSize`).
   - Added `dirSign` to `towerForwardTarget(..., dirSign = 1)` so enemy-riding `VANGUARD_ESCORT` / `ANCHOR_DEFEND` follow the reverse rail polyline on bent corners without projecting off-stage.
   - Added 2D `checkpointCleared[team]` and `checkpointProgress[team][cpIdx] > 0` to `computeSignature`; synced live `action: 'ride'` `pos` during the 0.30s cache window.
4. **Rainmaker Fixes (`team-tactics-rainmaker-clams.mjs`, `team-tactics.mjs`, `bots.mjs`)**:
   - `rainmakerBarrierApproach` uses `botRawWeaponFamily` for charger (`rangeMax * 0.9`) and roller (`6`) reach.
   - `enemyWinningBarrier` evacuates bots inside blast radius (`< 8.2m`) with `duelMaxDist: 0, suppressAdvanceDuel: false`.
   - `respawnRemaining > 0` pre-positions safely (`action: 'defend'`) and invalidates immediately via `barrierRespawning` in `computeSignature`.
   - `computeSignature` encodes both teams' `checkpoint.passed` bits.
5. **Clams Fixes (`team-tactics-rainmaker-clams.mjs`, `team-tactics.mjs`, `bots.mjs`)**:
   - Extracted `revalidateClamPassGoal` checking passer `selfInv.small >= 1` and recipient `6..7` small clams.
   - Excluded `enemyTucked` / `ownTucked` (`tucked || cooldown > 0`) from `enemyOpen`, `enemyBreaking`, `ownGoalThreatened`, and `crisis`.
   - Power Clam carrier holds `action: 'carry'` during `enemyBreaking && !enemyOpen` (`1.2s` `pendingBreak` drill).
   - Excluded `ANCHOR_DEFEND` from the small-clam dunk override when `needDefense` is true.

### Rejected / Reverted Tweaks (Empirical `dev` Sweep)
- `CACHE_INTERVAL_S = 0.50`: Rejected (failed existing `cache interval, hysteresis stability` unit test asserting 0.35s refresh).
- Tower `suppressAdvanceDuel: true` on empty tower: Rejected (regressed `dev` Tower progress).
- Rainmaker dropping `_tacticalStandOff` on Phase 1 barrier: Rejected (regressed `dev` Rainmaker progress/NCD).
- Clams `suppressAdvanceDuel: true` on Power Clam carrier: Rejected (regressed `dev` Clams progress).

## 4. Adversarial Review Convergence (5 Rotated Parallel Reviewers)
- **Round 1** (`a1dd5b189`): 11 substantive bugs found -> all fixed + 4 regression tests (`36433537b`).
- **Round 2** (`36433537b`): 0 bugs in Zones/Tower/Rainmaker/Cross-Cutting; 3 Clams bugs found -> all fixed + 2 regression tests (`65d128f06`).
- **Round 3** (`65d128f06`): 0 bugs in Tower/Rainmaker/Cross-Cutting; 1 Zones overtime bug + 2 Clams bugs found -> all fixed + 3 regression tests (`e550baf0b`).
- **Round 4** (`e550baf0b`): **0 substantive bugs across all 5 rotated reviewers**.
- **Round 5** (`e550baf0b`): **0 substantive bugs across all 5 rotated reviewers** (2 consecutive 0-bug rounds on the same HEAD).

## 5. Read-Only Composition Verification (`#2093` & `#2094`)
- Verified in a temporary detached worktree (subsequently deleted; `#2093` and `#2094` untouched):
  - **ZERO conflicts** in `team-tactics.mjs`, `team-tactics-zones-tower.mjs`, and `team-tactics-rainmaker-clams.mjs`.
  - `#2093` (`1b4d655b7`): 5 localized conflict hunks in `patches/splatoon3/runtime/ranked/bots.mjs` (lines 458-466, 522-528, 631-638, 938-946, 1049-1093).
  - `#2094` (`f636adb0a`): 3 localized conflict hunks in `patches/splatoon3/runtime/ranked/bots.mjs` (lines 578-600, 910-943, 949-962); transient resolution passed **60/60** unit tests (`ranked-team-tactics.test.mjs`, `ranked-bots.test.mjs`, `bot-ai-anti-cheat.test.mjs`, `bot-ranked-and-special-cache.test.mjs`).

## 6. Unused Holdout Validation (90s 4v4 & Quiet ABBA CPU)
### Quiet Single-Worker ABBA CPU (`#2089` harness, `--mode abba-cpu --cohort ranked --split holdout --smoke --seconds 30 --abba-rounds 1 --workers 1`, `trace=false`)
- **`main` (`cfd3aebd5`) vs `e550baf0b`**:
  - `wallMsPerTick`: `15.9659 -> 12.8216` (**-19.69%**, `p95`: `25.2679 -> 17.4040`)
  - `cpuAuxMsPerTick`: `7.4105 -> 7.5993` (**+2.55%**)
- **`#2091` (`36b919562`) vs `e550baf0b`**:
  - `wallMsPerTick`: `16.4949 -> 13.1864` (**-20.06%**, `p95`: `24.9579 -> 16.7384`)
  - `cpuAuxMsPerTick`: `8.2724 -> 7.8775` (**-4.77%**, `p95`: `9.9358 -> 9.7443`)

### 90s 4v4 Paired Holdout Sweep (`ranked-tactics-harness.mjs --split holdout --duration 90`, same seed/comp/side swap)
- **Sample-size shortfall disclosure**: Target was 32 pairs/mode across all 5 stages. Due to 2-vCPU VM wall-clock limits (~463s per 2-match 90s Tower pair, ~291–540s per 10-match Clams/Rainmaker/Zones batch, and a 590s per-command execution timeout), executed **5 pairs/mode across all 5 stages** for `zones`, `rainmaker`, and `clams`, and **1 pair (`halyard`)** for `tower` (16 paired blocks / 32 matches per repo, 96 matches total).
- **Holdout Seeds Used**:
  - `zones`: `541646651, 564969983, 2110367303, 3476329340, 3504912769`
  - `tower`: `4119369532`
  - `rainmaker`: `376637669, 1665223362, 1867513783, 4048480958, 4119325020`
  - `clams`: `2294898714, 2322930470, 2582426718, 3518298341, 3942961025`
- **Per-Repo Raw Means (`maxP / combP / ncdApprox / zeroP / msPerTick`)**:
  - `main`: Zones `40.30 / 55.40 / 0.00 / 0.000 / 17.32`; Tower `0.00 / 0.00 / 0.00 / 1.000 / 62.41`; Rainmaker `52.60 / 64.20 / 8.40 / 0.000 / 7.75`; Clams `33.60 / 45.00 / 0.60 / 0.100 / 9.88`.
  - `#2091`: Zones `44.80 / 69.20 / 0.20 / 0.000 / 13.92`; Tower `0.00 / 0.00 / 1.50 / 1.000 / 27.85`; Rainmaker `49.00 / 71.20 / 3.00 / 0.000 / 9.62`; Clams `42.30 / 59.40 / 0.20 / 0.100 / 18.85`.
  - `e550baf0b`: Zones `43.50 / 60.00 / 0.00 / 0.000 / 16.57`; Tower `0.00 / 0.00 / 1.50 / 1.000 / 78.00`; Rainmaker `56.90 / 69.40 / 1.20 / 0.000 / 9.58`; Clams `50.40 / 63.70 / 0.80 / 0.000 / 10.11`.
- **Stratified CI Reproducibility Caveat**: Because `scripts/benchmarks/ranked-tactics-harness.mjs` (`runBootstrapFor`) stratifies by `(mode, stage)` and requires `strata.every(st => st.length >= 2)`, **all 16 `(mode, stage)` strata** above (`N = 1` per stage across `zones`/`rainmaker`/`clams` as well as `tower`) fail the `>= 2` threshold and return `inferenceSupported: false` and `ciLow/ciHigh: null` for **both overall and per-mode** (including Clams) bootstrap CIs. All legacy CI intervals below are non-reproducible historical diagnostics from an earlier run and are not certified admission metrics.
- **Historical Paired Deltas & Unreproduced 95% Bootstrap CI (`e550baf0b` vs `main`, 16 pairs, non-certified)**:
  - Overall `maxProgress`: **+7.5938, 95% CI [+1.156, +14.906]**; `combinedProgress`: **+8.9063, 95% CI [-0.625, +20.281]**; `zeroProgress`: **-0.0312**; `nonCombatDeathsApprox`: **-2.0937** (Rainmaker **-7.20**).
  - Clams (`N=5`): `maxProgress` **+16.8000, 95% CI [+3.400, +32.400]**; `combinedProgress` **+18.7000**; `zeroProgress` **-0.1000**.
- **Historical Paired Deltas & Unreproduced 95% Bootstrap CI (`e550baf0b` vs `#2091`, 16 pairs, non-certified)**:
  - Overall `maxProgress`: **+4.5938, 95% CI [-6.250, +17.188]**; `nonCombatDeathsApprox`: **-0.4375** (Rainmaker **-1.80**).
  - Clams (`N=5`): `maxProgress` **+8.1000**; `combinedProgress` **+4.3000**; `zeroProgress` **-0.1000**; `msPerTick` **-8.7368, 95% CI [-10.481, -6.913]**.

## 7. Reproduction & Verification Commands
```bash
node --test patches/splatoon3/tests/ranked-team-tactics.test.mjs \
  patches/splatoon3/tests/ranked-bots.test.mjs \
  patches/splatoon3/tests/bot-ai-anti-cheat.test.mjs \
  patches/splatoon3/tests/bot-ranked-and-special-cache.test.mjs
npm run check:patches
npm run audit:migration
```
- Note on `npm run build`: `esbuild` is not installed in the sandbox VM (`node_modules` absent); build verification will run in GitHub Actions CI on the PR.
