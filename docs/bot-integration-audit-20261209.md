# INKWAVE Independent Measurement-Harness Hardening & 6-PR Integration Audit (2026-12-09)

- **Audit Branch**: `bot/gemini-independent-integration-20261209`
- **Hardened Harness Code HEAD**: `d8302c5afcb6baab313812f799e6247c9e500f3b`
- **Scope Boundary**: Measurement harness (`scripts/benchmarks/**`), validation tests (`scripts/tests/bot-validation-*.test.mjs`), and audit documentation (`docs/**`) **only**. Zero edits to `inkwave-public/**`, `patches/**`, or any existing PR branch (`#2089`–`#2094`).
- **Structured Raw Summary JSON**: [`docs/bot-integration-audit-20261209-summary.json`](./bot-integration-audit-20261209-summary.json)

## 1. Pinned Revisions (`rhgrive3/actions`, 2026-12-09)

| Ref / Candidate | Branch | Pinned SHA | Role |
|---|---|---|---|
| `origin/main` | `main` | `cfd3aebd5eb436e4b8dc03fd277c0c9ca16877ae` | Baseline |
| `#2089` | `bot/independent-validation-20261208` | `3ac75e314aff9a3487adf0783dfe1e2ca1f84355` | Original validation harness (base of this branch) |
| `#2090` | `bot/charger-deep-audit-20261208` | `d17805891e42cfea20a9e2b2dfa3579cd5f5ce4a` | Track A: 7 target charger bots |
| `#2091` | `bot/ranked-team-tactics-20261208` | `36b919562bccaef7e7c2c4da8c34796628e556b6` | Ranked 4-mode team tactics |
| `#2092` | `bot/noncharger-deep-audit-20261208` | `f00190499673fe4da744b298787d3260d462837c` | Assignment B: non-charger target weapons |
| `#2093` | `bot/ranked-navigation-tactics-20261208` | `1b4d655b7b4cdbc9d0f1511d707d7c160807bc58` | Team A: Ranked navigation & routes |
| `#2094` | `bot/ranked-cover-combat-20261208` | `f636adb0a0487c4a4705ee45fdfca5f2276548a8` | Track B: cover-aware perception & combat |
| `comp-c1` (`#2092+#2094`) | local read-only merge | `e6a4234dd` | Clean 2-way composite |
| `comp-c2` (`#2091+#2092`) | local read-only merge | `aaf137ec0` | Clean 2-way composite |
| `comp-m1` (`#2090+#2092`) | local read-only merge (2 disjoint-weapon hunks resolved) | `ba5f9d05d` | Manual 2-way composite |
| Hardened Harness | `bot/gemini-independent-integration-20261209` | `d8302c5afcb6baab313812f799e6247c9e500f3b` | Hardened `#2089` harness (code frozen before audit docs) |

## 2. Measurement Harness Hardening & Adversarial Review Audit Trail

### Commits on `bot/gemini-independent-integration-20261209`
1. `5b109fb48` — Fixed `#2089` failing Test #6, `abba-cpu` repo fallback & per-leg `stageCache` warmup (zero dropped modes), worker env sanitization, `stabilizeBotForm` & `playRankedEvents` tick parity, `rankedEffects?.dispose?.()`, `--holdout-namespace` / `--ranked-pairs` / `--modes` / `--stages`, `pairing=symmetric`, `(mode, stage)` stratification, `byMode` 95% CIs & 32-pair shortfall reporting, `runMultiAblation`, verdict precedence, and upstream-lock test.
2. `0828bfdf0` — Pinned external `stat.ink` source URL and period in `EXTERNAL_STAT_INK_REFERENCE` and documented separation from in-game `shooter` ratios.
3. `87647cfb5` — Round-1 adversarial review fixes (17 bugs resolved): rejected `--holdout-namespace` on non-holdout splits and untrimmed/empty namespaces; stripped all 4 `source-fixture.mjs` env vars; synced `printHelp()` and `buildMeta`; added `seedNamespace` to `catalog66`; added singleton `(mode, stage)` → `mode` → `pooled` bootstrap fallback; returned `null` for 0 paired blocks; fixed `byMode` unresolved ranked matches; unwrapped `abbaCpu?.abba?.deltaPct ?? abbaCpu?.deltaPct`; fixed `multiModeShortfall` `inconclusiveReason`; added `multi-ablation` support to `renderMarkdownReport`; hardened `runMultiAblation` `interactionAvailable`; restored exact `posReads === expectedBaselineReads` + instrumented `.x`/`.z`/`.vel` getters.
4. `d8302c5af` — Round-2 adversarial review fixes (7 bugs resolved): gated per-weapon (`K >= 2`), cohort (`cohortK >= 2`), and shooter (`shooterBlockCount >= 2`) bootstrap CIs; returned `null` for unobserved weapons; guarded `computeAblationInteraction` cohort summary on `weaponCount > 0`; aligned `runMultiAblation` `regressed > denominator_contaminated` precedence and kept underpowered positive runs `inconclusive`; made upstream-lock test fail closed (`BOT_AUDIT_BASE_SHA` → `origin/main` → `main` → `HEAD^1..HEAD` → throw); added `ticksRun` & `ranked` to `norm()` determinism/trace parity checks.

