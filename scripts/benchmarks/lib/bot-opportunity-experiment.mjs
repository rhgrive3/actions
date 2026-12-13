// Experiment-only, observation-side counters. Never feed these values to AI.
// One contiguous nominal-range episode, sampled once before actor updates.
// Ready is a conservative proxy, not proof that a legal damaging shot exists.
const ARMS = new Set(['base','position','precharge','fast-attack','buffer','target','protect','retreat','downtime']);
export function opportunityArm(raw = 'base') {
  if (!ARMS.has(raw)) throw new Error('Unknown opportunity experiment arm: ' + raw);
  return raw;
}
export function newOpportunityStats() {
  return { start: -1, firstVolley: -1, nearTicks: 0, readyTicks: 0,
    readyPressTicks: 0, episodes: 0, withVolley: 0, firstVolleyTicks: 0,
    noVolleyTicks: 0 };
}
export function closeOpportunity(s, tick) {
  if (s.start < 0) return;
  const duration = tick - s.start;
  if (duration >= 18) {
    s.episodes++;
    if (s.firstVolley >= 0) {
      s.withVolley++;
      s.firstVolleyTicks += s.firstVolley - s.start;
    } else s.noVolleyTicks += duration;
  }
  s.start = s.firstVolley = -1;
}
export function sampleOpportunity(s, tick, near, ready, pressed) {
  if (!near) { closeOpportunity(s, tick); return; }
  if (s.start < 0) s.start = tick;
  s.nearTicks++;
  if (ready) { s.readyTicks++; if (pressed) s.readyPressTicks++; }
}
export function noteOpportunityVolley(s, tick) {
  if (s.start >= 0 && s.firstVolley < 0) s.firstVolley = tick;
}
