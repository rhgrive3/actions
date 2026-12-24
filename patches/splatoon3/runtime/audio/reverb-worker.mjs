import { renderReverbPair } from './reverb-impulse.mjs';
self.onmessage = ({ data }) => {
  const { sampleRate, generation, includeMusic = true } = data;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > 192000) return;
  const start=data._iwProbe===1?performance.now():null;
  const pair=renderReverbPair(sampleRate,includeMusic),reply={sampleRate,generation,pair};
  if(start!==null)reply._iwWorkerMs=performance.now()-start;
  self.postMessage(reply,pair.flat().map(a=>a.buffer));
};
