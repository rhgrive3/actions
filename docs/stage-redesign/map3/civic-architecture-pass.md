# Tidewater Plaza — civic architecture

This is a second pass on the areas visible at playing distance, separate
from the earlier floor inlays, small prints and shop equipment. The design
references the large structural bands and clear changes of material in
Nintendo's [Hagglefish Market and Hammerhead Bridge gallery](https://www.nintendo.com/jp/switch/av5ja/battle-nawabari/index.html),
not its layouts, artwork or dimensions.

The approved basin height, approach grades, lower clearance, cover and shore
are the gameplay baseline. This pass does not extend the exterior or change the
walkable mesh. Keep broad inkable surfaces visually readable. Narrow non-inkable structural
fittings may obscure part of the underlying brick; a matching paint-grid
fingerprint alone does not establish visual paint coverage.

## Reproduction

Baseline is PR #2133 at `5c5a1312b27a2e0165992448aba115afdb153747`.
For both builds, use `npm ci` and `npm run build`. Run the candidate camera
list against each production build:

```sh
CHROMIUM_PATH=/path/to/chromium node scripts/check-map3-liveliness.mjs \
  --inspection-medium --site /path/to/build/_site \
  --views docs/stage-redesign/map3/civic-architecture-views.json \
  --evidence-dir /path/to/output
node --experimental-vm-modules --test \
  patches/local-quality/tests/map3-*.test.mjs \
  patches/local-quality/tests/paint-mips-and-map3-art-opt.test.mjs
```

The still frames use the actual day-time Turf match after native landing;
Medium, shadows and bloom off, Chromium/SwiftShader, 1440 × 900. The play
camera also fires real ink. Kelpline is a negative control. This is not a
phone FPS benchmark or parity with official gameplay.

## Changes and measured checks

- Paired market bridges use haunched, pierced steel girders and thick copper
  lower flanges. The arched ribs and longer fascia surfaces carry the same
  materials. Deck ramps, open downroutes and support colliders did not move.
- Four bridge piers now read as masonry abutments: light brick, deep blue
  punched castings, copper contours and stone feet. The holes expose the
  original paintable brick. Other quay supports and exterior scenery did not
  change.
- The central washstands use celadon brick, opaque architectural framing and
  sculpted copper planters. Framed shallow bays dress the surrounding low
  walls and terrace sides without implying new openings. Visible base wall
  area improved on each measured washstand side. The structural fittings on
  bridge piers hide some brick in the render. Logical paint-grid and climbing
  geometry are unchanged; no pixel-level paint-visibility percentage was measured. Narrower plinth bands leave most of the center visibly inkable.
- For the examined geometry, the production art batches contain 145,176 (+1,040)
  triangles on high and 133,656 (+1,040) on low, still 15 art batches, relative
  only to the intermediate baseline `5c5a1312` above (not the pre-PR state). The
  raw measurement output was not retained; these are historical reported counts. Texture
  contents and exterior vertex/index/color/UV records match the baseline.
  This verifies draw structure, not physical-device FPS.
- Collision geometry, map rules, navigable positions, checked A* routes and
  paint-grid fingerprints matched the baseline. The independent clearance
  sweep found no new obstruction at 7,814 route samples or 80,292 follow-camera
  rays. Target built content hash:
  `2a5c48f6f6d92af9eb263158816fe63a6a4d6a27d8d975ca3907e70400612075`.
- A steep jump-and-turn check at 60 Hz caught a first-draft cross-tie
  intruding into the aiming view. The final ties sit within 0.06 units of the
  underside and the girder ends are shallower. In 66 conditions (7,920 frames)
  the final variant introduced zero new center-ray obstructions; frames with
  existing artwork obstruction fell from 127 to 30 in this probe.
- Final capture: six matched views passed, including normal play and the
  Kelpline control, with no page errors or failed resource responses. At a
  width of 360 pixels, 10.97% of the center frame and 13.09% of the underpass
  frame differ by over 35 in at least one RGB channel. The same threshold
  finds zero pixels in the control. The image metric is not a gameplay or
  quality score.
- Final targeted suite: 59/59. The structural test also includes mirrored
  center-ray regression probes for the previous deep haunch and blocked web
  aperture.
