# Five independent native rendering experiments, 2026-12-11

Baseline main 7a502bf. This branch is independent of #2111 and #2112. The ordinary browser URL retains the original renderer. Select a single candidate using nativePerfExperiment. No production admission pending evidence.

- occlusion: conservative projected single opaque source triangle vs entire target bounding sphere's enclosing box, strict depth separation and two-pixel edge margin; excludes occluder meshes from targets, skips auxiliary/nonstandard render paths. May reject all candidates or cost more CPU; not a general Hi-Z implementation.
- ink-tiles: change only 16m to 8m partition, preserving complete original triangles/order, current face and paint-bound selection; not geometric clipping. Compare exact images; finer partition may increase CPU and may need larger filter guards.
- lighting: reuse existing per-pixel face basis and pigment luminance instead of evaluating them again. No lower-precision lighting or texture changes.
- cache: reorder within 96-triangle blocks of static opaque source when both LRU models do not regress and 16-entry misses improve by at least 5%. Preserve triangle winding and multiplicity. Actual GPU cache and coplanar ordering not proven by this model.
- framebuffer: discard only depth/stencil after the main scene pass in a whitelisted three-pass, non-MSAA, no-depth-texture pipeline. Verify exact framebuffer binding. No color discard. Does not apply if depth may be reused, including other post pipelines.

20 independent matched full-game replays (4 stages × 5 candidates), with exact 7-view pixel equality, deterministic actor and paint parity, and no throughput regression. Require actual candidate activation where measurable. All results are SwiftShader, not actual iPad. An absent optimization opportunity is a failed experiment, not a speedup. No claimed 20% gain before measurement. No gameplay changes.
