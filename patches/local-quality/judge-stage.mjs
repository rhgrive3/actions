// Turf War judgement (2026-12-22). Runs in the page; connected by judge-stage-adapter.mjs.
//
// What two official Splatoon 3 pictures of this moment show (nintendo.com/jp: /switch/av5ja/battle-nawabari
// "結果発表", /ichikara/av5ja/03.html): the whole stage straight from above fills the screen with the player's
// side on the left, one large and one small cat stand at the sides, a tank along the bottom holds both inks
// with the percentages and points on it, and the call arrives with stickers and ink from the top edge.
// That arrangement is followed; every picture here is this project's own (cats: rendered by us, stickers: below).
import * as THREE from 'three';
import { G } from '../../src/core/ctx.js';
import { isJa } from '../../src/i18n.js';
import { h, splatSVG } from '../../src/ui/ui-util.js';
import { turfPoints } from '../splatoon3/runtime/special-paint-rate.mjs';
import { SQUID } from '../../src/ui/ui-icons.js';
import { judgePose, judgeShares, turfFootprint, turfJudging } from './judge-stage-layout.mjs';

const L = (en, ja) => (isJa ? ja : en);
const POSES = ['wait', 'win', 'lose'];
const catURL = (who, pose) => new URL(`./assets/judge/${who}-${pose}.webp`, import.meta.url).href;
let kept = null;
// Called at TIME UP: the pictures are decoded while the finish tape is on screen.
export function prepareJudge() {
  if (kept) return;
  kept = [];
  for (const who of ['big', 'small']) for (const pose of POSES) {
    const im = new Image();
    im.src = catURL(who, pose);
    im.decode?.().catch(() => {});
    kept.push(im);
  }
}

