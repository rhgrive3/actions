# Integrated native renderer candidate (2026-12-12)

Base main 373079b5fbea76fcb3f0f7157e88c7c0140f9ad7. Combines the proven candidates from #2111, #2112 and #2113 in an opt-in same-build A/B. Default path unchanged. Mako only: source-bound iPad High geometry compaction, material grouping and derived UV release; do not also share vertex records on compacted geometry. Other three stages: vertex sharing; all four: ink page mask and PCF color discard. Occlusion: Eeltail and Robo; lighting: Bluefin and Robo. Mako occlusion and lighting have inconsistent evidence and are not enabled here. Fine ink partitions are excluded. All stages must show real activation, deterministic actor/paint equality, seven exact pixel views and no throughput loss. No claim of production readiness until the new combined replay. No physical GPU measurements. Earlier unverified Gemini R1/P1 raw changes are not silently included.

## First integrated replay (48935294038)

All 28 views exactly equal and actor/paint parity passed. Eeltail +2.8362%, Robo +3.2101% passed. Mako -0.1405% and Bluefin -3.9537% failed the strict throughput gate. All requested features activated. Do not claim additive performance or production admission. Five ordinary active workflows passed. No unresolved review threads at inspection.

## Ablation and confirmation

Confirm Eeltail/Robo using reversed candidate/reference measurement order. For Mako and Bluefin, separately compare page-only, page+framebuffer, page+cache+framebuffer, plus page+compaction (Mako) or page+lighting+framebuffer (Bluefin). The failed original combinations remain recorded. This deliberately does not treat a no-op or slower variant as passing: all jobs have the same exact image, state, activation and throughput gate. Use successful profiles to choose a final release configuration, not as evidence that every feature can coexist. Different runners and order remain noise sources; confirm the chosen profile on an independent replay before admission. The previous 6–10% estimate is not established by the integrated result.

Earlier October optimization changelog was checked against current main: motion diagnostic pools, targeted FK, dirty ring transfer, native batched ground/boolean LOS, streamed asset verification, paint tuple reuse, HUD marker culling and retained paint ancillary array storage are already present in main in some form; do not apply the old 61-file patch wholesale or double-count these effects. Exact historical patch bytes and Gemini R1/P1 raw source were not recovered from the available Library results. Their remaining differences are not certified or imported.

## Second integrated replay and WebKit (48946080738, 48946512557)

All 98/98 views across both runs were identical; deterministic state checks passed. Chromium 9/10; WebKit 2/4. Exact full-frame change by profile:

| Stage | Profile | Chromium | WebKit |
|---|---|---:|---:|
| Eeltail | original | +1.5056% | -12.4225% |
| Robo | original | +3.4476% | +25.9028% |
| Mako | page-compact | +4.5222% | not tested |
| Mako | page-frame | -0.5703% | not tested |
| Mako | page-cache-frame | +1.0548% | not tested |
| Mako | page-only | +1.4964% | -9.6637% |
| Bluefin | page-light-frame | +2.9944% | not tested |
| Bluefin | page-frame | +2.6637% | not tested |
| Bluefin | page-cache-frame | +2.3412% | not tested |
| Bluefin | page-only | +2.5396% | +19.0702% |

Robo original and Bluefin page-only are the only cross-engine passing profiles so far. Both now require two same-runner pairs with opposite order, each retaining the strict original gate; no average hides a losing pair. Eeltail alternatives remove the costly combination; Mako tests isolate compaction and remove page mask where appropriate. Each alternative runs on both engines. Unvalidated profiles and stages remain on original behavior by default. WebKit here is Linux software GL, not actual iPad GPU. The large positive/negative percentages must not be presented as physical-device gains. No production admission or merge while these checks are unresolved.

The admission metric is sum of completed frames divided by total timed wall-clock seconds (GPU completion included), candidate/reference >= 1.0 in every required pair, seven views at zero changed pixels and zero channel delta. Raw logs/artifacts: https://github.com/rhgrive3/actions/actions/runs/48935294038 (native-integrated-render-{stage}-48935294038), https://github.com/rhgrive3/actions/actions/runs/48946080738 and https://github.com/rhgrive3/actions/actions/runs/48946512557. The five successful ordinary workflows on the first head were INKWAVE fast PR preflight, Validate INKWAVE update, Validate INKWAVE native stage integration, INKWAVE terminal recovery native QA, and INKWAVE gameplay resource regressions. Fine ink tiles are removed from integrated source and retained only in the isolated #2113 history. Image-only experimental runs are explicitly rejected because the timed activation proof cannot be supplied. The exact comparator flags remain explicit in the admission workflow to preserve existing comparator users. Occlusion retains the stencil guard; timed activeOccludedIndices increased in actual passing replays, so removing that guard is not justified. Reflection depth discard accepts comma-separated experiment lists; if actual reflection events occur during timing, the activation check also requires an actual reflection discard.
