// All 19 Splatoon 3 specials: output contracts, justified-stall phases, and detector thresholds.

export const ALL_19_SPECIALS = Object.freeze([
  'trizooka', 'crabTank', 'inkjet', 'killerWail', 'tentaMissiles', 'booyahBomb', 'inkVac', 'zipcaster',
  'ultraStamp', 'krakenRoyale', 'reefslider', 'tripleSplashdown',
  'bubbler', 'storm', 'tripleInkstrike', 'tacticooler', 'waveBreaker', 'superChump', 'splattercolorScreen',
]);

// Specials that fire projectiles through Projectiles._push (or storm)
export const PROJECTILE_SPECIALS = new Set([
  'trizooka', 'crabTank', 'inkjet', 'booyahBomb', 'inkVac',
  'ultraStamp', 'storm', 'tripleInkstrike', 'superChump',
]);

// Specials whose normal state is stationary or short deploy (<0.55s)
export function isJustifiedStall(special, phase, elapsedSec, sa = null) {
  if (special === 'booyahBomb' && (phase === 'charge' || phase === 'ready' || phase === 'windup' || phase === 'throw')) return true;
  if (special === 'tripleSplashdown') return true; // vertical jump + slam
  if (special === 'reefslider' && (phase === 'windup' || phase === 'startup' || phase === 'brake' || phase === 'end' || phase === 'explode')) return true;
  if (special === 'krakenRoyale' && (phase === 'startup' || phase === 'finish')) return true;
  if (special === 'bubbler' || special === 'storm' || special === 'tacticooler' || special === 'waveBreaker' || special === 'splattercolorScreen' || special === 'superChump') {
    return elapsedSec < 0.6;
  }
  if (special === 'tripleInkstrike' && (elapsedSec < 0.4 || phase === 'throw' || phase === 'pending')) return true;
  if (special === 'zipcaster' && (phase === 'hookFlight' || phase === 'hookWait' || phase === 'zip' || (phase === 'ready' && sa?.wallCling))) return true;
  if (special === 'ultraStamp' && (phase === 'aimThrow' || phase === 'throw')) return true;
  if (special === 'inkjet' && phase === 'return') return true;
  return false;
}

export function isValidOutput(special, ep) {
  switch (special) {
    case 'trizooka':
    case 'crabTank':
    case 'inkjet':
      return ep.projectiles >= 1;
    case 'tentaMissiles':
      return ep.actions.includes('launch') || ep.projectiles >= 1;
    case 'killerWail':
      return ep.actions.includes('laser') || ep.events.some(e => e.special === 'killerWail');
    case 'booyahBomb':
      return ep.actions.includes('throw') || ep.projectiles >= 1;
    case 'inkVac':
      return ep.inhaleFrames > 0 && (ep.events.some(e => e.event === 'kit:inkvac:release' || e.event === 'special:inkvac-release') || ep.projectiles >= 1);
    case 'storm':
      return ep.events.some(e => e.event === 'special:storm') || ep.stormThrown > 0;
    case 'tripleInkstrike':
      return ep.actions.filter(a => a === 'marker').length >= 1 || ep.projectiles >= 1;
    case 'tacticooler':
      return ep.coolersCreated >= 1 || ep.actions.includes('throw');
    case 'waveBreaker':
      return ep.supportObjectsCreated >= 1 || ep.actions.includes('deploy');
    case 'splattercolorScreen':
      return ep.supportObjectsCreated >= 1 || ep.actions.includes('deploy');
    case 'superChump':
      return ep.actions.filter(a => a === 'balloon').length >= 1 || ep.projectiles >= 1;
    case 'bubbler':
      return ep.events.some(e => e.event === 'kit:bubbler:deploy') || ep.domesCreated >= 1;
    case 'krakenRoyale':
      return ep.actions.includes('dash') || ep.actions.includes('spin') || ep.maxSpeed > 4.0 || ep.travelDist > 1.5;
    case 'ultraStamp':
      return ep.actions.includes('stamp') || ep.actions.includes('throw') || ep.projectiles >= 1 || ep.stampFrames > 0;
    case 'reefslider':
      return ep.actions.includes('impact') || ep.actions.includes('dash') || ep.travelDist > 2.5;
    case 'tripleSplashdown':
      return ep.actions.includes('slam') || ep.actions.includes('impact') || ep.events.some(e => e.special === 'tripleSplashdown');
    case 'zipcaster':
      return ep.actions.includes('hookImpact') || ep.actions.includes('hook') || ep.mainShotsDuringSpecial >= 1 || ep.travelDist > 2.0;
    default:
      return false;
  }
}

export const THRESHOLDS = Object.freeze({
  obstructedShotRateLayerA: 0.0,
  earlyWallImpactRateLayerB: 0.12,
  maxConsecutiveWallShots: 2,
  maxSpecialWaterDeaths: 0,
  maxZeroOutputEpisodes: 0,
  maxHungEpisodes: 0,
  maxReturnFailures: 0,
  maxStallSec: 0.85,
  maxStallShare: 0.30,
  maxReversalsPerMin: 24,
  maxNanCount: 0,
  maxBlindTrackViolations: 0,
  maxRayPerTickMean: 22,
  maxRayPerTickPeak: 120,
  maxGroundHeightPeak: 160,
  maxBotUpdateP95Ms: 0.35,
});
