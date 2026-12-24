import { TEX, renderTexturePCM } from './grain-texture.mjs';
self.onmessage = ({ data }) => {
  const { sampleRate, generation, kinds } = data;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > 192000 || !Array.isArray(kinds)) return;
  for (const kind of kinds) {
    if (!Object.hasOwn(TEX, kind)) continue;
    const start=data._iwProbe===1?performance.now():null;
    const pcm=renderTexturePCM(sampleRate,kind),reply={sampleRate,generation,kind,pcm};
    if(start!==null)reply._iwWorkerMs=performance.now()-start;
    self.postMessage(reply,[pcm.buffer]);
  }
};