// ---------------------------------------------------------------- stickers (own drawings, 100 × 100 boxes)
const st = (cls, body, vb = '0 0 100 100') => `<svg class="iw-js__s ${cls}" viewBox="${vb}" aria-hidden="true">${body}</svg>`;
const bars = (x, y, w, hgt) => { let o = '', at = x; const ws = [2, 1, 3, 1, 2, 4, 1, 2, 1, 3, 2, 1, 4, 1, 2, 3, 1, 2]; for (let i = 0; at < x + w; i++) { const b = ws[i % ws.length]; o += `<rect x="${at}" y="${y}" width="${b}" height="${hgt}"/>`; at += b + 1.6; } return o; };
export const STICKERS = [
  st('s1', `<rect width="150" height="96" fill="#ffd91a"/><g fill="#15111d">${bars(10, 12, 88, 46)}<rect x="10" y="64" width="62" height="6"/><rect x="10" y="75" width="40" height="6"/><path d="M112 14h26v26h-26z M118 20v14h14v-14z M112 50h26v8h-26z M112 64h16v18h-16z"/></g>`, '0 0 150 96'),
  st('s2', '<circle cx="50" cy="50" r="50" fill="#fff"/><circle cx="50" cy="50" r="45" fill="#15111d"/><path d="M50 12 59 38 87 38 64 54 73 82 50 65 27 82 36 54 13 38 41 38Z" fill="#ff4fa3"/><path d="M50 27 55.6 43.4 73 43.6 59 53.6 64.4 70 50 60Z" fill="#ffd91a"/>'),
  st('s3', `<g transform="translate(18 18)" color="#35e06a"><path d="M32 2C52 20 62 28 60 34L48 36 47 46 54 62H10L17 46 16 36 4 34C2 28 12 20 32 2Z" fill="#fff" stroke="#fff" stroke-width="13" stroke-linejoin="round"/>${SQUID.replace('<svg', '<svg width="64" height="64"')}</g>`),
  st('s4', '<rect width="92" height="100" fill="#fff"/><rect x="5" y="5" width="82" height="90" fill="none" stroke="#e5282e" stroke-width="5"/><path d="M46 16C60 36 70 46 70 58a24 24 0 0 1-48 0C22 46 32 36 46 16Z" fill="#e5282e"/><path d="M34 58a12 12 0 0 0 12 12" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/><rect x="18" y="86" width="56" height="3" fill="#e5282e"/>', '0 0 92 100'),
  st('s5', '<path d="M60 4 18 56h26L30 98 84 40H54L74 4Z" fill="#2a6bff" stroke="#fff" stroke-width="12" stroke-linejoin="round" paint-order="stroke"/><path d="M60 4 40 29 62 12Z" fill="#fff" opacity=".5"/>', '-6 -6 112 112'),
  st('s6', '<rect width="140" height="64" rx="4" fill="#ff5fae"/><path d="M22 32c14-20 42-20 62 0 6-6 12-12 22-14-6 10-6 18 0 28-10-2-16-8-22-14-20 20-48 20-62 0Z" fill="#15111d"/><circle cx="38" cy="28" r="4" fill="#fff"/><path d="M54 20v24M64 20v24M74 24v16" stroke="#ff5fae" stroke-width="4"/>', '0 0 140 64'),
  st('s7', '<path d="M50 0 62 16 82 10 82 31 100 42 86 56 92 76 71 78 62 97 47 83 27 91 24 71 4 62 16 46 8 27 29 25 35 5 48 14Z" fill="#15111d"/><path d="M27 62c-3-16 4-28 14-30 3 8 3 14 2 20M43 32c4-6 12-6 16 0M61 31c10 3 16 14 13 30-1 10-12 17-24 17S28 72 27 62Z" fill="#ffd91a"/><circle cx="41" cy="54" r="4"/><circle cx="60" cy="54" r="4"/><path d="M44 65q6 6 13 0" stroke="#15111d" stroke-width="4" fill="none" stroke-linecap="round"/>'),
  st('s8', '<g transform="skewX(-14)"><rect x="14" width="150" height="34" fill="#fff"/><g fill="#15111d"><path d="M14 0h17v17H14zM48 0h17v17H48zM82 0h17v17H82zM116 0h17v17h-17zM31 17h17v17H31zM65 17h17v17H65zM99 17h17v17H99zM133 17h17v17h-17z"/></g></g>', '0 0 164 34'),
  st('s9', '<circle cx="50" cy="50" r="50" fill="#fff"/><circle cx="50" cy="50" r="45" fill="#10c9b4"/><g fill="#15111d"><ellipse cx="50" cy="62" rx="20" ry="16"/><ellipse cx="25" cy="44" rx="8" ry="10.5" transform="rotate(-24 25 44)"/><ellipse cx="41" cy="31" rx="8" ry="11"/><ellipse cx="60" cy="31" rx="8" ry="11"/><ellipse cx="76" cy="44" rx="8" ry="10.5" transform="rotate(24 76 44)"/></g>'),
  st('s10', `<rect width="120" height="76" fill="#c9c6cf"/><g fill="#15111d" opacity=".8">${bars(8, 8, 50, 60)}<path d="M70 10h42v5H70zM70 21h30v5H70zM70 32h42v5H70zM70 52h18v16H70zM94 52h18v16H94z"/></g>`, '0 0 120 76'),
];
const DRIPS = '<svg class="iw-js__ink" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0H1000V92C988 92 986 128 975 128S964 84 950 84 936 176 922 176 908 78 890 78 872 112 858 112 846 66 826 66C790 66 780 46 750 46S716 92 704 92 692 40 664 40 640 62 626 62 606 34 570 34 540 74 526 74 512 32 480 32 446 54 430 54 412 38 384 38 360 96 346 96 330 48 306 48 286 66 270 66 256 52 236 58 222 134 208 134 196 74 178 74 164 104 150 104 138 86 122 86 108 162 92 162 78 100 62 100 50 122 38 122 24 96 0 96Z"/></svg>';
const wave = (cls, amp, y) => { let d = `M0 ${y}`; for (let x = 0; x < 800; x += 200) d += `C${x + 50} ${y - amp} ${x + 50} ${y - amp} ${x + 100} ${y}S${x + 150} ${y + amp} ${x + 200} ${y}`; return `<svg class="iw-jg__w ${cls}" viewBox="0 0 800 100" preserveAspectRatio="none" aria-hidden="true"><path d="${d}V100H0Z"/></svg>`; };

