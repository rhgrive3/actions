import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const bytes=fs.readFileSync(new URL('./fixtures/queue-reviewed-render-owner-20261031.json',import.meta.url));
assert.equal(hash(bytes),'d8bff03e27cb45cdd734e43f3a6ebce45e187699d615d8363198184168d6279c','sealed later render queue owner');
const descriptor=JSON.parse(bytes);
assert.equal(descriptor.schema,1);

export const reviewedRenderOwnerPaths=Object.freeze(Object.keys(descriptor.owners));

// Separately reviewed #2029 (111d9c5) firefight-tier-budget evolution on
// src/game/motion/source-controller.js. Project only across this exact
// two-hunk boundary before the sealed 18-hunk render queue owner so neither
// the sealed render descriptor nor the frozen historical fixtures are rewritten.
const firefightBudgetSourceControllerOwner=Object.freeze({
  currentSha256:'0b60ca45d9e6c18a314a9c94dc6e12ab9486a2b1e12bfca922723e19899c1bae',
  priorSha256:'ea97a90856543325e0c529dcb55a4d3b250f4d3e98ac85b9fad698be42e52676',
  hunks:Object.freeze([
    Object.freeze({
      label:'selectNearInvisibleClipTail O(1) compaction (#2029)',
      current:`function selectNearInvisibleClipTail(list, maxTail) {
  const len = list.length;
  if (!(maxTail > 0) || len <= 2) return false;
  // Allocation-free O(n) selection and O(1) compaction. Sorting, spreading,
  // or splicing on every enemy's 60Hz motion tick would itself become a hotspot.
  let a = -1, b = -1, wa = -1, wb = -1, sum = 0;
  for (let i = 0; i < len; i++) {
    const w = list[i].weight;
    if (!(w >= 0) || !Number.isFinite(w)) return false;
    sum += w;
    if (w > wa) { b = a; wb = wa; a = i; wa = w; }
    else if (w > wb) { b = i; wb = w; }
  }
  if (b < 0 || !Number.isFinite(sum)) return false;
  const kept = wa + wb;
  if (!(kept > 0) || sum - kept > maxTail) return false;
  const first = a < b ? list[a] : list[b];
  const second = a < b ? list[b] : list[a];
  first.weight /= kept;
  second.weight /= kept;
  list[0] = first;
  list[1] = second;
  list.length = 2;
  return true;
}`,
      prior:`function selectNearInvisibleClipTail(list, maxTail) {
  if (!(maxTail > 0) || list.length <= 2) return false;
  // Allocation-free O(n) selection. Sorting and spreading a fresh array on
  // every enemy's 60Hz motion tick would itself become a new hotspot.
  let a = -1, b = -1, sum = 0;
  for (let i = 0; i < list.length; i++) {
    const w = list[i].weight;
    if (!(w >= 0) || !Number.isFinite(w)) return false;
    sum += w;
    if (a < 0 || w > list[a].weight) { b = a; a = i; }
    else if (b < 0 || w > list[b].weight) b = i;
  }
  if (b < 0 || !Number.isFinite(sum)) return false;
  const kept = list[a].weight + list[b].weight;
  const tail = Math.max(0, sum - kept);
  if (!(kept > 0) || tail > maxTail) return false;
  const first = list[a], second = list[b];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] !== first && list[i] !== second) list.splice(i, 1);
  }
  for (const item of list) item.weight /= kept;
  return true;
}`,
      count:1,
    }),
    Object.freeze({
      label:'bot locomotion clip tail fast-path guard (#2029)',
      current:`   if(list.length>2){
    const _px=c.lod?.px||0;
    const _budget=s.isBot===true&&!s.isLocal&&c.inWorld&&!this.pivoting&&
       this.grounded&&!this.action&&this.transitionTime>=HOST_MOTION.transitionSeconds&&_px>0
       ? (_px<110?0.018:0.006) : 0;
    if(_budget>0)selectNearInvisibleClipTail(list,_budget);
   }`,
      prior:`   const _px=c.lod?.px||0;
   const _budget=s.isBot===true&&!s.isLocal&&c.inWorld&&!this.pivoting&&
      this.grounded&&!this.action&&this.transitionTime>=HOST_MOTION.transitionSeconds&&_px>0
      ? (_px<110?0.018:0.006) : 0;
   selectNearInvisibleClipTail(list,_budget);`,
      count:1,
    }),
  ]),
});

export function restoreReviewedFirefightBudgetSourceController(source,mutate=value=>value) {
  assert.equal(hash(source),firefightBudgetSourceControllerOwner.currentSha256,'complete current firefight-budget source-controller owner');
  let prior=source;
  for(const [index,hunk] of firefightBudgetSourceControllerOwner.hunks.entries()) {
    prior=mutate(prior,hunk.current,index);
    assert.equal(prior.split(hunk.current).length-1,hunk.count,'exact firefight-budget owner count: '+hunk.label);
    prior=prior.split(hunk.current).join(hunk.prior);
  }
  assert.equal(hash(prior),firefightBudgetSourceControllerOwner.priorSha256,'complete pre-#2029 render owner: src/game/motion/source-controller.js');
  return prior;
}

export function adoptReviewedFirefightBudgetSourceController(source) {
  assert.equal(hash(source),firefightBudgetSourceControllerOwner.priorSha256,'complete pre-#2029 render owner: src/game/motion/source-controller.js');
  let current=source;
  for(const hunk of [...firefightBudgetSourceControllerOwner.hunks].reverse()) {
    assert.equal(current.split(hunk.prior).length-1,hunk.count,'exact pre-#2029 firefight-budget owner count: '+hunk.label);
    current=current.split(hunk.prior).join(hunk.current);
  }
  assert.equal(hash(current),firefightBudgetSourceControllerOwner.currentSha256,'complete replayed firefight-budget source-controller owner');
  return current;
}

export const reviewedFirefightBudgetHunkCount=firefightBudgetSourceControllerOwner.hunks.length;

// This is an additional text-only owner boundary. Never rewrite the older
// motion descriptor or frozen historical fixture to match the latest source.
export function reverseReviewedRenderQueueOwner(source,rel,mutate=value=>value) {
  const owner=descriptor.owners[rel];
  if(!owner)return source;
  assert.equal(hash(source),owner.currentSha256,'complete current render owner: '+rel);
  let prior=source;
  for(const [index,hunk] of owner.hunks.entries()) {
    prior=mutate(prior,hunk.current,index);
    assert.equal(prior.split(hunk.current).length-1,hunk.count,'exact render owner count: '+hunk.label);
    prior=prior.split(hunk.current).join(hunk.prior);
  }
  assert.equal(hash(prior),owner.priorSha256,'complete independent preceding render owner: '+rel);
  return prior;
}

export function replayReviewedRenderQueueOwner(source,rel) {
  const owner=descriptor.owners[rel];assert(owner,'unknown render owner');
  assert.equal(hash(source),owner.priorSha256,'complete preceding render owner: '+rel);
  let current=source;
  for(const hunk of [...owner.hunks].reverse()) {
    assert.equal(current.split(hunk.prior).length-1,hunk.count,'exact preceding render owner count: '+hunk.label);
    current=current.split(hunk.prior).join(hunk.current);
  }
  assert.equal(hash(current),owner.currentSha256,'complete independently replayed render owner: '+rel);
  return current;
}

export function reviewedRenderHunkCount(rel) { return descriptor.owners[rel]?.hunks.length??0; }
