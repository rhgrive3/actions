// Lossless event encoding. Membership comes from the relay-backed session.
// A caller must negotiate this exact version with every current recipient;
// mixed/unknown peers keep the original rows. Existing sender/HLC admission
// must run on decoded rows, using the transport sender, never payload identity.
export const PAINT_PACKET_CODEC_VERSION = 'inkwave-paint-dictionary-v3';
export const PAINT_PACKET_LIMITS = Object.freeze({ rows:512, dictionary:64, nodes:65536, depth:8, string:1024 });
function utf8Bytes(s){let size=s.length;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);if(c<128)continue;if(c<2048)size++;else if(c>=0xd800&&c<=0xdbff&&i+1<s.length&&s.charCodeAt(i+1)>=0xdc00&&s.charCodeAt(i+1)<=0xdfff){size+=2;i++;}else size+=2;}return size;}
function bounded(value){
 let left=PAINT_PACKET_LIMITS.nodes;
 function visit(v,depth){
  if(--left<0||depth>PAINT_PACKET_LIMITS.depth)return false;
  if(v===null||typeof v==='boolean')return true;
  if(typeof v==='number')return Number.isFinite(v)&&Math.abs(v)<=1e12;
  if(typeof v==='string')return v.length<=PAINT_PACKET_LIMITS.string;
  if(Array.isArray(v))return v.length<=512&&Object.keys(v).length===v.length&&v.every(x=>visit(x,depth+1));
  if(!v||typeof v!=='object'||Object.getPrototypeOf(v)!==Object.prototype)return false;
  const keys=Object.keys(v);return keys.length<=64&&keys.every(k=>k!=='__proto__'&&k!=='constructor'&&k!=='prototype'&&k.length<=128&&visit(v[k],depth+1));
 }
 return visit(value,0);
}
const PAINT_KINDS=new Set([0,'shot','line','blast','bomb','trail','drop','roll','rollFloor','speck','source-shot','source-splash','ink-shot','ink-slosh','ink-brush','ink-flick','ink-contact','ink-spray','ink-drip']);
function common(c){
 if(!Array.isArray(c)||(c.length!==11&&c.length!==12))return false;
 for(let i=0;i<8;i++)if(i===2?!PAINT_KINDS.has(c[i]):typeof c[i]!=='number'||!Number.isFinite(c[i]))return false;
 return c[8]==='inkwave-paint-order-v1'&&typeof c[9]==='string'&&(c[10]===0||c[10]===1);
}
function paint(row){return Array.isArray(row)&&row.length===17&&row[1]==='s'&&Array.isArray(row[14])&&(row[14].length===4||row[14].length===5)&&row[14][0]==='inkwave-paint-order-v1'&&typeof row[14][1]==='string';}
// Paint produced in one firing burst usually repeats the same dictionary
// fields. Reuse only the immediately preceding exact tuple; the original Map
// still assigns IDs for every other tuple, preserving dictionary/wire order.
function sameCommon(row,c){
 return c&&row[5]===c[0]&&row[6]===c[1]&&row[8]===c[2]&&row[9]===c[3]&&row[10]===c[4]&&row[11]===c[5]&&row[12]===c[6]&&row[13]===c[7]
  &&row[14][0]===c[8]&&row[14][1]===c[9]&&row[14][3]===c[10]&&row[14].length===c.length-7&&(c.length===11||row[14][4]===c[11]);
}
/** Returns null when the unchanged legacy encoding is preferable or required. */
function encodePaintPayload(rows){
 if(!Array.isArray(rows)||rows.length>512)return null;
 // Native rows carry local _netTick/_netSeq properties that JSON omits.
 // Strip only array properties; the indexed wire values remain exact.
 rows=rows.map(r=>Array.isArray(r)?r.slice():r);
 if(!bounded(rows))return null;
 const dict=[],index=new Map(),radiusIndex=rows.length>64?new Map():null,out=[];let previous=null,previousId;
 for(const row of rows){
  if(!paint(row)){out.push([0,row]);continue;}
  let id=previousId;
  if(!sameCommon(row,previous)){
   // Interleaved weapons can revisit a tuple after many rows. A bounded
   // packet-local radius lookup avoids serializing their unchanged fields;
   // every field still has to match before an existing ID can be reused.
   const cached=radiusIndex?.get(row[5]);
   if(cached!==undefined&&sameCommon(row,dict[cached])){id=cached;previous=dict[id];previousId=id;}
   else{
   const c=[row[5],row[6],row[8],row[9],row[10],row[11],row[12],row[13],row[14][0],row[14][1],row[14][3]];
   if(row[14].length===5)c[11]=row[14][4];
   const key=JSON.stringify(c);
   if(!common(c))return null;
   id=index.get(key);if(id===undefined){if(dict.length>=64)return null;id=dict.length;index.set(key,id);dict.push(c);}
   previous=c;previousId=id;radiusIndex?.set(row[5],id);
   }
  }
  // No delta arithmetic or quantization. Each original value is preserved.
  out.push([1,id,row[0],row[2],row[3],row[4],row[7],row[14][2],row[15],row[16]]);
 }
 if(!dict.length)return null;
 const result=[PAINT_PACKET_CODEC_VERSION,dict,out];
 // Wrappers add depth and nodes. Never emit a packet our decoder rejects.
 if(!bounded(result))return null;
 return {payload:result,rows};
}
export function encodePaintEvents(rows){
 const encoded=encodePaintPayload(rows);if(!encoded)return null;
 const {payload,rows:wireRows}=encoded;
 return utf8Bytes(JSON.stringify(payload))<utf8Bytes(JSON.stringify(wireRows))?payload:null;
}
/** Fail closed before expanding. Null means reject this compressed event set. */
export function decodePaintEvents(payload){
 if(!Array.isArray(payload)||payload.length!==3||payload[0]!==PAINT_PACKET_CODEC_VERSION||!bounded(payload))return null;
 const [,dict,rows]=payload;
 if(!Array.isArray(dict)||dict.length>64||!Array.isArray(rows)||rows.length>512)return null;
 if(dict.some(c=>!common(c)))return null;
 // Validate every reference before allocating expanded rows; preserve order.
 for(const r of rows){if(!Array.isArray(r))return null;if(r[0]===0){if(r.length!==2||!Array.isArray(r[1]))return null;}
  else if(r[0]!==1||r.length!==10||!Number.isInteger(r[1])||r[1]<0||r[1]>=dict.length)return null;
 }
 return rows.map(r=>{if(r[0]===0)return r[1];const c=dict[r[1]],order=[c[8],c[9],r[7],c[10]];if(c.length===12)order.push(c[11]);return[r[2],'s',r[3],r[4],r[5],c[0],c[1],r[6],c[2],c[3],c[4],c[5],c[6],c[7],order,r[8],r[9]];});
}

