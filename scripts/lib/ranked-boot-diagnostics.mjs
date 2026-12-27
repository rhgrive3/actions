// Test-harness observation only. No reload, request interception or game mutation.
import {verifyPublicResponse} from './inkwave-public-boot-evidence.mjs';
export function criticalBootRequest(rawUrl, resourceType, documentUrl) {
  const request = new URL(rawUrl), base = new URL(documentUrl);
  return request.origin === base.origin && request.pathname.startsWith(new URL('.', base).pathname)
    && (resourceType === 'document' || (resourceType === 'script' && /\.(?:m?js)$/.test(request.pathname)));
}
export function rankedBootState() {
  const shell = document.getElementById('inkwave-startup-shell');
  const retry = document.getElementById('inkwave-startup-retry');
  if (shell && !shell.hidden && retry && !retry.hidden) return {failed: document.getElementById('inkwave-startup-status')?.textContent || 'Explicit startup failure'};
  return globalThis.RG?.game?.menus && RG.s3?.installed && RG.mode !== 'boot' ? {ready:true} : false;
}
export function rankedHttpFailureDetails(response, documentUrl, artifacts = {}) {
  const request = response.request(), base = new URL(documentUrl), url = new URL(response.url());
  const relative = decodeURIComponent(url.pathname.slice(new URL('.', base).pathname.length));
  const responseHeaders = {};
  // Deliberately omit cookies/authorization and retain only distribution provenance.
  const allowed = new Set(['content-type','content-length','cache-control','etag','last-modified','age','date','server','via','x-cache','x-cache-hits','x-github-request-id','x-github-edge-region','retry-after','x-served-by','x-fastly-request-id']);
  try { for (const [name,value] of Object.entries(response.headers?.() || {})) if (allowed.has(name.toLowerCase())) responseHeaders[name.toLowerCase()] = value; } catch {}
  let requestTiming = null;
  try { requestTiming = request.timing?.() || null; } catch {}
  return { kind:'critical-http', status:response.status(), url:response.url(), responseHeaders, requestTiming,
    expectedArtifact: Object.hasOwn(artifacts, relative) ? { file:relative, sha256:artifacts[relative] } : null };
}
// A single Edge Varnish cache miss/503 is a candidate for a fresh-context
// retry, never evidence of a successful public deployment. Require a known,
// immutable and locally hashed build asset; all other failures stay fatal.
export function recoverableRankedEdge503(receipt, identity, artifacts) {
  if(receipt?.status!=='failed'||receipt.failures?.length!==1||!identity||!artifacts)return false;
  const fail=receipt.failures[0];
  if(fail.kind!=='critical-http'||fail.status!==503||
     fail.responseHeaders?.server?.toLowerCase()!=='varnish'||
     fail.responseHeaders?.['x-cache']?.toUpperCase()!=='MISS'||
     !fail.expectedArtifact||!Number.isSafeInteger(receipt.context))return false;
  try {
    const url=new URL(fail.url),base=new URL(identity.url),prefix=new URL('.',base).pathname;
    if(url.origin!==base.origin||!url.pathname.startsWith(prefix))return false;
    const file=decodeURIComponent(url.pathname.slice(prefix.length));
    return file.startsWith(`_versions/${identity.revision}/`) &&
      file===fail.expectedArtifact.file &&
      typeof artifacts[file]==='string' && /^[0-9a-f]{64}$/i.test(artifacts[file]) &&
      fail.expectedArtifact.sha256===artifacts[file] &&
      receipt.revision===identity.revision && receipt.contentHash===identity.contentHash &&
      receipt.inputHash===identity.inputHash;
  }catch{return false;}
}

