// #534: keep the original strip pixels/placements, but omit unused stage rows.
// Resize the same public Texture handle only after disposing its old GPU image.
export function adaptMuralAtlas(rel, code, once) {
  const patch = (a,b,label) => { code = once(code,a,b,'mural atlas: '+label); };
  if (rel === 'src/main.js') {
    patch('this.murals = await createMuralTexture();',
      `const waveController = new AbortController();
    const waveReady = envMod.prewarmWaveTexture({ signal: waveController.signal });
    const muralReady = createMuralTexture(map.layout || map.id).then(value => ({ ok: true, value }), error => ({ ok: false, error }));`, 'selected mural fonts overlap texlib preparation');
    patch("    } catch (e) { console.error('[inkwave] texture library failed — procedural fallback', e); this.texlib = null; }\n    await this._buildWorld(map);",
      `    } catch (e) { console.error('[inkwave] texture library failed — procedural fallback', e); this.texlib = null; }
    const muralResult = await muralReady;
    if (!muralResult.ok) { waveController.abort(); try { this.texlib?.dispose(); } catch { /* retain the mural failure */ } this.texlib = null; throw muralResult.error; }
    const waveData = await waveReady;
    this.murals = muralResult.value;
    await this._buildWorld(map);`, 'join both resources before world creation and release texlib on fatal mural failure');
  }
  if (rel === 'src/main.js') {
    patch('G.env = new envMod.Environment(G.renderer, scene, { bounds: B, theme: this.theme, shadowSize: q.shadowSize, footprint: this._footprint(G.level) });',
      'G.env = new envMod.Environment(G.renderer, scene, { waveData, bounds: B, theme: this.theme, shadowSize: q.shadowSize, footprint: this._footprint(G.level) });', 'consume owned wave bytes before the synchronous environment constructor');
  }
  if (rel === 'src/world/wave-prewarm.js') {
    patch('    let worker, timer, done = false;', `    let worker, timer, done = false;
    const owned=globalThis.__inkwaveDebugTimeline?.ownedWorker?.('wave-image');`, 'wave diagnostic owns existing request only');
    patch('    const finish = value => {', '    const finish = (value, outcome) => {', 'wave terminal state');
    patch('      done = true; clearTimeout(timer);', "      done = true; if (!value) owned?.finish(outcome || 'invalid-reply'); clearTimeout(timer);", 'wave terminal reason');
    patch('    const cancel = () => finish(null);', "    const cancel = () => finish(null, 'cancelled');", 'wave cancellation reason');
    patch('        finish(new Uint8Array(data.buffer));', '        owned?.reply(data,data.buffer.byteLength); finish(new Uint8Array(data.buffer));', 'wave replies carry only diagnostic durations');
    patch('worker.onerror = event => { event.preventDefault?.(); cancel(); };', "worker.onerror = event => { event.preventDefault?.(); finish(null,'worker-error'); };", 'wave exceptional completion');
    patch('worker.onmessageerror = cancel;', "worker.onmessageerror = () => finish(null,'invalid-reply');", 'wave malformed response');
    patch('      timer = setTimeout(cancel, timeout);\n      worker.postMessage({ size: 256, seed: 11 });\n    } catch { finish(null); }',
      `      timer = setTimeout(() => finish(null,'timeout'), timeout);
      const request={size:256,seed:11};owned?.sent(request);worker.postMessage(request);
    } catch { finish(null,'send-failed'); }`, 'wave timeout versus dispatch error');
  }
  if (rel === 'src/world/wave-worker.js') {
    patch('  const data = makeWaveData(256, 11);\n  self.postMessage({ size: 256, seed: 11, buffer: data.buffer }, [data.buffer]);',
      `  const start=event.data?._iwProbe===1?performance.now():null;
  const data=makeWaveData(256,11),reply={size:256,seed:11,buffer:data.buffer};
  if(start!==null)reply._iwWorkerMs=performance.now()-start;
  self.postMessage(reply,[data.buffer]);`, 'worker-local wave preparation without extra replies');
  }
  if (rel === 'src/world/murals.js') {
    patch('  let cur = null;', `  let cur = null;
  // The native stage never samples this atlas. Keep the same Texture and
  // redraw with the loaded fonts when a legacy level next requests its rows.
  tex.userData.suspendCanvas = () => {
    if (!H || fontRepaint.repaint || !canRedrawShared()) return;
    c.height = H = 0;
    cur = null;
  };`, 'release idle legacy canvas after GPU disposal');
    patch('    if (nextHeight !== H) {', `    if (!H) {
      c.height = H = nextHeight;
      drawShared();
    } else if (nextHeight !== H) {`, 'restore shared rows before stage-specific art');
  }
  return code;
}
