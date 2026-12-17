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
