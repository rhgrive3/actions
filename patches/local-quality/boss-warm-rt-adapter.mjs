export function adaptBossWarmRtSource(rel, code, replace) {
  if (rel !== 'src/main.js') return code;
  const patch = (before, after, label) => {
    code = replace(code, before, after, 'boss-warm-rt: ' + label);
  };

  patch(
    '    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready).then(() => {\n' +
    '      if (this.match !== m || (flow && !flow.current())) return;\n' +
    '      return Promise.all(m.boss.warm().map((o) => G.renderer.compileAsync(o, G.camera, G.scene)));\n' +
    "    }).catch((e) => console.warn('[inkwave] boss warm', e)));",
    '    if (m.boss) jobs.push(Promise.resolve(m.boss.model.ready).then(() => {\n' +
    '      if (this.match !== m || (flow && !flow.current())) return;\n' +
    '      const renderer = G.renderer;\n' +
    '      const comp = this.R?.composer || G.post?.composer;\n' +
    '      let warmRT = comp?.readBuffer || comp?.writeBuffer || comp?.renderTarget1 || null;\n' +
    '      let tempRT = null;\n' +
    "      if (!warmRT && typeof THREE?.WebGLRenderTarget === 'function') {\n" +
    '        const samples = this.mobile?.touch ? 0 : (this.R?.q?.msaa || 0);\n' +
    '        warmRT = tempRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, samples, depthBuffer: true });\n' +
    '      }\n' +
    '      const prevRT = renderer.getRenderTarget?.() ?? null;\n' +
    '      const prevFace = renderer.getActiveCubeFace?.() || 0;\n' +
    '      const prevMip = renderer.getActiveMipmapLevel?.() || 0;\n' +
    '      let warmWork;\n' +
    '      try {\n' +
    "        if (warmRT && typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(warmRT);\n" +
    '        warmWork = Promise.all(m.boss.warm().map((o) => renderer.compileAsync(o, G.camera, G.scene)));\n' +
    '      } catch (e) {\n' +
    '        tempRT?.dispose?.();\n' +
    '        throw e;\n' +
    '      } finally {\n' +
    "        if (typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(prevRT, prevFace, prevMip);\n" +
    '      }\n' +
    '      return tempRT ? warmWork.finally(() => tempRT.dispose?.()) : warmWork;\n' +
    "    }).catch((e) => console.warn('[inkwave] boss warm', e)));",
    'compile boss.warm() against offscreen HDR render target',
  );

  code = "import { arenaCompiler } from '../patches/local-quality/match-load-shader-warm.mjs';\n" + code;
  patch(
    '    try { await G.renderer.compileAsync(scene, camera); } catch { G.renderer.compile(scene, camera); }',
    '    const arena = arenaCompiler(G.renderer, G.paint?.rt);\n' +
    '    try { await arena.compileAsync(scene, camera); } catch { arena.compile(scene, camera); }',
    'compile the boot scene for the target it is drawn into',
  );

  return code;
}