### Role-Swapped Adversarial Review Gate (4 Rounds, 5 Independent Roles/Round)
- **Round 1**: 17 substantive bugs identified across 4/5 roles → fixed in `87647cfb5`.
- **Round 2**: 7 substantive bugs identified across 4/5 roles → fixed in `d8302c5af`.
- **Round 3** (exact HEAD `d8302c5afcb6baab313812f799e6247c9e500f3b`, rotated roles A–E): **`SUBSTANTIVE_BUGS_FOUND: 0`** across all 5 roles.
- **Round 4** (exact HEAD `d8302c5afcb6baab313812f799e6247c9e500f3b`, freshly rotated roles A–E): **`SUBSTANTIVE_BUGS_FOUND: 0`** across all 5 roles.
- **Cross-Node Determinism**: Bit-exact identical output verified between Node `v18.20.4` and Node `v22.23.5` (`BIT_EXACT_N18_VS_N22: True`).
- **Verification**: `node --experimental-vm-modules --test scripts/tests/bot-validation-*.test.mjs` (**30/30 PASS**), `npm run check:patches` (**OK**, `reference 11.3.0`), `npm run audit:migration` (**PASS**, `sourceFilesExamined: 133`, `failures: []`).

## 3. Pre-Existing `main` Failures (Reproduced Independently)

1. `patches/splatoon3/tests/ranked-autonomy-integration.test.mjs` Test #6 (shared VM fixture Tower → Rainmaker transition): `rainmaker-pop` observed `[]` on `origin/main` (`cfd3aebd5`). Not introduced by `#2089`–`#2094`.
2. CI `patch_tests (4)` Tower deck assertion at line 227: pre-existing on `origin/main` (`cfd3aebd5`).

## 4. 6×6 Merge Conflict & Compatibility Matrix

- `#2089` merges cleanly with all 5 runtime PRs (`#2090`–`#2094`).
- **Clean 2-way pairs among `#2090`–`#2094`**: `C1 = #2092+#2094`, `C2 = #2091+#2092`, `C3 = #2090+#2091`, `C4 = #2092+#2093`. No clean 3-way subset exists.
- **Conflicting pairs**:
  - `#2090 × #2092`: 2 disjoint-weapon hunks (`bot-turf-paint.mjs:1426`, `bot-weak-weapon-combat.mjs:280`) — resolved cleanly in `comp-m1`.
  - `#2091 × #2093`: 5 hunks in `patches/splatoon3/runtime/ranked/bots.mjs`.
  - `#2091 × #2094`: 2 hunks in `patches/splatoon3/runtime/ranked/bots.mjs`.
  - `#2093 × #2094`: 3 hunks in `patches/splatoon3/runtime/ranked/bots.mjs` + report doc.
  - `#2090 × #2093`, `#2090 × #2094`: `reports/inkwave-splatoon3-behavior-2026-10-02.md`.

## 5. External Reference vs. In-Game Ratio Separation

- **External Reference (`stat.ink`)**:
  - Sources: `https://stat.ink/entire/weapons3` and `https://stat.ink/entire/weapons3/regular/nawabari?xp=2&season=17`
  - Period: Splatoon 3 Season 17 (`2026-09-01` to `2026-12-09`), human 3-min Turf / 5-min Ranked matches, 7 players/battle.
  - Used **strictly as an external sanity reference**, never conflated with INKWAVE 90s headless bot ratios.
- **In-Game `shooter` Ratios**:
  - **Fixed-baseline ratio**: candidate weapon turf / `main` baseline `shooter` turf (`666.68` on `holdout-20261209`).
  - **Dynamic same-match ratio**: candidate weapon turf / candidate `shooter` turf. Whenever candidate `shooter` shifts by `|Δ| > 2.0%` (`denominatorShifted: true`, observed on `#2091`, `#2093`, `#2094`, `comp-c1`, `comp-c2`, `comp-m1`), dynamic ratios are denominator-contaminated and must not be read as pure weapon-relative improvements.

