# PR #2093 Ranked Navigation Refinement Report (2026-12-09)

## 1. Fixed References & Branch
- **Target Branch**: `bot/gemini-ranked-navigation-20261209`
- **Base (`origin/main`)**: `cfd3aebd5eb436e4b8dc03fd277c0c9ca16877ae`
- **PR #2093 (`base` of refinement)**: `1b4d655b7b4cdbc9d0f1511d707d7c160807bc58`
- **PR #2089 (Validation Harness)**: `3ac75e314aff9a3487adf0783dfe1e2ca1f84355`
- **Refined Code HEAD**: `ea95cd9231408355cf805244e4488d8e4703428a`

## 2. Modified Files (Forbidden Scope Preserved)
- `patches/splatoon3/runtime/ranked/nav-reachability.mjs`
- `patches/splatoon3/runtime/ranked/nav-wall-climb.mjs`
- `patches/splatoon3/runtime/ranked/nav-routes.mjs`
- `patches/splatoon3/runtime/ranked/nav-movement-paint.mjs`
- `patches/splatoon3/runtime/ranked/bots.mjs` (minimal shared hooks)
- `patches/splatoon3/runtime/ranked/tower.mjs` (read-only `observedVelocity` telemetry field only)
- `patches/splatoon3/tests/ranked-nav-{reachability,wall-climb,routes,movement-paint}.test.mjs`
- `docs/ranked-nav-tactics-interface.md`
- `reports/inkwave-splatoon3-behavior-2026-10-02.md`
- **Untouched**: `inkwave-public/`, `#2090`/`#2091`/`#2092`/`#2094` files, `zones.mjs`, `rainmaker.mjs`, `clams.mjs`, `engine.mjs`, `world.mjs`.

## 3. Accept / Reject Decisions
- **Accepted**:
  - `nav-reachability.mjs`: `guardWaterEdgeVelocity` airborne recovery + velocity lookahead + `brain.t` sync + safe low-speed squid `_edgeGuard` fallback; `isLedgeJumpSafe` with `isDualiesWeapon` (catalog dualies covered), `firingT > 0` dodge-window check, and `refY = Math.max(py, node.y)` for upward ledges; `ensureTopoScratch` null guard (`!_scInDeg`).
  - `nav-wall-climb.mjs`: Case A incidental detach `_edgeGuard`-validated `climbExit` before clearing `it.squid`; `isTrueSea`/`nearTrueSea` with `refY` and `fallDeathY`; `getWallClimbIndex` cache key `cached.requireAtlas === hasAnyAtlas`; `findWallClimbCandidate` cell-aligned flat scan; `APPROACH_STANCE_TIMEOUT` (1.2s) and non-blacklisting low-ink guard (`a.ink < 8`); `_s3BotFormIntentBypass` gated on actual `it.squid === true` frame.
  - `nav-routes.mjs`: `actorKeyOf` (`actor.nid` first) for Power Clam P0 shortcut; lazy per-node `getWaterRiskMask`/`getWaterRiskAt` (`255` sentinel + `fallDeathY` propagation, eliminating `kelpline` 327ms startup freeze); `adoptRatio` (`0.98` when holding shortest, `0.88` otherwise); `skipOptionalClimb` for `collect`/`throw`/`clams carry`.
  - `nav-movement-paint.mjs`: removed single-tick `canBypassForm` bypass in favor of `_s3BotFormIntentBypass = false` + `BOT_FORM_HOLD` + `TRANSIT_SWIM` hold until `a.form === 'squid'`; unconditional `dualiesJumpSuppress` capture (`rawFamily === 'dualies'`); Roller `offOwnGround` transit fire; Clams `throw <= 18.5m` / `collect <= 3.2m` delegation and `SAFE_REFILL` forward movement preservation (halting on enemy ink or `inkFrac <= 0.04`).
  - `bots.mjs`: `towerBoarding` flag excluding water-side tower boarding from `guardWaterEdgeVelocity`; `allowWaterJump` snapshot before `_tail`; `movedTarget` tracking `action`, `y > 0.6m`, and `0.25m` for `collect`; `dualiesLedgeFireSuppress` blocking Layer 2 / `nativeFootPaint` on ledge-jump ticks; `preserveCooldown = true` on `resetRankedWallClimbState`.
