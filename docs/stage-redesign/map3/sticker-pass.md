# Playfield print pass

Both authored maps now get scene-specific, original sticker art rather than
repeated logos. The requested reference is a visual concept, not imported art.
Tidewater uses hand-cut market graphics, a weathered character stencil in
the underpass, a tiled-wall tag, and a pale market emblem painted on the basin.
Kelpline mixes port illustrations, a freight postmark, signal flags, a tool
tag, and a hand-cut carrier mark across the boarding, cargo and service sides.

The prints are sampled in metres on existing geometry before wet ink, so they
fade into the surface texture and can be covered by paint. They do not add
material draw calls, world geometry, collision bodies or exterior props.
The two stages use the shared mural atlas with a compact 2048×1280 canvas,
256 extra rows versus the previous 2048×1024 canvas (2 MiB of RGBA at base
resolution, about 2.67 MiB including the complete mip chain). Cargo, Range
and Halyard retain their existing atlas allocation and placements.

The floor stamp has a composite face code: 13 means atlas slot 11 layered
onto Tidewater's existing world-aligned market-paver finish, not a replacement
material. Ordinary uses of slot 11 and Kelpline's wall number at code 12 are
unchanged.

Placement tests run on the constructed Level and check the real target faces,
paintability, atlas tile boundaries, and physical exposure of the print area.

To reproduce the matched views after building, run
`node scripts/check-map3-liveliness.mjs --site _site --views docs/stage-redesign/map3/sticker-views.json --check-sticker-atlas`.
The extra flag checks the actual CanvasTexture pixel data and slot allocation
after opening each stage in the browser; omit it when capturing a pre-print build.

Tidewater adds eight designs on 17 faces, including both ends of both brick
washstands. Kelpline adds six on 12 faces. All 29 targets are paintable and
use the existing meshes. The direct-source ownership suite also checks
shared, compact and full atlas transitions.
