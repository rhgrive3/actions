// A bake-only view of the existing game studio. The built site never imports
// this module: its live equipped/home art still uses the unmodified renderer.
import assert from 'node:assert/strict';

export const STOCK_PHOTO_MODULE = '__stock-weapon-photo.mjs';

function withStockPhotoPose(id) {
  const right = getWeaponDef(id);
  // Rest geometry already includes the static pose of movable parts, including
  // Bloblobber's liquid surface. Do not add a second liquid mesh.
  const stockRecipe = STOCK_PHOTO_RECIPES[id];
  if (stockRecipe?.pose === 'brella-open') {
    // Use the real held model's animation with private transform nodes only.
    // No weapon runner, geometry mutations, or extra runtime material owners.
    const spec = weaponModelSpec(id);
    if (!right.parts?.canopy || !spec?.animate) throw new Error('Invalid open Brella stock model: ' + id);
    const ink = new THREE.Object3D(), parts = {}, pieces = [], opponentParts = [];
    for (const [name, part] of Object.entries(right.parts)) {
      const node = parts[name] = new THREE.Object3D();
      node.position.copy(part.pivot);
      if (part.mat === 'opponentInk') {
        node.userData.followPart = part.followPart;
        opponentParts.push(node);
      }
    }
    const motion = { def: right, ps: { bo: 1, bv: 1 }, parts, ink, opponentParts };
    spec.animate(motion, { dt: 0, runner: { catalogState: { canopy: { open: true, launched: false }, naked: 0 } } });
    syncWeaponOpponentParts(motion, { near: true });
    const add = (geo, isInk, node, opponent = false) => {
      if (!geo?.getAttribute('position')?.count || node?.visible === false) return;
      node?.updateMatrix();
      pieces.push({ geo, ink: isInk, pose: node?.matrix, opponent });
    };
    add(right.bodyStatic, false);
    add(right.inkStatic, true, ink);
    for (const [name, node] of Object.entries(parts)) {
      const part = right.parts[name];
      if (!part.hidden) add(part.geo, part.mat === 'ink', node, part.mat === 'opponentInk');
    }
    if (stockRecipe.glow !== false) add(right.glow, true);
    if (!pieces.length || parts.canopy.scale.x <= 1) throw new Error('Brella stock canopy did not open: ' + id);
    return { ...right, stockRecipe, stockBrellaPieces: pieces, stockOpponent: new THREE.Color(0x494b91) };
  }
  if (stockRecipe) return { ...right, stockRecipe, ...(stockRecipe.staticInk && { ink: right.inkStatic ?? right.ink }) };
  if (right.modelId === 's3-slosher-bathtub') return { ...right, stockTub: true };
  if (!right.dual) return right;
  const left = getWeaponDef(id, true);
  // Match the standard three-quarter view. Individually center the authentic
  // right and left definitions, then stagger them along a rising diagonal.
  // Both guns remain separately legible and are never reflected or duplicated
  // when the production registry supplies a distinct left model.
  const back = new THREE.Vector3(-3, .9, .55).normalize();
  const horizontal = new THREE.Vector3(0, 1, 0).cross(back).normalize();
  const vertical = back.clone().cross(horizontal).normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  function hand(d, yTurn, screenTilt) {
    const pieces = weaponPieces(d);
    const bound = new THREE.Box3();
    for (const { geo, at } of pieces) {
      if (!geo.boundingBox) geo.computeBoundingBox();
      const box = geo.boundingBox.clone();
      if (at) box.translate(at);
      bound.union(box);
    }
    if (bound.isEmpty()) throw new Error('Empty stock-pair hand: ' + id);
    const center = bound.getCenter(new THREE.Vector3());
    const q = new THREE.Quaternion().setFromAxisAngle(back, screenTilt)
      .multiply(new THREE.Quaternion().setFromAxisAngle(worldUp, yTurn));
    const x = [Infinity, -Infinity], y = [Infinity, -Infinity];
    const posed = pieces.map(({ geo, ink, at }) => {
      const anchor = at ? at.clone().sub(center) : center.clone().negate();
      const pose = new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(anchor.applyQuaternion(q));
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; ++i) {
        p.fromBufferAttribute(pos, i).applyMatrix4(pose);
        const u = p.dot(horizontal), v = p.dot(vertical);
        x[0] = Math.min(x[0], u); x[1] = Math.max(x[1], u);
        y[0] = Math.min(y[0], v); y[1] = Math.max(y[1], v);
      }
      return { geo, ink, pose };
    });
    const muzzle = d.muzzle.clone().sub(center).applyQuaternion(q);
    return { x, y, posed, muzzle };
  }
  const far = hand(right, .19, .25), near = hand(left, -.08, .26);
  const width = Math.max(far.x[1] - far.x[0], near.x[1] - near.x[0]);
  const height = ((far.y[1] - far.y[0]) + (near.y[1] - near.y[0])) / 2;
  // Diagonal stagger, like the source game: the rear hand is right/up
  // and the front hand is left/down. Keep the angle across both muzzles,
  // but tuck the handles into the same compact silhouette at list scale.
  // Depth orders the deliberate overlap without blending the two models.
  const stagger = width * .23, rise = height * .49;
  function place(h, x, y, depth, stockHand) {
    const shift = horizontal.clone().multiplyScalar(x - (h.x[0] + h.x[1]) / 2)
      .addScaledVector(vertical, y - (h.y[0] + h.y[1]) / 2)
      .addScaledVector(back, depth);
    const translation = new THREE.Matrix4().makeTranslation(shift.x, shift.y, shift.z);
    h.muzzle.add(shift);
    return h.posed.map(piece => ({ ...piece, pose: piece.pose.premultiply(translation), stockHand }));
  }
  const stockPieces = [
    ...place(far, stagger, rise / 2, -width * .24, 1),
    ...place(near, -stagger, -rise / 2, width * .24, 2),
  ];
  return { stockPieces, stockMuzzles: [far.muzzle, near.muzzle] };
}

