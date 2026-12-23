import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../../../inkwave-public/vendor/three/build/three.module.js';
import { adaptBuildSource } from '../../../scripts/inkwave-source-composition.mjs';
import { MATCH_UI_CSS, MATCH_HUD_CSS, adaptMatchUi } from '../match-ui-adapter.mjs';
import { SQUID_BADGE, SQUID_PICTURE, adaptSquidArt, adaptSwimmerMenus } from '../squid-art.mjs';
import { S3_BADGE_SVG } from '../s3-hud-look-adapter.mjs';
import { SHOWCASE_STANCES, SHOWCASE_STANCE_BLEND } from '../showcase-stance-adapter.mjs';
import { squidMarkerShape, markerLay } from '../../splatoon3/runtime/squid-spawn-presentation.mjs';

const read = p => readFileSync(new URL('../../../' + p, import.meta.url), 'utf8');
const built = rel => adaptBuildSource(rel, read('inkwave-public/' + rel));

test('match screens: the CSS is balanced, reaches the build and stays inside its own screens', () => {
  for (const css of [MATCH_UI_CSS, MATCH_HUD_CSS]) {
    assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
    assert.doesNotMatch(css, /undefined|\$\{|NaN/);
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of plain.matchAll(/(?:^|\})\s*([^@{}]+)\{/g)) {
      if (/^\s*(from|to|\d+%)/.test(m[1])) continue;
      for (const sel of m[1].split(/,(?![^(]*\))/)) assert.match(sel, /#ui-root/, sel.trim());
    }
  }
  assert.ok(built('styles/ui.css').includes("match screens: pause"));
  assert.ok(built('styles/hud.css').includes('the real stage from above, two referees, a tank of ink'));
});

test('match screens: a source that lost an anchor fails the build instead of shipping half a screen', () => {
  const once = (code, a, b) => { if (code.split(a).length !== 2) throw new Error('conflict'); return code.replace(a, () => b); };
  for (const rel of ['src/ui/hud.js', 'src/ui/menus.js', 'src/game/showcase.js']) assert.throws(() => adaptMatchUi(rel, 'nothing here', once), /conflict/);
  assert.equal(adaptMatchUi('src/main.js', 'same', once), 'same');
});

test('results: the stage line is written in the player language and the board knows the winner ink', () => {
  const menus = built('src/ui/menus.js');
  assert.doesNotMatch(menus, /ranked \? ruleName : 'Turf War'\}`/);
  assert.match(menus, /setProperty\('--win', colors\[winTeam\]\)/);
});

test('squid art: one drawing is used by the icon, the picture and the HUD badge file', () => {
  const icons = built('src/ui/ui-icons.js');
  assert.ok(icons.includes(SQUID_PICTURE.slice(0, 200)) || icons.includes(JSON.stringify(SQUID_PICTURE).slice(1, 120)));
  assert.ok(S3_BADGE_SVG.includes(SQUID_BADGE) || SQUID_BADGE.includes('path'));
  assert.equal(read('patches/local-quality/hud/s3-squid-badge.svg').trim(), S3_BADGE_SVG.trim());
  assert.throws(() => adaptSquidArt('export const NOTHING = 1;'));
});

test('swim forms: an Octoling look is drawn as an octopus wherever the player is pictured', () => {
  const icons = built('src/ui/ui-icons.js'), menus = built('src/ui/menus.js');
  assert.match(icons, /export const OCTOPUS = svg\(/);
  assert.match(icons, /swimmerArt = \(style\) => \(style\?\.species === 'octoling' \? OCTOPUS : SQUID\)/);
  assert.ok((menus.match(/this\._swimmerArt\?\.\(\) \|\| SQUID/g) || []).length >= 3);
  assert.match(menus, /sec\.key === 'species' \? \{ species: sec\.values\[i\] \} : style/);
  assert.throws(() => adaptSwimmerMenus('nothing here'), /anchor changed/);
});

test('menu stages keep the authored stance; matches keep the weapon wait', () => {
  const code = built('src/game/motion/source-controller.js');
  assert.match(code, /if\(this\.menuStance\?\.\(c,s\)\)\{this\.active=false/);
  assert.match(code, /c\.inWorld\|\|/, 'a player in a match never takes the menu stance');
  assert.deepEqual([...SHOWCASE_STANCES], ['menu_idle', 'lobby_pose', 'locker_idle']);
  assert.ok(SHOWCASE_STANCE_BLEND > .1 && SHOWCASE_STANCE_BLEND < .5);
});

test('landing marker: a symmetric squid whose mantle tip is the front', () => {
  const pts = squidMarkerShape(THREE.Shape, 1).getPoints(10);
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  assert.ok(Math.abs(Math.max(...xs) + Math.min(...xs)) < .05, 'left and right are the same');
  const tip = pts.reduce((a, b) => (b.y > a.y ? b : a));
  assert.ok(Math.abs(tip.x) < .01 && Math.abs(tip.y - 30) < .01, 'the tip is on the centre line');
  const width = y => { const near = pts.filter(p => Math.abs(p.y - y) < 2.2).map(p => Math.abs(p.x)); return Math.max(...near); };
  assert.ok(width(3) > width(-8) + 6, 'fins are wider than the waist');
  assert.ok(width(-21) > width(-8) + 4, 'the arms spread again');
});

test('landing marker: lies on a ramp, clears a crease and ignores walls and missing floors', () => {
  const lay = (h, yaw = 0) => markerLay({ groundHeight: h }, { x: 0, y: 0, z: 0 }, yaw, 1);
  assert.deepEqual(markerLay(undefined, { x: 0, y: 0, z: 0 }, 0), { pitch: -0, roll: 0, lift: 0 });
  const on = (h, yaw) => {                       // every corner of the picture must be on or above the floor
    const l = lay(h, yaw), g = new THREE.Object3D();
    g.position.y = l.lift; g.rotation.set(l.pitch, yaw, l.roll, 'YXZ'); g.updateMatrixWorld();
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
      const p = new THREE.Vector3(x, 0, z).applyMatrix4(g.matrixWorld);
      assert.ok(p.y > h(p.x, p.z) - .02, `${yaw} ${x},${z}: ${p.y} < ${h(p.x, p.z)}`);
    }
    return l;
  };
  for (const yaw of [0, .7, 2, -2.6]) {
    on((x, z) => z * .15 + x * .1, yaw);
    on((x, z) => Math.max(0, -z * .15), yaw);    // the ramp behind the landing point on the default stage
  }
  assert.ok(on((x, z) => z * .15, 0).lift < 1e-9, 'an even ramp needs no lift');
  assert.equal(lay((x, z) => (z > .5 ? 4 : 0)).pitch, -0, 'a wall ahead is not a slope');
  assert.equal(lay(() => -Infinity).lift, 0);
});
