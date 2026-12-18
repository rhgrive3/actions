# Native Stage Display Mesh Optimization Proposal (V7.5 / V9)

**Date**: 2026-12-17  
**Status**: Proposal / Reviewer Sign-off (Prototype Only — Not Yet Wired Into Production `prebuild-native.mjs`)  
**Scope**: Display mesh (`vertices.*.bin` / `indices.*.bin`) of the 23 native stages in `native-prebuilt/` only. Collision (`triangles.0.bin`, `normals.0.bin`, `nodes.0.bin`), paint faces (`faceF64`/`faceI32`/`mask`), and `inkwave-public/` are **untouched**.

---

## 1. Background & Baseline

Current native stages preserve raw KiTrix OBJ display vertices and indices with zero mesh simplification or unseen-face culling inside `patches/native-stages/tools/prebuild-native.mjs`.

| Category | Stage / Statistic | Display Triangles | Notes |
| :--- | :--- | ---: | :--- |
| Native (23 stages) | Min (`undertow`) | 139,248 | |
| Native (23 stages) | **Median (`inkblot`)** | **205,075** | Primary median benchmark |
| Native (23 stages) | Average | 234,324 | |
| Native (23 stages) | **Max (`eeltail`)** | **436,528** | Primary worst-case benchmark |
| Custom (`MAP_LAYOUTS`) | `kelpline` | 136,168 | Target reference zone |
| Custom (`MAP_LAYOUTS`) | `tidewater` | 157,364 | |
| Custom (`MAP_LAYOUTS`) | `cargo` / `halyard` | 452,048 / 573,246 | Prop-heavy outliers |

**Goal**: Bring median native stages (`inkblot` ~205k) down toward Kelpline/Tidewater (~136k–157k) and cut heaviest stages (`eeltail` ~436k) by ~40%+ **without introducing visible gameplay-distance defects** (missing signs, broken wall shading, thinned foliage, or silhouette shrinkage).

---

## 2. Key Technical Findings From Local Lab (V1 → V9)

1. **Why naive `meshoptimizer` failed (V1–V3)**:
   - KiTrix OBJs split vertices 3–4× along hard edges and UV seams (`Kind_Locked` reduces only ~1.7%).
   - Naive `Permissive` decimation hit -55.0% on `eeltail` (436k → 196k), but degraded textured PSNR to 25.9–27.5 dB with 3 visible regressions: diagonal shading splits on arena walls, `Flower00` petal thinning, and mid-distance roof chipping.
2. **Hard-edge protection + closed-box collapse bug (V4–V6)**:
   - Setting normal attribute weight `normalWeight >= 1.5 × maxError` (or `>= 2.5 × maxError` when `LockBorder` is relaxed) mathematically prevents 90° hard-edge collapse (`√2 × nw > maxError`), eliminating wall shading splits.
   - Testing on `inkblot` exposed a subtle failure mode: thin closed boxes (the `5649/07` signboard, window blinds) and thin flower petals (`Flower00`) have no open border, so `Permissive` + `LockBorder` still collapsed them to **0 triangles**.
3. **Connected-component protection (V7.5 — Zero-Defect Floor)**:
   - Splitting each object into 1mm-quantized connected components (Union-Find) and strictly protecting `<= 14`-triangle components, `< 3 cm` thin sheets, and `alpha`/`grate`/`glass` inside the arena—plus a per-component bounding-box drift guard—completely eliminated sign/blind/flower regressions (**PSNR 40.7–51.5 dB**).
   - However, pure mesh decimation under strict zero-defect protection caps out at **-11.5% (`inkblot`) to -20.0% (`eeltail`)**.
4. **Playable-arena visibility culling + far-BG clutter culling (V9 — Recommended)**:
   - `patches/native-stages/runtime/native-render.mjs` renders native stage materials with `side: THREE.DoubleSide`, so visibility culling **must not** use backface culling.
   - Instead, `vis_cull.cpp` places ~300 realistic gameplay camera probes across walkable collision floors (`minY + 1.8m`, multi-level `maxY + 1.8m`, jump `maxY + 5.5m`, spawn pads, and Super Jump ceiling `maxY + 14m`) and renders 6-face cubemaps (`256×256`) using solid opaque triangles (`!alpha && !grate && !glass`) as conservative occluders (`z * 1.004 + 0.04m` bias so coplanar decals stay visible).
   - Triangles with `maxPx == 0` across all ~1,800 views are 100% occluded from the entire playable arena and removed safely.
   - Non-collidable, non-paintable background micro-clutter (`dist > 45m` with `maxDim < 1.5m` or `maxPx <= 1`; `dist > 22m` with `maxDim < 0.7m` or `maxPx <= 1`) is culled alongside stronger far-BG decimation (`>45m`), while preserving arena/near-BG V7.5 protection.

