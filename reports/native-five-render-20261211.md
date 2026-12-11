# Five independent native rendering experiments, 2026-12-11

Baseline main 7a502bf. This branch is independent of #2111 and #2112. The ordinary browser URL retains the original renderer. Select a single candidate using nativePerfExperiment. No production admission pending evidence.

- occlusion: conservative projected single opaque source triangle vs entire target bounding sphere's enclosing box, strict depth separation and two-pixel edge margin; excludes occluder meshes from targets, skips auxiliary/nonstandard render paths. May reject all candidates or cost more CPU; not a general Hi-Z implementation.
- ink-tiles: change only 16m to 8m partition, preserving complete original triangles/order, current face and paint-bound selection; not geometric clipping. Compare exact images; finer partition may increase CPU and may need larger filter guards.
- lighting: reuse existing per-pixel face basis and pigment luminance instead of evaluating them again. No lower-precision lighting or texture changes.
- cache: reorder within 96-triangle blocks of static opaque source when both LRU models do not regress and 16-entry misses improve by at least 5%. Preserve triangle winding and multiplicity. Actual GPU cache and coplanar ordering not proven by this model.
- framebuffer: discard only depth/stencil after the main scene pass in a whitelisted three-pass, non-MSAA, no-depth-texture pipeline. Verify exact framebuffer binding. No color discard. Does not apply if depth may be reused, including other post pipelines.

20 independent matched full-game replays (4 stages × 5 candidates), with exact 7-view pixel equality, deterministic actor and paint parity, and no throughput regression. Require actual candidate activation where measurable. All results are SwiftShader, not actual iPad. An absent optimization opportunity is a failed experiment, not a speedup. No claimed 20% gain before measurement. No gameplay changes.

## Round 1 results and Round 2 changes

First 20-job run 48806637406: two passes, eighteen failures. The four 8m ink partitions produced exact images: Mako +2.724330%, Robo +0.128252%, Bluefin -0.464262%, Eeltail -0.673264%. The other sixteen failed candidate activation, not necessarily frame speed. The first lighting rewrite matched uncomposed source rather than actual guarded production shader; the main framebuffer already has last-use invalidation in grade-output-fusion.mjs. Do not duplicate that optimization or claim it as new.

Round 2 keeps the ordinary URL unchanged:
- Occlusion now uses a 64x48 conservative coverage grid certified by real opaque triangles from up to eight source meshes (max 192 triangles). No occluder mesh is removed. Each covered cell requires all four corners plus margin inside a single triangle and farthest-vertex depth separation. Existing source-order tile indices are selected only when the entire tile box is behind certified cells. Auxiliary passes, uncertain projection/transform/material, holes and near-plane crossings fail open. Counters distinguish actual draw-time excluded indices from construction or warmup.
- Ink partitions use 4m tiles with sparse traversal of painted tile IDs; original full scan remains fallback. Triangle positions/attributes/order, fine pages and actual splat emission are unchanged. Not geometric clipping. Test clear, unknown charts and camera movement against 4m full-scan reference; full game A/B remains against original 16m.
- Lighting supports the actual composed guarded halo and normal tangent code, preserving the degenerate tangent fallback. It also reuses pigment luminance. Record whether basis and luminance rewrites really occurred.
- Cache reorder uses bounded adjacency-guided traversal in 128/512-triangle blocks, accepts only actual modeled improvements with no 32-entry regression, yields between blocks. Preserve winding and multiplicity. Reordering still risks coplanar differences; reject any pixel change.
- Framebuffer removes the redundant main-scene hook. Instead invalidate only the independent non-MSAA water reflection depth renderbuffer after its final draw, with identity and actual binding checks. The reflection color remains intact and the next update clears depth. An arena without actual eligible water reflections supplies no activation evidence and is not a performance win.

A/B activation failures now reach the comparator so raw frame rate and image differences remain visible. The comparator still rejects no-op candidates, and the original exact-image and no-throughput-regression gates are unchanged. Candidate activation is checked in the timed workload where meaningful. Real mobile GPUs and presentation FPS are not measured. No production enablement before evidence.
