# Tidewater market channel fittings

The reference is an attributed user-provided concept, used as a placement
guide, not as production artwork. Apply it to the usual low approach under
the market bridge. The grate remains light and open, with heavier framing
inside its existing thickness. The existing water recess has mirrored
wall-mounted iron handholds and anchored, sagging rope grids below street level.
No fence spans the route, and the net is not a platform or a safety mechanic.
The back of the recess still reads as water when seen through the diamonds.

Two new original face-fitted prints cluster a small safety notice and worn tags
around the bridge pier and waterline. These are drawn beneath player ink, not
placed as posters that float in front of it. Tidewater uses otherwise unassigned
slots 0 and 3 for the new prints; leaving the stage selects their original
shared strips. The canvas allocation is still 2048 × 1280. No migration of
old maps to the new Tidewater assignments is needed.

Verify use of actual authored walls, open water, grate geometry and camera:
```sh
npm run build
node scripts/check-map3-liveliness.mjs --site _site \
  --views docs/stage-redesign/map3/channel-detail-views.json \
  --evidence-dir /tmp/map3-channel --check-channel-prints
```
Capture the same views at the previous revision with `--check-sticker-atlas`
in place of `--check-channel-prints`. Kelpline remaps only slot 3, for its single
fitted KRAKEN mark (see `waterfront-row-pass.md`).
