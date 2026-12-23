// Practice Range target dummy: the visual half of a target. The target itself is an ordinary Actor (team Bravo) — it is
// hit, damaged, splatted and healed by exactly the code that does it to a player (weapons.js applyHit → Actor.damage,
// the patched resources/regen, the projectile capsule test against PLAYER.radius / PLAYER.height). Only its look is
// different: an inflatable squid in the ink of the side you shoot at, one glossy colour, like the balloons of a test
// range. The balloon is as tall and as wide as the hit capsule (radius PLAYER.radius, PLAYER.height tall from the feet)
// and stays inside it; the pointed top is slimmer than the capsule's dome, and only the two fins and the flat feet
// reach past it. Shape and face are this project's own.
//
// Implements the Character contract the Actor uses (root, update, trigger, setHurt, setVisible, setColor, setWeapon,
// getHeadPosition, warmAll, dispose). Cost: two draws per target (body + team-ink parts) plus their shadow casts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PLAYER } from '../../../src/config.js';
import { G } from '../../../src/core/ctx.js';

const TAU = Math.PI * 2;
let SHARED = null;        // geometries / material shared by every dummy (built once, kept for the session)

function paint(g, color) {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const clean = (g) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; };
const at = (g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz)));

// the balloon: a lathe pinched into eight gores, so the light breaks on it like on welded vinyl
const GORES = 8;
const PROFILE = [[0.075, 0.0], [0.075, 0.27], [0.1, 0.33], [0.16, 0.365], [0.28, 0.38], [0.45, 0.378], [0.62, 0.366], [0.78, 0.345], [0.92, 0.318], [1.04, 0.284], [1.15, 0.24], [1.25, 0.188], [1.33, 0.132], [1.39, 0.083], [1.43, 0.043], [1.45, 0]];
function balloon(kR, kH) {
  const curve = new THREE.SplineCurve(PROFILE.map(([y, r]) => new THREE.Vector2(r * kR, y * kH))), pts = curve.getPoints(30).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y));
  const g = new THREE.LatheGeometry(pts, GORES * 6), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getX(i), p.getZ(i)), dip = Math.pow(1 - Math.abs(Math.sin(a * GORES / 2)), 6);   // 1 on a weld, 0 between two
    const k = 1 - 0.035 * dip; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
const radiusAt = (y) => { for (let i = 1; i < PROFILE.length; i++) if (y <= PROFILE[i][0]) { const [y0, r0] = PROFILE[i - 1], [y1, r1] = PROFILE[i]; return y1 > y0 ? r0 + (r1 - r0) * (y - y0) / (y1 - y0) : r1; } return 0; };

function buildShared() {
  const kR = PLAYER.radius / 0.38, kH = PLAYER.height / 1.45;   // the profile above is drawn for the current capsule
  const onBody = (yaw, y, lift) => { const r = radiusAt(y) * lift; return [Math.sin(yaw) * r * kR, y * kH, Math.cos(yaw) * r * kR]; };
  // ---- balloon parts (white vertices × the material's ink colour)
  const body = [paint(balloon(kR, kH), '#ffffff')];
  // fins: a puffed triangle on each side of the head
  const fin = new THREE.Shape();
  fin.moveTo(0.06, 1.35); fin.quadraticCurveTo(0.3, 1.3, 0.475, 1.075); fin.quadraticCurveTo(0.5, 1.03, 0.45, 1.01); fin.quadraticCurveTo(0.33, 0.985, 0.22, 0.86); fin.lineTo(0.06, 1.35);
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.022, bevelSegments: 4, curveSegments: 10 });
  finGeo.translate(0, 0, -0.03);
  for (const s of [1, -1]) { const f = finGeo.clone(); if (s < 0) f.rotateY(Math.PI); f.scale(kR, kH, 1); body.push(paint(f, '#f4f4f4')); }
  // feet: ten flat pointed lobes, splayed on the floor
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.5) / 10) * TAU, lobe = new THREE.SphereGeometry(1, 12, 8), q = lobe.attributes.position;
    for (let j = 0; j < q.count; j++) { const z = q.getZ(j); if (z > 0) q.setX(j, q.getX(j) * (1 - 0.55 * z)); }   // narrower toward the tip
    lobe.computeVertexNormals();
    body.push(paint(at(lobe, Math.sin(a) * 0.32 * kR, 0.045, Math.cos(a) * 0.32 * kR, 0.1, a, 0, 0.085, 0.045, 0.15), '#e6e6e6'));
  }
  const bodyGeo = mergeGeometries(body.map(clean), false);
  // ---- fixed-colour parts: chest ribs, eyes, valve, weight
  const detail = [];
  for (const y of [0.42, 0.52, 0.62, 0.72]) {
    const r = radiusAt(y) * 1.004, half = 0.52 - (y - 0.42) * 0.35;
    detail.push(paint(at(new THREE.TorusGeometry(r * kR, 0.013, 6, 18, half * 2), 0, y * kH, 0, Math.PI / 2, 0, Math.PI / 2 - half), '#fbf6ea'));
  }
  for (const s of [-1, 1]) {   // the oval eyes of the menu emblem
    const e = onBody(s * 0.42, 0.97, 0.995);
    detail.push(paint(at(new THREE.SphereGeometry(0.062, 16, 12), e[0], e[1], e[2], -0.24, s * 0.42, 0, 0.82, 1.2, 0.26), '#1b202b'));
    const h = onBody(s * 0.42 + 0.045, 1.0, 1.04);
    detail.push(paint(at(new THREE.SphereGeometry(0.017, 10, 8), h[0], h[1], h[2]), '#ffffff'));
  }
  detail.push(paint(at(new THREE.CylinderGeometry(0.032, 0.042, 0.05, 14), 0, 0.24 * kH, -radiusAt(0.24) * kR * 0.99, Math.PI / 2), '#1b202b'));
  detail.push(paint(at(new THREE.CylinderGeometry(0.3, 0.33, 0.06, 28), 0, 0.03, 0), '#1b202b'));
  const detailGeo = mergeGeometries(detail.map(clean), false);
  return { bodyGeo, detailGeo, detailMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0 }) };
}

