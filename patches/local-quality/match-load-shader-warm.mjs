import { installNativeDrawRuns } from './native-draw-runs.mjs';

const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// warmS3Shapes() tuple order: [0:body, 1:slashH, 2:slashV, 3:shell, 4:core, 5:sparks, 6:sheets.mesh, 7:sheets.drillMesh]
function resolveMatchWeaponNeeds(m, G) {
  const actors = Array.isArray(G?.actors) && G.actors.length
    ? G.actors
    : (Array.isArray(m?.actors) && m.actors.length ? m.actors : null);
  if (!actors) return null;
  const shapeIndices = new Set();
  let needsBeam = false;
  let sawWeapon = false;
  for (const actor of actors) {
    const w = actor?.weapon;
    if (!w) continue;
    sawWeapon = true;
    const rec = w.catalogRecord;
    const family = rec?.family || w.type || '';
    const srcActor = rec?.sourceActor || '';
    const wid = String(w.id || rec?.id || '').toLowerCase();
    if (family === 'shooter' || family === 'dualies' || family === 'stringer') {
      shapeIndices.add(0);
      shapeIndices.add(6);
    } else if (family === 'brella' || family === 'shelter') {
      shapeIndices.add(0);
    } else if (family === 'splatana' || family === 'saber') {
      shapeIndices.add(1);
      shapeIndices.add(2);
      shapeIndices.add(6);
    } else if (family === 'slosher') {
      if (srcActor === 'WeaponSlosherBathtub' || wid.includes('bathtub') || wid.includes('bloblobber')) {
        shapeIndices.add(3);
        shapeIndices.add(4);
      } else if (srcActor === 'WeaponSlosherWashtub' || wid.includes('washtub') || wid.includes('explosher')) {
        shapeIndices.add(5);
      } else if (srcActor === 'WeaponSlosherLauncher' || wid.includes('launcher') || wid.includes('machine')) {
        shapeIndices.add(6);
        shapeIndices.add(7);
      } else if (srcActor) {
        // Standard sloshers (e.g., Slosher, Tri-Slosher, Dread Wringer) use blob path only.
      } else {
        for (const i of [3, 4, 5, 6, 7]) shapeIndices.add(i);
      }
    } else if (family === 'charger' || wid.includes('charger')) {
      needsBeam = true;
    } else if (family === 'roller' || family === 'brush' || family === 'blaster' || family === 'splatling' || family === 'spinner') {
      // Uses standard projectile blob path; no extra S3 shape or charger beam required.
    } else {
      return null;
    }
  }
  return sawWeapon ? { shapeIndices, needsBeam } : null;
}

