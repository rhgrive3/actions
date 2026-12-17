# Local reference head lab

A development-only, same-camera comparison to investigate a character's head/neck
junction and hairstyles. No runtime imports this directory. The reference archive,
generated geometry, textures and render outputs are **not** part of the repository
or game build. Use local source data only if you have permission to use it.
The preview never uploads data and is loopback-only. Do not host its output.

Use Python 3 with NumPy and Pillow and a checked-out `inkwave-public/`.
Choose a fresh output directory outside the repository:

```sh
python scripts/dev/reference-head-lab/prepare.py ~/Downloads/Inkling.zip \
  --app ./inkwave-public --out /tmp/inkwave-local-reference --slot 001
python -m http.server 8765 --bind 127.0.0.1 --directory /tmp/inkwave-local-reference
```

Open the loopback URL printed by the command. `view=0`, `view=30` or `view=75` fixes
the yaw of the same camera. `ref=1&sourceBrow=1` shows the source geometry and brow
instead of the INKWAVE collar and brow. Remove `neckfit=flare` to disable the
upper-collar and neck-waist adjustment. Keep `stockNeck=1` for any comparison with
the INKWAVE outfit. Render materials are approximations, not game shader emulation.
Explicit slots: Tide 000, Bob 001, Swoop 003, Twin 004, Knot 006, Slick 007.
Do not substitute Inkling slots for Octoling-only variants.

The neck fit transforms copied rest-space buffers only, with the lower body and
head left alone. The archived hair in the lab is rigid with the head; skin weights
for hair animation, clothing intersections in motion, and production deployment
are out of scope. No CI or game boot path is added by this lab.

Asset-free math/regression test:

```sh
node --test scripts/dev/character-neck-fit.test.mjs
```


## Mount the supplied, corrected model on a live local Character

This uses the separately delivered INKWAVE model pack (not the raw reference
archive), containing the short-neck correction and six hairstyle meshes. The
stager copies only the model's data files, never executable code from that
archive. All loaders come from this checkout.

```sh
python scripts/dev/reference-head-lab/stage-model-pack.py ~/Downloads/INKWAVE-Model-Pack.zip \
  --app ./inkwave-public --out /tmp/inkwave-mounted
python -m http.server 8765 --bind 127.0.0.1 --directory /tmp/inkwave-mounted
```

Visit `http://127.0.0.1:8765/local-model/run-model.html?style=slick&view=75`.
Style values: `slick`, `bob`, `swoop`, `tide`, `twin`, `knot`.
The page instantiates the real INKWAVE `Character` rather than reconstructing
the actor in a separate viewer.

For a local gameplay experiment, create the actor using the usual INKWAVE
constructor and mount the model on it:

```js
import { mountInkWaveModel } from './local-model/mount.mjs';
const model = await mountInkWaveModel(actor, { THREE, BONE_INDEX, style: 'slick' });
// model.unmount() before replacing the actor's preset.
```

The loader uses the game's Three.js instance and bone index map. The default
is `length: 0.5, axisMm: 19`. The change is per actor and reversible. Lobby and nearby gameplay are capped at the middle tier; far uses the original distance threshold. Use only in a local test:
hair sway, every outfit, full match performance, and production deployment are
not verified. Facial states and squid visibility follow the actor.

```sh
PYTHONDONTWRITEBYTECODE=1 python scripts/dev/reference-head-lab/test_stage_model_pack.py
```

### Detail and material controls

The mounted model defaults to `detailPolicy: 'medium'`: both the lobby and near
match characters use the middle tier; distant characters automatically use the
far tier. Use `detailPolicy: 'uncapped'` or `&detail=uncapped` in the local page
only for comparison. The new pack's face normal, roughness, and AO maps are
optional files, detected by the local page from its asset manifest. Use
`&normal=0` or `&surface=0` to compare without those maps. All model data remains
local; no production entry point uses these controls by default.

### Neck seam and lightweight hair material

The neckline weights blend into the head only at the upper rim. This keeps the
neck joined when the head turns without lifting the head, moving the collar, or
adding triangles. Hair uses a single specular response instead of a separate
clearcoat lobe; its albedo, pattern and (for Octoling) ink-colour mask are kept.
Hair normal and roughness textures are not loaded by this tier. Face texture
settings are unchanged.

For a previously staged **Octoling local pack**, replace only
`local-octo/mount.mjs` beside its existing `boot.mjs` with the loader from this
directory. The pack's original head, hair, mask and swim data are still
required and are not in Git. The public game does not load the private pack.

### All 24 archived hair patterns (private optional pack)

`gallery.html` supports 16 Inkling and 8 Octoling slots from a private asset
pack. Its UV0 atlases contain RGB pigment/detail and an alpha team-colour
weight, not mesh opacity. This keeps one atlas per hairstyle and does not
load a second stencil, normal or roughness image. Shaved meshes sample their
existing UVs in the same atlas. The exact retail shader and animation are not
claimed.

Use `install-hair-pack.py <local-build>` from beside the downloaded pack's
`local-hair/` directory. Serve the result on loopback and open
`/hair-lab.html`; the optional `/hair-game.html` uses a persisted,
species-scoped reference slot and falls back to a valid stock look.
No public startup page or tracked game asset depends on the archive.
