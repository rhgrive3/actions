# INKWAVE performance changes, 2026-12-23

Baseline for focused comparisons: `00d591769aa2b7c98ba7ede9c4243c913b0f5f81`.
Measurements below are local processing timings and are not additive, whole-match FPS or handset benchmarks.

## Default changes

- Native Turf stage preparation: use a verified precomputed static judgment mask and UV-warm record for Inkblot and Crableg. The optional sidecar cannot delay required geometry. On absent, late, stale or invalid input, the original calculation runs. Cold emitted Chromium stage-readiness medians were 4.427→1.571 s and 8.025→1.565 s, respectively; 5,577,628 cells matched. Button-to-GO, rematch and Worker preparation were not measured by this benchmark.
- Character face: update the visible mouth geometry and the vertices that can move. Loading, mounting, visibility, LOD and gallery sharing stay intact. Both Inkling and Octoling, with and without batching, matched 24,900 render buffers in focused comparisons. The shared face source files and delivery URLs are unchanged.
- Moving-platform ground probe: skip the moving-platform narrow phase only when the live canonical footprint rules rule out overlap. Near a platform, the original nine-ray path remains; there is no cross-frame cache. `nativeGroundFootprint=0` restores the original path. Inkblot and Crableg scripted real-stage/Tower replays returned identical complete hits (1,536 probes). Far-probe CPU p50 fell from roughly 240→45 µs and 374–386→83 µs respectively in the focused batch replay. In the separate order-balanced emitted replay (1,440 individual probes per arm and range), near-probe p95 was 228–229→226 µs and 464–493→478 µs; wall-clock maxima remained noisy. Exact emitted ground/lifecycle checks passed (13/13); neither whole-match nor handset FPS was measured.

- Minimap: after four consecutive qualifying wide sparse sweeps on supported maps, reuse unmoved raster values; short mixed runs, local/full/dense changes and hidden/rebuilt maps use the original behavior. `minimapSparse=0` restores the old raster path. Tidewater and Kelpline emitted Chromium reproduced 252 frame-state and 36 RGBA snapshot comparisons exactly. Warm per-band sparse p95 was 11.6–11.7→6.1 ms and 11.1–13.2→5.9 ms. These are raster timings, not frame rates. Mixed and dense sweeps in the tested traces did not dispatch a sparse path.

## Experiments, off by default

| Query parameter | Change | Required validation before enabling by default |
| --- | --- | --- |
| `nativeReflectionMatrix=1` | Skip one matrix traversal when a known standard renderer will do it itself. | Fully playable marina-stage pixel and frame comparison. |
| `matchWorkerPose=sim` | Keep gameplay pose and omit duplicate presentation-only pose work in the default Turf Worker. | Browser Worker readiness, specials, lifecycle and whole-frame timing. |
| `matchWorkerSnapshot=delta` | Reconstruct identical Actor snapshots before applying updates, with ordered full initialization and resync. | Actual browser/handheld tail latency and recovery; Node roundtrip median improved, p95 did not. |

These changes intend no movement, aiming, paint-rule or scoring changes. This report records INKWAVE equivalence checks, not a new measurement of Splatoon 3 on physical hardware.

An emitted module Worker replay compared the two Worker experiments with baseline over 780 simulation ticks, 127 replies, 6,986 ordered events, 31,315 paint-cell updates and 71,862 atlas values using identical captured inputs and deterministic test clock and random source. The one sequential Chromium timing comparison did not establish a speed gain for either variant; both remain opt-in.