export function warmFirstUseMatchPrograms(game, m, flow, G, THREE = null) {
  if (!m || m.attract || game?.match !== m || (flow && !flow.current())) {
    return Promise.resolve();
  }
  const renderer = G?.renderer;
  installNativeDrawRuns(renderer);
  const gl = renderer?.getContext?.();
  const renderEpoch = renderer?.info;
  const ownerDocument = renderer?.domElement?.ownerDocument;
  const hidden = () => ownerDocument?.visibilityState === 'hidden';
  if (
    hidden() ||
    gl?.isContextLost?.() ||
    typeof renderer?.compileAsync !== 'function' ||
    typeof renderer.setRenderTarget !== 'function'
  ) {
    return Promise.resolve();
  }

  const comp = game.R?.composer || G?.post?.composer;
  const paint = G?.paint;
  const P = G?.projectiles;

  let sceneRT = comp?.renderTarget2 || comp?.readBuffer || comp?.writeBuffer || comp?.renderTarget1 || null;
  if (!sceneRT && P && G?.camera && G?.scene) sceneRT = comp?.prepareMatchTarget?.() ?? null;
  const actualTarget = !!sceneRT;
  let tempRT = null;
  if (!sceneRT && P && G?.camera && G?.scene && typeof THREE?.WebGLRenderTarget === 'function') {
    const samples = game?.mobile?.touch ? 0 : (game?.R?.q?.msaa || 0);
    sceneRT = tempRT = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      samples,
      depthBuffer: true,
    });
  }

  const prevRT = renderer.getRenderTarget?.() ?? null;
  const prevFace = renderer.getActiveCubeFace?.() || 0;
  const prevMip = renderer.getActiveMipmapLevel?.() || 0;
  const dry = paint?.dryMesh;
  const dryVisible = dry?.visible;
  const work = [];
  const essentialPrograms = new Set();
  const current = () => game.match === m && (!flow || flow.current()) &&
    !hidden() && renderer.info === renderEpoch && !gl?.isContextLost?.() &&
    (m.state === undefined || m.state === 'init');
  const reflectReadyPrograms = (values) => {
    if (!actualTarget || !current()) return values;
    // compileAsync handles linking but Three lazily extracts uniforms and
    // attribute locations on first draw. Reflect only the combat FX programs
    // acquired for this match, and never continue work once the match starts.
    // Without parallel shader compile one driver call can exceed the
    // cumulative budget. Do this only in the existing match loading phase.
    const start = defaultNow();
    for (const program of essentialPrograms) {
      if (defaultNow() - start >= 1800 || !current()) break;
      try {
        if (typeof program.isReady === 'function' && program.isReady()) program.getUniforms?.();
      } catch (error) {
        console.warn('[inkwave] first-use FX program reflection', error);
      }
    }
    return values;
  };

  try {
    if (paint?.rt && paint.scene && paint.cam) {
      renderer.setRenderTarget(paint.rt);
      if (dry) dry.visible = true;
      work.push(renderer.compileAsync(paint.scene, paint.cam));
      // Native stages draw paint with derived materials that paint.scene does
      // not hold: the one-instance-per-splat upload path and the fine ink pages.
      const transfer = paint[Symbol.for('inkwave.native-paint-transfer.state.v1')]?.warmMesh;
      if (transfer) work.push(renderer.compileAsync(transfer, paint.cam));
      const detail = paint.nativeDetail;
      if (detail?.target && !detail.disposed) {
        renderer.setRenderTarget(detail.target);
        for (const scene of [detail.scene, detail._dryScene])
          if (scene) work.push(renderer.compileAsync(scene, detail.camera));
      }
    }
    if (sceneRT && P && G?.camera && G?.scene) {
      const needs = resolveMatchWeaponNeeds(m, G);
      const raw = typeof P.warmS3Shapes === 'function' ? P.warmS3Shapes() : null;
      let objects = [];
      if (Array.isArray(raw)) {
        if (needs && raw.length === 8) {
          for (let i = 0; i < raw.length; i++) {
            if (needs.shapeIndices.has(i) && raw[i]) objects.push(raw[i]);
          }
        } else {
          objects = [...raw];
        }
      }
      if ((!needs || needs.needsBeam) && typeof P._beamMesh === 'function' && Array.isArray(P.beamPool)) {
        const beam = P._beamMesh();
        if (beam) {
          beam.visible = false;
          P.beamPool.push(beam);
          objects.push(beam);
        }
      }
      const fx = G?.fx;
      const shared = actualTarget ? [
        P.blobs, fx?.dMesh, fx?.puffs?.mesh, fx?.glows?.mesh,
        fx?.shells?.mesh, fx?.rings?.mesh, fx?.beams?.mesh,
      ] : [];
      const plan = new Set([...shared, ...objects]);
      renderer.setRenderTarget(sceneRT);
      for (const o of plan) {
        if (!o) continue;
        const materials = actualTarget
          ? (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean)
          : [];
        const before = materials.map(material => {
          const entries = renderer.properties?.get?.(material)?.programs;
          return entries instanceof Map ? new Set(entries.values()) : null;
        });
        work.push(renderer.compileAsync(o, G.camera, G.scene));
        for (let i = 0; i < materials.length; i++) {
          const props = renderer.properties?.get?.(materials[i]);
          if (props?.currentProgram) essentialPrograms.add(props.currentProgram);
          // The frontend builds both sides for a transparent DoubleSide
          // material; include its new back-side entry, not old scene variants.
          if (props?.programs instanceof Map) {
            for (const program of props.programs.values()) {
              if (!before[i]?.has(program)) essentialPrograms.add(program);
            }
          }
        }
      }
    }
    // Queue only existing draw variants. warmProgramLinks polls the programs
    // together with the character jobs. Never render a pass or flush paint here.
    if (typeof renderer.compile === 'function' && current()) {
      const detail = paint?.nativeDetail;
      if (detail?.target && detail.scene && detail.camera) {
        renderer.setRenderTarget(detail.target);
        renderer.compile(detail.scene, detail.camera);
        if (detail._dryScene) renderer.compile(detail._dryScene, detail.camera);
      }
      if (actualTarget && G.camera && Array.isArray(comp?.passes)) {
        const active = comp.passes.filter(pass => pass.enabled);
        for (const pass of active) {
          // ShaderPass uses its own unlit quad. OutputPass builds defines
          // at render time and multi-stage passes swap materials internally.
          if (pass !== game.R?.grade && pass !== game.R?.fxaa && pass !== game.R?.extraPass) continue;
          const mesh = pass._fsQuad?._mesh;
          if (!mesh?.material || mesh.material !== pass.material) continue;
          const screen = comp.renderToScreen && pass === active.at(-1);
          renderer.setRenderTarget(screen ? null : comp.renderTarget1 || sceneRT);
          renderer.compile(mesh, G.camera);
        }
        // Disabled until the first hit, then drawn as the final screen pass.
        const quad = game.R?.extraPass?._fsQuad?._mesh;
        const materials = quad && comp.renderToScreen ? game.R._extraOutputWarmMaterials?.() : null;
        if (materials?.length) {
          const own = quad.material;
          try {
            renderer.setRenderTarget(null);
            for (const material of materials) {
              quad.material = material;
              renderer.compile(quad, G.camera);
            }
          } finally { quad.material = own; }
        }
      }
    }
  } catch (e) {
    // A synchronous compile failure must not orphan earlier async jobs.
    if (work.length) void Promise.allSettled(work);
    tempRT?.dispose?.();
    throw e;
  } finally {
    if (dry) dry.visible = dryVisible;
    renderer.setRenderTarget(prevRT, prevFace, prevMip);
  }

  if (!tempRT) return Promise.all(work).then(reflectReadyPrograms);
  return Promise.allSettled(work).then((results) => {
    tempRT.dispose?.();
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return results.map((r) => r.value);
  });
}