// ---------------------------------------------------------------- the scene around the referees
export function judgeStage({ el, winner, percents, localTeam, refs, sides }) {
  const live = turfJudging(G.match) && !!G.level?.bounds;
  el.classList.add('is-stage');
  el.classList.toggle('is-live', live);
  el.classList.toggle('is-flip', localTeam === 1);          // the player's side is always the left one
  const area = G.paint?.turfArea;
  for (const team of [0, 1]) {
    const own = team === localTeam, side = sides[team], name = side?.querySelector?.('.iw-jd__name');
    if (name) name.textContent = own ? L('YOUR TEAM', '自分のチーム') : L('OTHER TEAM', '相手のチーム');
    if (side && area > 0) side.appendChild(h('span', { class: 'iw-jd__pts' }, `${turfPoints(area * (percents[team] / 100))}p`));
  }
  for (const r of refs) {
    const who = r.team === localTeam ? 'big' : 'small', figure = r.node.querySelector?.('.iw-jd__figure');
    if (!figure) continue;
    r.node.classList.add('has-cat');
    for (const pose of POSES) figure.appendChild(h('img', { class: `iw-jc is-${pose}`, src: catURL(who, pose), alt: '', draggable: 'false' }));
  }
  const won = winner === localTeam, tie = winner !== 0 && winner !== 1;
  const word = tie ? L('DRAW', '引き分け') : won ? 'WIN!' : 'LOSE…';
  const tank = h('div', { class: 'iw-jg__tank' },
    h('div', { class: 'iw-jg__ink b', html: wave('back', 13, 24) + wave('front', 10, 40) }),
    h('div', { class: 'iw-jg__ink a', html: wave('back', 13, 24) + wave('front', 10, 40) }));
  const top = h('div', { class: 'iw-js', 'aria-hidden': 'true', html: (tie ? '' : DRIPS) + STICKERS.join('')
    + Array.from({ length: 16 }, (_, i) => `<i class="iw-js__c" style="--i:${i};--x:${(i * 61 + 7) % 97};--r:${(i * 83) % 360}deg"></i>`).join('') });
  const call = h('div', { class: 'iw-jcall' + (tie ? ' is-tie' : won ? ' is-won' : ' is-lost') },
    h('div', { class: 'iw-jcall__blot', html: splatSVG({ seed: 11, fill: '#0b0910', r: 66, arms: 12, drops: 7 }) }), h('b', null, word));
  el.insertBefore(h('div', { class: 'iw-jg', 'aria-hidden': 'true' }, tank), el.firstChild);
  el.appendChild(top); el.appendChild(call);
  const goal = judgeShares(percents, localTeam);
  return {
    goal,
    // left/right fill of the tank, 0…1 of its width
    gauge(a, b) { tank.style.setProperty('--a', (a * 100).toFixed(2) + '%'); tank.style.setProperty('--b', (b * 100).toFixed(2) + '%'); },
  };
}

// ---------------------------------------------------------------- the camera straight above the stage
const right = new THREE.Vector3(), up = new THREE.Vector3(), eye = new THREE.Vector3(), m4 = new THREE.Matrix4();
export function judgeView(dt) {
  const m = G.match, level = G.level;
  if (!turfJudging(m) || !level?.bounds) {
    if (this.judgeLens) {                                    // the results stand in front of the usual overview; go there at once
      this.judgeLens = null; this._ov = null; this.fovKick = -12;
      this.camera.position.set(0, 62, -18);
    }
    return false;
  }
  if (!this.judgeLens) this.judgeLens = { t: 0, fov: 16, near: 1, points: turfFootprint(level) };
  const lens = this.judgeLens, cam = this.camera;
  lens.t += dt;
  const pads = level.spawnPads || [], own = m.local?.team === 1 ? 1 : 0;
  const pose = judgePose(lens.points, pads[own]?.pos || pads[own], pads[1 - own]?.pos || pads[1 - own], cam.aspect, lens.fov);
  const settle = 1 + .05 * Math.exp(-lens.t * 2.6);         // the picture lands instead of appearing
  right.set(pose.right.x, 0, pose.right.z);
  up.set(right.z, 0, -right.x);                              // screen up, looking straight down
  cam.position.set(pose.x, pose.height * settle, pose.z);
  m4.makeBasis(right, up, eye.set(0, 1, 0));
  cam.quaternion.setFromRotationMatrix(m4);
  cam.up.set(0, 1, 0);
  lens.near = Math.max(1, pose.height * .2);
  lens.clear = pose.height * 1.15;
  if (this.blend) this.blend.active = false;                 // a cut, not a crane shot through the roofs
  this._ov = null; this.fovKick = 0; this.zoom = 0;
  return true;
}

export function installJudgeStage(hud, rigPrototype) {
  if (hud) { hud._judgeStage = judgeStage; hud._prepareJudge = prepareJudge; }
  if (rigPrototype) rigPrototype.judgeView = judgeView;
}
