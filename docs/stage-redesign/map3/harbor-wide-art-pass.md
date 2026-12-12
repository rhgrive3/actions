# Tidewater Plaza / Kelpline Terminal — stage-wide art pass

## Reference, not an asset import

- [Nintendo: ヤガラ市場](https://www.nintendo.com/jp/switch/av5ja/battle-nawabari/index.html): market awnings, color at route transitions, repeated street details and a city behind the water.
- [Nintendo: オヒョウ海運](https://www.nintendo.com/jp/topics/article/c365f79f-5fff-406a-81c5-50b25af8a349): large port silhouettes above smaller utilitarian details, tiered decks, steelwork and open water.
- The existing native stage catalog resolves to the pinned [KiTrix source tree](https://github.com/kirakira-dev/KiTrix/tree/0611f51b35c9736ee986fb2218461e2585b7875e/stages). Checked the actual OBJ payloads against the catalog SHA-256, not the Git LFS pointers. At that pin, `Vss_Yagara` has 135 named OBJ objects and 246,063 face records; tent tops/supports, cardboard crates and exterior housing are separate objects. `Vss_Twist00` has 136 named objects and 339,404 face records, including separate vessel bridge, crane base, winch, glass and containers. These are export group/face counts, not in-game draw calls or collision records. Retail version and world-unit equivalence are unverified.
- No reference mesh, texture, material or pixels are added to the game. Game screenshots of the original and INKWAVE are not matched positions in the same layout; the INKWAVE before/after cameras are matched.

## Design decisions

**Tidewater.** The market climbs read as timber, the main connection reads as a promenade with safety accents, and entrances down to the sheltered service street read as metal decking. Keep the market's striped roofs and vivid small details near real stalls rather than spreading high contrast across the whole battlefield. The tide dial and the fish-auction roofs anchor opposite depths of the scene beyond the playable boundary.

**Kelpline.** Put sand-colored concourse and ramp surfaces against cool steel on the upper transfer route, with asphalt below. The island face, terminal passages and freight entrances receive distinct fixed signage. Add a gantry and harbor shuttle outside the playable boundary as an industrial skyline; the stage is still an original ferry-terminal design.

Existing paint-compatible materials color the traversable surfaces. Flush skins stay on existing bodies. No new collision, path, objective or paint face is introduced by the art pass. The diagonal-ramp minimap fix reads the actual sloped collider, independently of the art.

## Verification

Run the production build and matched-camera stages in Chromium. Run MAP3 geometry, collision/traversal, ranked rules, water-edge, art quality/containment, and minimap regressions. In particular, verify the diagonal ramp's lower page under both mirrored slopes and upper page just outside the rotated slab, and independent ink on the two levels.

This does not establish physical-device frame rates, 4v4 balance or perceptual equivalence to retail Splatoon 3.

## Playfield follow-up

The follow-up changes the area visible from player height, not the outside skyline. The two original Tidewater center screens read as brick-and-glazed-tile washstands. Existing shops show different wares, the arcade has opaque arched upper windows, and the low market lane has fixed light housings. On Kelpline the island's docking faces have fenders and tide scales; the service faces have louvres and inspection covers. The lower deck has fixed protected fixtures. Do not interpret these opaque apertures or lights as openings or traversable ledges.

The large central surfaces keep their original paint ownership. The Tidewater brick is on the existing terrain material so the normal paint shader still covers it. Trim occupies a small portion of the surface; no play-volume geometry, paint face, route, or exterior asset is changed. Verify the panel finish both clean and inked, not just in a distant overview.

The [matched patrol cameras](inside-detail-views.json) are usable with `node scripts/check-map3-liveliness.mjs --views docs/stage-redesign/map3/inside-detail-views.json` against a production build. Keep the same daylight and coordinates for A/B screenshots; use the native actor camera for the view labeled `game`.