export function warmGtaoNormalVariants(game, m, flow, G, opts = {}) {
  const normalizedOpts = typeof opts === 'function' ? { warn: opts } : (opts || {});
  const {
    budgetMs = 1000,
    now = defaultNow,
    warn = console.warn,
  } = normalizedOpts;

  if (!m || m.attract || game?.match !== m || (flow && !flow.current())) return;
  const renderer = G?.renderer;
  const gl = renderer?.getContext?.();
  const gtao = game.R?.gtao;
  const normalMat = gtao?.normalMaterial;
  const normalRT = gtao?.normalRenderTarget;
  if (
    !gtao ||
    gtao.enabled === false ||
    !normalMat ||
    !normalRT ||
    !G?.scene ||
    typeof G.scene.traverse !== 'function' ||
    !G?.camera ||
    typeof renderer?.compile !== 'function' ||
    typeof renderer.setRenderTarget !== 'function' ||
    gl?.isContextLost?.()
  ) {
    return;
  }

  const reps = new Map();
  G.scene.traverse((o) => {
    if (!o || !o.isMesh || !o.geometry || !o.material || o.material === normalMat) return;
    const morph = o.geometry.morphAttributes;
    const sig =
      (o.isInstancedMesh ? 'i' : '') +
      (o.instanceColor ? 'c' : '') +
      (o.isInstancedMesh && o.morphTexture ? 'im' : '') +
      (o.morphTargetInfluences?.length ? 't' : '') +
      (o.isSkinnedMesh ? 's' : '') +
      (o.isBatchedMesh ? 'b' : '') +
      (o.isBatchedMesh && o._colorsTexture != null ? 'bc' : '') +
      (o.receiveShadow ? 'r' : '') +
      (o.geometry.attributes?.normal ? 'n' : '') +
      (o.geometry.attributes?.position ? 'p' : '') +
      (morph ? ':' + (morph.position?.length || 0) + '/' + (morph.normal?.length || 0) + '/' + (morph.color?.length || 0) : '');
    if (!reps.has(sig)) reps.set(sig, o);
  });
  if (!reps.size) return;

  const prevRT = renderer.getRenderTarget?.() ?? null;
  const prevFace = renderer.getActiveCubeFace?.() || 0;
  const prevMip = renderer.getActiveMipmapLevel?.() || 0;
  const start = now();
  try {
    renderer.setRenderTarget(normalRT);
    for (const o of reps.values()) {
      if (gl?.isContextLost?.() || game.match !== m || (flow && !flow.current()) || now() - start >= budgetMs) break;
      const own = o.material;
      const kids = Array.isArray(o.children) && o.children.length ? o.children.splice(0) : null;
      try {
        o.material = normalMat;
        renderer.compile(o, G.camera, G.scene);
      } catch (e) {
        warn('[inkwave] GTAO variant warm', e);
      } finally {
        if (kids) o.children.push(...kids);
        if (o.material !== own) o.material = own;
      }
    }
  } finally {
    renderer.setRenderTarget(prevRT, prevFace, prevMip);
  }
}