export async function observeRankedBoot(page, url, receipt, start, { artifacts, observePhase, publicRevision } = {}) {
  receipt.url=url; receipt.startedAt=new Date().toISOString(); receipt.status='starting'; receipt.failures=[];
  let rejectFailure, verifiedBoot, finished=false;
  const failure = new Promise((_, reject) => { rejectFailure=reject; });
  // Attach before navigation: a static module can fail before DOMContentLoaded.
  const fail = event => { event.observedAt=new Date().toISOString(); if(receipt.failures.length<16) receipt.failures.push(event); rejectFailure(new Error(`Ranked boot ${event.kind}: ${event.status || event.message || ''} ${event.url || ''}`)); };
  const pending = new Set(), attested = new Map();
  const versionBase = publicRevision && new URL(`_versions/${publicRevision}/`, new URL('.',url)).href;
  const response = r => {
    const type=r.request().resourceType(), raw=r.url(), status=r.status();
    if(!criticalBootRequest(raw,type,url))return;
    if(status>=400){fail(rankedHttpFailureDetails(r,url,artifacts));return;}
    if(!versionBase)return;
    // Page.response must expose the full representation actually executed.
    // A raw 304 has no body to attest (a cache hit presented as 200 qualifies
    // only with matching bytes). Reject 203/206 and other partial or indirect
    // responses rather than silently treating their unverified code as ready.
    if(status!==200){fail({kind:'public-identity',url:raw,message:'Unsupported public boot HTTP '+status});return;}
    const operation=(async()=>{
      if(type==='script'&&!raw.startsWith(versionBase))
        throw new Error('Public boot script is not from the expected revision');
      const verified=verifyPublicResponse(raw,await r.body(),{artifacts},url);
      if(!verified)throw new Error('Undeclared public boot document/script');
      attested.set(verified.file,{...verified,type});
    })().catch(error=>{if(!finished)fail({kind:'public-identity',url:raw,message:error.message});})
      .finally(()=>pending.delete(operation));
    pending.add(operation);
  };
  const requestfailed = r => { if(criticalBootRequest(r.url(),r.resourceType(),url)) fail({kind:'critical-request',url:r.url(),message:r.failure()?.errorText}); };
  const pageerror = e => fail({kind:'pageerror',message:e.message});
  const crash = () => fail({kind:'browser-crash',message:'Browser renderer crashed while starting Ranked'});
  const close = () => fail({kind:'page-close',message:'Ranked page closed before boot proof'});
  page.on('response',response); page.on('requestfailed',requestfailed); page.on('pageerror',pageerror);
  page.on('crash',crash);page.on('close',close);
  try {
    await Promise.race([failure, (async()=>{
      await start();
      if(finished)return; // A failed navigation must not enqueue a later readiness poll.
      // Observation runs beside readiness, never postpones its 180s deadline.
      if(observePhase)Promise.resolve().then(()=>observePhase('dom-ready')).catch(()=>{});
      // The renderer may run at 1-5 FPS under SwiftShader or mobile overload.
      // Playwright's default waitForFunction polling uses requestAnimationFrame,
      // so a ready startup could be mistaken for a boot hang. Poll by elapsed
      // wall-clock time while retaining exactly the original 180s deadline,
      // readiness predicate and immediate critical HTTP / page-error guards.
      const handle=await page.waitForFunction(rankedBootState,null,{timeout:180000,polling:250});
      const state=await handle.jsonValue(); await handle.dispose();
      if(state.failed){receipt.failures.push({kind:'loader-error',message:state.failed,observedAt:new Date().toISOString()});throw new Error('Ranked boot loader-error: '+state.failed);}
      if(!state.ready)throw new Error('Ranked boot returned no readiness proof');
      if(versionBase){
        // Verify the same loaded browser graph, not a second fetch that a
        // different edge or the HTTP cache could answer with newer bytes.
        const baseURI=await page.evaluate(()=>document.baseURI);
        if(baseURI!==versionBase)throw new Error('Public boot document base does not match the expected revision');
        let timer;
        try {
          await Promise.race([(async()=>{while(pending.size)await Promise.all([...pending]);})(),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Public boot response verification timed out')),15000);})]);
        } finally { clearTimeout(timer); }
        const required=[['index.html','document'],
          [`_versions/${publicRevision}/patches/loading-cache/runtime/startup.mjs`,'script'],
          [`_versions/${publicRevision}/src/core/ctx.js`,'script']];
        for(const [file,type] of required)
          if(attested.get(file)?.type!==type)throw new Error('Missing verified public boot artifact: '+file);
        verifiedBoot={baseURI,artifacts:[...attested.values()].sort((a,b)=>a.file.localeCompare(b.file))};
      }
    })()]);
    if(verifiedBoot)receipt.verifiedBoot=verifiedBoot;
    receipt.status='ready';
  } catch(error) { receipt.status='failed'; receipt.error=error.message; throw error; }
  finally {finished=true;receipt.finishedAt=new Date().toISOString();page.off('response',response);page.off('requestfailed',requestfailed);page.off('pageerror',pageerror);page.off('crash',crash);page.off('close',close);}
}
