# INKWAVE hairstyle comparison

References are original footage of the released Splatoon 3 software, as captured by [Everyday Star in November 2022](https://everyday-star.com/game/spla3lookschange/#toc3). The project doesn't embed that footage, Nintendo assets, or Nintendo mesh/material data. A matching hairstyle is not inferred from an English nickname: the head orientation, part, roots, and lock counts must agree across the orbit. For an original INKWAVE style, the reference is a visual analogue rather than the same in-game identity.

| INKWAVE ID | Label | S3 capture | What to check first |
|---|---|---|---|
| 0 | Tide | [05 Hippie](https://everyday-star.com/wp-content/uploads/2022/11/hair5.mp4) | Long front lobes, near-side width then taper, shorter nape; separate rind color from specular. |
| 1 | Spike | [08 Slick](https://everyday-star.com/wp-content/uploads/2022/11/hair8.mp4) | Three joined swept-back masses before their individual roots, broad ends, and under-color. Not the much more finely separated Spiky-Haired. |
| 2 | Twin | [15 Pigtail](https://everyday-star.com/wp-content/uploads/2022/11/hair15.mp4) (analogue) | Two short, high, folded ties and their negative spaces before the lining or mark texture. |
| 3 | Bob | [07 Haircut](https://everyday-star.com/wp-content/uploads/2022/11/hair7.mp4) | Blunt offset fringe, ear gap, tight cheek lobe and two relatively short rear tips. |
| 4 | Pony | [23 Pony](https://everyday-star.com/wp-content/uploads/2022/11/hair23.mp4) (Octoling analogue) | Rear-facing high two-lobe fold, not three upright stems; don't copy the other species' scalp disks. |
| 5 | Crest | [20 Surfcurl](https://everyday-star.com/wp-content/uploads/2022/11/hair20.mp4) (Octoling analogue) | Large rolled front lobe, stepped rear volume, muted terminal oval, retain INKWAVE species and hat. |
| 6 | Knot | [06 Topknot](https://everyday-star.com/wp-content/uploads/2022/11/hair6.mp4) (analogue) | Overlap from the front, distinct short folded forms from profile/rear; neutral versus spinning extends differently. |
| 7 | Swoop | [09 Wave](https://everyday-star.com/wp-content/uploads/2022/11/hair9.mp4) (analogue) | Long lock on character's left (viewer-right when front-facing), tip swing and narrowed roots, compare magnified shoulder-level paddle. |

## Reproduce

Use separately built baseline and updated manifests. Pin the retail frame number and motion context, yaw, left/right direction, hair ID, input ink RGB, camera, and head gear. Compare fronts, side views in the same facing direction, and the rear before zooming in. Choose animation stills separately from a neutral rest read.

```sh
IW_HAIR_STYLE=7 IW_HAIR_INK='#36bcb2' IW_HAIR_PROFILE=1 IW_CHROME=chromium \
  node scripts/capture-inkwave-hair-orbit.mjs _site .tmp-style7
```

`IW_HAIR_HAT=1|2|3` (with `IW_HAIR_STYLE`) exercises hats using the same rotation and pose. `IW_HAIR_LIGHT=side|opposite` moves the calibrated key without recoloring a raster. Compare the head and tip crop without stretching or mirroring. Record the real visible gap, folded leaf, seam or mark before consulting test thresholds. Render success, valid weights, and equal draw calls are prerequisites for review, not evidence of a perfect visual match.
