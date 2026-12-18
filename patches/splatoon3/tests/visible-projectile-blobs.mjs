// Test-only views of the actual submitted production instanced draw batches.
export function visibleBlobBuckets(projectiles) {
  return [['high',projectiles.blobs],['low',projectiles.blobsLow]].filter(([,mesh])=>mesh?.visible&&mesh.count>0);
}
export function visibleBlobCount(projectiles) {
  return visibleBlobBuckets(projectiles).reduce((total,[,mesh])=>total+mesh.count,0);
}
export function blobAtPosition(projectiles,pos,epsilon) {
  for(const [,mesh]of visibleBlobBuckets(projectiles)){
    const a=mesh.instanceMatrix.array;
    for(let index=0;index<mesh.count;index++){
      const i=index*16;
      if(Math.hypot(a[i+12]-pos.x,a[i+13]-pos.y,a[i+14]-pos.z)<epsilon)return {mesh,index};
    }
  }
  return null;
}