export function stockPhotoStudio(source, recipes = {}) {
  assert(recipes && typeof recipes === 'object' && !Array.isArray(recipes), 'Photo recipes must be an object');
  for (const [id, recipe] of Object.entries(recipes)) {
    assert(/^[a-z][a-z0-9-]*$/.test(id) && recipe && Object.keys(recipe).every(k => ['camera', 'rollDeg', 'inkHex', 'glass', 'glow', 'staticInk', 'matteDrum', 'pose'].includes(k)), 'Invalid recipe: ' + id);
    const { camera, rollDeg, inkHex, glass, glow, staticInk, matteDrum, pose } = recipe;
    if (camera !== undefined)
      assert(Array.isArray(camera) && camera.length === 3 && camera.every(Number.isFinite) &&
        Math.hypot(...camera) >= .4 && Math.hypot(...camera) <= 6 && Math.hypot(camera[0],camera[2]) > .03, 'Invalid photo view: ' + id);
    if (rollDeg !== undefined)
      assert(Number.isFinite(rollDeg) && Math.abs(rollDeg) <= 85, 'Invalid photo roll: ' + id);
    if (inkHex !== undefined)
      assert(Number.isInteger(inkHex) && inkHex >= 0 && inkHex <= 0xffffff, 'Invalid photo ink color: ' + id);
    if (pose !== undefined) assert(pose === 'brella-open' && /^s3-shelter-(?:normal(?:-01)?|wide(?:-0[12])?|compact(?:-0[12])?|focus(?:-01)?)$/.test(id), 'Invalid photo pose: ' + id);
    if (glass !== undefined) assert(typeof glass === 'boolean', 'Invalid photo glass: ' + id);
    if (glow !== undefined) assert(typeof glow === 'boolean', 'Invalid photo glow: ' + id);
    if (staticInk !== undefined) assert(typeof staticInk === 'boolean', 'Invalid static pool option: ' + id);
    if (matteDrum !== undefined) assert(typeof matteDrum === 'boolean', 'Invalid matte drum option: ' + id);
  }

  // Fail loudly if the public game's studio changes its shape: otherwise a
  // stale baker might quietly ship just one hand or duplicate the old portrait.
  for (const [from, to] of [
    ['import { getPlasticMaterial, getInkMaterial }', "import { getWeaponGlassMaterial } from '../splatoon3/runtime/weapon-models/kit.mjs';\nimport { getPlasticMaterial, getInkMaterial }"],
    ['{ geo: d.glow, ink: true }', '{ geo: d.stockRecipe?.glow === false ? null : d.glow, ink: true }'],
    ['    { geo: d.drum, ink: true, at: d.drumAt },', '    { geo: d.stockRecipe?.glass ? d.glass : null, glass: true },\n    { geo: d.drum, ink: true, at: d.drumAt },'],

    ['import { weaponBaseModelId, weaponDefaultAppearance }', "import { syncWeaponOpponentParts } from '../splatoon3/runtime/weapon-opponent-palette.mjs';\nimport { weaponBaseModelId, weaponDefaultAppearance, weaponModelSpec }"],
    ['function weaponPieces(d) {', 'function weaponPieces(d) {\n  if (d.stockPieces) return d.stockPieces;\n  if (d.stockBrellaPieces) return d.stockBrellaPieces;'],
    ['if (d.drum) cam.position.set(c.x - 2.2, c.y + 1.3, c.z + 2);',
      'if (d.stockRecipe?.camera) { const [x,y,z] = d.stockRecipe.camera; cam.position.set(c.x+x,c.y+y,c.z+z); } else if (d.drum) cam.position.set(c.x - 2.2, c.y + 1.3, c.z + 2);'],
    ['else cam.position.set(c.x - 3, c.y + 0.9, c.z + 0.55);',
      'else cam.position.set(c.x - 3, c.y + (d.stockTub ? 1.75 : 0.9), c.z + (d.stockTub ? 1.12 : 0.55));'],
    ['for (const { geo: g, at } of pieces) {\n    if (!g.boundingBox)', 'for (const { geo: g, at, pose } of pieces) {\n    if (!g.boundingBox)'],
    ['for (const { geo: g, at } of pieces) {\n    const pos', 'for (const { geo: g, at, pose } of pieces) {\n    const pos'],
    ['box.union(at ? b.translate(at) : b);', 'box.union(pose ? b.applyMatrix4(pose) : at ? b.translate(at) : b);'],
    ['if (at) p.add(at); p.applyMatrix4(inv);', 'if (pose) p.applyMatrix4(pose); else if (at) p.add(at); p.applyMatrix4(inv);'],
    ['weaponPieces(d).map(({ geo, ink, at }) => {', 'weaponPieces(d).filter(p => !d.visibleStockHand || p.stockHand === d.visibleStockHand).map(({ geo, ink, glass, at, pose, stockHand, opponent }) => {'],
    ['const m = new THREE.Mesh(geo, ink ? getInkMaterial(color) : getPlasticMaterial());',
      'const m = new THREE.Mesh(geo, d.stockLabelMaterials?.[stockHand - 1] || (geo === d.drum && d.stockDrumMaterial) || (glass ? getWeaponGlassMaterial() : opponent ? getInkMaterial(d.stockOpponent) : ink ? getInkMaterial(color) : getPlasticMaterial()));'],
    ['if (at) m.position.copy(at);', 'if (pose) m.applyMatrix4(pose); else if (at) m.position.copy(at);'],
    ['for (const deg of [0, 14, 24, 34])', 'for (const deg of d.stockPieces ? [0] : d.stockRecipe?.rollDeg !== undefined ? [d.stockRecipe.rollDeg] : [0, 14, 24, 34])'],
    ['function renderWeaponPng(S, r, id, scale, color, environment)', 'function renderWeaponPng(S, r, id, scale, color, environment, photo)'],
    ['try { d = getWeaponDef(id); }', 'try { d = photo || getWeaponDef(id); }'],
    ['    png: (id, scale = 2) => renderWeaponPng(S, renderer, id, scale, color, environment),',
      `    async png(id, scale = 2) {
      const photo = withStockPhotoPose(id);
      const ink = photo.stockRecipe?.inkHex === undefined ? color : new THREE.Color(photo.stockRecipe.inkHex);
      const render = (d) => renderWeaponPng(S, renderer, id, scale, ink, environment, d);
      const stockDrumMaterial = photo.stockRecipe?.matteDrum && new THREE.MeshStandardMaterial({
        color: 0xb1a595, roughness: .55, metalness: .26, vertexColors: true,
      });
      let blob;
      try { blob = await render(stockDrumMaterial ? { ...photo, stockDrumMaterial } : photo); }
      finally { stockDrumMaterial?.dispose?.(); }
      const hands = photo.stockPieces && [
        await render({ ...photo, visibleStockHand: 1 }),
        await render({ ...photo, visibleStockHand: 2 }),
      ];
      const muzzles = photo.stockMuzzles?.map(muzzle => {
        const point = muzzle.clone().project(S.cam);
        return [(point.x + 1) / 2, (1 - point.y) / 2];
      });
      let labels;
      if (hands) {
        // A test-only pass silhouettes the hands using the same depth test.
        // Pixels covering the rear hand can still be visible on the front
        // muzzle. Red/blue IDs distinguish contact from true occlusion.
        const materials = [0xff0000, 0x0000ff].map(color => new THREE.MeshBasicMaterial({ color, toneMapped: false }));
        try {
          labels = await render({ ...photo, stockLabelMaterials: materials });
        } finally {
          for (const material of materials) material.dispose();
        }
      }
      return { blob, hands, muzzles, labels };
    },`],
  ]) {
    assert.equal(source.split(from).length, 2, 'Stock photo studio anchor changed: ' + from);
    source = source.replace(from, to);
  }
  return source + '\nconst STOCK_PHOTO_RECIPES = new Map(Object.entries(' + JSON.stringify(recipes) + '));\n' + withStockPhotoPose.toString().replace('STOCK_PHOTO_RECIPES[id]', 'STOCK_PHOTO_RECIPES.get(id)') + '\n';
}
