import { installDeferredPrograms } from './deferred-programs.mjs';
import { installNativeDrawRuns } from './native-draw-runs.mjs';
import { installTwoPassPrograms } from './two-pass-programs.mjs';
import { installProgramOrder } from './program-order.mjs';
import { usesBucketSlosherSheet } from '../splatoon3/runtime/projectile-visuals.mjs';
import { introInkWarmMesh } from '../splatoon3/runtime/turf-intro-portrait.mjs';
import { prepareWorkerDetachedSplashes } from '../splatoon3/runtime/match-detached-splashes.mjs';

const defaultNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// Before the first step, or while a lost context is made again under its notice:
// nobody is playing, so programs may be linked and drawn.
const preparing = m => m.state === 'init' || m._contextRebuilding === true;

// The arena is only ever drawn into the composer's target: linear output, no tone
// map. Compiled for the canvas, the whole scene links a second set of programs that
// nothing draws with, and the set that does is still missing at the first draw.
// Any render target selects the composer's programs; its own are made at the first
// draw. Programs are chosen before compileAsync returns: no state outlasts the call.
export function arenaCompiler(renderer, target) {
  if (!target) return renderer;
  const into = method => (...args) => {
    const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    try { renderer.setRenderTarget(target); return renderer[method](...args); }
    finally { renderer.setRenderTarget(previous, face, mip); }
  };
  return { compile: into('compile'), compileAsync: into('compileAsync') };
}

// warmS3Shapes() tuple order: [0:body, 1:slashH, 2:slashV, 3:shell, 4:core, 5:sparks, 6:sheets.mesh, 7:sheets.drillMesh]
function resolveMatchWeaponNeeds(m, G) {
  const actors = Array.isArray(G?.actors) && G.actors.length
    ? G.actors
    : (Array.isArray(m?.actors) && m.actors.length ? m.actors : null);
  if (!actors) return null;
  const shapeIndices = new Set();
  let needsBeam = false, needsHistory = false;
  let sawWeapon = false;
  for (const actor of actors) {
    const w = actor?.weapon;
    if (!w) continue;
    sawWeapon = true;
    const rec = w.catalogRecord;
    const family = rec?.family || w.type || w.kind || '';
    const srcActor = rec?.sourceActor || '';
    const wid = String(w.id || rec?.id || '').toLowerCase();
    if (family === 'shooter' || family === 'dualies' || family === 'stringer' || family === 'brella' || family === 'shelter') {
      shapeIndices.add(0);
      // The Brella pellet uses the same sheet program for its muzzle burst.
      shapeIndices.add(6);
    } else if (family === 'splatling' || family === 'spinner') {
      // Spinner projectiles use the dedicated body without a FIRE_INK sheet.
      shapeIndices.add(0);
    } else if (family === 'splatana' || family === 'saber') {
      shapeIndices.add(1);
      shapeIndices.add(2);
      shapeIndices.add(6);
    } else if (family === 'slosher') {
      if (srcActor === 'WeaponSlosherStrong' || usesBucketSlosherSheet(wid)) needsHistory = true;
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
    } else if (family === 'roller' || family === 'brush') {
      // Warm the existing procedural mesh even if the native volume pack is
      // currently ready; it is the runtime fallback when the pack is absent.
      needsHistory = true;
    } else if (family === 'blaster') {
      // Standard projectile blob path, included in shared objects below.
    } else {
      return null;
    }
  }
  return sawWeapon ? { shapeIndices, needsBeam, needsHistory } : null;
}

