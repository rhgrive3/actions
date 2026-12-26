// Only the Wail visual recipes are replayed. Do not emit all:special on
// the page: its other subscribers include gameplay and network routes.
const actions=['activate','target','telegraph','laser'];
const xyz=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
export function captureWorkerWailVisual(match,e){
  if(e?.id!=='killerWail')return;
  const action=actions.indexOf(e.action), actor=match.actors.indexOf(e.actor),i=e.index;
  if(action<0||actor<0||!Number.isSafeInteger(e.activation)||!xyz(e.pos))return;
  if(action&&(!Number.isInteger(i)||i<0||i>=6||!xyz(e.target)))return;
  return [actor,action,e.activation,i??0,e.pos,e.target??null];
}
export function presentWorkerWailVisual(G,match,row){
  if(G.match!==match||!row||!Number.isSafeInteger(row[2])||!xyz(row[4]))return;
  const actor=match.actors[row[0]],action=actions[row[1]];
  if(!actor||actor.remote||!action||row[1]&&(!Number.isInteger(row[3])||row[3]<0||row[3]>=6||!xyz(row[5])))return;
  const e={id:'killerWail',actor,action,activation:row[2],index:row[3],pos:row[4],target:row[5]};
  G.projectiles?.observeWorkerWailVisual?.(e);
  if(G.fx?.s3SpecialVfxEnabled!==false)G.fx?.s3SpecialVfx?.event?.(e);
}