---

## 3. Benchmark Results (2× SSAA 1280×720 Textured Verification)

| Stage | Variant | Display Triangles | Tri Δ | Vertices Δ | Geom Bytes (Before → After) | Textured PSNR | Visual QA Notes |
| :--- | :--- | :--- | ---: | ---: | :--- | ---: | :--- |
| `inkblot` (Median) | **V7.5** (Decimate only) | 205,075 → 181,591 | -11.5% | -14.7% | 11.50 → 9.89 MB (-14.0%) | 40.72 dB | Indistinguishable from baseline |
| `inkblot` (Median) | **V9** (VisCull + FarBG + V7.5) | 205,075 → **152,425** | **-25.7%** | **-26.5%** | 11.50 → **8.47 MB (-26.4%)** | 33.44–51.86 dB | Arena, `5649/07` sign, glass, props 100% intact; tiny >45m tower antenna culled |
| `eeltail` (Heaviest) | **V7.5** (Decimate only) | 436,528 → 349,156 | -20.0% | -19.2% | 24.58 → 19.82 MB (-19.4%) | 51.49 dB | `Flower00` & `WaterTank00` 100% intact |
| `eeltail` (Heaviest) | **V9** (VisCull + FarBG + V7.5) | 436,528 → **249,682** | **-42.8%** | **-41.6%** | 24.58 → **14.30 MB (-41.8%)** | 36.99 dB | Arena, bridge, scaffolding, buildings intact; >45m AC/laundry micro-clutter culled |

### V9 Per-Zone Breakdown

- **`inkblot`**: `in` -15.0% (114,943 → 97,737) | `near` -25.4% (46,706 → 34,837) | `mid` -38.3% (16,040 → 9,896) | `far` -63.6% (27,386 → 9,955)
- **`eeltail`**: `in` -21.6% (200,402 → 157,038) | `near` -8.9% (40,075 → 36,495) | `mid` -47.8% (79,672 → 41,583) | `far` -87.5% (116,379 → 14,566)

---

## 4. Phased Rollout Plan (進め方)

### Phase 1: Design & Prototype Review (This PR)
- Reviewers inspect the algorithm, prototype scripts (`patches/native-stages/tools/experimental/`), and quality/reduction trade-offs.
- Zero impact on CI, `package.json`, `prebuild-native.mjs`, or `native-prebuilt/` LFS assets.

### Phase 2: Opt-in `prebuild-native.mjs` Integration + Automated Guardrails
- Add an opt-in flag (`--optimize-display-mesh=v9|v7.5|off`, default `off` initially) to `patches/native-stages/tools/prebuild-native.mjs`.
- Re-emit standard per-object local indices (`0 .. obj.vc - 1`) and `obj.vo` / `obj.vc` / `obj.io` / `obj.ic` / `boundingSphere` / `bounds` / `stageIntegritySha256` without altering collision, BVH, or paint-face buffers.
- Add automated regression checks:
  - `validate-geometry.mjs` passes with zero NaN/degenerate/out-of-range indices.
  - Small-component preservation assertion (`<= 14`-tri visible arena components never collapse to 0).
  - Collision/paint hash invariance assertion (exact byte-for-byte identity of `triangles`, `normals`, `nodes`, `flags`, `mask`, `faceF64`, `faceI32`).

### Phase 3: 2-Stage Canary Rebuild (`eeltail` + `inkblot`) & Browser Visual/GPU QA
- Run the opt-in pipeline on `eeltail` and `inkblot` in a dedicated canary PR.
- Capture real Playwright/WebGL screenshots across multiple gameplay viewpoints (spawn, mid, high perch, Super Jump) and compare against `main`.
- Measure real GPU/CPU frame time and VRAM savings via `native-gpu-budget.mjs` / browser profiler.