## 6. Empirical Evaluation Protocol & Exact Seeds (`holdout-20261209`)

- **Format**: 90s 4v4 across all 5 stages (`tidewater`, `kelpline`, `halyard`, `cargo`, `scorch`) × all 4 Ranked rules (`zones`, `tower`, `rainmaker`, `clams`), identical seed/comp/side-swap (`pairing=symmetric`).
- **Observed vs. Target Sample Size (Shortfall Disclosure)**:
  - Observed: **5 pair blocks/mode** (20 pairs = 40 full 90s matches per revision; 360 matches total across 9 revisions).
  - Target: **32 pair blocks/mode** (128 pairs = 256 matches per revision).
  - **Explicit Shortfall**: **27 pairs/mode** (`insufficient_pairs_by_mode:clams=5<16,rainmaker=5<16,tower=5<16,zones=5<16`). Consequently, the hardened harness correctly forces `verdict = inconclusive` on all positive candidates until the 32-pair target is reached; negative blockers (upstream lock, build break, CPU regression, objective regression, negative interference) remain immediately actionable.
- **Bootstrap**: Pair-unit cluster bootstrap, `iterations=2000`, `seed=20261209`, `resamplingStrataMode="mode"` (singleton `(mode, stage)` fallback).
- **ABBA CPU Protocol**: Single-worker (`workers=1`), `trace=false`, 15s, all 4 Ranked modes, explicit `stageCache` warmup per leg. Both `wallMsPerTick` and `cpuAuxMsPerTick` (`process.cpuUsage()`, immune to shared-host wall contention) are recorded.
- **Exact Seeds (`holdout-20261209`)**:
  - `zones`: `1956520466` (tidewater), `980004747` (kelpline), `3179577036` (halyard), `168680013` (cargo), `3369540600` (scorch)
  - `tower`: `2895179343` (tidewater), `2571219102` (kelpline), `2893987554` (halyard), `2158850856` (cargo), `3564255682` (scorch)
  - `rainmaker`: `1065835669` (tidewater), `1954064876` (kelpline), `3594472563` (halyard), `626332905` (cargo), `3189357363` (scorch)
  - `clams`: `3587910051` (tidewater), `3422842787` (kelpline), `3639471580` (halyard), `2887167903` (cargo), `1941479578` (scorch)

### Exact Repro Commands
```bash
# Ranked 4-mode 90s holdout sweep (run per revision worktree)
node --experimental-vm-modules scripts/benchmarks/bot-validation-harness.mjs run \
  --repo <WORKTREE_PATH> \
  --cohort ranked --split holdout --holdout-namespace holdout-20261209 \
  --ranked-pairs 5 --seconds 90 --workers 4 \
  --out <OUT_DIR>/<REV>.json --csv <OUT_DIR>/<REV>.csv

# Independent single-worker ABBA CPU comparison
node --experimental-vm-modules scripts/benchmarks/bot-validation-harness.mjs abba-cpu \
  --repo-a <WT_MAIN> --repo-b <WT_CAND> \
  --cohort ranked --ranked-pairs 1 --seconds 15 --workers 1 \
  --out <OUT_DIR>/main-vs-<REV>.json

# Pair-unit cluster bootstrap comparison & 2x2 ablation
node --experimental-vm-modules scripts/benchmarks/bot-validation-harness.mjs compare \
  --base <OUT_DIR>/main.json --cand <OUT_DIR>/<REV>.json \
  --abba-cpu <OUT_DIR>/main-vs-<REV>.json \
  --iterations 2000 --seed 20261209
```

## 7. Ranked 4-Mode 90s `holdout-20261209` Results & ABBA CPU

