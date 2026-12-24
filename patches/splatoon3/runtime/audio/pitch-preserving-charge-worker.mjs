// Immutable decoded Charger onsets enter on transferred PCM copies. Only this
// Worker runs WSOLA; a failure leaves the original authorized recording live.
import { stretchChargerPCM } from './pitch-preserving-charge.mjs';
self.onmessage = ({ data }) => {
  if (!data || !Number.isInteger(data.serial) || typeof data.key !== 'string') return;
  const start=data._iwProbe===1?performance.now():null;
  try {
    const samples = stretchChargerPCM(data.samples, data.sampleRate, data.ratio);
    const reply={serial:data.serial,key:data.key,samples};
    if(start!==null)reply._iwWorkerMs=performance.now()-start;
    self.postMessage(reply,samples.map(channel=>channel.buffer));
  } catch {
    const reply={serial:data.serial,key:data.key,samples:null};
    if(start!==null)reply._iwWorkerMs=performance.now()-start;
    self.postMessage(reply);
  }
};