export class TargetDummyCharacter {
  constructor({ color }) {
    if (!SHARED) SHARED = buildShared();
    this.root = new THREE.Group(); this.root.name = 'range:dummy';
    this.bodyMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.18, emissive: 0x000000 });
    this.body = new THREE.Mesh(SHARED.bodyGeo, this.bodyMat);
    this.detail = new THREE.Mesh(SHARED.detailGeo, SHARED.detailMat);
    this.body.castShadow = true; this.detail.castShadow = false;
    this.body.receiveShadow = this.detail.receiveShadow = true;
    this.pivot = new THREE.Group();
    this.pivot.add(this.body, this.detail);
    this.root.add(this.pivot);
    this.style = null;
    this.onEvent = null;
    // opt out of the gameplay patch's squidkid-only motion layers (they key per-character state; a dummy has no rig)
    this.s3HitSpawnMotionEnabled = false; this.s3SpecialMotionEnabled = false; this.s3WeaponMotionEnabled = false;
    this._tilt = new THREE.Vector2(); this._tiltV = new THREE.Vector2();
    this._grow = 1; this._growV = 0; this._hurt = 0;
    if (color) this.setColor(color);
  }
  // the ink of the target's own side (Bravo — the side the range player shoots at)
  setColor(c) { if (c) this.bodyMat.color.copy(c); }
  setWeapon() {}
  setVisible(v) { this.root.visible = !!v; }
  setHurt(k, color) {
    const kk = Math.max(0, Math.min(1, k || 0));
    if (Math.abs(kk - this._hurt) < 0.004 && kk > 0) return;
    this._hurt = kk;
    if (color) this.bodyMat.emissive.copy(color).multiplyScalar(0.55 * kk * kk);
    else this.bodyMat.emissive.setScalar(0);
  }
  trigger(name, data) {
    if (name === 'hit') {
      // a weighted bag rocks away from the hit (local frame: +z forward, +x the dummy's left)
      const amp = Math.min(1.2, +data || 0.5);
      const lx = data && Number.isFinite(data.x) ? data.x : 0, lz = data && Number.isFinite(data.z) ? data.z : 1;
      this._tiltV.x -= lz * 2.6 * amp; this._tiltV.y += lx * 2.6 * amp;
    } else if (name === 'spawn') { this._grow = 0.25; this._growV = 0; }
  }
  update(dt) {
    // tilt spring (critically under-damped: two or three rocks, then still)
    if (this._tilt.x !== 0 || this._tilt.y !== 0 || this._tiltV.x !== 0 || this._tiltV.y !== 0) {
      const w = 11, z = 0.32, w2 = w * w, c = 2 * z * w;
      const ax = -w2 * this._tilt.x - c * this._tiltV.x;
      this._tiltV.x += ax * dt; this._tilt.x = Math.max(-0.5, Math.min(0.5, this._tilt.x + this._tiltV.x * dt));
      const ay = -w2 * this._tilt.y - c * this._tiltV.y;
      this._tiltV.y += ay * dt; this._tilt.y = Math.max(-0.5, Math.min(0.5, this._tilt.y + this._tiltV.y * dt));
      if (Math.abs(this._tilt.x) < 1e-5 && Math.abs(this._tiltV.x) < 1e-5) { this._tilt.x = 0; this._tiltV.x = 0; }
      if (Math.abs(this._tilt.y) < 1e-5 && Math.abs(this._tiltV.y) < 1e-5) { this._tilt.y = 0; this._tiltV.y = 0; }
      this.pivot.rotation.set(this._tilt.x, 0, this._tilt.y);
    }
    // reinflate after a pop: springs up from a quarter size with a little overshoot
    if (this._grow !== 1 || this._growV !== 0) {
      const wg = 14, a = -wg * wg * (this._grow - 1) - 2 * 0.45 * wg * this._growV;
      this._growV += a * dt; this._grow += this._growV * dt;
      if (Math.abs(this._grow - 1) < 1e-3 && Math.abs(this._growV) < 1e-3) { this._grow = 1; this._growV = 0; }
      this.pivot.scale.set(1, Math.max(0.05, this._grow), 1);
    }
  }
  // the native Character finds its Actor the same way (patch motion layers ask for it)
  _owner() { return this.actor && this.actor.character === this ? this.actor : null; }
  getHeadPosition(out) { return out.copy(this.root.position).setY(this.root.position.y + PLAYER.height); }
  warmAll() { return G.renderer?.compileAsync ? G.renderer.compileAsync(this.root, G.camera, G.scene).catch(() => {}) : null; }
  dispose() { this.bodyMat.dispose(); this.root.removeFromParent(); }
}
