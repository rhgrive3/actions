// A bake-only view of the existing game studio. The built site never imports
// this module: its live equipped/home art still uses the unmodified renderer.
import assert from 'node:assert/strict';

export const STOCK_PHOTO_MODULE = '__stock-weapon-photo.mjs';

function withStockPhotoPose(id) {
  const right = getWeaponDef(id);
  // Rest geometry already includes the static pose of movable parts, including
  // Bloblobber's liquid surface. Do not add a second liquid mesh.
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

export function stockPhotoStudio(source) {
  // Fail loudly if the public game's studio changes its shape: otherwise a
  // stale baker might quietly ship just one hand or duplicate the old portrait.
  for (const [from, to] of [
    ['function weaponPieces(d) {', 'function weaponPieces(d) {\n  if (d.stockPieces) return d.stockPieces;'],
    ['else cam.position.set(c.x - 3, c.y + 0.9, c.z + 0.55);',
      'else cam.position.set(c.x - 3, c.y + (d.stockTub ? 1.75 : 0.9), c.z + (d.stockTub ? 1.12 : 0.55));'],
    ['for (const { geo: g, at } of pieces) {\n    if (!g.boundingBox)', 'for (const { geo: g, at, pose } of pieces) {\n    if (!g.boundingBox)'],
    ['for (const { geo: g, at } of pieces) {\n    const pos', 'for (const { geo: g, at, pose } of pieces) {\n    const pos'],
    ['box.union(at ? b.translate(at) : b);', 'box.union(pose ? b.applyMatrix4(pose) : at ? b.translate(at) : b);'],
    ['if (at) p.add(at); p.applyMatrix4(inv);', 'if (pose) p.applyMatrix4(pose); else if (at) p.add(at); p.applyMatrix4(inv);'],
    ['weaponPieces(d).map(({ geo, ink, at }) => {', 'weaponPieces(d).filter(p => !d.visibleStockHand || p.stockHand === d.visibleStockHand).map(({ geo, ink, at, pose, stockHand }) => {'],
    ['const m = new THREE.Mesh(geo, ink ? getInkMaterial(color) : getPlasticMaterial());',
      'const m = new THREE.Mesh(geo, d.stockLabelMaterials?.[stockHand - 1] || (ink ? getInkMaterial(color) : getPlasticMaterial()));'],
    ['if (at) m.position.copy(at);', 'if (pose) m.applyMatrix4(pose); else if (at) m.position.copy(at);'],
    ['for (const deg of [0, 14, 24, 34])', 'for (const deg of d.stockPieces ? [0] : [0, 14, 24, 34])'],
    ['function renderWeaponPng(S, r, id, scale, color, environment)', 'function renderWeaponPng(S, r, id, scale, color, environment, photo)'],
    ['try { d = getWeaponDef(id); }', 'try { d = photo || getWeaponDef(id); }'],
    ['    png: (id, scale = 2) => renderWeaponPng(S, renderer, id, scale, color, environment),',
      `    async png(id, scale = 2) {
      const photo = withStockPhotoPose(id);
      const render = (d) => renderWeaponPng(S, renderer, id, scale, color, environment, d);
      const blob = await render(photo);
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
  return source + '\n' + withStockPhotoPose.toString() + '\n';
}
