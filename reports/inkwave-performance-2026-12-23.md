# INKWAVE performance changes, 2026-12-23

Baseline for focused comparisons: `00d591769aa2b7c98ba7ede9c4243c913b0f5f81`.
Measurements below are local processing timings and are not additive, whole-match FPS or handset benchmarks.

## Default changes

- Native Turf stage preparation: use a verified precomputed static judgment mask and UV-warm record for Inkblot and Crableg. The optional sidecar cannot delay required geometry. On absent, late, stale or invalid input, the original calculation runs. Cold emitted Chromium stage-readiness medians were 4.427→1.571 s and 8.025→1.565 s, respectively; 5,577,628 cells matched. Button-to-GO, rematch and Worker preparation were not measured by this benchmark.
- Character face: update the visible mouth geometry and the vertices that can move. Loading, mounting, visibility, LOD and gallery sharing stay intact. Both Inkling and Octoling, with and without batching, matched 24,900 render buffers in focused comparisons. The shared face source files and delivery URLs are unchanged.

## Experiments, off by default

| Query parameter | Change | Required validation before enabling by default |
| --- | --- | --- |
| `nativeGroundFootprint=1` | Reuse exact same-call center candidates and skip the expensive moving-platform path when it cannot affect the footprint. | Real-device near/mixed/far latency, especially near-platform p95. |
| `minimapSparse=1` | Reuse unchanged color/coverage in sparse dirty bands, retaining the normal whole-band upload, shadows, flash and schedule. | Frequency of sparse cases in actual play, mixed and dense timings, memory impact. |
| `nativeReflectionMatrix=1` | Skip one matrix traversal when a known standard renderer will do it itself. | Fully playable marina-stage pixel and frame comparison. |
| `matchWorkerPose=sim` | Keep gameplay pose and omit duplicate presentation-only pose work in the default Turf Worker. | Browser Worker readiness, specials, lifecycle and whole-frame timing. |
| `matchWorkerSnapshot=delta` | Reconstruct identical Actor snapshots before applying updates, with ordered full initialization and resync. | Actual browser/handheld tail latency and recovery; Node roundtrip median improved, p95 did not. |

These changes intend no movement, aiming, paint-rule or scoring changes. This report records INKWAVE equivalence checks, not a new measurement of Splatoon 3 on physical hardware.

An emitted module Worker replay compared the two Worker experiments with baseline over 780 simulation ticks, 127 replies, 6,986 ordered events, 31,315 paint-cell updates and 71,862 atlas values using identical captured inputs and deterministic test clock and random source. The one sequential Chromium timing comparison did not establish a speed gain for either variant; both remain opt-in.
