import {plan,compare} from './profile-lab-contract.mjs';
const $=id=>document.getElementById(id), form=$('settings'), box=$('stage'), status=$('status'), go=$('go'), cancel=$('cancel'), save=$('download');
let epoch=0, result=null, stopSignal=null;
const names={start:'試合準備',intro:'開始演出',warm:'計測前の固定ステップ',measure:'計測中'};
async function inNewFrame(p,tag,token,pair) {
  const frame=document.createElement('iframe');
  frame.title='オフライン計測用の試合';frame.tabIndex=-1;frame.inert=true;
  const url=new URL('./index.html',location.href);url.searchParams.set('offlineProfileLab','1');url.searchParams.set('matchWorker',p.arms[tag].worker?'1':'0');url.searchParams.set('skipTitle','1');
  if(p.arms[tag].profiler)url.searchParams.set('profileRange','1');
  let timer;const abort=new Promise((_,reject)=>{stopSignal=()=>reject(Error('cancelled'));timer=setTimeout(()=>reject(Error('arm-timeout')),10*60*1000);});
  async function boot(){
    await new Promise((resolve,reject)=>{frame.onload=resolve;frame.onerror=()=>reject(Error('frame-load-error'));frame.src=url.href;box.replaceChildren(frame);});
    if(epoch!==token)throw Error('cancelled');
    const doc=frame.contentDocument,w=frame.contentWindow,base=new URL(doc.baseURI);
    if(base.origin!==location.origin)throw Error('unexpected-origin');
    const entry=doc.createElement('script');entry.type='module';entry.src=new URL('./src/dev/profile-lab-child.mjs',base);
    await new Promise((resolve,reject)=>{entry.onload=resolve;entry.onerror=()=>reject(Error('release-lab-module-unavailable'));doc.head.appendChild(entry);});
    if(epoch!==token||typeof w.__iwRunOfflineLab!=='function')throw Error('fixture-unavailable');
    return w.__iwRunOfflineLab(p,tag,phase=>{if(epoch===token)status.textContent=(pair+1)+'組目 '+tag+': '+(names[phase]||phase);});
  }
  try{return await Promise.race([abort,boot()]);}
  catch(e){return {status:'unavailable',reason:String(e?.message||e).slice(0,180)};}
  finally{clearTimeout(timer);stopSignal=null;frame.remove();}
}
form.onsubmit=async e=>{
  e.preventDefault();if(go.disabled)return;
  let p;try{const f=new FormData(form);p=plan({factor:f.get('factor'),stage:f.get('stage'),weapon:f.get('weapon'),seed:Number(f.get('seed')),pairs:Number(f.get('pairs'))});}
  catch(err){status.textContent=String(err.message);return;}
  const token=++epoch;result={schema:p.schema,plan:p,runs:[],pairs:[],complete:false};
  go.disabled=true;cancel.disabled=false;save.disabled=true;
  try{
    for(let n=0;n<p.pairs&&epoch===token;n++){
      const group={};
      for(const tag of p.armOrder[n]){
        status.textContent=(n+1)+'組目 '+tag+': 起動';
        const arm=await inNewFrame(p,tag,token,n);group[tag]=arm;result.runs.push({pair:n,arm:tag,data:arm});
        if(epoch!==token||arm.status!=='captured')break;
      }
      const comparison=compare(p,group.A,group.B);result.pairs.push(comparison);
      if(epoch!==token||comparison.status!=='matched')break;
    }
    result.complete=epoch===token&&result.pairs.length===p.pairs&&result.pairs.every(r=>r.status==='matched');
    status.textContent=result.complete?'完了：同一条件を確認。組ごとの差と生ログはJSONにあります。':'比較無効：'+result.pairs.flatMap(r=>r.reasons).join(', ');
  }catch(err){result.error=String(err?.message||err);status.textContent='中止：'+result.error;}
  finally{go.disabled=false;cancel.disabled=true;save.disabled=!result.runs.length;}
};
cancel.onclick=()=>{epoch++;stopSignal?.();box.replaceChildren();};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&go.disabled)cancel.click();});
save.onclick=()=>{if(!result)return;const u=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='inkwave-'+result.plan.factor+'-ab.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);};
