# Tide hair screen-space benchmark

This benchmark compares the independently rendered INKWAVE character against a real Splatoon image or a specific frame from captured footage. It is not texture or model extraction from game assets; no Nintendo geometry, textures, image or video should ship with the project. Reference files stay in temporary validation storage.

## Workflow

1. Pick a same-hairstyle, confirmed-version source with angles around the head. Document camera yaw/elevation, dynamic pose, equipment and occlusion as far as known. Mechanical frame extraction does not tell you whether a frame is pose- or angle-matched; use independent review.
2. Extract specific zero-based decoded frame numbers and record timestamps and hashes:

       python scripts/extract-inkwave-hippie-reference.py hair5.mp4 refs

3. Render production geometry at matching angles/pose and save actual RGB captures (optional: mesh ID masks). Supply an ordinary JSON manifest to the benchmark. Set fit points on at least two corresponding non-hair landmarks, e.g. outer eye corners for front or ear tips for rear. Mark a third point such as chin or neck to check registration independently. Do not use hair to register the shot. Only translation, rotation and uniform scale are fitted; no stretching, reflection or silhouette-driven alignment.
4. Supply broad polygon detection regions and color conditions for each visible left/right lock and the short rear lobe curtain. The polygon excludes skin, gear or limbs; it does not trace the hair boundary. The boundary is selected from pixels. Seeds select the correct connected component. If the local renderer emits a binary part mask, use mask_image rather than color rules. Set projection_comparable=false for dynamic or mismatched views to suppress IoU output. This tool does not grant a pass.
5. Execute:

       python scripts/compare-inkwave-hair-optical.py manifest.json --out result.json --overlays overlays/
       python -m unittest discover -s scripts/tests -p test_compare_inkwave_hair_optical.py -v

   Inspect all overlays before interpreting. Blue/orange/purple are debug colors, not hair material. Part masks can be unreliable when another object occludes them. Facing direction, roll, depth and pose change projected shape. Agreement alone does not establish 3-D or material match.

## Reproduce the stable front-oblique example

Use local builds of the old and current source. Output files are test media and must
not be committed. Supply the original video bytes separately; the extractor checks
the pinned source checksum before extracting the sample.

    mkdir -p .tmp-hair-optical
    python scripts/extract-inkwave-hippie-reference.py hair5.mp4 .tmp-hair-optical/refs
    IW_CHROME=chromium node scripts/capture-inkwave-hair-orbit.mjs /path/to/baseline-built-site .tmp-hair-optical/before
    IW_CHROME=chromium node scripts/capture-inkwave-hair-orbit.mjs /path/to/updated-built-site .tmp-hair-optical/after
    python scripts/compare-inkwave-hair-optical.py docs/inkwave-tide-hair-optical-example.json --out .tmp-hair-optical/measured.json --overlays .tmp-hair-optical/overlays

The example manifest pins annotated eye/ear points and broad masks to those
camera and crop settings. Adjust landmarks/regions when deliberately changing
camera, framing, pose, or reference crop. It leaves the occluded second front
lock out of the product measurements. Do not compare dynamic samples as if they
were an identical pose.

## Manifest

The views array has view, two or more align_landmarks, optional comparison_canvas (enlarges the registered frame to avoid crop clipping), optional projection_comparable (default true; false omits IoU), landmark_pick_error_px (estimated click error only), limitations, optional rear_strip (default [-.33,.33]), and frames. The first frame is the reference. Each frame has image (relative or absolute local path), optional crop (Pillow box), label, source, landmarks (post-crop XY), and masks. Each part has any_rgb (OR of channel rules, AND within each), include/exclude (lists of polygons), optional seeds, minimum_area and largest. RGB channels: r, g, b, light, chroma, and signed differences such as g-r. A null bound is open. Instead of any_rgb, use mask_image with the binary renderer output. If the image has been cropped but the ID raster has not, use mask_crop with the same crop box. Non-fitted landmarks are reported as normalized residuals.

Units are the first pair's reference separation. Reach is downward from their midpoint. Width/center/outer edge use the median over strips at several heights within the detected lock. 25→82% center flare, 25→82% width gain and 82→97% tip taper capture separate traits. Angles are projected from vertical, outward positive. Rear central bottom envelope is reported separately. Input fixtures require locally obtained screenshots.

## Real sources and current baseline