export function warmFirstUseMatchPrograms(game, m, flow, G, THREE = null, subscribe = null) {
  if (!m || m.attract || (m.state !== undefined && !preparing(m)) || game?.match !== m || (flow && !flow.current())) {
    return Promise.resolve();
  }
  const renderer = G?.renderer;
  installTwoPassPrograms(renderer); // before the draw runs, which wrap it
  installNativeDrawRuns(renderer);
  installProgramOrder(renderer);
  installDeferredPrograms(renderer, G);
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

  // The first frame of a stage with the other ink role rebuilds the composer
  // (composer-format-adapter.mjs) and drops its programs. Do that before, not after,
  // they are compiled here.
  const R = game.R, nativeInkStencil = !!G.level?.native;
  if (typeof R?._buildComposer === 'function' && !!R._nativeInkStencil !== nativeInkStencil) {
    R._nativeInkStencil = nativeInkStencil;
    R._buildComposer();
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
    (m.state === undefined || preparing(m));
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
      // A Worker match draws this mesh. On the main thread the droplets drop their
      // own pool two seconds after each burst; this one keeps the program alive.
      objects.push(prepareWorkerDetachedSplashes(THREE,G,m,subscribe));
      if ((!needs || needs.needsBeam) && typeof P._beamMesh === 'function' && Array.isArray(P.beamPool)) {
        const beam = P._beamMesh();
        if (beam) {
          beam.visible = false;
          P.beamPool.push(beam);
          objects.push(beam);
        }
      }
      if (!needs || needs.needsHistory) objects.push(P.projectileVisuals?.mesh);
      // Built at the first use, with an instanced program nothing else may own.
      if (!needs || needs.shapeIndices.has(1)) objects.push(P.warmSplatanaWaves?.());
      objects.push(introInkWarmMesh(G, m));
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
        // Off until the first ink splash. FXAA, when on, still follows it: then it
        // draws into the composer's target, whose programs are not the canvas ones.
        const quad = game.R?.extraPass?._fsQuad?._mesh;
        const materials = quad && comp.renderToScreen ? game.R._extraOutputWarmMaterials?.() : null;
        if (materials?.length) {
          const own = quad.material;
          const last = !comp.passes.slice(comp.passes.indexOf(game.R.extraPass) + 1).some(pass => pass.enabled);
          try {
            renderer.setRenderTarget(last ? null : comp.renderTarget1 || sceneRT);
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

// A selected head mounts on its own time, often after its kid was compiled. Its lids
// also change program at the first deep blink: the crease texture is only then set
// (mount.mjs). The key records that there is a map, not which one.
export function warmMountedHeads(game, m, G) {
  const renderer = G?.renderer, comp = game.R?.composer || G?.post?.composer;
  const target = comp?.renderTarget2 || comp?.readBuffer || comp?.writeBuffer || comp?.renderTarget1;
  if (!target || !G.camera || typeof renderer?.compile !== 'function' || renderer.getContext?.()?.isContextLost?.()) return;
  const arena = arenaCompiler(renderer, target);
  let creased = false;
  for (const { character } of m.actors || []) {
    const head = character?._localOctolingHeadReady && character.bones?.head;
    if (!head) continue;
    const lids = head.getObjectByName?.('Eyelids_Model__M_Eyelids'), skin = lids?.material;
    const compile = (o) => arena.compile(o, G.camera, G.scene);
    if (skin?.alphaMap && (!creased || character.isLocal)) {
      const own = skin.map;
      try {
        skin.map = own ? null : skin.alphaMap;
        if (!creased) compile(lids);
        character.withAimFade?.(() => compile(lids));
        creased = true;
      } finally { skin.map = own; }
      character.withAimFade?.(() => compile(lids));
    }
    // Last, so that every material is left with the program it draws with now.
    compile(head);
  }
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
  const stopReason = () => gl?.isContextLost?.() ? 'context-lost'
    : !isCurrent() ? 'stale' : now() - start >= budgetMs ? 'budget' : null;
  const interrupted = stoppedReason => ({ warmed, stoppedReason,
    skipped: failed + new Set(programs.filter(p => !done.has(p))).size });
  for (;;) {
    let pending = 0;
    // info.programs は待っている間に増減する。毎周の写しで回る。
    for (const p of programs.slice()) {
      if (done.has(p)) continue;
      const reason = stopReason();
      if (reason) return interrupted(reason);
      if (!p || typeof p.getUniforms !== 'function') { failed++; done.add(p); continue; }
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

// Linking is not the end of a program's preparation: the driver still builds the
// final pipeline at the first draw that uses it (headless: 3 s for the native ink
// alone, on the first splat of the match). Draw three vertices of every linked
// program nothing has shown yet, through the normal frame, while loading.
const shown = (o) => {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
};
const listOf = (m) => (Array.isArray(m) ? m : [m]);
const isInk = (o) => typeof o.selectVisible === 'function' && !!o._painted;
const drawsNothing = (o, g) =>
  (o.isInstancedMesh && o.count === 0) ||
  (g.isInstancedBufferGeometry && g.instanceCount === 0) ||
  g.drawRange.count === 0 ||
  isInk(o);

function pipelineKey(renderer, o, material) {
  const parts = [];
  for (const m of listOf(material)) {
    const program = m && renderer.properties.get(m)?.currentProgram;
    // Never linked: nothing in this match has asked for it.
    if (!program) return null;
    parts.push(
      program.id, m.side, m.transparent, m.blending, m.depthWrite, m.depthTest,
      m.stencilWrite, m.colorWrite, m.polygonOffset
    );
  }
  for (const [name, a] of Object.entries(o.geometry.attributes))
    parts.push(name, a.itemSize, (a.array || a.data?.array)?.constructor.name, !!a.normalized);
  parts.push(!!o.isInstancedMesh, !!o.geometry.index);
  return parts.join();
}

export function collectFirstDraws(renderer, scene, actors = [], extras = null) {
  const jobs = new Map();
  const add = (o, material, own, character) => {
    // Dry draws override visibility and instance count. Leave cold roller
    // batches to the roster's upload queue. Shooter shares the same programs.
    if (o._iwDeferredInk && o.geometry.index?.array) return;
    const key = pipelineKey(renderer, o, material);
    if (key !== null && !jobs.has(key)) jobs.set(key, { o, material: own ? null : material, character });
  };
  const visit = (root, character, skip) =>
    root.traverse((o) => {
      if (skip?.(o) || !(o.isMesh || o.isPoints || o.isSprite) || !o.geometry || !o.material) return;
      if (character || root === extras || !shown(o) || o.frustumCulled || drawsNothing(o, o.geometry)) add(o, o.material, true, character);
    });
  // The ink comes first: it is the most expensive program and the first splat needs it.
  scene.traverse((o) => {
    if (isInk(o)) add(o, o.material, true);
  });
  // A tier change draws dithered twins of the tier materials for a moment.
  const twins = (character, faded) => {
    if (typeof character._ditherMat !== 'function') return;
    for (const set of character.lodSets || [])
      for (const o of set?.list || []) {
        if (!o.userData?.iwMat) continue;
        const own = o.material;
        try {
          for (let side = 0; side < 2; side++) {
            o.material = character._ditherMat(o.userData.iwMat, side);
            add(o, o.material, false, faded);
          }
        } finally {
          o.material = own;
        }
      }
  };
  // The caller may run out of time: start with what every match shows in its
  // first seconds (shots, splashes, swim film, ink edges), then the specials of
  // this roster, and leave the tier twins for last.
  const characters = actors.map((a) => a.character).filter((c) => c?.root);
  // Only the local player fades, and the match opens with the camera close behind.
  for (const c of characters) c.withAimFade?.(() => visit(c.root, c));
  const bodies = new Set();
  for (const c of characters) c.root.traverse((o) => bodies.add(o));
  // Hidden or empty objects cannot have been drawn yet; culled ones may have been.
  visit(scene, undefined, (o) => bodies.has(o) || (o.geometry && shown(o) && !drawsNothing(o, o.geometry)));
  if (extras) visit(extras);
  for (const c of characters) visit(c.root);
  visit(scene);
  for (const c of characters) twins(c);
  for (const c of characters) c.withAimFade?.(() => twins(c, c));
  return [...jobs.values()];
}

function drawJobs(jobs, render) {
  const undo = [];
  const set = (o, key, value) => {
    const old = o[key];
    if (old === value) return;
    undo.push(() => {
      o[key] = old;
    });
    o[key] = value;
  };
  try {
    for (const { o, material } of jobs) {
      const g = o.geometry, { start, count } = g.drawRange;
      if (material) set(o, 'material', material);
      for (let p = o; p; p = p.parent) set(p, 'visible', true);
      set(o, 'frustumCulled', false);
      undo.push(() => g.setDrawRange(start, count));
      g.setDrawRange(0, 3);
      if (o.isInstancedMesh && o.count === 0) set(o, 'count', 1);
      if (g.isInstancedBufferGeometry && g.instanceCount === 0) set(g, 'instanceCount', 1);
      if (isInk(o)) {
        // Unpainted ink selects no triangles just before its draw.
        const own = Object.getOwnPropertyDescriptor(o, 'selectVisible');
        undo.push(() => {
          if (own) Object.defineProperty(o, 'selectVisible', own);
          else delete o.selectVisible;
          o._lastViewValid = false;
          o._faceDirty = true;
        });
        o.selectVisible = () => {
          g.setDrawRange(0, 3);
          return 1;
        };
      }
    }
    render();
  } finally {
    while (undo.length) undo.pop()();
  }
}

// Count jobs that actually reach a Three draw with primitives, not jobs we
// merely asked R.render() to try. The CPU submission counter is not GPU timing
// or proof of GPU completion. No graphics state access, GL query or extra draw.
function observeWarmDraws(renderer, scene, jobs, submitted, draw) {
  const direct = renderer.renderBufferDirect;
  if (typeof direct !== 'function' || !renderer.info?.render) return draw();
  const candidates = new Map(jobs.map(job => [job.o, job]));
  const primitives = () => {
    const { triangles, lines, points } = renderer.info.render;
    return triangles + lines + points;
  };
  renderer.renderBufferDirect = function (camera, targetScene, geometry, material, object, group) {
    const job = targetScene === scene ? candidates.get(object) : null;
    const ownsMaterial = job && listOf(object.material).includes(material);
    if (!ownsMaterial) return direct.apply(this, arguments);
    const before = primitives();
    const result = direct.apply(this, arguments);
    if (primitives() > before) submitted.add(job);
    return result;
  };
  try { return draw(); }
  finally { renderer.renderBufferDirect = direct; }
}

// The ink stamps and their drying pass live in scenes of their own and draw into
// the ink atlases, so the first shot of a match built their pipelines. Draw them
// into a 4x4 target of the same format: a pipeline depends on the format, not on
// the size, and the real ink is never touched.
export function warmPaintDraws(renderer, paint, submitted = new Set()) {
  const detail = paint?.nativeDetail?.disposed ? null : paint?.nativeDetail;
  const transfer = paint?.[Symbol.for('inkwave.native-paint-transfer.state.v1')]?.warmMesh;
  const groups = [
    [paint?.rt, paint?.cam, [transfer || paint?.mesh, paint?.dryMesh]],
    [detail?.target, detail?.camera, [detail?.mesh, detail?._dryMesh]],
  ];
  const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace?.() || 0, mip = renderer.getActiveMipmapLevel?.() || 0;
  for (const [atlas, camera, meshes] of groups) {
    if (typeof atlas?.clone !== 'function' || !camera) continue;
    const target = atlas.clone();
    try {
      target.setSize(4, 4);
      target.texture.generateMipmaps = false;
      renderer.setRenderTarget(target);
      for (const o of meshes) {
        // Never linked: this match does not use it.
        if (!o || !renderer.properties.get(o.material)?.currentProgram) continue;
        const jobs = [{ o, material: null }];
        drawJobs(jobs, () => observeWarmDraws(renderer, o, jobs, submitted, () => renderer.render(o, camera)));
      }
    } finally {
      renderer.setRenderTarget(previous, face, mip);
      target.dispose();
    }
  }
  return submitted.size;
}

export async function warmFirstDraws(game, m, G, opts = {}) {
  const { budgetMs = 12000, perFrame = 8, isCurrent = () => true, now = defaultNow, warn = console.warn, wait } = opts;
  const renderer = G?.renderer, gl = renderer?.getContext?.();
  const usable = () =>
    isCurrent() && preparing(m) && !gl.isContextLost?.() &&
    renderer.domElement?.ownerDocument?.visibilityState !== 'hidden';
  if (!gl || !renderer.properties?.get || typeof game?.R?.render !== 'function' || !G.scene?.traverse || !usable())
    return { drawn: 0, skipped: 0 };
  const start = now(), pixel = new Uint8Array(4);
  const paintSubmitted = new Set();
  try { warmPaintDraws(renderer, G.paint, paintSubmitted); }
  catch (error) { warn('[inkwave] first ink draw warm', error); }
  // Special visuals are built at their first use and are not in the scene yet.
  const withKeepers = typeof G.withSpecialKeepers === 'function' ? G.withSpecialKeepers : (use) => use(null);
  const keepers = new Set();
  const jobs = withKeepers((extras) => {
    extras?.traverse((o) => keepers.add(o));
    return collectFirstDraws(renderer, G.scene, m.actors, extras);
  });
  const shadows = renderer.shadowMap;
  let cursor = 0;
  const submitted = new Set();
  while (cursor < jobs.length && usable() && now() - start < budgetMs) {
    // One frame can fade only one character and show one material per mesh.
    const { character } = jobs[cursor], batch = [];
    for (let i = cursor; i < jobs.length && batch.length < perFrame; i++) {
      const job = jobs[i];
      if (job.character !== character || batch.some(({ o }) => o === job.o)) break;
      batch.push(job);
    }
    cursor += batch.length;
    const draw = () => drawJobs(batch, () => {
      // Shots and special models also get their shadow program here.
      if (shadows && !character && batch.some(({ o }) => o.castShadow)) shadows.needsUpdate = true;
      observeWarmDraws(renderer, G.scene, batch, submitted, () => game.R.render());
    });
    try {
      if (character) character.withAimFade(draw);
      else if (batch.some(({ o }) => keepers.has(o))) withKeepers((extras) => {
        // Only this batch: layers, unlike visible, leave the children alone.
        const idle = [];
        extras.traverse((o) => {
          if (!o.layers || batch.some((job) => job.o === o)) return;
          idle.push([o.layers, o.layers.mask]);
          o.layers.mask = 0;
        });
        G.scene.add(extras);
        try { draw(); }
        finally {
          G.scene.remove(extras);
          for (const [layers, mask] of idle) layers.mask = mask;
        }
      });
      else draw();
      // Wait for the GPU here, not in the first frames of the match.
      const target = renderer.getRenderTarget();
      const face = renderer.getActiveCubeFace?.() || 0, mip = renderer.getActiveMipmapLevel?.() || 0;
      try {
        renderer.setRenderTarget(null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      } finally {
        renderer.setRenderTarget(target, face, mip);
      }
    } catch (error) {
      warn('[inkwave] first draw warm', error);
    }
    await wait();
  }
  // The shadow map may hold a warm-up triangle.
  if (shadows) shadows.needsUpdate = true;
  const drawn = submitted.size;
  return { drawn, paint: paintSubmitted.size, skipped: jobs.length - drawn, ms: Math.round(now() - start) };
}
