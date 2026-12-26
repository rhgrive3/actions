// Receiver-local evidence for an already committed goal hold. It never grants
// pose, movement, firing or scoring authority and is not part of the wire.
export const DUNK_HANDOFF = Symbol('ranked Rainmaker goal-hold promotion');
const holds = new WeakMap();
const GRACE_SECONDS = .25;
const ALIVE = 1, GROUNDED = 16;

function rememberRainmakerDunkPromotion(nm, match, leaving) {
  holds.delete(nm);
  const engine = match?.ranked, rule = engine?.rule, state = rule?.state;
  if (!nm.isHost || match?.mode !== 'rainmaker' || !match.follower || match.state !== 'playing' ||
      match.s3NoContest || engine?.winner !== null || !state?.goalHold ||
      !(engine.overtime || engine.time > GRACE_SECONDS)) return;
  const actor = match.actors.find(a => String(a.nid) === state.carrier);
  const life = actor?.net?.lastLife, latest = actor?.net?.buf?.at(-1);
  if (!actor?.remote || !actor.alive || actor.team !== state.carrierTeam ||
      actor.owner === leaving || !nm.s?._members?.has(actor.owner) ||
      !Number.isSafeInteger(life) || latest?.life !== life || !(latest.f & ALIVE) || !(latest.f & GROUNDED) ||
      !rule._touchesGoal(actor.team, [latest.x, latest.y, latest.z])) return;
  holds.set(nm, { match, rule, hold: state.goalHold, actor, life, owner: actor.owner,
    session: nm.s, matchId: nm.cfg.id, until: engine.elapsed + GRACE_SECONDS });
}

// A deadline value pauses only this hold until its normal owner confirms the
// existing life. Null signals actual loss, or retirement of the scoped lease.
// The rule uses the last trusted ground, never the displayed proxy coordinates.
// Install outside the regular ranked lifecycle so it still owns all actual
// leave, pose retirement, delegation and result operations.
export function installRainmakerDunkPromotion(NetMatch) {
  const proto = NetMatch.prototype, leave = proto.onLeave, dispose = proto.dispose;
  proto.onLeave = function (id, changed) {
    if (changed) rememberRainmakerDunkPromotion(this, this.match, id);
    else if (holds.get(this)?.owner === id) holds.delete(this);
    return leave.call(this, id, changed);
  };
  proto.dispose = function (...args) {
    holds.delete(this);
    return dispose.apply(this, args);
  };
}

export function rainmakerDunkPromotion(nm, match, actor, admitted, pose) {
  const h = holds.get(nm);
  if (!h || h.actor !== actor) return;
  if (nm.s !== h.session || nm.cfg.id !== h.matchId || !nm.isHost || match !== h.match ||
      match.ranked?.rule !== h.rule || h.rule.state.goalHold !== h.hold) {
    holds.delete(nm); return;
  }
  if (!actor.remote || !actor.alive || actor.owner !== h.owner || actor.net?.lastLife !== h.life ||
      !nm.s._members.has(h.owner)) {
    holds.delete(nm); return null;
  }
  if (admitted) {
    holds.delete(nm);
    return pose.last.flags & ALIVE ? undefined : null;
  }
  return h.until;
}