- Splatoon 3 launch-era capture of same Hippie hairstyle: [publication (hair #5)](https://everyday-star.com/game/spla3lookschange/#toc3), [media](https://everyday-star.com/wp-content/uploads/2022/11/hair5.mp4). Frame 9 at 0.300 s is stable front-oblique, frame 62 at 2.066 s is near straight front with arm movement, frame 80 at 2.666 s is near profile and frame 97 at 3.233 s is near rear. The latter two are turning; swept-out locks are not an idle target.
- Splatoon 2 secondary reference of same named style: [front](https://splatoonwiki.org/wiki/File:S2_Customization_Hairstyle_Hippie_front.png) and [rear](https://splatoonwiki.org/wiki/File:S2_Customization_Hairstyle_Hippie_back.png). Different pose/version cannot establish exact S3 proportions.
- INKWAVE PR #2108 at 11e5e70, prior render and reproduced production orbit baseline.
- S3 stable front-oblique, unobscured near/right lock: projected reach 2.396 vs 1.422; width gain 0.260 vs 0.104; taper 0.227 vs 0.104, in reference eye-corner units, from the initial 35° diagnostic. In same-pose 20° ID-mask A/B, reference/old/candidate reach = 2.396/1.175/2.149 and tip taper = 0.227/0.026/0.156. 25→82% width gain is 0.260/0.104/0.442: the candidate over-expands in this particular comparison. The current eye-aligned ear residual is 0.346 units (chin 0.234), so these are directional differences, not exact dimensions.
- S2 rear unoccluded left lock: reach 0.987 vs 0.642; maximum outward 0.668 vs 0.447; center flare 0.242 vs 0.017, in ear-tip units. The ear-aligned neck residual is 0.151 intervals. The right endpoint is occluded. These support lengthening and a wider then narrowing lower lobe. No metric asserts material similarity.

## Same-ink side close-up

Run the capture command with `IW_TIDE_INK='#f8d14e' IW_HAIR_PROFILE=1` for both builds to compare the yellow reference. This input was calibrated against the approximate crown color in the selected footage; it is not a recovered Splatoon ink parameter. This adds angles twelve degrees to both sides of each true profile, with identical framing and lights between the product renders. Keep the old ink for the example fixture unless deliberately replacing the fixture too.

For the near lock, separate these checks: axial location and extent of maximum width; smooth taper and convex outer dome; gold-to-umber-to-slate transition between marks; contrast and size of the irregular blue/violet dye spots; and a distinct shallow inner dish. Mask out the hand band, opposite lock, arms, and props before measuring profile height. The main gameplay comparator is frame 80; use frame 9 as a near-rest frontal control and the held-out rotational frames for corroboration, not pixel matching.

A [third-party export of the retail model](https://models.spriters-resource.com/nintendo_switch/splatoon3/asset/337493/) was inspected as a neutral-pose cross-check. Confirmed by its two side locks, four nape lobes, and notched bangs. Only dimensionless observations guided the independent implementation: the side profile peaks near 0.70–0.75 of the drop from the ear, with a steep rounded taper; the outer face is convex, while one centered oval recess is on the inward face. It is not one of the exterior dye spots. No part of the model, materials, or original assets is distributed here.

In the same-camera product captures, the revised lock reaches its projected maximum width earlier (about 65–66% down versus 78–80% before, with the moving S3 frame near 69%). Same-condition comparisons on both product sides verify the change without using the reference rotation as a bind-pose target. A close-up light sweep at fixed 270° moves the compact rind highlight; the opposite key removes it. Rim pigment and lining do not add an emissive highlight. The distal profile and diffuse spot edges still differ in a direct moving-frame comparison, and the static whole-character spread is not an exact retail match.

## Orange reference and clearcoat check

[Splatoon 3 orange Inkling amiibo screen capture](https://splatoonwiki.org/wiki/File:S3_amiibo_Orange_Inkling_Girl_scan.png) supplies a second, distinctly warm comparison for the same two-lock fringe. It is a staged in-game pose, not the neutral model or a matched-light render. Read the color relationship rather than calibrating exact RGB values: the dark distal rind retains red and the flecks are lighter rose-violet, unlike the older orange render's blue-gray marks. The separate [yellow-green customization capture](https://splatoonwiki.org/wiki/File:S3_Customization_Hairstyle_Hippie.png) covers the crown and inner face, not the occluded distal patches, and no retail values are inferred for blue or pink.

Compare the production render with `IW_TIDE_INK='#f35c27'` and the existing yellow control. The warm lobe follows smooth relative linear-color ratios and does not replace the yellow pigment. Distal sheen uses the existing lit dielectric and clearcoat, not emission or a painted highlight. Low key directions on the same fixed profile move the highlight independently of the printed flecks. The positions, normals, and draw calls are unchanged by this material-only stage.