### Phase 4: Full 23-Stage Rollout
- Once canary visual QA and GPU benchmarks pass, enable `--optimize-display-mesh` for all 23 native stages in a batch LFS rebuild PR with per-stage before/after triangle/byte/PSNR receipts.

---

## 5. Open Questions for Reviewers (レビュアーへの確認事項)

1. **Preset Selection**: Should Phase 3 canary target **V9** (-26% to -43%, culls tiny >45m antenna/AC clutter) or a slightly softer **V9-safe** (e.g., protect tall vertical silhouette props like antennas even at >45m, trading ~1–2% triangles for cleaner skyline silhouettes)?
2. **Dependency / Toolchain**: `optimize-display-mesh-v9.mjs` uses `meshoptimizer` (WASM) and a small C++17 OpenMP helper (`vis_cull.cpp`, ~24–49s per stage on 2 cores). Is adding `meshoptimizer` as a `devDependency` (or tools-only dependency) acceptable, and should `vis_cull.cpp` be compiled on demand by `prebuild-native.mjs` or fall back to JS-only V7.5 when `g++` is unavailable?
3. **Rule-Layer Handling**: On `eeltail`, `Pnt` (`FldObj_District00_PackPnt_*`) adds 68,280 triangles alongside `base`. Should visibility culling keep all rule layers (`Pnt`, `Tcl`, `Var`, `Vcl`, `Vgl`, `Vlf`) strictly isolated as non-occluders of each other so switching modes never exposes a face occluded by a Turf-War-only prop? *(Recommended: yes — treat `ruleLayer !== null` objects as non-occluders in Pass 1.)*

---

## 6. Local Reproduction (Prototype Scripts)

```bash
# 1. Compile the visibility culler
g++ -O3 -fopenmp -march=native patches/native-stages/tools/experimental/vis_cull.cpp -o /tmp/vis_cull

# 2. Run V9 on a smudged stage directory (e.g., /tmp/stage-inkblot)
node patches/native-stages/tools/experimental/optimize-display-mesh-v9.mjs \
  --stage-dir /tmp/stage-inkblot \
  --out-dir /tmp/stage-inkblot-v9 \
  --vis-cull-bin /tmp/vis_cull
```

---

## 8. Follow-Up Overdraw Audit & Toggleable Experiments 1–3 (`eeltail` Only)

Following the reviewer's `inkwave-draw-audit.zip` baseline (`01f87db`, 8 players, `medium`, `960×540`, fixed `dynScale=1`, steps 784/790/796 mean), we audited the remaining gap between Eeltail V9 and Kelpline and implemented strictly opt-in, `eeltail`-only experiments through canonical `patches/` and `scripts/` sources (100% off by default; `inkwave-public/` and default `native-prebuilt/eeltail/` untouched).

### 8.1 Gap Decomposition (Reviewer Audit Baseline vs Kelpline)
- **Kelpline**: Total `501,847.3` tris (`137.0` calls) | `main_stage` `132,152.0` | `main_environment` `131,568.0` | `main_local` `31,167.0` (`game` LOD).
- **Eeltail `main` (`01f87db`)**: Total `790,635.3` tris (`306.33` calls) | `main_stage` `342,073.3` | `main_environment` `127,086.0` | `main_local` `100,728.0` (`hero` LOD).
- **Eeltail V9**: Total `662,210.0` tris (`301.33` calls) | `main_stage` `213,648.0` | `main_environment` `127,086.0` | `main_local` `100,728.0`.
- **Important non-stage delta**: Local character LOD (`hero` vs `game`) accounts for **`+69,561.0` tris** (`100,728 − 31,167`). We do **not** alter character LOD or camera framing; all metrics below report both total gameplay submitted triangles and per-pass breakdown.

### 8.2 Experiment Decisions (Adopted vs Rejected / Deferred)

