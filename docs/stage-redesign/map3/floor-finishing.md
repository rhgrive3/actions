# MAP3 floor joints and surfaces

This is a playfield change; it does not add exterior art or new decorative collision.

- **Tidewater:** the market hall/edge transition at `(-35, 4.8, -6)` is already a real shared floor edge. Two face-local texture origins previously showed different plank phases there. Join stone and timber surface coordinates in the world plane and remove the artificial light coping between opted-in flush slabs. Paved courts, timber stairs/decks and the service lane receive finishes suited to their roles. The decking-to-grate border and the playable drop to the lower market street are not closed.
- **Kelpline:** two enclosed holes beside the gantry ramp and boarding floor are real gaps, not texture lines. Fill the A-side joint `x ∈ [-22,-12], z ∈ [-34,-32]` and its half-turn counterpart with a 0.6-thick landing at y=3.6. The adjacent planned drops, lower passage and exterior water remain open. The two new slabs can be painted, and the Kelpline lightmap is rebaked for them. Boarding guides and worn cargo-bay marks are material features.
- Finish marks sit under the normal ink shader and don't add overlaid planes or paint entries. The light grey slab borders from the shared wall-coping material no longer trace every opted-in floor record. Stairs retain their slope-local texture frame, while level finishes use the same world phase across joined records. Other maps don't opt in.

Use [the matched camera set](floor-detail-views.json) with the baseline and candidate production builds:
```sh
node scripts/check-map3-liveliness.mjs --views docs/stage-redesign/map3/floor-detail-views.json \
  --site _site --evidence-dir /tmp/map3-floor-views
```
The Kelpline `joint` view looks at the actual A-side hole; the other images document the overall floor finishes. The browser check is not handheld-device FPS or match-balance evidence.

## Lower Tidewater basin

The live centre and connected low streets are 1.0 WU below the frozen blockout.
High courts, spawns, upper bridges and sea retain their heights; the low tier
clears the sea by 0.6 WU. Free-standing basin cover and the small dais move
with their floor, while structural street walls remain attached to upper decks.

The main approach is 18.3% grade, the enclosed return 41.4%, and the east
approach 44.4%. Extending the east approach 2.35 WU into the existing central
arm preserves a flush entry from the side shelf at x=±18.6; it adds no land to
the channel. The paired drops, ranked floor bands, ink projection, fittings
and baked lighting follow the edited collision geometry.

The straight east-entry parapet now rises 2.4 WU above its shelf (previously
1.2), giving an actual sightline break; the curved parapet and all route tops
stay at their previous heights. The solid banks under the adjoining interior
ramps and shelves descend below the waterline so water no longer shows through
their elevated sides. The market canal and waterfront return remain open.
