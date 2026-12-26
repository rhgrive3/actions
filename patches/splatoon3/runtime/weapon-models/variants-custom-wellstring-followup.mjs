// Recolour only the dark grip and the yellow/navy badge of the Custom finish.
import { THREE } from './kit.mjs';
import { MODELS as STRINGERS } from './stringers.mjs';
const base=STRINGERS['s3-stringer-explosion'],palette=[['#527e91','#25292c'],['#3c6851','#dfcb30'],['#b99f59','#212c58']].map(([a,b])=>[new THREE.Color(a),new THREE.Color(b)]);
export const FOLLOWUP_MODELS=Object.freeze({Stringer_Explosion_01:Object.freeze({...base,
 sourceRow:'Stringer_Explosion_01',baseId:'s3-stringer-explosion',name:'Custom Wellstring V',sourceUrl:'https://splatoonwiki.org/wiki/Custom_Wellstring_V',
 build(d){const model=base.build(d),g=model.body,old=g.attributes.color,next=old.clone();
  for(let i=0;i<old.count;i++)for(const[from,to]of palette)if(Math.abs(old.getX(i)-from.r)<1e-6&&Math.abs(old.getY(i)-from.g)<1e-6&&Math.abs(old.getZ(i)-from.b)<1e-6){next.setXYZ(i,to.r,to.g,to.b);break;}
  g.setAttribute('color',next);return model;}
})});