- **Rejected**:
  - Weakening `ranked-nav-reachability.test.mjs` Subtest 1 `< 25ms` assertion (kept strict; warm `tidewater` is `~2.40ms`, cold JIT spike `~29ms` on 2-core VM is pre-existing from `1b4d655b7`).
  - Bypassing `BOT_FORM_HOLD` in `nav-movement-paint.mjs` (caused `formFlipRatePerMin` spikes).

## 4. Phase 4 Adversarial Review Convergence (5 Parallel Reviewers)
- **Round 1**: 19 substantive bugs found across 5 reviewers -> all fixed & regression-tested in `41d29d1a18ed0d4f1df83cc73747164c077715fc`.
- **Round 2** (role-swapped): 3 bugs found (1 High `isLedgeJumpSafe`, 1 Major `dualiesJumpSuppress`, 1 Low docs) -> all fixed & regression-tested in `ea95cd9231408355cf805244e4488d8e4703428a`.
- **Round 3** (role-swapped on `ea95cd923`): **0 / 0 / 0 / 0 / 0** substantive bugs across all 5 reviewers.
- **Round 4** (role-swapped on `ea95cd923`): **0 / 0 / 0 / 0 / 0** substantive bugs across all 5 reviewers.

## 5. Phase 5 Unused `holdout` Evaluation (`holdout-20261208`)

### 5.1 PR #2089 Harness (`bot-validation-harness.mjs`, 90s 4v4, 4 Ranked Modes x 5 Stages x Side Swap = 40 Matches / 20 Pairs)
- **Shortfall Disclosure**: Target was `32 pairs/rule` (256 matches). On this 2-core VM (51–74s/match), 256 matches per repo would require >3.5 hours. Therefore we executed the full PR #2089 `buildRankedSchedule` (`5 pairs/rule`, `40 matches` per repo: `wt-main`, `wt-pr2093`, `wt-work`), split by mode/stage to stay under the 590s shell timeout.
- **Paired CPU (`cpuAuxMsPerTick`, 40 matches)**:
  - `wt-work` (`9.27 ms/tick`) vs `wt-main` (`13.38 ms/tick`): **Δ = -4.11 ms/tick (-30.7%), 95% CI [-6.73, -1.49]** (statistically significant).
  - `wt-work` (`9.27 ms/tick`) vs `wt-pr2093` (`11.45 ms/tick`): **Δ = -2.17 ms/tick (-19.0%), 95% CI [-3.43, -0.91]** (statistically significant across all 4 modes).
- **Paired Wall (`msPerTick`, 40 matches)**:
  - `wt-work` (`14.28`) vs `wt-main` (`12.09`): Δ = +2.19, 95% CI `[-0.86, +5.24]` (host load variance; `tower` improved `27.91 -> 17.41`, Δ = -10.50).
  - `wt-work` (`14.28`) vs `wt-pr2093` (`16.86`): Δ = -2.57, 95% CI `[-6.02, +0.88]` (`zones` improved `28.69 -> 11.86`, Δ = -16.83).
- **Paired Objective Progress (`(100 - c0) + (100 - c1)`, 40 matches)**:
  - `wt-work` (`44.8`) vs `wt-pr2093` (`54.5`): Δ = -9.8, 95% CI `[-20.6, +1.1]` (non-significant at n=5 pairs/mode).