| Candidate (SHA) | ΔTurf [95% CI] | ΔTeamCells [95% CI] | `shooter` Δ | KD sum (base `0.9200`) | ABBA `cpuAux` Δ (`wall` Δ) | Hard Blockers / Gate Failures |
|---|---|---|---|---|---|---|
| `#2090` (`d17805891`) | `+30.98 [-10.12, +74.87]` | `+149.7 [-188.4, +510.3]` | `+0.61%` | `0.9310 (+0.0110)` | **`-0.14%`** (`+21.45%`*) | **Upstream-lock edit** (`inkwave-public/src/game/bots.js`), `teamOwnedCellsClusterCi95` |
| `#2091` (`36b919562`) | `+119.30 [+49.27, +193.98]` | `+1796.9 [+733.6, +2806.2]` | `+8.22%` (shifted) | `0.9561 (+0.0360)` | **`+42.90%`** (`+60.42%`) | **Severe CPU fail** (Clams `+120.46%`, Tower `+43.68%`), Tower `ΔProg -33.8 [-69.7, -10.1]`, 3 CI failures |
| `#2092` (`f00190499`) | `+4.22 [-21.15, +31.30]` | `-155.3 [-485.6, +170.9]` | `-1.92%` | `0.9334 (+0.0134)` | **`-2.77%`** (`-5.71%`) | 0 PR CI failures; Ranked Zones `ΔTurf -77.62`, Tower `ΔTurf -21.55` (both sig-) |
| `#2093` (`1b4d655b7`) | `+135.05 [+52.89, +223.91]` | `+2117.1 [+1255.1, +3111.3]` | `+25.91%` (shifted) | `0.9269 (+0.0068)` | **`-2.30%`** (`-4.57%`) | **`build_site` cross-package import fail** (`nav-routes.mjs:7`), `nav-routes.mjs:327-328` unguarded `target.pos`, `survivalRate` & `significantWeaponRegression` fail |
| `#2094` (`f636adb0a`) | `+20.93 [-16.26, +63.14]` | `+56.1 [-270.0, +401.7]` | `+4.25%` (shifted) | `0.9322 (+0.0122)` | **`+6.22%`** (`-5.96%`) | **`cpuAux +6.22%` > `+2.0%` gate** (Rainmaker `+14.54%`, Tower `+10.83%`), 2 stale CI tests + `browser (chromium)` |
| `comp-c1` (`#2092+#2094`) | `-16.18 [-53.26, +17.52]` | `-301.4 [-694.0, +45.5]` | `-5.34%` (shifted) | `0.9331 (+0.0131)` | **`+7.15%`** (`+14.25%`) | **Negative interference `I = -41.33`**, Zones `ΔTurf -116.30 [-194.29, -42.24]`, CPU fail |
| `comp-c2` (`#2091+#2092`) | `+118.38 [+43.99, +198.22]` | `+1766.5 [+702.9, +2870.0]` | `+10.68%` (shifted) | `0.9672 (+0.0472)` | **`+40.21%`** (`+16.76%`) | **Negative interference `I = -5.13`**, Tower `ΔProg -45.8 [-79.0, -21.3]`, Clams CPU `+126.15%` |
| `comp-m1` (`#2090+#2092`) | `+28.75 [-4.21, +66.20]` | `+148.9 [-155.0, +453.9]` | `+3.70%` (shifted) | `0.9466 (+0.0265)` | N/A | **Negative interference `I = -6.45`**, inherits `#2090` upstream-lock blocker |

*\*Note on `#2090` ABBA wall time*: Shared-host CPU contention (`loadavg 3.5–5.8`) inflated `wallMsPerTick` (`+21.45%`) on the early `pr-2090` run; `process.cpuUsage()` (`cpuAuxMsPerTick: 4.4977 -> 4.4916 ms/tick`, `-0.14%`) cleanly isolated true process CPU cost (`main` stayed within `4.316–4.498 ms/tick` across all 7 ABBA runs).

### Per-Mode Highlights (`holdout-20261209`, 5 pairs/mode, shortfall `27/mode`)

- **Zones**: `#2091` (`ΔCells +2784.9 [+1664.6, +4139.3]`) and `#2093` (`ΔCells +1464.1 [+790.8, +2408.6]`) increase map control, whereas `#2092` (`ΔTurf -77.62 [-147.23, -16.67]`) and `comp-c1` (`ΔTurf -116.30 [-194.29, -42.24]`) regress significantly.
- **Tower**: `#2091` (`ΔTurf +411.90`, `ΔCells +4470.0`) suffers a **statistically significant objective regression** (`ΔRankedProgress -33.8 [-69.7, -10.1]`), amplified in `comp-c2` (`ΔRankedProgress -45.8 [-79.0, -21.3]`). `#2092` regresses `ΔTurf -21.55 [-37.23, -6.54]`.
- **Rainmaker**: `#2094` shows positive objective progress (`ΔRankedProgress +19.7 [+0.4, +37.5]`); `#2091` (`ΔTurf +95.44`, `ΔCells +1623.3`) and `#2093` (`ΔTurf +178.05`, `ΔCells +2068.1`) gain paint/cells without significant progress gains.
- **Clams**: `#2091` gains objective progress (`ΔRankedProgress +22.0 [+4.5, +44.8]`) at an unacceptable `+120.46%` CPU cost (`3.5833 -> 7.8998 ms/tick`). `#2090` (`ΔTurf +78.24`), `#2092` (`ΔTurf +69.52`), and `#2093` (`ΔTurf +78.82`) show positive turf deltas.

