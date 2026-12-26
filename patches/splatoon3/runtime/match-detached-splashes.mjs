// The sole page pool for Worker-owned Torpedo/Fizzy droplets. It never holds
// an authority drop, sub contact, painting callback or source actor.
import { detachedSplashMesh, DETACHED_SPLASH_STRIDE as STEP } from './torpedo-splashes.mjs';

const views=new WeakMap();
export function prepareWorkerDetachedSplashes(T,G,match,subscribe){
  if(!T || !G.scene?.add || G.match!==match || match.state!=='init' ||
    !match.actors.some(a=>a.weapon?.sub==='fizzy'||a.weapon?.sub==='torpedo'))return;
  const old=views.get(match);
  if(old)return old.scene===G.scene?old.mesh:undefined;
  const mesh=detachedSplashMesh(T),color=new T.Color(0xffffff);
  mesh.setColorAt(0,color); // Instanced-colour shader key exists before compile.
  mesh.instanceColor.setUsage(T.DynamicDrawUsage);
  mesh.visible=false;
  const stop=subscribe?.('match:dispose',e=>{if(e.match===match)retireWorkerDetachedSplashes(match);});
  views.set(match,{G,scene:G.scene,mesh,color,matrix:new T.Matrix4(),mr:{start:0,count:0},cr:{start:0,count:0},stop});
  G.scene.add(mesh);
  return mesh;
}
export function retireWorkerDetachedSplashes(match){
  const v=views.get(match);if(!v)return;
  views.delete(match);v.stop?.();
  v.mesh.removeFromParent();v.mesh.dispose();v.mesh.geometry.dispose();v.mesh.material.dispose();
}
const lerp=(a,b,k)=>a+(b-a)*k;
export function drawWorkerDetachedSplashes(match,from,to,latest,k,shown){
  const v=views.get(match);if(!v)return;
  if(v.G.match!==match||v.G.scene!==v.scene){retireWorkerDetachedSplashes(match);return;}
  const {mesh,matrix,color,mr,cr}=v,a=from.detached,b=to.detached,
    ka=from.detachedKeys,kb=to.detachedKeys,kn=latest.detachedKeys;
  let count=0,colorsChanged=false;
  // Writer gives each newly seen object its serial in append-only spawn order.
  // Retirement is removal-only, so three ordered scans avoid maps/objects in
  // the draw loop. The newest membership is authoritative even in a stall.
  if(b?.length && kn?.length){
    const rgb=mesh.instanceColor.array,behind=to.tick-shown;
    for(let j=0,p=0,q=0;j<b.length&&count<mesh.instanceMatrix.count;j+=STEP){
      const id=kb[j];
      while(q<kn.length&&kn[q]<id)q+=STEP;
      if(kn[q]!==id||behind>b[j+1])continue;
      while(ka&&p<ka.length&&ka[p]<id)p+=STEP;
      const old=from!==to&&ka?.[p]===id,frac=old?k:b[j+1]>0?1-behind/b[j+1]:1;
      const x=old?a[p+5]:b[j+2],y=old?a[p+6]:b[j+3],z=old?a[p+7]:b[j+4];
      matrix.makeTranslation(lerp(x,b[j+5],frac),lerp(y,b[j+6],frac),lerp(z,b[j+7],frac));
      mesh.setMatrixAt(count,matrix);
      const i=count*3;
      if(rgb[i]!==b[j+8]||rgb[i+1]!==b[j+9]||rgb[i+2]!==b[j+10]){
        mesh.setColorAt(count,color.setRGB(b[j+8],b[j+9],b[j+10]));colorsChanged=true;
      }
      count++;
    }
  }
  colorsChanged||=count>mesh.count;
  mesh.count=count;mesh.visible=count>0;
  if(count){
    const m=mesh.instanceMatrix;mr.count=count*m.itemSize;
    m.updateRanges.length=0;m.updateRanges.push(mr);m.needsUpdate=true;
    if(colorsChanged){
      const c=mesh.instanceColor;cr.count=count*c.itemSize;
      c.updateRanges.length=0;c.updateRanges.push(cr);c.needsUpdate=true;
    }
  }
}
