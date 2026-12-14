# Tidewater Plaza / Kelpline Terminal — playfield polish

## Visual direction
Use recognizable fixtures and localized marks, rather than increasing visual density across the arena. Nintendo's [Turf War stage gallery](https://www.nintendo.com/jp/switch/av5ja/battle-nawabari/index.html) supplied references: Hagglefish Market for how the paving, market fixtures and hazard edges divide up the scene, and Hammerhead Bridge for colored structural members and inset service details. Only the visual hierarchy was referenced; no retail assets, layouts or numeric dimensions were reused.

- **Tidewater:** three market stand types now have shallow two-tone fabric valances, side pickup hatches with faceted sliding shutters, roof-post fittings and distinct displays rather than repeated loaves. Central washstands use an enamel fountain emblem; the low pier has a clearer hanging-load warning. Stone approaches use end-marked edge runners, timber ramps have narrow shoe strips with distance-faded fasteners, and the two underpasses have a bank-side drain detail. A mirrored pair of flush tide covers sits beneath the basin's ink layer.
- **Kelpline:** four existing boarding/concourse kiosks have steel roof arches, eave trim and post fasteners, simpler window divisions and different side-pane dispatch/route graphics. The narrower trims are confined to the existing structures.
- No arena shell, inclines, water level, low-wall height, cover envelope, spawn or exterior structures were added or moved. Prints are composited before ink; physical paint/scoring remain on the original faces.

## Reproducible checks
Baseline: `6e0051e987b00c20cd767c594ad7029b36989ce4`. Build clean source trees with `npm ci` and `npm run build`. Run these commands from this revision to use the same cameras on both minified outputs:

```sh
node --experimental-vm-modules --test \
  patches/local-quality/tests/map3-*.test.mjs \
  patches/local-quality/tests/paint-mips-and-map3-art-opt.test.mjs
for build in /path/to/main/_site /path/to/candidate/_site; do
  CHROMIUM_PATH=/path/to/chromium node scripts/check-map3-liveliness.mjs \
    --inspection-medium --site "$build" \
    --views docs/stage-redesign/map3/polish-views.json \
    --evidence-dir "/tmp/map3-$(basename "$(dirname "$build")")"
done
```

The capture-only preset is desktop Medium, no real-time shadows or bloom, 1440 × 900. Both builds start the actual Turf match, wait for supported native landing, then capture the same camera positions. The normal-play shot renders fresh ink; ambient VFX and the exact footprint of each visual splat need not be pixel-identical between runs. These captures are neither a physical-device FPS benchmark nor an exact comparison with retail gameplay.

## Verification on this revision
- 57/57 targeted tests (no skips). The six market stands' shutter slope and clearance are additionally ray-tested against the actual render mesh, and the new floor finishes are checked on the real inkable faces.
- The exact collision, navigation, spawn, ranked and ink fingerprints match the baseline at both 2048 and 4096. This was checked in source, production composition and minified output. Across 62 sampled routes (14,668 points) plus the nav nodes checked separately, the new dressing introduced no body clearance intersections.
- Static decorative triangles: Tidewater 146,708 → 144,136; Kelpline 130,864 → 128,768. Art batches stayed 15 / 16 respectively. Counts are not total scene triangles, and do not represent measured FPS.
- Production startup payload checks pass: starting JS 1,989,055 → 1,992,646 bytes, 146 requests in both builds. Tested content hash: `912237ad974cc5221f1f19ffcb609295a4daf52fb2a8120fe689bfa370cfebc5`.
- Minified game: 9/9 matched views per revision across both maps, no page errors or failed resource responses. Actual level block count, paint cells, turf area and water spray candidates matched. Static cameras matched to floating-point precision; the comparison also includes normal player cameras after spawning and firing.