### 2×2 Ablation Interaction Summary (`I = Δ(A+B) - (ΔA + ΔB)`)

| Composite | Components | `ΔA + ΔB` (Turf) | `Δ(A+B)` (Turf) | Interaction `I` | Negative Interference? |
|---|---|---|---|---|---|
| `comp-c1` | `#2092 + #2094` | `+25.15` | `-16.18` | **`-41.33`** | **YES** (5/5 weapons negative `I`, 4/5 negative combined) |
| `comp-c2` | `#2091 + #2092` | `+123.52` | `+118.38` | **`-5.13`** | **YES** (5/5 weapons negative `I`, Tower `ΔProg -45.8`) |
| `comp-m1` | `#2090 + #2092` | `+35.20` | `+28.75` | **`-6.45`** | **YES** (5/5 weapons negative `I`) |

## 8. Adopt / Hold / Reject Verdicts & Owner Handoffs

- **ADOPT (this PR)**: Hardened measurement harness (`bot/gemini-independent-integration-20261209`, `d8302c5af`) superseding `#2089` after 2 consecutive 0-bug adversarial review rounds, 30/30 passing tests, and bit-exact Node 18/22 determinism.
- **REJECT / HOLD (all 5 runtime PRs & all 3 composites — zero runtime PRs meet merge bar as-is)**:
  - **`#2090` (REJECT — Owner Handoff)**: Remove direct edits to upstream-locked `inkwave-public/src/game/bots.js:28,41,347-355,431` (breaks `validate_core` ref count `13 -> 14` and `patch_tests (2),(3),(4),(6)`); route charger logic through `patches/splatoon3/runtime/*` hooks only. Re-run `weak17` + Ranked 32-pair holdout once compliant.
  - **`#2091` (REJECT / HOLD — Owner Handoff)**: Fix `+42.90%` `cpuAux` regression (Clams `+120.46%`, Tower `+43.68%` — cache/throttle per-tick tactical scans), fix Tower objective regression (`ΔRankedProgress -33.8 [-69.7, -10.1]`, bots over-painting instead of riding/advancing Tower), and fix 3 PR-introduced test failures (`ranked-team-tactics.test.mjs:330`, `ranked-bots.test.mjs:43,253`).
  - **`#2092` (HOLD — Owner Handoff)**: Cleanest runtime PR (`0` PR-introduced CI failures, `-2.77%` faster CPU, clean anti-cheat), but **do not adopt for Ranked** (`ΔTurf +4.22`, `ΔCells -155.3`, significant Turf regressions on Zones `-77.62` and Tower `-21.55`). Keep scoped to Turf `weak17` 90s holdout verification (32 pairs) and resolve the minor `s3-slosher-washtub` carve-out in `bot-turf-paint.test.mjs:1431,1478`.
  - **`#2093` (REJECT / HOLD — Owner Handoff)**: Remove static cross-package import `../../../native-stages/runtime/native-bots.mjs` at `patches/splatoon3/runtime/ranked/nav-routes.mjs:7` (breaks `build_site`, `account`, `neutral-loader-fixture`, `ranked`); guard `brain.target.pos` at `nav-routes.mjs:327-328` for hidden-enemy anti-cheat compliance; investigate `survivalRate` and `significantWeaponRegression` gate failures despite strong paint/cell gains (`ΔTurf +135.05`, `ΔCells +2117.1`, `cpuAux -2.30%`).
  - **`#2094` (HOLD — Owner Handoff)**: Preserve its genuine anti-cheat fix (`bot-weak-weapon-combat.mjs:264,294,308` eliminating baseline hidden `target.pos` reads `2 -> 0`), but optimize `+6.22%` `cpuAux` overhead (Rainmaker `+14.54%`, Tower `+10.83%` exceeds `+2.0%` gate), update 2 stale regression tests (`bot-cover-round1-regressions.test.mjs:121`, `bot-cover-round3-regressions.test.mjs:19`), fix `browser (chromium)` failure, and investigate severe negative interference (`I = -41.33`) when combined with `#2092`.
  - **All 3 Composites (`comp-c1`, `comp-c2`, `comp-m1`)**: **REJECT** — every tested combination exhibits negative interference (`I = -41.33`, `-5.13`, `-6.45`). Do not merge multiple runtime PRs together without per-PR fixes and fresh 32-pair/mode 2×2 ablation verification.