| Experiment | Query Flag (`?nativePerfExperiment=...`) | Decision | Rationale & Measured Effect |
| :--- | :--- | :--- | :--- |
| **Exp 1: Common Environment Overdraw** | `eeltail-env-cull` | **Adopted (conservative opt-in only; blanket hiding REJECTED)** | 29-camera 3D depth-buffer occlusion proof showed blanket hiding of `CitySkyline`/`Trees`/`Sea`/`Terrain`/`FarScenery` is **unsafe** because Bravo spawn (`20°–80°`), Alpha spawn (`280°–320°`), mid bridge, Super Jump (`38m`), Judge Overview (`62m`), and Diorama visibly expose horizon gaps. Implemented fail-open per-frame `64×36` conservative occlusion culling (`native-env-cull.mjs`) using 768 opaque Eeltail occluder triangles + `drawRange(0,0)` / `InstancedMesh.count=0` with `onAfterRender` & stage-switch cleanup (`rebuildForArena`, `releaseNativeWorld`, rollback). Saves **`−12,140` tris** (`Terrain` q0) at steps 784–796 with **0** hierarchy breakage. Real-device GPU vs JS CPU trade-off remains unmeasured. |
| **Exp 2: Exact Same-Winding Duplicate Dedup** | `eeltail-dedup` (opaque), `eeltail-dedup-alpha` (`alphaTest`) | **Adopted (RECOMMENDED — zero runtime CPU cost)** | Removes exact 8-float + `nativeNormalCone` same-winding (cyclic-only) duplicate triangles at display load time while preserving reversed-winding petals (`Flower00`), original `nativeNormalCone` hemisphere selection, and pre-dedup 512-tri tile-culler eligibility (`TreeSlipBody` `894→447` keeps its 12-tile culler). Excludes `glass`/`transparent`/`underlay`/`dynamic`. Removes **`20,662`** geometry tris (`5,333` opaque + `15,329` `alphaTest`), saving **`−19,373.0` drawn tris** (`−4,044` opaque + `−15,329` `alphaTest`) every frame with `+0` draw calls and bit-for-bit identical zoomed 2× SSAA renders (`PSNR = ∞`). |
| **Exp 3: Remaining High-Cost Decor LOD/Retiling** | *(none)* | **Rejected / Deferred** | `nativeDisplayCullingSteps` already runs 16m tile frustum culling + coalesced index packing (1 draw/mesh). Tightening `16m → 8m` saves only `4,617` tris while pushing `AirCom`/`Scaffolding` onto scalar loops + 2× `bufferSubData`. Naive per-tile draws explode draw calls; in-arena prop distance culling risks popping across the 196m alley. Deferred unless real-device GPU profiling proves vertex-bound. |

### 8.3 Chromium Verification Matrix (8p, `medium`, `960×540`, `dynScale=1`, steps 784/790/796 mean)

All runs executed on freshly built `site-base` and `site-v9` (emitted via `patches/native-stages/tools/experimental/emit-prebuilt-eeltail-v9.mjs` with local `0..vc-1` indices, 16 MiB chunks, SHA-256, and byte-identical collision/paint arrays).

| Configuration | Total Tris | Calls | `main_stage` | `main_environment` | Paint Grid Digest (step 796) | Actor Pos Hash (step 796) | Errors |
| :--- | ---: | ---: | ---: | ---: | :--- | :--- | ---: |
| `kelpline` (reference) | `492,732.0` | `122.33` | `131,272.0` | `131,568.0` | `4e6909aeb4a3ca74:461824` | `ab16589361f4fcbe` | `0` |
| `eeltail` (`main` base) | `709,072.3` | `315.00` | `329,269.7` | `127,086.0` | `30b5e334367fea83:2460682` | `5e9edb505369e087` | `0` |
| `eeltail` (`V9` only) | `585,282.0` | `306.00` | `205,479.3` | `127,086.0` | `30b5e334367fea83:2460682` | `5e9edb505369e087` | `0` |
| `V9 + eeltail-env-cull` (Exp 1) | `573,142.0` | `306.00` | `205,479.3` | `114,946.0` | `30b5e334367fea83:2460682` | `5e9edb505369e087` | `0` |
| `V9 + eeltail-dedup` (Exp 2 opaque) | `581,238.0` | `306.00` | `201,435.3` | `127,086.0` | `30b5e334367fea83:2460682` | `5e9edb505369e087` | `0` |
| `V9 + eeltail-dedup,eeltail-dedup-alpha` (Exp 2 all) | `565,909.0` | `306.00` | `186,106.3` | `127,086.0` | `30b5e334367fea83:2460682` | `5e9edb505369e087` | `0` |
| `V9 + Combined` (Exp 1 + Exp 2) | **`553,769.0`** | `306.00` | **`186,106.3`** | **`114,946.0`** | `30b5e334367fea83:2460682` | `5e9edb505369e087` | `0` |