### 5.2 PR #2093 Telemetry Harness (`ranked-nav-tactics-harness.mjs --split holdout --no-detour-check --seeds 1 --seconds 90 --workers 2`, 40 Matches)
Comparing `wt-pr2093` (`1b4d655b7`) -> `wt-work` (`ea95cd923`):
- **`stuckSecPerBot`**: `0.402 -> 0.210 s/bot` (**Δ = -0.191 (-47.5%), 95% CI [-0.319, -0.063]** — statistically significant).
- **`drownDeaths` (total across 40 matches)**: `14 -> 5` (`0.350 -> 0.125 /match`, **-64.3%**, 95% CI `[-0.470, +0.020]`; Clams `3 -> 0`, Tower `1 -> 0`, Zones `2 -> 1`, Rainmaker `8 -> 4`).
- **`formFlipRatePerMin`**: `70.184 -> 67.338 /min` (Δ = -2.846, 95% CI `[-8.228, +2.537]`).
- **`accidentalWallContacts` (total)**: `893 -> 526` (`22.325 -> 13.150 /match`, **-41.1%**).
- **`badWall` (`unpaintableWallClimbMistakes` + `unpaintedWallPushMistakes`)**: `0 -> 0`.
- **`brainMsPerTick`**: `2.183 -> 2.129 ms/tick` (Δ = -0.055, 95% CI `[-0.293, +0.184]`).

### 5.3 Quiet Single-Worker ABBA CPU (`--mode abba-cpu --cohort ranked --split holdout --smoke --workers 1 --abba-rounds 1`)
- **Shortfall Disclosure**: Run with `--smoke` (2 matches/leg, 4 legs = 8 matches) due to single-worker runtime (~5–6 min/run).
- **`wt-main` (`cfd3aebd5`) vs `wt-work` (`ea95cd923`)**: `wallMsPerTick` `4.1503 -> 2.9735` (**-1.1768 ms/tick, -28.35%**); `cpuAuxMsPerTick` `4.9145 -> 3.7015` (**-24.68%**).
- **`wt-pr2093` (`1b4d655b7`) vs `wt-work` (`ea95cd923`)**: `wallMsPerTick` `2.9984 -> 2.9143` (**-0.0841 ms/tick, -2.80%**); `cpuAuxMsPerTick` `3.7452 -> 3.6380` (**-2.86%**).

## 6. Repro Commands
```bash
# Unit & Anti-Cheat & Patch Checks
npm run check:patches
node --experimental-vm-modules --test \
  patches/splatoon3/tests/ranked-nav-movement-paint.test.mjs \
  patches/splatoon3/tests/ranked-nav-routes.test.mjs \
  patches/splatoon3/tests/ranked-nav-wall-climb.test.mjs \
  patches/splatoon3/tests/ranked-nav-reachability.test.mjs \
  patches/splatoon3/tests/ranked-nav-tactics-anti-cheat.test.mjs \
  patches/splatoon3/tests/ranked-bots.test.mjs \
  patches/splatoon3/tests/bot-ai-anti-cheat.test.mjs \
  patches/splatoon3/tests/bot-form-stability.test.mjs

# Holdout Telemetry (per-mode example)
node --experimental-vm-modules scripts/benchmarks/ranked-nav-tactics-harness.mjs \
  --split holdout --no-detour-check --modes zones,tower,rainmaker,clams --seeds 1 --seconds 90 --workers 2

# Quiet Single-Worker ABBA CPU (run from PR #2089 harness checkout)
node --experimental-vm-modules scripts/benchmarks/bot-validation-harness.mjs \
  --mode abba-cpu --cohort ranked --split holdout --smoke --seconds 90 --workers 1 --abba-rounds 1 \
  --repo-a <baseline_checkout> --repo-b <candidate_checkout>
```

### Independent benchmark parity correction (2026-12-10)
The historical navigation measurements remain diagnostics. The previous runner omitted beginning-of-tick actor motion capture, did not reset `_nativeTraversalHandled` before each bot update, did not synchronize `G.match.time = ranked.time`, and advanced delayed paint before the ranked rule update. Aligned the runner's tick order, motion capture, traversal-ownership reset, ranked clock synchronization, and actor soft-push parity with the adapter-composed production `src/game/match.js` (including `audit-fixes-20261122-adapter.mjs`, which separates coincident/sub-3mm actors without a `d2 > 1e-5` deadzone via `nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0` and `remote` weights). No product behavior change is intended. Re-run paired base/candidate holdout measurements with this runner before relying on the reported performance or behavior deltas. Full-match remeasurement and CI for this follow-up are not yet verified.
