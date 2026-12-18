# In-arena identity pass

This is a style pass over the two original stages, not a layout or retail asset port.
The two supplied concept images define different visual priorities: a neighborhood
market with noticeboards, hanging pennants and working fixtures; and a passenger
terminal with deep teal structural steel, warm yellow work markings and clear
wayfinding. They are concept images, not game screenshots or a source of assets.

## Verification

- The comparison cameras in `playfield-identity-views.json` capture both versions
  through the minified game in Chromium, after a supported spawn landing.
- Geometry and paint contracts are compared before and after independently of
  the visual draw batches. The playable footprints, colliders and active paint
  surfaces must not change for this pass.
- Rendered appearance and a local Turf match are not a device performance
  benchmark or a claim of retail gameplay equivalence.

## Implemented

- Tidewater: a line of market pennants tied to the two existing bridge crowns,
  bridge service wiring and warm fixture lenses, caution paint and tire fenders
  on the washstands, and small wayfinding and miller plaques on existing faces.
- Kelpline: a blue-green steel gantry and safety yellow transfer carriage inside
  the existing member envelopes, boarding stripes on the actual terrain, and
  original paint-under-ink freight and Pier 03 stencils.

## Measured integration

The related 52 checks passed. Chromium completed all eight identical viewpoints
per build with no failed requests or script errors. Both maps kept the same
ordered physical solids, paint faces, turf area, exterior record bounds, and
rendered art draw count. Tidewater: 409 blocks, 415,484 paint cells, 15 art
draws, 143,998 → 147,124 art triangles. Kelpline: 238 blocks, 459,592 paint
cells, 16 art draws, 123,812 → 125,204 art triangles. The render-only fittings
can visually cover small areas of an inked wall while leaving its paint scoring
and climbability unchanged.

Captured production content hash: `ee231ebf919f4a9507e866c50fc6a62fb9397ae2296cd4cb128728755f697a94`.
