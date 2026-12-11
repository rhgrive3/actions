# Native source/ink single-pass experiment (2026-12-11)

Base: 7a502bf9a17aa3f3db3566200d01812b4e440ed3. The public build's default rendering stays on the old overlay path. To run the experiment, append nativeIntegratedInk=1 to the URL; only objects admitted by the exact source/collision/chart mapping and conservative duplicate/underlay gates are fused. Unknown mappings, alpha/glass/water, moving objects, insufficient estimated memory savings, and overlapping underlay bounds retain the old overlay. Paint ownership, scoring, physics, BVH, UV packer, detailed page resolution and fixed tick are not modified. Only the fused charts are removed from the separate overlay.

Actual isolated execution used the repository's vendored Three.js, original collision and paint-chart conversion, raw Level material and native runtime modules. Synthetic fixture: two eligible objects, 6 of 10 ink triangles removed from the separate overlay, 168 source attribute components and 36 atlas UV components identical. The source-vertex/index arrays were released before atlas resize; refresh, source-mismatch rejection and fused/fallback paint binding succeeded. Four generated shader-string checks succeeded, including the detail decorator. Estimated admitted-object attribute/index bytes 1568 -> 1218 (22.32% less); not a GPU allocation or FPS measurement. The final additional guard rejects duplicated/reordered chart triangle membership and coincident NoPaint collision surfaces; the added repository regression and those final edge cases still require a full test run.

IMPORTANT: integrating material parameters before lighting is not mathematically identical to alpha-blending two separately lit fragments. The candidate preserves the existing wet-ink shading code but is a visual/performance hypothesis, not a proven quality-preserving optimization. Partial coplanar overlap, lighting/normal/roughness blending, backfaces, see-through, shadow/reflection, MSAA, actual texture maps, stage switching and quality-change browser tests remain open. The repository binary LFS assets and full build were inaccessible from this execution environment. No real-stage/browser/GPU parity or speedup is claimed.

Run full production-composed unit tests and use the normal build pipeline, then the existing native render benchmark on the same built site:

```sh
node --experimental-vm-modules --test patches/native-stages/tests/native-integrated-ink.test.mjs
node scripts/benchmark-inkwave-native-render.mjs --site _site --stage eeltail --quality high --device ipad --out .browser-evidence/integrated-base
node scripts/benchmark-inkwave-native-render.mjs --site _site --stage eeltail --quality high --device ipad --integrated-ink --out .browser-evidence/integrated-candidate
python3 scripts/compare-inkwave-native-render.py .browser-evidence/integrated-base .browser-evidence/integrated-candidate --out .browser-evidence/integrated-comparison.json
```

Repeat on all 23 stages, both teams, dry/fresh/overlapping ink, near/far views, reflections and quality changes. Require authoritative simulation/paint equality, source topology and attributes preserved, visual comparison under identical settings, and real-device CPU/GPU p50/p95 gains before enabling by default. Reject zero-admission runs. The current branch is an isolated experiment, not a merge-ready product fix. Nintendo's patent is a design reference, not evidence of retail shader behavior.
