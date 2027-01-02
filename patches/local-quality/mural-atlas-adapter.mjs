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
  if (rel === 'src/world/wave-data.js') {
    // Integer frequencies and the production 256-square grid give identical
    // unwrapped phases along each wave front. Keep the original addition order
    // and Float32 rounding; reducing a phase modulo 2π would change the bytes.
    patch('  const H = new Float32Array(N), GX = new Float32Array(N), GY = new Float32Array(N);',
      `  const Field = size === 256 ? Float64Array : Float32Array;
  const H = new Field(N), GX = new Field(N), GY = new Field(N);`, 'accumulate each wave at double precision');
    patch('  for (let y = 0; y < size; y++) {',
      `  if (size === 256) {
    let span = 0;
    for (const w of waves) span = Math.max(span, Math.abs(w[0]) + Math.abs(w[1]));
    const table = new Float64Array(3 * (1 + span * (size - 1)));
    for (const w of waves) {
      const dx = w[0], dy = w[1];
      const low = (Math.min(0, dx) + Math.min(0, dy)) * (size - 1);
      const high = (Math.max(0, dx) + Math.max(0, dy)) * (size - 1);
      for (let p = low, j = 0; p <= high; p++, j += 3) {
        const phase = TAU * (p / size) + w[3], c = Math.cos(phase);
        table[j] = w[2] * Math.sin(phase);
        table[j+1] = w[4] * c;
        table[j+2] = w[5] * c;
      }
      for (let y = 0, i = 0; y < size; y++) {
        for (let x = 0, j = 3 * (dy * y - low); x < size; x++, i++, j += 3 * dx) {
          H[i] += table[j]; GX[i] += table[j+1]; GY[i] += table[j+2];
        }
      }
    }
    for (let i = 0; i < N; i++) {
      hMin = Math.min(hMin, H[i]); hMax = Math.max(hMax, H[i]);
      gMax = Math.max(gMax, Math.abs(GX[i]), Math.abs(GY[i]));
      H[i] = Math.fround(H[i]); GX[i] = Math.fround(GX[i]); GY[i] = Math.fround(GY[i]);
    }
  } else for (let y = 0; y < size; y++) {`, 'reuse wave phases on the sea texture');
  }
  if (rel === 'src/world/wave-worker.js') {
    patch('  const data = makeWaveData(256, 11);\n  self.postMessage({ size: 256, seed: 11, buffer: data.buffer }, [data.buffer]);',
      `  const start=event.data?._iwProbe===1?performance.now():null;
  const data=makeWaveData(256,11),reply={size:256,seed:11,buffer:data.buffer};
  if(start!==null)reply._iwWorkerMs=performance.now()-start;
  self.postMessage(reply,[data.buffer]);`, 'worker-local wave preparation without extra replies');
  }
  // Mural canvas ownership has moved to inkwave-public/src/world/murals.js.
  return code;
}
