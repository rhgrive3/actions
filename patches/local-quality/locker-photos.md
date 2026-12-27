# Locker photos and live preview

The Locker's left cards are static transparent photos of the shipped Character meshes;
the live character on the right is the only 3D subject. Catalogue hair, brows, species
and presets have deliberately consistent neutral lights and colours. Eyes and skin
retain the native swatches. The right preview retains the player's actual model pack,
equipped gear, ink colours, weapon, saved selections and rotating pedestal.
Selections save immediately. The pedestal keeps the current character visible
while the next model loads offstage. A later selection or leaving the Locker
disposes the pending character. If a selected pack cannot load, the last complete
preview stays visible with an error. Native selections remain available.

Legacy and optional packed catalogue photos are produced separately. The pack baker
verifies the requested slot is attached to the exact rendered subject. The
baker pauses blinks on the photo subject and checks both eyes at draw time.
The live preview keeps its normal facial animation. No live
per-card portraits or provisional meshes are used when an image is missing. Two
samples share a URL only where both generated resolutions are byte-identical;
otherwise the correct version has its own photograph.

Photos are immutable assets under local-hair/photos. They are not loaded by Home
or the cold Service Worker. An unvisited cached-offline tile may show only its label
until its PNG is available; selection and right-side controls remain available.

    node scripts/build-inkwave.mjs inkwave-public _site
    node scripts/bake-inkwave-locker-photos.mjs --site _site --browser /path/to/chromium
    node scripts/build-inkwave.mjs inkwave-public _site
    node scripts/check-inkwave-locker-photos-emitted.mjs _site
    node --test patches/local-quality/tests/locker-{catalog-photos,preview-swap}.test.mjs
    node scripts/check-inkwave-locker-editorial-browser.mjs _site .ci-scratch/locker /path/to/chromium --final-photos

In the browser check, the actual menu and Showcase draw a sample at each deliberate
interaction. The check is for presentation and saved state, not an FPS benchmark.

The design reference is Nintendo's [player appearance
guide](https://www.nintendo.com/jp/games/feature/splatoonqa/other/character_creation/index.html),
which confirms that the actual player can change species and hair. The pose is an
INKWAVE-only styling choice, not a match-animation change or a measured recreation.
The official appearance options remain a separate point of comparison from this
project's Locker navigation and live pedestal.
