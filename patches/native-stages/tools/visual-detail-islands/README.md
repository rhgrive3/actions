# Display-only native ink layer islands

The generated records are optional rendering data: they cannot replace the
scoring plane map, collision, paint charts, paint ownership, render positions
or coarse texture addresses. The stage builder admits a record only when its
canonical stage and rule digests match. The browser accepts the original
authenticated stage identity independently of the Pages transport digest.
Missing, old and malformed records use the existing renderer path.

The offline tool intersects projected logical triangles from the same original
horizontal group. It looks for separate heights with a reachable shot path to
both faces, keeps welded shared edges together, and leaves groups with conflicts
inside a welded component unresolved. At runtime, the affected detail owner
shares the same texture and shader but selects a distinct display plane ID.
When there are more slices than slots, each original tile address gets first
claim on its original priority slot. Additional height layers use spare slots
only; otherwise those extra layers show the authoritative coarse ink.

Regenerate from the verified numeric stage inputs, with the normal build
dependencies installed:

```sh
node patches/native-stages/tools/precompute-visual-detail-islands.mjs crableg scorch
node patches/native-stages/tools/precompute-turf.mjs inkblot crableg
```

Crableg and one independently measured welded group in Scorch are enabled. The measured Inkblot trial still had unresolved
overlaps inside welded components and was not enabled. The 16 resident slots
and GPU atlas size are unchanged. This is not a blanket fix for missing ink.

For Crableg, exercised the exact stage over both the raw delivery path and the
Pages deflate path, in Chromium 143 with SwiftShader. The same two views read
25/25 orange upper pixels and 25/25 blue lower pixels with both detail layers
resident; a stale or missing plan reproduced the previous upper-blue bug.
The single-floor control, scoring, CPU grid, positions, normals and five other
non-ID attributes agreed. The armed paint and scene programs compiled before
measurement; both probes then reported zero shader compiles and links.
This is browser-fixture evidence, not an iOS or Android speed claim.

When combining another change to the projection or paint-detail code, rerun
both generators on the combined tree. Do not accept a stale fingerprint or
copy only the new digest from another branch.

For Scorch, only the measured spawn-platform group from the signed canonical
stage is admitted (the 4 welded charts in one new plane ID). Both visible
layers keep their intended team in three views; the lower view's two background
pixels are an adjacent unpainted chart. The nearby uncovered/missing center
ramp and other unverified components remain on the original path: a geometric overlap alone is not enough
to adopt a split. No gameplay path uses this data.
