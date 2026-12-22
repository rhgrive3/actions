// Practice Range runtime installation (called once from main.js, adapter.mjs: installPracticeRange(Game)).
// Everything here is scoped to a match created with opts.range (startMatch({ mapId: 'range' })): other matches pass
// straight through every wrapper untouched.
import { G, on } from '../../src/core/ctx.js';
import { Match } from '../../src/game/match.js';
import { Menus } from '../../src/ui/menus.js';
import { HUD } from '../../src/ui/hud.js';
import { RangeSession } from './runtime/session.mjs';
import { installRangeMenus } from './runtime/menu.mjs';
import { RangeSignage } from './runtime/signage.mjs';
import { RangeWallArt } from './runtime/wall-art.mjs';
import { registerRangeTheme } from './stage/light.mjs';
import { HALL } from './stage/zones.mjs';
import { RANGE_ID } from './range-map.mjs';

let installed = false;
export const isRangeMatch = (m) => !!(m && !m.attract && m.opts && m.opts.range);
// The range has no match clock. startMatch() still hands every match the Turf War length (settings.matchLength, 90 or
// 180 s), and Match.update() counts `time` down to 'finish' → judge → results; an unbounded clock keeps the range out
// of that state machine until the player leaves it (pause → exit). Turf War / Boss / online matches keep their own.
export const RANGE_MATCH_TIME = Infinity;

// The map view looks down from above the hall: the roof, trusses, lamps and ducts step aside while the camera is up there.
export function showRoofFromBelow(props, camera) {
  if (!props?.group || !camera) return;
  const below = camera.position.y < HALL.roof - 1.6;
  if (props._rangeRoofBelow === below) return;
  props._rangeRoofBelow = below;
  for (const mesh of props.group.children) if (mesh.name.endsWith('~roof')) mesh.visible = below;
}

export function installPracticeRange(Game) {
  if (installed) throw new Error('INKWAVE practice range already installed');
  installed = true;

  // ---- match lifecycle: the session lives exactly as long as its range match
  const setup = Match.prototype.setup, start = Match.prototype.start, update = Match.prototype.update, dispose = Match.prototype.dispose;
  Match.prototype.setup = function (...args) {
    const r = setup.apply(this, args);
    if (isRangeMatch(this)) {
      this.duration = this.time = RANGE_MATCH_TIME;
      this.range = new RangeSession(this, { headless: this.opts.rangeHeadless === true });   // headless: node tests only
    }
    return r;
  };
  // no intro flight, no countdown: the range is ready the moment it fades in
  Match.prototype.start = function (...args) {
    if (!isRangeMatch(this)) return start.apply(this, args);
    this.setState('playing');
  };
  Match.prototype.update = function (dt) {
    const r = update.call(this, dt);
    if (this.range && !this.paused) this.range.update(dt);
    return r;
  };
  Match.prototype.dispose = function (...args) {
    this.range?.dispose(); this.range = null;
    return dispose.apply(this, args);
  };

  // an untimed match has no clock to draw (the range HUD hides the turf-war timer; never format Infinity into it)
  const updTimer = HUD.prototype._updTimer;
  HUD.prototype._updTimer = function (time) {
    if (time === RANGE_MATCH_TIME) return;
    return updTimer.call(this, time);
  };

  // ---- world: the signage boards and the wall graphics exist while the range stage is the loaded world
  const buildWorld = Game.prototype._buildWorld;
  Game.prototype._buildWorld = async function (map, ...rest) {
    registerRangeTheme(G.env?.constructor?.THEMES);   // the range's own light, before the theme name is looked up
    const r = await buildWorld.call(this, map, ...rest);
    const want = this.layoutId === RANGE_ID;
    const display = [G.scene, this.settings || G.settings || {}, this.mobile || G.mobile || {}];
    if (want && !this.rangeSignage) { this.rangeSignage = new RangeSignage(...display); this.rangeWallArt = new RangeWallArt(...display); }
    else if (!want && this.rangeSignage) { this.rangeSignage.dispose(); this.rangeWallArt.dispose(); this.rangeSignage = this.rangeWallArt = null; }
    return r;
  };

  // ---- HUD: the training panel rides on the normal HUD frame
  const updateHud = Game.prototype._updateHud;
  Game.prototype._updateHud = function (dt) {
    const r = updateHud.call(this, dt);
    if (this.match?.range) { this.match.range.updateHud(dt); showRoofFromBelow(this.props, this.rig?.camera); }
    return r;
  };

  // ---- deep link: ?range boots straight into the range (testing, screenshots, bookmarks)
  const boot = Game.prototype.boot;
  Game.prototype.boot = async function (...args) {
    const r = await boot.apply(this, args);
    const p = new URLSearchParams(location.search);
    if (p.has('range') && !p.has('autostart')) this.api.startMatch({ mapId: RANGE_ID });
    return r;
  };
  // expose for menus / tests
  Game.prototype.startRange = function () { return this.api.startMatch({ mapId: RANGE_ID }); };

  // range read-outs listen first (registered before the HUD binds its own listeners at boot)
  on('damage', (e) => G.match?.range?.onDamage(e));
  on('splatted', (e) => G.match?.range?.onSplatted(e));
  installRangeMenus(Menus);
  on('match:state', ({ state, match }) => { if (state === 'playing' && isRangeMatch(match) && match === G.match) match.range?.presentStart(); });
}
