# Kelpline Terminal — cargo infrastructure

This pass builds on the boarding kiosk update. The new focal point is the
transfer crane: an open industrial truss, paired endworks, and a shaded
housing wrapped around the visible winch. The gantry deck has folded steel
fascia and recurring underside bearings instead of a thin generic edge.
The long freight walls now read as a warehouse, the lower terminal is framed
like real infrastructure, and the central island carries paired circular
intakes with open, paintable backing rather than an opaque fake tunnel.
All retained designs use the existing material buckets.

Nintendo's [Crableg Capital and Shipshape Cargo Co. images](https://www.nintendo.com/jp/topics/article/c365f79f-5fff-406a-81c5-50b25af8a349)
were reference for the visual separation between load-bearing steel, lifting
equipment and wayfinding. No retail assets were imported.

## Scope

- Tidewater is unchanged from the civic architecture follow-up.
- All terrain dimensions, water, spawn positions, cover and collision are
  unchanged. The departure terrace ramp has **not** been widened.
- The old spawn screens are already absent in both maps. Added tests
  assert the screens are absent from the real level and its dressing and run
  the actual ranked Match and Actor composition at 30/60/120 Hz, all
  four modes and both teams' eight combined slots, for 192 traversals of the
  first 20 units. The deliberately restored old walls fail these routes.
  No ranked runtime logic was modified.

## Reproduction

Use a clean baseline at `2566d83239e78a679ca09a5ede75d217d5118724`
and the candidate. In each tree run `npm ci` and `npm run build`.
Run the capture commands from the candidate checkout (the views file was
introduced there), pointing `--site` at each minified build. Run the tests
from the respective source tree:

```sh
CHROMIUM_PATH=/path/to/chromium node scripts/check-map3-liveliness.mjs \
  --inspection-medium --site /path/to/build/_site \
  --views docs/stage-redesign/map3/kelpline-structure-views.json \
  --evidence-dir /path/to/output
node --experimental-vm-modules --test \
  patches/local-quality/tests/map3-*.test.mjs \
  patches/local-quality/tests/paint-mips-and-map3-art-opt.test.mjs
```

Medium-quality desktop Chromium/SwiftShader at 1440 × 900 with shadows and
bloom disabled, after real match startup. The images are comparable
composition evidence, not physical-device FPS data.

## Integrated verification

The documented targeted command passed 59/59 tests at this checkpoint, including 192 ranked forward-launch cases (two stages, four rules, eight slots, 30/60/120 Hz). In the actual browser client, holding forward for three seconds after a local Splat Zones opening moved the player 16.87 world units on Kelpline. Nine matched-camera browser captures passed. The departure ramp's shape and the spawn path were not changed in this checkpoint.

Kelpline art batches remain 16; the mesh changed from 128,768 to 126,424 triangles at high quality and from 125,336 to 122,992 at low quality. The collision/paint grid (459,592 cells), paint-surface samples and navigation graph (11,616 nodes) matched the previous revision. Independent route and gameplay-camera checks found no new obstruction in 288 jump/turn trajectories (34,560 frames). This is not a device FPS or a production deployment measurement.