// Membership comes from the relay. The relay silently drops failed sends, so
// a successful WebSocket.send is never treated as a capability acknowledgement.
const CONTROL='paint-codec';
const validNonce=n=>typeof n==='string'&&/^[0-9a-f]{32}$/.test(n);
const nativeMapSize=Object.getOwnPropertyDescriptor(Map.prototype,'size').get;
function randomNonce(){try{const a=new Uint32Array(4);globalThis.crypto.getRandomValues(a);return [...a].map(x=>x.toString(16).padStart(8,'0')).join('');}catch{return null;}}
export class PaintPacketNegotiation {
 constructor(nonceFactory=randomNonce){this.nonceFactory=nonceFactory;this.matchId=null;this.myId=null;this.members=new Map();this.nonce=null;}
 reset(){this.members.clear();const n=this.nonceFactory();this.nonce=validNonce(n)?n:null;}
 sync(matchId,myId,memberIds){
  // Membership can originate in another realm (embedded sessions and VM
  // fixtures). Use the native Map brand rather than this realm's prototype.
  let map=false,size;
  try{size=nativeMapSize.call(memberIds);map=true;}catch{size=Array.isArray(memberIds)?memberIds.length:undefined;}
  const ids=map?Map.prototype.keys.call(memberIds):memberIds;
  if(typeof matchId!=='string'||!matchId||matchId.length>128||typeof myId!=='string'||(!map&&!Array.isArray(memberIds))||size>16){this.clear();return false;}
  for(const id of ids)if(typeof id!=='string'||!id||id.length>128){this.clear();return false;}
  if(this.matchId!==matchId||this.myId!==myId)this.reset();
  for(const id of this.members.keys())if(id===myId||!(map?Map.prototype.has.call(memberIds,id):memberIds.includes(id)))this.members.delete(id);
  this.matchId=matchId;this.myId=myId;
  for(const id of map?Map.prototype.keys.call(memberIds):memberIds)if(id!==myId&&!this.members.has(id))this.members.set(id,{sent:false,challenge:this.nonceFactory(),peerNonce:null,ackNonce:null,received:false,ackSentFor:null,blocked:false});
  return !!this.nonce;
 }
 announce(send){
  if(!this.nonce||!this.matchId||typeof send!=='function')return;
  for(const [id,p]of this.members)if(!p.sent&&!p.blocked&&validNonce(p.challenge)){
   // One bounded attempt per membership epoch. Loss keeps this epoch legacy.
   p.sent=true;send(id,{k:CONTROL,v:PAINT_PACKET_CODEC_VERSION,m:this.matchId,h:this.nonce,q:p.challenge});
  }
 }
 control(from,d,send){
  if(d?.k!==CONTROL)return false;
  const p=this.members.get(from);
  if(!p||!this.nonce||d.m!==this.matchId)return true;
  if(d.v!==PAINT_PACKET_CODEC_VERSION){if(!p.blocked)p.challenge=this.nonceFactory();p.blocked=true;p.sent=false;p.ackNonce=null;p.received=false;p.peerNonce=null;p.ackSentFor=null;return true;}
  if(validNonce(d.h)&&validNonce(d.q)&&d.a===undefined){
   const changed=p.peerNonce!==null&&p.peerNonce!==d.h,unblocked=p.blocked;
   if(changed){p.challenge=this.nonceFactory();p.sent=false;p.ackNonce=null;}
   if(p.peerNonce!==d.h){p.peerNonce=d.h;p.received=false;}
   p.blocked=false;if(changed||unblocked)this.announce(send);
   // Duplicate hello is harmless, but does not produce an unbounded ack loop.
   if(p.ackSentFor!==d.q&&send?.(from,{k:CONTROL,v:PAINT_PACKET_CODEC_VERSION,m:this.matchId,a:d.q,n:this.nonce})===true){p.ackSentFor=d.q;p.received=true;}
  }else if(!p.blocked&&p.sent&&d.a===p.challenge&&validNonce(d.n)&&d.h===undefined&&(p.peerNonce===null||p.peerNonce===d.n)){
   // A matching unpredictable challenge proves the peer received our hello.
   // Its ack also carries its receive generation, even if its hello was lost.
   p.peerNonce=d.n;p.ackNonce=d.n;p.received=true;
  }
  return true;
 }
 canEncode(){if(!this.nonce||!this.members.size)return false;for(const p of this.members.values())if(!p.received||p.peerNonce!==p.ackNonce)return false;return true;}
 packTick(tick){
  if(!this.canEncode()||tick?.k!=='t')return tick;
  if(Array.isArray(tick.e)&&tick.e.length>256)return tick;
  // For ordinary native ticks, replacing e with pe and adding pn can only
  // increase envelope overhead. The final exact UTF-8 whole-packet comparison
  // therefore subsumes the standalone events-only profitability comparison.
  // Reserved fields retain the original conservative standalone contract.
  const specialJson=typeof tick.toJSON==='function'||typeof tick.e?.toJSON==='function';
  if(!specialJson&&Array.isArray(tick.e)&&!tick.e.some(row=>Array.isArray(row)&&row[1]==='s'))return tick;
  const conservative=tick.e?.length<2||Object.hasOwn(tick,'pe')||Object.hasOwn(tick,'pn')||specialJson;
  const payload=conservative?encodePaintEvents(tick.e):encodePaintPayload(tick.e)?.payload;if(!payload||payload[2].length>256)return tick;
  const {e,...rest}=tick,out={...rest,pe:payload,pn:this.nonce};
  // Include the generation binding and every sidecar in the actual decision.
  return utf8Bytes(JSON.stringify(out))<utf8Bytes(JSON.stringify(tick))?out:tick;
 }
 acceptTick(from,tick){
  if(tick?.k!=='t'||!Object.hasOwn(tick,'pe'))return tick;
  const p=this.members.get(from);
  if(!p?.received||!p.peerNonce||tick.pn!==p.peerNonce||Object.hasOwn(tick,'e'))return null;
  if(Array.isArray(tick.pe) && Array.isArray(tick.pe[2]) && tick.pe[2].length>256)return null;
  const rows=decodePaintEvents(tick.pe);if(!rows)return null;
  const {pe,pn,...out}=tick;out.e=rows;return out;
 }
 forget(id){this.members.delete(id);}
 clear(){this.matchId=null;this.myId=null;this.nonce=null;this.members.clear();}
}
const negotiations=new WeakMap(),senders=new WeakMap();
function sessionNegotiation(nm){
 let n=negotiations.get(nm);if(!n){n=new PaintPacketNegotiation();negotiations.set(nm,n);}
 let ids=null;try{const value=nm?.s?._members;Map.prototype.has.call(value,'');ids=value;}catch{}
 n.sync(nm?.cfg?.id,nm?.s?.myId,ids);return n;
}
function sender(nm){let send=senders.get(nm);if(!send){send=(id,d)=>nm?.s?.tr?.sendTo?.(id,d)===true;senders.set(nm,send);}return send;}
export function packPaintTick(nm,tick){const n=sessionNegotiation(nm);n.announce(sender(nm));return n.packTick(tick);}
export function acceptPaintTick(nm,from,tick){
 if(tick?.k!=='t'&&tick?.k!==CONTROL)return tick;
 const n=sessionNegotiation(nm),send=sender(nm);n.announce(send);
 if(n.control(from,tick,send))return null;
 return n.acceptTick(from,tick);
}
export function forgetPaintPeer(nm,id){negotiations.get(nm)?.forget(id);}
