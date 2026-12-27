// Issue #642: use packed, unsigned RGB HDR for the mobile post target only
// when its output is nonnegative and the format is renderable on this WebGL
// context. The scene target remains RGBA16F.

export function composerGradeKeepsPackedTargetNonnegative(grade) {
  // This checks the environment-controlled Grade inputs. The remaining live
  // controls are bounded in main.js (uHurt approaches 0..0.8) and uFlash stays
  // at its zero default; the focused acceptance test pins those source facts.
  const lift = grade?.uLift ?? 0;
  const exposure = grade?.uExposure ?? 1;
  const vignette = grade?.uVignette ?? 0.22;
  const contrast = grade?.uContrast ?? 1.07;
  const saturation = grade?.uSat ?? 1.08;
  const vibrance = grade?.uVib ?? 0.12;
  if (!Number.isFinite(lift) || !Number.isFinite(exposure) || !Number.isFinite(vignette)
    || !Number.isFinite(contrast) || !Number.isFinite(saturation) || !Number.isFinite(vibrance)) return false;
  if (lift < 0 || exposure < 0 || vignette > 1) return false;
  // render() validates this on every frame, including live in-place grade
  // changes. Read scalars without allocating fallback, copied or work arrays.
  for (let i = 0; i < 2; i++) {
    const tint = i === 0 ? grade?.uShadowTint : grade?.uHighTint;
    if (tint == null) continue; // both authored fallback tints are finite and positive
    let x, y, z;
    if (Array.isArray(tint) || ArrayBuffer.isView(tint)) {
      if (tint.length !== 3) return false;
      x = tint[0]; y = tint[1]; z = tint[2];
    } else {
      x = tint.x; y = tint.y; z = tint.z;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
      || x < 0 || y < 0 || z < 0) return false;
  }

  return true;
}

