// A uniform center-sampled grid covering the entire rectangle, including
// non-divisible trailing edges. Report the actual area per cell.
export function parseMap3Spacing(value){
 const n=value===undefined ? .1 : Number(value);
 if(!Number.isFinite(n)||n<=0)throw new RangeError('spacing must be finite and positive');
 return n;
}
export function map3SampleGrid({minX,maxX,minZ,maxZ},spacing){
 spacing=parseMap3Spacing(spacing);
 const w=maxX-minX,h=maxZ-minZ;
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)throw new RangeError('invalid map bounds');
 const countX=Math.ceil(w/spacing),countZ=Math.ceil(h/spacing);
 if(!Number.isSafeInteger(countX)||!Number.isSafeInteger(countZ)||countX*countZ>10000000)throw new RangeError('sampling grid exceeds 10 million cells');
 const dx=w/countX,dz=h/countZ;
 return {countX,countZ,dx,dz,cellArea:dx*dz};
}
