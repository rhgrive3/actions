import assert from 'node:assert/strict';
import {replaceOnce} from '../adapter.mjs';
import {adaptUnseenPose} from '../motion-fk-hotpath-adapter.mjs';

// The match Worker omits pose work that no screen shows. Undo exactly the
// edits that owner makes, last first, before the sealed historical owners. A
// source it does not touch is returned as is; the complete-source seals after
// it reject every other change, including a wrong undo.
export function restoreUnseenPoseOwner(source,rel) {
 const edits=[];
 const seen=adaptUnseenPose(rel,source,(code,before,after)=>{edits.push([before,after]);return code;});
 assert.ok(seen.endsWith(source));
 const added=seen.slice(0,seen.length-source.length); // a new import line, or nothing
 const body=added?replaceOnce(source,added,'','undo unseen pose import'):source; // later owners add lines above it
 return edits.reduceRight((code,[before,after])=>{
  // A later owner may insert text behind a line put in front of the anchor:
  // then that line alone is what this owner added.
  if(!code.includes(after)&&after.endsWith(before))return replaceOnce(code,after.slice(0,-before.length),'','undo unseen pose line');
  return replaceOnce(code,after,before,'undo unseen pose');
 },body);
}