function isRt2R11fExperimentEnabled(explicit) {
  if (typeof explicit === 'boolean') return explicit;
  if (typeof location === 'undefined' || typeof URLSearchParams !== 'function') return false;
  try {
    const values = new URLSearchParams(location.search).getAll('nativePerfExperiment');
    for (const raw of values) {
      for (const token of String(raw).split(',')) {
        if (token.trim() === 'rt2-r11f') return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function selectComposerTargetFormat(THREE, renderer, {
  touch = false,
  quality = null,
  samples = null,
  grade = null,
  screenFx = null,
  scenePackedExperiment = null,
} = {}) {
  const rgbaOptions = {
    format: THREE.RGBAFormat,
    type: THREE.HalfFloatType,
    samples,
    depthBuffer: true,
  };
  const fallback = (reason, canPack = false, scenePacked = false) => ({
    options: { ...rgbaOptions },
    mode: 'rgba16f',
    packed: false,
    canPack,
    scenePacked,
    reason,
  });

  if (!touch || samples !== 0 || !quality || quality.ao || quality.bloom) return fallback('profile-keeps-rgba16f');

  if (screenFx) {
    const shader = screenFx.material?.fragmentShader;
    const readsRgbOnlyAndWritesOpaque = typeof shader === 'string'
      && shader.includes('uniform float uLensOn;')
      && shader.includes('vec3 sceneTap(vec2 uv, vec2 ca)')
      && shader.includes('gl_FragColor = vec4(col, 1.0);');
    const diffuseSamples = typeof shader === 'string'
      ? [...shader.matchAll(/texture2D\(\s*tDiffuse\s*,[^)]*\)\s*(?:\.\s*(\w+))?/g)]
      : [];
    const samplesRgbOnly = diffuseSamples.length > 0
      && diffuseSamples.every((match) => ['r', 'g', 'b', 'rgb'].includes(match[1]));
    if (!readsRgbOnlyAndWritesOpaque || !samplesRgbOnly) return fallback('screenfx-output-not-proven');
  }

  if (typeof THREE.RGBFormat !== 'number' || typeof THREE.UnsignedInt101111Type !== 'number') {
    return fallback('packed-format-unavailable');
  }
  if (renderer?.capabilities?.isWebGL2 !== true) return fallback('webgl2-required');
  try {
    if (renderer.extensions?.has?.('EXT_color_buffer_float') !== true) return fallback('float-color-buffer-extension-missing');
  } catch {
    return fallback('float-color-buffer-extension-unavailable');
  }

  let gl;
  try {
    gl = renderer.getContext?.();
  } catch {
    return fallback('framebuffer-probe-unavailable');
  }
  if (!gl || typeof gl.checkFramebufferStatus !== 'function'
    || typeof renderer.getRenderTarget !== 'function'
    || typeof renderer.initRenderTarget !== 'function'
    || typeof renderer.setRenderTarget !== 'function') {
    return fallback('framebuffer-probe-unavailable');
  }

  const cache = selectComposerTargetFormat._probeCache || (selectComposerTargetFormat._probeCache = new WeakMap());
  let framebufferComplete = false;
  if (cache.has(gl)) {
    framebufferComplete = cache.get(gl);
  } else {
    let previous, previousFace, previousMip;
    try {
      previous = renderer.getRenderTarget();
      previousFace = renderer.getActiveCubeFace?.() ?? 0;
      previousMip = renderer.getActiveMipmapLevel?.() ?? 0;
    } catch {
      return fallback('framebuffer-probe-unavailable');
    }
    let probe = null;

    try {
      probe = new THREE.WebGLRenderTarget(1, 1, {
        format: THREE.RGBFormat,
        type: THREE.UnsignedInt101111Type,
        samples: 0,
        depthBuffer: false,
      });
      renderer.initRenderTarget(probe);
      renderer.setRenderTarget(probe);
      framebufferComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    } catch {
      framebufferComplete = false;
    } finally {
      try {
        renderer.setRenderTarget(previous, previousFace, previousMip);
      } catch {
        // The context may already be lost; disposing the probe still releases its
        // Three.js-side references and the next restored renderer can retry.
      }
      try {
        probe?.dispose();
      } catch {
        // A lost context can make the renderer's disposal event fail as well.
      }
    }
    if (!gl.isContextLost?.()) {
      cache.set(gl, framebufferComplete);
      const canvas = gl?.canvas || renderer?.domElement;
      canvas?.addEventListener?.('webglcontextlost', () => cache.delete(gl), { once: true });
    }
  }

  if (!framebufferComplete) return fallback('packed-framebuffer-incomplete');
  const scenePacked = isRt2R11fExperimentEnabled(scenePackedExperiment);
  if (!composerGradeKeepsPackedTargetNonnegative(grade)) return fallback('grade-can-output-negative-rgb', true, scenePacked);
  // RGB-only is necessary but not sufficient: ScreenFX's distortion, damage
  // and color transforms amplify packed HDR rounding beyond the existing
  // image tolerance. Keep full precision only while that pass contributes.
  // canPack stays true so an idle frame restores the smaller target pair.
  if (screenFx?.enabled) return fallback('active-screenfx-keeps-rgba16f', true, scenePacked);

  return {
    options: {
      format: THREE.RGBFormat,
      type: THREE.UnsignedInt101111Type,
      samples,
      depthBuffer: true,
    },
    mode: scenePacked ? 'r11f-grade-and-scene' : 'mixed-r11f-grade-rgba16f-scene',
    packed: true,
    canPack: true,
    scenePacked,
    reason: 'webgl2-fbo-complete',
  };
}

function installNonMsaaBloomComposite(THREE, pass) {
  if (!pass || pass._nonMsaaBloomCompositeInstalled) return pass;
  if (typeof pass.render !== 'function' || !pass.blendMaterial || !pass.copyUniforms
    || !pass.renderTargetBright || !Array.isArray(pass.renderTargetsHorizontal)
    || !pass.compositeMaterial) {
    return pass;
  }
  pass._nonMsaaBloomCompositeInstalled = true;

  const originalRender = pass.render;
  const originalDispose = pass.dispose;
  const blurDirX = pass.constructor?.BlurDirectionX || new THREE.Vector2(1, 0);
  const blurDirY = pass.constructor?.BlurDirectionY || new THREE.Vector2(0, 1);

  const compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tBase: { value: null },
      tDiffuse: { value: null },
      opacity: { value: 1.0 },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tBase;
      uniform sampler2D tDiffuse;
      uniform float opacity;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D( tBase, vUv ) + opacity * texture2D( tDiffuse, vUv );
      }`,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    transparent: false,
  });
  pass._nonMsaaBloomCompositeMaterial = compositeMaterial;

  pass.render = function (renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    if (!(readBuffer?.samples > 0) || this.renderToScreen || !writeBuffer) {
      this.needsSwap = false;
      return originalRender.call(this, renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    }

    this.needsSwap = true;

    renderer.getClearColor(this._oldClearColor);
    this._oldClearAlpha = renderer.getClearAlpha();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    renderer.setClearColor(this.clearColor, 0);

    if (maskActive) renderer.state.buffers.stencil.setTest(false);

    // 1. Extract Bright Areas
    this.highPassUniforms['tDiffuse'].value = readBuffer.texture;
    this.highPassUniforms['luminosityThreshold'].value = this.threshold;
    this._fsQuad.material = this.materialHighPassFilter;

    renderer.setRenderTarget(this.renderTargetBright);
    renderer.clear();
    this._fsQuad.render(renderer);

    // 2. Blur All the mips progressively
    let inputRenderTarget = this.renderTargetBright;

    for (let i = 0; i < this.nMips; i++) {
      this._fsQuad.material = this.separableBlurMaterials[i];

      this.separableBlurMaterials[i].uniforms['colorTexture'].value = inputRenderTarget.texture;
      this.separableBlurMaterials[i].uniforms['direction'].value = blurDirX;
      renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
      renderer.clear();
      this._fsQuad.render(renderer);

      this.separableBlurMaterials[i].uniforms['colorTexture'].value = this.renderTargetsHorizontal[i].texture;
      this.separableBlurMaterials[i].uniforms['direction'].value = blurDirY;
      renderer.setRenderTarget(this.renderTargetsVertical[i]);
      renderer.clear();
      this._fsQuad.render(renderer);

      inputRenderTarget = this.renderTargetsVertical[i];
    }

    // 3. Composite All the mips
    this._fsQuad.material = this.compositeMaterial;
    this.compositeMaterial.uniforms['bloomStrength'].value = this.strength;
    this.compositeMaterial.uniforms['bloomRadius'].value = this.radius;
    this.compositeMaterial.uniforms['bloomTintColors'].value = this.bloomTintColors;

    renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
    renderer.clear();
    this._fsQuad.render(renderer);

    // 4. Composite bloom over base into non-MSAA writeBuffer with NoBlending
    compositeMaterial.uniforms.tBase.value = readBuffer.texture;
    compositeMaterial.uniforms.tDiffuse.value = this.renderTargetsHorizontal[0].texture;
    compositeMaterial.uniforms.opacity.value = this.copyUniforms?.opacity?.value ?? 1.0;
    this._fsQuad.material = compositeMaterial;

    if (maskActive) renderer.state.buffers.stencil.setTest(true);

    renderer.setRenderTarget(writeBuffer);
    this._fsQuad.render(renderer);

    // Restore renderer settings
    renderer.setClearColor(this._oldClearColor, this._oldClearAlpha);
    renderer.autoClear = oldAutoClear;
  };

  pass.dispose = function (...args) {
    compositeMaterial.dispose();
    return originalDispose?.apply(this, args);
  };

  return pass;
}

function floorComposerTargetSetSize(rt) {
  if (!rt || typeof rt.setSize !== 'function' || rt._iwFlooredSetSize) return rt;
  const origSetSize = rt.setSize;
  rt._iwFlooredSetSize = true;
  rt.setSize = function (width, height, depth) {
    return origSetSize.call(this, Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), depth);
  };
  return rt;
}

function installFlooredComposerTargets(composer) {
  if (!composer) return;
  floorComposerTargetSetSize(composer.renderTarget1);
  floorComposerTargetSetSize(composer.renderTarget2);
  if (typeof composer.reset === 'function' && !composer._iwFlooredReset) {
    const origReset = composer.reset;
    composer._iwFlooredReset = true;
    composer.reset = function (...args) {
      const value = origReset.apply(this, args);
      for (const rt of [this.renderTarget1, this.renderTarget2]) {
        floorComposerTargetSetSize(rt);
        if (rt && (!Number.isInteger(rt.width) || !Number.isInteger(rt.height))) {
          rt.setSize(rt.width, rt.height);
        }
      }
      return value;
    };
  }
}

export function configureComposerColorTargets(THREE, composer, selection) {
  installFlooredComposerTargets(composer);
  // The first target receives fullscreen colour passes only. Multisampling
  // that target adds storage and resolves without antialiasing any geometry;
  // retain MSAA on the scene target, where silhouettes actually need it.
  const sceneSamples = composer?.renderTarget2?.samples || 0;
  const nativeInkStencil=!!selection?.nativeInkStencil;
  const scenePacked = !!(selection?.scenePacked && !sceneSamples);
  if (!selection?.packed && !selection?.canPack && !scenePacked && !sceneSamples && !nativeInkStencil) return composer;

  // RenderPass must write the scene to target2; Grade writes to target1.
  // ScreenFX, when enabled, writes back to target2 (or postTarget2 when MSAA
  // is active so no post-pass ever writes back into the MSAA scene target).
  // Output can also write to target1 before FXAA: the current Neutral/sRGB
  // output stays nonnegative for nonnegative inputs, and FXAA reads RGB only.
  // Preserve scene RGB/alpha in HalfFloat regardless of the preceding frame's
  // enabled-pass swap count (unless opted into the rt2-r11f experiment).
  const sceneTarget = composer?.renderTarget2;
  if (!sceneTarget?.texture) throw new TypeError('composer read target is unavailable');
  const sceneFormat = scenePacked ? THREE.RGBFormat : THREE.RGBAFormat;
  const sceneType = scenePacked ? THREE.UnsignedInt101111Type : THREE.HalfFloatType;
  // This target receives fullscreen color passes only; the forced scene role
  // below keeps all geometry/depth writes on target2, including after swaps.
  // Low/medium touch WebKit has a fullscreen varying-interpolation difference on
  // color-only RGBA8 FBOs. Preserve legacy output by reserving the attachment
  // for that generation, not allocating/discarding it on each swim transition.
  const reservedPostDepth = selection?.reservePostDepth === true;
  composer.renderTarget1.depthBuffer = reservedPostDepth;
  composer.renderTarget1._iwReservedPostDepth = reservedPostDepth;
  composer.renderTarget1.samples = 0;
  composer.renderTarget1.stencilBuffer = false;
  const configureScene = (target) => {
    target.depthBuffer = true;
    target.samples = sceneSamples;
    target.stencilBuffer = nativeInkStencil;
    target.texture.format = sceneFormat;
    target.texture.type = sceneType;
    // Geometry uses multisampled depth and stencil, including the native ink
    // mask. The next pass samples only color. GTAO draws its own depth.
    if (sceneSamples > 0 && !target.depthTexture) {
      target.resolveDepthBuffer = false;
      target.resolveStencilBuffer = false;
      target._iwSceneColorOnlyResolve = true;
    }
  };
  configureScene(sceneTarget);

  let postTarget2 = null;
  if (sceneSamples > 0) {
    const ensurePostTarget2 = () => {
      if (!postTarget2) {
        postTarget2 = new THREE.WebGLRenderTarget(
          composer.renderTarget1.width,
          composer.renderTarget1.height,
          {
            format: THREE.RGBAFormat,
            type: THREE.HalfFloatType,
            samples: 0,
            depthBuffer: false,
            stencilBuffer: false,
          },
        );
        if (postTarget2.texture) postTarget2.texture.name = 'EffectComposer.postTarget2';
      }
      return postTarget2;
    };

    if (Array.isArray(composer.passes)) {
      for (const pass of composer.passes) installNonMsaaBloomComposite(THREE, pass);
    }
    if (typeof composer.addPass === 'function') {
      const addPass = composer.addPass;
      composer.addPass = function (pass, ...rest) {
        installNonMsaaBloomComposite(THREE, pass);
        return addPass.call(this, pass, ...rest);
      };
    }
    if (typeof composer.insertPass === 'function') {
      const insertPass = composer.insertPass;
      composer.insertPass = function (pass, index, ...rest) {
        installNonMsaaBloomComposite(THREE, pass);
        return insertPass.call(this, pass, index, ...rest);
      };
    }
    if (typeof composer.swapBuffers === 'function') {
      const swapBuffers = composer.swapBuffers;
      composer.swapBuffers = function (...args) {
        const result = swapBuffers.apply(this, args);
        if (this.writeBuffer === this.renderTarget2) {
          this.writeBuffer = ensurePostTarget2();
        }
        return result;
      };
    }
    if (typeof composer.setSize === 'function') {
      const setSize = composer.setSize;
      composer.setSize = function (...args) {
        const result = setSize.apply(this, args);
        if (postTarget2) {
          postTarget2.setSize(this.renderTarget1.width, this.renderTarget1.height);
        }
        return result;
      };
    }
    if (typeof composer.dispose === 'function') {
      const dispose = composer.dispose;
      composer.dispose = function (...args) {
        if (postTarget2) {
          postTarget2.dispose();
          postTarget2 = null;
        }
        return dispose.apply(this, args);
      };
    }
  }

  // Native reset() clones target1 for both replacements. Reapply the semantic
  // roles before either new target can acquire GPU storage.
  if (typeof composer.reset === 'function') {
    const reset = composer.reset;
    composer.reset = function (...args) {
      const value = reset.apply(this, args);
      this.renderTarget1.depthBuffer = reservedPostDepth;
      this.renderTarget1._iwReservedPostDepth = reservedPostDepth;
      this.renderTarget1.samples = 0;
      this.renderTarget1.stencilBuffer = false;
      configureScene(this.renderTarget2);
      floorComposerTargetSetSize(this.renderTarget1);
      floorComposerTargetSetSize(this.renderTarget2);
      if (postTarget2) {
        postTarget2.dispose();
        postTarget2 = null;
      }
      return value;
    };
  }
  // Pass enablement changes swap parity. Restore the semantic target roles
  // each frame so the scene never moves into the unsigned packed target.
  const render = composer.render;
  composer.render = function (...args) {
    this.writeBuffer = this.renderTarget1;
    this.readBuffer = this.renderTarget2;
    return render.apply(this, args);
  };
  return composer;
}

// Private build-time helper, injected into the renderer with the other format
// controls. Reuse all passes/programs and the scene target on a precision edge.
function updateComposerTargetPrecision(THREE, composer, packed) {
  const target = composer?.renderTarget1;
  if (!target || !composer.renderTarget2) return; // a lazy generation selects on creation
  const format = packed ? THREE.RGBFormat : THREE.RGBAFormat;
  const type = packed ? THREE.UnsignedInt101111Type : THREE.HalfFloatType;
  if (target.texture.format === format && target.texture.type === type) return;
  target.dispose();
  target.texture.format = format;
  target.texture.type = type;
}

const BASELINE_TARGET =
  '    const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)), { type: THREE.HalfFloatType, samples });';
const LAZY_TARGET_OPTIONS = '        { type: THREE.HalfFloatType, samples });';
const RENDER_GRADE_ANCHOR =
  '    const gr = G.env && G.env.grade;\n    if (gr && gr !== this._gradeSrc && this.grade) {';
const RENDER_GRADE_GUARD =
  '    const nativeInkStencil = !!G.level?.native;\n' +
  '    if (!!this._nativeInkStencil !== nativeInkStencil) {\n' +
  '      this._nativeInkStencil = nativeInkStencil;\n' +
  '      this._buildComposer();\n' +
  '    }\n' +
  '    const gr = G.env && G.env.grade;\n' +
  '    const gradeCanUsePackedTarget = this._composerPackedCapable ? (composerGradeKeepsPackedTargetNonnegative(gr) && !this.extraPass?.enabled) : false;\n' +
  '    if (this._composerPackedCapable && this._composerUsesPackedTarget !== gradeCanUsePackedTarget) {\n' +
  '      this._composerUsesPackedTarget = gradeCanUsePackedTarget;\n' +
  '      if (!this._composerPostTargetSrgb8) updateComposerTargetPrecision(THREE, this.composer, gradeCanUsePackedTarget);\n' +
  '    }\n' +
  '    if (gr && gr !== this._gradeSrc && this.grade) {';

const HELPER_ANCHOR = 'const BLOOM = [0.28, 0.45, 2.4];';
const HELPER_SOURCE = `${composerGradeKeepsPackedTargetNonnegative.toString()}\n\n${isRt2R11fExperimentEnabled.toString()}\n\n${selectComposerTargetFormat.toString()}\n\n${installNonMsaaBloomComposite.toString()}\n\n${floorComposerTargetSetSize.toString()}\n\n${installFlooredComposerTargets.toString()}\n\n${configureComposerColorTargets.toString()}\n\n${updateComposerTargetPrecision.toString()}\n\n`;

const DIRECT_TARGET =
  '    const composerColorTarget = selectComposerTargetFormat(THREE, r, {\n' +
  '      touch: this.mobile.touch, quality: q, samples, grade: G.env?.grade, screenFx: this.extraPass,\n' +
  '    });\n' +
  '    this._composerPackedCapable = composerColorTarget.canPack;\n' +
  '    this._composerUsesPackedTarget = composerColorTarget.packed;\n' +
  '    const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)), composerColorTarget.options);';

const BASELINE_COMPOSER = '    const comp = (this.composer = new EffectComposer(r, rt));';
const RESERVE_TOUCH_WEBKIT_DEPTH =
  "composerColorTarget.reservePostDepth = !!(composerColorTarget.canPack && this.mobile.touch && (this.settings?.quality === 'low' || this.settings?.quality === 'medium') && (globalThis.navigator?.vendor === 'Apple Computer, Inc.'));";
const CONFIGURED_COMPOSER =
  `${BASELINE_COMPOSER}\n    composerColorTarget.nativeInkStencil = !!this._nativeInkStencil;\n    ${RESERVE_TOUCH_WEBKIT_DEPTH}\n    configureComposerColorTargets(THREE, comp, composerColorTarget);`;

const LAZY_TARGET =
  '        const composerColorTarget = selectComposerTargetFormat(THREE, r, {\n' +
  '          touch: this.mobile.touch, quality: q, samples, grade: G.env?.grade, screenFx: this.extraPass,\n' +
  '        });\n' +
  '        this._composerPackedCapable = composerColorTarget.canPack;\n' +
  '        this._composerUsesPackedTarget = composerColorTarget.packed;\n' +
  '        const rt = new THREE.WebGLRenderTarget(\n' +
  '          Math.max(1, Math.floor(state.width * state.pixelRatio)), Math.max(1, Math.floor(state.height * state.pixelRatio)),\n' +
  '          composerColorTarget.options);';
const LAZY_COMPOSER_ANCHOR = '      const composer = new EffectComposer(r, rt);';
const CONFIGURED_LAZY_COMPOSER =
  `${LAZY_COMPOSER_ANCHOR}\n      composerColorTarget.nativeInkStencil = !!this._nativeInkStencil;\n      ${RESERVE_TOUCH_WEBKIT_DEPTH}\n      configureComposerColorTargets(THREE, composer, composerColorTarget);`;

export function adaptComposerFormat(rel, code, once) {
  if (rel !== 'src/core/renderer.js') return code;

  code = once(code, HELPER_ANCHOR, `${HELPER_SOURCE}${HELPER_ANCHOR}`, '#642 packed composer format helper');
  if (code.includes(BASELINE_TARGET)) {
    code = once(code, BASELINE_TARGET, DIRECT_TARGET, '#642 mobile packed composer target');
    code = once(code, BASELINE_COMPOSER, CONFIGURED_COMPOSER, '#642 HalfFloat scene-read composer target');
  } else {
    const lazyTarget =
      '      const rt = new THREE.WebGLRenderTarget(\n' +
      '        Math.max(1, Math.floor(state.width * state.pixelRatio)), Math.max(1, Math.floor(state.height * state.pixelRatio)),\n' +
      LAZY_TARGET_OPTIONS;
    code = once(code, lazyTarget, LAZY_TARGET, '#642 packed format after lazy composer adapter');
    code = once(code, LAZY_COMPOSER_ANCHOR, CONFIGURED_LAZY_COMPOSER, '#642 HalfFloat scene-read lazy target');
  }
  return once(code, RENDER_GRADE_ANCHOR, RENDER_GRADE_GUARD, '#642 negative-grade HalfFloat fallback');
}
