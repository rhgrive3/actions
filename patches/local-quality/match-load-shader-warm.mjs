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
  const gl = renderer?.getContext?.();
  if (
    gl?.isContextLost?.() ||
    typeof renderer?.compileAsync !== 'function' ||
    typeof renderer.setRenderTarget !== 'function'
  ) {
    return Promise.resolve();
  }

  const comp = game.R?.composer || G?.post?.composer;
  const paint = G?.paint;
  const P = G?.projectiles;

  let sceneRT = comp?.readBuffer || comp?.writeBuffer || comp?.renderTarget1 || null;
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

  try {
    if (paint?.rt && paint.scene && paint.cam) {
      renderer.setRenderTarget(paint.rt);
      if (dry) dry.visible = true;
      work.push(renderer.compileAsync(paint.scene, paint.cam));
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
      renderer.setRenderTarget(sceneRT);
      for (const o of objects) {
        if (o) work.push(renderer.compileAsync(o, G.camera, G.scene));
      }
    }
  } catch (e) {
    tempRT?.dispose?.();
    throw e;
  } finally {
    if (dry) dry.visible = dryVisible;
    renderer.setRenderTarget(prevRT, prevFace, prevMip);
  }

  if (!tempRT) return Promise.all(work);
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

export function warmProgramLinks(renderer, opts = {}) {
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
