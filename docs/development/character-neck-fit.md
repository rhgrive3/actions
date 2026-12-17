# Local character neck-fit lab

This opt-in helper applies a rest-space shoulder/collar and neck fit to **existing**
local preview geometry. It does not choose meshes, replace characters, change game
defaults, fetch files, or contain player models, materials, or reference images.
It is not a morph, rig, animation, or physical-device validation.

## Use from a local preview

- Pass only the garment and cropped native neck buffers. Keep the original
  character, its head, eyes, brows, hair, and skeleton unchanged.
- Work in the game's y-up rest space, in metres, before pose evaluation. Tune a
  seam translation only from same-space measured 3D positions; do not convert a
  screen-pixel gap directly into metres.
- Each pass starts from a fresh clone of the **original** geometry, not last
  pass's output. The helper returns copies; it never mutates the inputs.
- The optional flared preset matches the local trial's 27 mm central collar
  lift, falling to 7.02 mm outside the shoulders. The lower garment is fixed.
  The flared neck expects a preselected native neck mesh, cropped and seated
  in a local preview; it is not a neck selection/clipping algorithm. Its
  width and depth follow the separate waist and flare bands.
- Prefer the general fit for a user-measured seam transfer. It fixes the
  lower endpoint, pinches only the middle neck, and applies the exact supplied
  translation to the fully seated upper ring without pinching it.
- Geometry ordering, indices, UVs, bone indices and skin weights are not
  changed. The normal buffer uses the deformation's inverse transpose; it is
  not a full topology/normal rebuild. An interleaved geometry must be unpacked
  before calling the helper.

Example for a Three.js preview. The caller retains responsibility for selecting
the two compatible meshes and aligning their rest-space transforms.

~~~js
import {
  makeCharacterNeckFlareFit,
  mapCharacterNeckBuffer,
} from './character-neck-fit.mjs';

const fit = makeCharacterNeckFlareFit({ collarLift: 0.027 });
function fittedPreviewGeometry(source, role) {
  const g = source.clone();
  const position = g.getAttribute('position');
  const normal = g.getAttribute('normal');
  const out = mapCharacterNeckBuffer(fit, role, position.array, normal?.array);
  position.array.set(out.positions);
  position.needsUpdate = true;
  if (normal) {
    normal.array.set(out.normals);
    normal.needsUpdate = true;
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
const localCollar = fittedPreviewGeometry(originalGarmentGeometry, 'collar');
const localNeck = fittedPreviewGeometry(originalNativeNeckGeometry, 'neck');
~~~

Any comparison models must remain local to the authorized preview. They are
not inputs to the helper or its tests, and should not be committed or served
from the game's public directory. Verify that neck and collar remain attached
through pitch, yaw, head motion, outfits, and each LOD you intend to use before
considering a runtime integration. A positive local Jacobian and static
rest-space preview do not rule out collisions or gaps between separate meshes.

## Run the local tests

~~~sh
node --test scripts/dev/character-neck-fit.test.mjs
~~~

The tests cover the exact flared preset's position field, fixed regions,
settled translation, mirrored side weighting, analytic normals vs finite
differences, positive Jacobians, and invalid inputs. They use synthetic
geometry only, with no network, generated assets, Three.js, browser, or CI.
