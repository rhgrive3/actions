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

Round 2 follow-up: the coverage grid now joins exactly shared projected edges only when the two triangles form a strict convex quadrilateral. It uses the farthest depth across all four vertices, never fills a gap between disconnected triangles, and preserves occluder-containing tiles while allowing other tiles in the same mesh to be tested. Material visibility is checked. Two Environment recovery test fixtures also explicitly declare the new reflection helper as an unused boundary; previous emitted recovery QA failed during module linking, not during rendering. This failure was not suppressed.

## Round 3 changes after replay 48843044174

Round 2: nine passes, eleven failures. Occlusion passed Eeltail (+5.074%), Mako (+0.074%), Robo (+1.450%); Bluefin failed dependency installation because the Ubuntu 26.04 Microsoft apt feed returned HTTP 403. Lighting passed Mako (+0.908%), Bluefin (+0.718%), Robo (+0.669%); Eeltail was -0.095%. Fine ink partitions passed Eeltail (+0.005%) and regressed on the other three. Cache reorder changed Eeltail pixels and is no longer the production experimental path. All four reflection discard cases measured zero eligible reflection draws; native layouts have no marina water flag. The main composer already discards depth/stencil. Do not treat a no-op as a successful optimization.

- Fine ink experiment: exact AABB BVH for first-time/moved chart tile lookup, retaining the original bounds overlap predicate, tile order, geometry lifetime and invalid-bounds full-scan fallback. Extend randomized parity tests to compare ordered chart lists directly and compare painted state with the full scan.
- Cache experiment: replace primitive reordering with sharing bit-identical, complete interleaved vertex records (position, normal, UV, and normal cone where present). Preserve every primitive's original sequence and winding; reject unknown layouts, non-finite records or no actual modeled cache improvement. Activation checks require real shared indices and reduced modeled misses. Test signed zero, differing normal cone values and exact per-corner records. No speedup or pixel parity claimed before replay.
- CI: pin Ubuntu 24.04 and bounded dependency retries; still fail if dependencies cannot install. Existing activation, exact image, semantic and throughput gates remain unchanged.
- No new claimed framebuffer win: a separate eligible render target must be identified and proven safe before this can be admitted. Do not manufacture a reflection pass or change a native stage's appearance simply to activate the counter.

No production admission pending new replay results; the default path remains unchanged.

## Round 4: exact occlusion fast rejection

Round 3 replay 48910369016: 10/20 passed, all 140 compared views pixel-identical. Occlusion -0.566% mean (1/4 passed), fine ink +0.641% (3/4), lighting +0.104% (3/4), vertex sharing +1.253% (3/4), framebuffer 0/4 activated. The pass profile confirms native arena ink targets have no depth/stencil and the main world pass already has depth/stencil last-use invalidation; the sampled water reflection hook never executed. Do not add synthetic water or duplicate main-pass invalidation. No framebuffer win is established.

Optimize occlusion rejection without broadening the certificate: each projected box corner must be contained in the final margin-expanded rectangle, so its cell must have a depth strictly less than that corner's depth. Reject immediately if not, or if the corner is outside the viewport. Keep the full eight-corner bounds and rectangle test for survivors. Precompute identical cell boundary values once per grid. Add focused regressions for early rejection and accepted certificates. This is an experimental candidate, not a measured FPS claim; exact image and throughput gates remain unchanged.