// 待ち合わせ版（opts.wait を渡したとき）。並行準備の無い端末では compileAsync が
// 完成を確かめずに終わり、最初の描画の getUniforms() で完成待ちが起きる。試合中の
// この待ちは追いつき処理を連鎖させるため、読み込み画面のうちに全プログラムの完成待ちを
// 済ませる（利用者の判断: 読み込みが長くなってよい）。1回の待ちが長い端末でも読み込み
// 画面が動くよう、sliceMs ごとに wait() で描画へ譲る。並行準備のある端末では、まだ
// 完成していないものを止まらずに待ち、budgetMs で必ず打ち切る（読み込みを止めない）。
async function linkProgramsYielding(renderer, opts) {
  const {
    budgetMs = 12000,
    sliceMs = 12,
    isCurrent = () => true,
    now = defaultNow,
    warn = console.warn,
    wait,
  } = opts;
  const programs = renderer?.info?.programs;
  if (!Array.isArray(programs)) return { warmed: 0, skipped: 0, stoppedReason: 'unavailable' };
  const gl = renderer?.getContext?.();
  const start = now();
  const done = new Set();
  let warmed = 0, failed = 0, sliceStart = now();
  for (;;) {
    let pending = 0;
    // info.programs は待っている間に増減する。毎周の写しで回る。
    for (const p of programs.slice()) {
      if (done.has(p)) continue;
      if (gl?.isContextLost?.()) return { warmed, skipped: failed + pending, stoppedReason: 'context-lost' };
      if (!isCurrent()) return { warmed, skipped: failed + pending, stoppedReason: 'stale' };
      if (now() - start >= budgetMs) return { warmed, skipped: failed + pending, stoppedReason: 'budget' };
      if (!p || typeof p.getUniforms !== 'function') { done.add(p); continue; }
      if (typeof p.isReady === 'function' && !p.isReady()) { pending++; continue; }
      try { p.getUniforms(); warmed++; } catch (e) { failed++; warn('[inkwave] program link warm', e); }
      done.add(p);
      if (now() - sliceStart >= sliceMs) {
        await wait();
        sliceStart = now();
      }
    }
    // Programs created while this pass yielded are picked up by the next pass.
    if (!pending && programs.every((p) => done.has(p))) return { warmed, skipped: failed, stoppedReason: 'done' };
    if (!pending) continue;
    await wait();
    sliceStart = now();
  }
}

export function warmProgramLinks(renderer, opts = {}) {
  if (typeof opts?.wait === 'function') return linkProgramsYielding(renderer, opts);
  const {
    budgetMs = 1500,
    isCurrent = () => true,
    now = defaultNow,
    warn = console.warn,
  } = opts || {};

  const programs = renderer?.info?.programs;
  if (!Array.isArray(programs)) {
    return { warmed: 0, skipped: 0, stoppedReason: 'unavailable' };
  }

  const gl = renderer?.getContext?.();
  const start = now();
  let warmed = 0;
  let skipped = 0;

  for (let i = 0; i < programs.length; i++) {
    if (gl?.isContextLost?.()) {
      return { warmed, skipped: skipped + (programs.length - i), stoppedReason: 'context-lost' };
    }
    if (!isCurrent()) {
      return { warmed, skipped: skipped + (programs.length - i), stoppedReason: 'stale' };
    }
    if (now() - start >= budgetMs) {
      return { warmed, skipped: skipped + (programs.length - i), stoppedReason: 'budget' };
    }
    const p = programs[i];
    if (!p || typeof p.getUniforms !== 'function') {
      skipped++;
      continue;
    }
    if (typeof p.isReady === 'function' && !p.isReady()) {
      skipped++;
      continue;
    }
    try {
      p.getUniforms();
      warmed++;
    } catch (e) {
      skipped++;
      warn('[inkwave] program link warm', e);
    }
  }

  return { warmed, skipped, stoppedReason: 'done' };
}