### 8.4 Visual Diff, Mandatory Controls, Rules, Stage-Switch & GPU Honesty
- **Mandatory Control 1 (Unchanged V9 Redraw)**: Outside animated left HUD (`x >= 300`), `0` changed pixels (`541` total pixels in full screenshot strictly inside left HUD `x ∈ [26, 299]`).
- **Mandatory Control 2 (Known-Visible-Object-Hidden)**: Hiding `display.group` produced **`452,995 / 518,400` changed pixels (`87.383%`, `maxDiff = 243`, `PSNR = 7.27 dB`)**.
- **Multi-Viewpoint & Day/Sunset (`V9` vs `V9 + Combined`, outside HUD `x >= 300`)**:
  - `sunset_gameplay`: **0 px** (`maxDiff = 0`)
  - `alpha_spawn_gap`: **0 px** (`maxDiff = 0`)
  - `bravo_spawn_gap`: **0 px** (`maxDiff = 0`)
  - `super_jump_38m`: **0 px** (`maxDiff = 0`)
  - `judge_overview`: **0 px** (`maxDiff = 0`)
  - `step784_gameplay`: **5 px** (`maxDiff = 3`, sub-pixel MSAA edge tie-break)
  - `mid_bridge_high`: **7 px** (`maxDiff = 10`, sub-pixel MSAA edge tie-break)
  - 60-frame motion sequence (steps 790–840): zero popping or flicker (`PSNR 39.7–67.0 dB`, dominated by left HUD CSS animation).
