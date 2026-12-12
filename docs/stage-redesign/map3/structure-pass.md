# MAP3 playfield construction pass

Scope: refine the actual 3D architecture within the existing playable maps, not
the background, art atlas or stage layout. This extends the earlier reference
study in [art-reference-observations.md](art-reference-observations.md):
express a visible load path, an open underside, and different construction
materials without reproducing original-game assets.

- **Tidewater:** add pierced steel transfer girders with visible thickness,
  lower flanges and pier bearings under both market bridges. Across the hall,
  timber joists cross deep beams with cast knees and keep the existing lanes
  readable. The roofs, terrain and original playable clearances remain authored
  by the same gameplay code. The new parts are decorative, not cover or floors.
- **Kelpline:** turn the existing four-post transfer frame into an open-web
  crane with braced upper chords and a single transverse bogie carrying a
  stowed cable drum. The actual portal rails and posts still own collision; no
  hanging rope, low platform, floor pole or changes outside the map.

The new models use existing art materials and batches. Geometry tests check real
Level floor heights across their footprints, actual structural seats, Tidewater
half-turn symmetry, the material/triangle budget, and matching baked AO metadata.
The shipped Kelpline AO still includes the earlier floor-seam fix: a fresh
deterministic bake of the actual level reproduced both checked-in files
byte-for-byte. The grayscale test pins the independently Pillow-decoded new
pixels and still checks exact lossless output; no PNG is replaced in this pass.

For matched 1440×900 captures, build each version, then run:
```sh
node scripts/check-map3-liveliness.mjs --site _site \
  --views docs/stage-redesign/map3/structure-views.json \
  --evidence-dir /tmp/map3-structure --check-sticker-atlas
```
Use the same camera for the before/after pair. The browser check uses minified
production code; it is not a physical-device FPS or 4v4 balance measurement.