- **All 5 Rules (`turf`, `zones`, `tower`, `rainmaker`, `clams`)**: Loaded cleanly on `eeltail` with combined flags ON (`8` actors, `0` console/page errors).
- **Stage-Switch State Restoration (`eeltail → kelpline → eeltail`)**: After switching to `kelpline`, `G.env._nativeEnvCullState === null` (all hooks detached/restored cleanly); switching back to `eeltail` cleanly re-installed `eeltail-env-cull` and `dedupRemoved = 20,662`.
- **Real-Device GPU Timing — 未測定 (Unmeasured)**: This VM has no physical GPU (`/dev/dri` absent; SwiftShader CPU software rasterizer only). On SwiftShader (zero screenshots/sync inside loop), 15-frame mean was `29.77 ms/frame` (`V9`) vs `47.31 ms/frame` (`V9 + Combined`, reflecting JS CPU cost of `eeltail-env-cull`'s software depth grid). Real-device GPU frame time must be benchmarked on physical hardware before promoting `eeltail-env-cull`; `eeltail-dedup` + `eeltail-dedup-alpha` has zero per-frame CPU overhead and is the safest immediate promotion candidate.

### 8.5 Re-Review Fixes (`6b7ef36` Follow-Up) & Independent Reproduction Alignment
- **Build & Runtime Scope**: In addition to the prototype offline scripts, this branch adds opt-in, default-OFF runtime hooks (`patches/native-stages/runtime/{native-render,native-world,native-env-cull}.mjs`, `patches/local-quality/native-env-overdraw-adapter.mjs`) and the optional `INKWAVE_PREBUILT_ROOT` build override (`scripts/lib/inkwave-native-prebuilt.mjs`). Enabling runtime flags alone does **not** apply V9 geometry reduction; a separately emitted V9 prebuilt stage is required.
- **Test & Initialization-Order Contract**: Registered `./native-env-cull.mjs` across all `native-world*` / `native-quality-world` / `gpu-full-fix-lane1-8-world` VM test fixtures, preserved the `#581` `rebuildForArena` call order (`_invalidateReflSkips()` → `_marina = _stageMarina()` → `_clearNativeEnvCull?.()` → `bounds`), and added `patches/native-stages/tests/eeltail-experiments.test.mjs` (covering real `native-env-cull` wiring, dynamic mesh exclusion, `eeltail-dedup` / `eeltail-dedup-alpha` edge cases, and `emit-prebuilt-eeltail-v9.mjs` validation).
- **Dynamic Background Exclusion**: Removed dynamic `Buoys` (instance matrices populated in `Environment.update`) and rotating `FerrisWheel` from `TARGET_ENV_NAMES` in `native-env-cull.mjs` so static-bounds caching never applies to dynamic meshes.
- **Emitter Validation & Provenance**: `emit-prebuilt-eeltail-v9.mjs` now rejects overlapping input/output directories, misaligned buffers, object order/name/material mismatches, non-multiple-of-3 `ic`, out-of-range indices/vertices, and non-finite floats, while preserving `stage.converter` and recording experimental provenance under `stage.extra.experimentalOptimization`.
- **Cross-Environment Comparison Hygiene**: Do not subtract totals across different build/run environments (`553,769` in §8.3 vs `662,210` in §8.1). Within §8.3, `V9 + Combined` saves **`−31,513` tris** vs `V9 only` (`585,282 → 553,769`). In the reviewer's independent browser reproduction (`01f87db + 6b7ef36`, regenerated V9 250,494 tris, steps 784/790/796), `V9 + Combined` measured `662,210 → 630,336` (**`−31,874` total**, `−19,734` `main_stage`, `−12,140` `main_environment`; `20,697` display dedup tris, `15,329` `alphaTest` exact match).
- **Remaining Measurement Items Before Promotion**: (1) Load-time dictionary/temp-array duration and peak memory for `eeltail-dedup` / `eeltail-dedup-alpha` (primary standalone candidate); (2) isolated CPU time of the `64×36` depth grid vs real-device GPU main-pass savings for `eeltail-env-cull` (kept default OFF).

## 9. All-23 Native Stages Rollout (`native-prebuilt/` V9 + All-Stage Default-ON Runtime)

Applied V9 display mesh optimization across all 23 native stages in `native-prebuilt/` (collision, BVH, paint arrays, and `stage.converter` preserved byte-for-byte; every stage verified for schema, `converter.sha256`, provenance, and all array chunk SHA-256 / span / finite / bounds invariants) and promoted runtime exact same-winding deduplication (`opaque` + `alphaTest`) and static-backdrop `native-env-cull` (`Buoys` / `FerrisWheel` excluded) to default ON across all native stages (opt-out via `?nativePerfDisable=native-dedup,native-dedup-alpha,native-env-cull`).

| Stage | Base Tris | V9 Tris | Tri Δ | Base Verts | V9 Verts | Display Bytes (MiB) | Bytes Δ |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- | ---: |
| `airport` | 159,625 | 159,625 | 0.00% | 196,553 | 196,553 | 7.83 → 7.83 | 0.00% |
| `barnacle` | 183,750 | 141,528 | -22.98% | 224,192 | 180,601 | 8.94 → 7.13 | -20.27% |
| `bluefin` | 177,135 | 140,526 | -20.67% | 241,756 | 205,636 | 9.40 → 7.88 | -16.17% |
| `brinewater` | 354,463 | 193,899 | -45.30% | 433,565 | 255,112 | 17.29 → 10.00 | -42.13% |
| `crableg` | 323,014 | 210,531 | -34.82% | 469,616 | 315,627 | 18.03 → 12.04 | -33.21% |
| `eeltail` | 436,528 | 250,495 | -42.62% | 641,666 | 376,218 | 24.58 → 14.35 | -41.62% |
| `flounder` | 260,950 | 176,907 | -32.21% | 363,534 | 257,995 | 14.08 → 9.90 | -29.70% |
| `hagglefish` | 246,063 | 167,485 | -31.93% | 356,466 | 232,095 | 13.69 → 9.00 | -34.28% |
| `hammerhead` | 172,334 | 101,022 | -41.38% | 266,447 | 157,283 | 10.10 → 5.96 | -41.05% |
| `humpback` | 174,089 | 145,983 | -16.14% | 254,995 | 214,751 | 9.77 → 8.22 | -15.86% |
| `inkblot` | 205,075 | 152,425 | -25.67% | 299,938 | 220,334 | 11.50 → 8.47 | -26.36% |
| `mako` | 310,038 | 206,178 | -33.50% | 501,429 | 293,885 | 18.85 → 11.33 | -39.91% |
| `manta` | 224,043 | 122,602 | -45.28% | 345,479 | 179,262 | 13.11 → 6.87 | -47.56% |
| `mincemeat` | 210,305 | 156,992 | -25.35% | 313,521 | 195,696 | 11.97 → 7.77 | -35.12% |
| `museum` | 178,371 | 147,465 | -17.33% | 254,237 | 214,570 | 9.80 → 8.24 | -15.96% |
| `robo` | 169,233 | 117,747 | -30.42% | 254,039 | 161,796 | 9.69 → 6.29 | -35.13% |
| `scorch` | 279,299 | 212,165 | -24.04% | 319,113 | 254,740 | 12.93 → 10.20 | -21.13% |
| `shipshape` | 335,944 | 210,657 | -37.29% | 384,488 | 258,073 | 15.58 → 10.29 | -33.97% |
| `sturgeon` | 188,196 | 140,423 | -25.38% | 269,203 | 202,420 | 10.37 → 7.78 | -24.93% |
| `umami` | 300,986 | 223,652 | -25.69% | 378,944 | 291,758 | 15.01 → 11.46 | -23.62% |
| `undertow` | 139,248 | 105,196 | -24.45% | 202,530 | 168,356 | 7.77 → 6.34 | -18.43% |
| `urchin` | 202,908 | 168,340 | -17.04% | 260,172 | 227,223 | 10.26 → 8.86 | -13.65% |
| `wahoo` | 157,845 | 138,396 | -12.32% | 211,621 | 188,019 | 8.26 → 7.32 | -11.41% |
| **Total (23 stages)** | **5,389,442** | **3,790,239** | **-29.67%** | **7,443,504** | **5,248,003** | **288.83 → 203.53** | **-29.53%** |

### 9.1 Lossless Offline Pass (`optimize-lossless-prebuilt.mjs`) & Zero-Degradation Audit
Applied a strictly lossless offline pass across all 23 V9 stages in `native-prebuilt/`:
- **9-tuple exact vertex welding** (`8` exact float32 bits + exact `nativeNormalCone` byte): `5,248,003 → 5,092,595` vertices (**`−155,408` verts / `−2.96%`**).
- **Exact same-winding duplicate triangle dedup** (cyclic-only; preserving reversed-winding, UV/normal/`nativeNormalCone` differences, `glass`/`dynamic` sequences, and `alphaTest` triangle order): `3,790,239 → 3,762,461` triangles (**`−27,778` tris / `−0.73%`**).
- **Opaque-only Forsyth post-transform vertex-cache reordering + first-use fetch locality packing**: improved 32-entry FIFO ACMR on every single one of the 23 stages without touching `alphaTest` or `glass` triangle order.
- **Zero load-time JS dedup overhead**: sets `manifest.geometry.bakedDedup = true` so `native-render.mjs` skips redundant load-time JS dictionary deduplication on baked stages while retaining automatic runtime dedup for unbaked stages.
- **Cumulative 23-stage totals vs `main`**:
  - Display triangles: `5,389,442 → 3,762,461` (**`−30.19%` / `−1,626,981` tris**)
  - Display vertices: `7,443,504 → 5,092,595` (**`−31.58%` / `−2,350,909` verts**)
  - Display geometry bytes: `288.83 → 198.47 MiB` (**`−31.28%` / `−90.36 MiB`**)
- **Independent Zero-Degradation Audit**: Verified **0 violations** across all 23 stages / 6,456 objects / 324 chunk files (0 missing oriented triangles, 0 altered/invented triangles, 0 `glass`/`dynamic` changes, 0 `alphaTest` reorderings, 100% byte-identical non-display arrays). Note: cutout `alphaTest` batching was explicitly rejected by the auditor because the batched path lacks the `castShadow = false` and GTAO `overrideMaterial` guards of the non-batched `alpha` path.

### 9.2 `native-env-cull` A-B-A Benchmark & Default-OFF Reversal
Same-scene A-B-A measurement in Chromium (`eeltail`, `960×540`, `medium`, `dynScale=1`, `bakedDedupSkipped=true`, 15 frames each, `0` errors):
- **`native-env-cull` OFF**: moving camera **`4.03 ms`** (median `3.9 ms`, `426,128` tris) | static camera **`6.59 ms`** (median `7.0 ms`, `434,319` tris)
- **`native-env-cull` ON**: moving camera median **`26.5 ms`** / A2 mean **`16.51 ms`** (`412,217` tris, `−13,911` tris) | static camera **`13.02 ms`** (median `12.4 ms`, `422,179` tris)

Because the per-frame `64×36` JS depth-grid rebuild costs `+12.5–22.6 ms` (4–6×) to save only `3.3%` of triangles, `native-env-cull` has been switched back to **default OFF** (strictly opt-in via `?nativePerfExperiment=native-env-cull`).
