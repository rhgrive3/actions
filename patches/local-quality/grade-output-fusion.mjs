// Fuse OutputPass (tone mapping + sRGB transfer) into the last active linear
// fullscreen pass:
//   1. extraPass (ScreenFX) disabled:
//        Grade+Out (1 pass) -> FXAA
//   2. extraPass (ScreenFX) enabled & single-tap (no radial blur / chroma / lens / flood):
//        Grade+ScreenFX+Out (1 pass, Grade pass disabled) -> FXAA
//   3. extraPass (ScreenFX) enabled & multi-tap / refraction:
//        Grade -> ScreenFX+Out (2 passes) -> FXAA
// Keeps all passes in composer.passes (preserving pass array identity) and
// mirrors Three.js OutputPass tone-mapping & color-space defines dynamically
// for zero visual difference across all quality presets.
import * as THREE from 'three';

const FUSED_VERTEX_SHADER = /* glsl */`
precision highp float;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;

attribute vec3 position;
attribute vec2 uv;

varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const EXTRA_VERTEX_SHADER = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const OUTPUT_TRANSFER_GLSL = /* glsl */`
      // tone mapping
      #ifdef LINEAR_TONE_MAPPING
        gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );
      #elif defined( REINHARD_TONE_MAPPING )
        gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );
      #elif defined( CINEON_TONE_MAPPING )
        gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );
      #elif defined( ACES_FILMIC_TONE_MAPPING )
        gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );
      #elif defined( AGX_TONE_MAPPING )
        gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );
      #elif defined( NEUTRAL_TONE_MAPPING )
        gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );
      #elif defined( CUSTOM_TONE_MAPPING )
        gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );
      #endif

      // color space
      #ifdef SRGB_TRANSFER
        gl_FragColor = sRGBTransferOETF( gl_FragColor );
      #endif
      #ifdef FXAA_LUMA_ALPHA
        gl_FragColor.a = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
      #else
        gl_FragColor.a = 1.0;
      #endif`;

const INLINE_GRADE_GLSL = /* glsl */`
uniform float gSat;
uniform float gVib;
uniform float gContrast;
uniform vec3 gShadowTint;
uniform vec3 gHighTint;
uniform float gLift;
uniform float gExposure;
uniform float gVignette;
uniform float gHurt;
uniform float gFlash;
uniform float gAspect;

vec3 iwApplyGrade(vec3 c, vec2 gUv) {
  if (gExposure != 1.0) c *= gExposure;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float chroma = (mx - mn) / max(mx, 1e-4);
  c = max(mix(vec3(l), c, gSat + gVib * (1.0 - smoothstep(0.1, 0.7, chroma))), 0.0);
  if (gContrast != 1.0) c = 0.18 * pow(max(c, vec3(1e-6)) / 0.18, vec3(gContrast)) + gLift;
  else c = max(c, vec3(1e-6)) + gLift;
  float lt = smoothstep(0.015, 0.55, l);
  c *= mix(vec3(1.0), mix(gShadowTint, gHighTint, lt), 1.0 - 0.85 * smoothstep(0.35, 0.8, chroma));
  if (gVignette > 0.0 || gHurt > 0.0) {
    vec2 gq = (gUv - 0.5) * vec2(gAspect, 1.0);
    float gr = length(gq);
    if (gVignette > 0.0) c *= 1.0 - gVignette * smoothstep(0.55, 1.25, gr);
    if (gHurt > 0.0) {
      float glum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(c, vec3(glum), gHurt * 0.45);
      c *= 1.0 - gHurt * 0.25 * smoothstep(0.4, 1.2, gr);
    }
  }
  if (gFlash != 0.0) c += gFlash;
  return c;
}
`;

const GRADE_UNIFORM_MAP = [
  ['gSat', 'uSat'],
  ['gVib', 'uVib'],
  ['gContrast', 'uContrast'],
  ['gShadowTint', 'uShadowTint'],
  ['gHighTint', 'uHighTint'],
  ['gLift', 'uLift'],
  ['gExposure', 'uExposure'],
  ['gVignette', 'uVignette'],
  ['gHurt', 'uHurt'],
  ['gFlash', 'uFlash'],
  ['gAspect', 'uAspect'],
];

export function buildOutputDefines(renderer, fxaaEnabled = false) {
  const defines = {};
  const cs = renderer?.outputColorSpace;
  const tm = renderer?.toneMapping;
  if (THREE.ColorManagement.getTransfer(cs) === THREE.SRGBTransfer) {
    defines.SRGB_TRANSFER = '';
  }
  if (tm === THREE.LinearToneMapping) defines.LINEAR_TONE_MAPPING = '';
  else if (tm === THREE.ReinhardToneMapping) defines.REINHARD_TONE_MAPPING = '';
  else if (tm === THREE.CineonToneMapping) defines.CINEON_TONE_MAPPING = '';
  else if (tm === THREE.ACESFilmicToneMapping) defines.ACES_FILMIC_TONE_MAPPING = '';
  else if (tm === THREE.AgXToneMapping) defines.AGX_TONE_MAPPING = '';
  else if (tm === THREE.NeutralToneMapping) defines.NEUTRAL_TONE_MAPPING = '';
  else if (tm === THREE.CustomToneMapping) defines.CUSTOM_TONE_MAPPING = '';
  if (fxaaEnabled) defines.FXAA_LUMA_ALPHA = '';
  return defines;
}

function buildFusedFragmentWithAnchor(linearFragmentShader, anchor, prefix) {
  if (typeof linearFragmentShader !== 'string') return null;
  const at = linearFragmentShader.indexOf(anchor);
  if (at < 0 || linearFragmentShader.indexOf(anchor, at + anchor.length) !== -1) return null;
  const tail = `${anchor}\n${OUTPUT_TRANSFER_GLSL}`;
  const body = linearFragmentShader.slice(0, at) + tail + linearFragmentShader.slice(at + anchor.length);
  return `${prefix}${body}`;
}

export function buildFusedFragmentShader(linearFragmentShader) {
  return buildFusedFragmentWithAnchor(
    linearFragmentShader,
    'gl_FragColor = c;',
    'precision highp float;\n#include <tonemapping_pars_fragment>\n#include <colorspace_pars_fragment>\n',
  );
}

// ScreenFX uses fwidth()/dFdx()/dFdy(), so its fused pass must remain a
// ShaderMaterial (auto-upgraded to GLSL3 in WebGL2). ShaderMaterial already
// injects precision and colorspace_pars_fragment; with toneMapped: false it
// never auto-injects tonemapping_pars_fragment, so we include it once here.
export function buildExtraOutputFragmentShader(linearFragmentShader) {
  if (typeof linearFragmentShader !== 'string' || linearFragmentShader.includes('#include <tonemapping_pars_fragment>')) {
    return null;
  }
  return buildFusedFragmentWithAnchor(
    linearFragmentShader,
    'gl_FragColor = vec4(col, 1.0);',
    '#include <tonemapping_pars_fragment>\n',
  );
}

const EXTRA_REFRACTION_REPLACEMENTS = [
  ['col /= float(max(uTaps, 1));', 'col = iwApplyGrade(col / float(max(uTaps, 1)), uv);'],
  ['vec3 behind = texture2D(tDiffuse, vUv + n.xy * 0.03).rgb;', 'vec3 behind = iwApplyGrade(texture2D(tDiffuse, vUv + n.xy * 0.03).rgb, vUv + n.xy * 0.03);'],
  ['vec3 refr = texture2D(tDiffuse, vUv - n.xy * 0.07).rgb;', 'vec3 refr = iwApplyGrade(texture2D(tDiffuse, vUv - n.xy * 0.07).rgb, vUv - n.xy * 0.07);'],
  ['vec3 refr = texture2D(tDiffuse, vUv - n.xy * 0.09).rgb;', 'vec3 refr = iwApplyGrade(texture2D(tDiffuse, vUv - n.xy * 0.09).rgb, vUv - n.xy * 0.09);'],
];

export function buildExtraGradeOutputFragmentShader(linearFragmentShader) {
  const withOutput = buildExtraOutputFragmentShader(linearFragmentShader);
  if (!withOutput) return null;
  const tapAnchor = 'col = sceneTap(uv, ca);';
  const at = withOutput.indexOf(tapAnchor);
  if (at < 0 || withOutput.indexOf(tapAnchor, at + tapAnchor.length) !== -1) return null;
  let replaced = `${withOutput.slice(0, at)}col = iwApplyGrade(sceneTap(uv, ca), uv);${withOutput.slice(at + tapAnchor.length)}`;
  for (const [from, to] of EXTRA_REFRACTION_REPLACEMENTS) {
    const idx = replaced.indexOf(from);
    if (idx >= 0 && replaced.indexOf(from, idx + from.length) === -1) {
      replaced = `${replaced.slice(0, idx)}${to}${replaced.slice(idx + from.length)}`;
    }
  }
  return `${INLINE_GRADE_GLSL}\n${replaced}`;
}

function canFuseGradeIntoExtra(u, coversAll = false) {
  if (!u) return false;
  if (coversAll) return true;
  return (u.uSpeed?.value || 0) <= 0.001
    && (u.uBlast?.value || 0) <= 0.001
    && (u.uChroma?.value || 0) <= 0.0005
    && (u.uLensOn?.value || 0) <= 0.5
    && (u.uFlood?.value?.w || 0) <= 0.001;
}

function syncPostTargetSrgb8(owner, useSrgb8) {
  const comp = owner?.composer;
  const rt1 = comp?.renderTarget1;
  const rt2 = comp?.renderTarget2;
  // The low/medium WebKit compatibility attachment changes only geometry-irrelevant
  // depth storage. Keep its stock sRGB8 color precision and fusion policy.
  if (!rt1 || !rt2 || rt1 === rt2 || (rt1.depthBuffer && !rt1._iwReservedPostDepth)) return;
  if (useSrgb8) {
    if (rt1.texture.type !== THREE.UnsignedByteType || rt1.texture.format !== THREE.RGBAFormat) {
      rt1.dispose?.();
      rt1.texture.format = THREE.RGBAFormat;
      rt1.texture.type = THREE.UnsignedByteType;
    }
    owner._composerPostTargetSrgb8 = true;
  } else if (owner._composerPostTargetSrgb8) {
    owner._composerPostTargetSrgb8 = false;
    if (rt1.texture.type === THREE.UnsignedByteType) {
      const packed = !!owner._composerUsesPackedTarget;
      rt1.dispose?.();
      rt1.texture.format = packed ? THREE.RGBFormat : THREE.RGBAFormat;
      rt1.texture.type = packed ? THREE.UnsignedInt101111Type : THREE.HalfFloatType;
    }
  }
}

function disposeExtraOutputFusion(owner) {
  const prevPass = owner?._extraPassRef;
  const linear = owner?._extraLinearMat;
  const fused = owner?._extraOutputMat;
  const gradeFused = owner?._extraGradeOutputMat;
  if (prevPass && linear) {
    if (prevPass.material === fused || prevPass.material === gradeFused) prevPass.material = linear;
    if (prevPass._fsQuad && (prevPass._fsQuad.material === fused || prevPass._fsQuad.material === gradeFused)) {
      prevPass._fsQuad.material = linear;
    }
  }
  if (fused && fused !== linear) fused.dispose?.();
  if (gradeFused && gradeFused !== linear && gradeFused !== fused) gradeFused.dispose?.();
  if (owner) {
    owner._extraPassRef = null;
    owner._extraLinearMat = null;
    owner._extraOutputMat = null;
    owner._extraGradeOutputMat = null;
    owner._extraOutputState = null;
  }
}

function ensureExtraOutputFusion(owner) {
  const extra = owner?.extraPass;
  if (owner._extraPassRef && owner._extraPassRef !== extra) {
    disposeExtraOutputFusion(owner);
  }
  if (!extra || !owner?.renderer) return false;
  if (owner._extraPassRef === extra) return !!owner._extraOutputMat;
  const rawMat = extra.material;
  const linearMat = rawMat?._iwFusedExtraMat ? (extra._iwLinearMat || null) : rawMat;
  if (linearMat && !linearMat._iwFusedExtraMat) {
    extra._iwLinearMat = linearMat;
  }
  const uniforms = extra.uniforms || linearMat?.uniforms;
  const fusedFragment = linearMat ? buildExtraOutputFragmentShader(linearMat.fragmentShader) : null;
  owner._extraPassRef = extra;
  owner._extraLinearMat = linearMat || null;
  if (!uniforms || !fusedFragment) {
    owner._extraOutputMat = null;
    owner._extraGradeOutputMat = null;
    owner._extraOutputState = null;
    return false;
  }
  if (!uniforms.toneMappingExposure) {
    uniforms.toneMappingExposure = { value: owner.renderer.toneMappingExposure ?? 1.0 };
  }
  const fxaaEnabled = !!owner.fxaa?.enabled;
  const defines = { ...(linearMat.defines || {}), ...buildOutputDefines(owner.renderer, fxaaEnabled) };
  const vertexShader = linearMat.vertexShader || EXTRA_VERTEX_SHADER;
  const fusedMat = new THREE.ShaderMaterial({
    name: 'ScreenFXOutputShader',
    uniforms,
    defines,
    vertexShader,
    fragmentShader: fusedFragment,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
  fusedMat._iwFusedExtraMat = true;
  owner._extraOutputMat = fusedMat;

  // Build single-pass Grade+ScreenFX+Out shader when GradeShader uniforms are available.
  const gradeUniforms = owner.grade?.uniforms || owner._gradeLinearMat?.uniforms;
  const gradeFusedFragment = gradeUniforms && GRADE_UNIFORM_MAP.every(([, src]) => gradeUniforms[src])
    ? buildExtraGradeOutputFragmentShader(linearMat.fragmentShader)
    : null;
  if (gradeFusedFragment) {
    const mergedUniforms = { ...uniforms };
    for (const [dst, src] of GRADE_UNIFORM_MAP) mergedUniforms[dst] = gradeUniforms[src];
    owner._extraGradeOutputMat = new THREE.ShaderMaterial({
      name: 'GradeScreenFXOutputShader',
      uniforms: mergedUniforms,
      defines: { ...defines },
      vertexShader,
      fragmentShader: gradeFusedFragment,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
    owner._extraGradeOutputMat._iwFusedExtraMat = true;
    owner._extraGradeCoversAll = EXTRA_REFRACTION_REPLACEMENTS.every(([, to]) => gradeFusedFragment.includes(to));
  } else {
    owner._extraGradeOutputMat = null;
    owner._extraGradeCoversAll = false;
  }

  owner._extraOutputState = {
    outputColorSpace: owner.renderer.outputColorSpace,
    toneMapping: owner.renderer.toneMapping,
    taps: linearMat.defines?.TAPS,
    fxaaEnabled,
  };
  return true;
}

// The screen-effect pass is off until the first hit or ink splash. Return the
// materials it will then draw with, so match loading can compile them.
function extraOutputWarmMaterialsMethod() {
  if (!this.extraPass || !ensureExtraOutputFusion(this)) return [];
  // The two-pass shader is only for effects the one-pass shader cannot take.
  const fused = this._extraGradeOutputMat;
  return (fused && this._extraGradeCoversAll ? [fused] : [fused, this._extraOutputMat]).filter(Boolean);
}

function syncGradeOutputFusionMethod() {
  return syncGradeOutputFusion(this);
}

export function setupGradeOutputFusion(owner) {
  if (!owner?.grade?.material || !owner?.outputPass || !owner?.renderer) return false;
  const linearMat = owner.grade.material;
  const uniforms = owner.grade.uniforms || linearMat.uniforms;
  if (!uniforms) return false;
  if (!uniforms.toneMappingExposure) {
    uniforms.toneMappingExposure = { value: owner.renderer.toneMappingExposure ?? 1.0 };
  }
  const fusedFragment = buildFusedFragmentShader(linearMat.fragmentShader);
  if (!fusedFragment) {
    owner._gradeLinearMat = linearMat;
    owner._gradeOutputMat = null;
    owner._gradeOutputState = null;
    owner._syncGradeOutputFusion = null;
    return false;
  }
  const fxaaEnabled = !!owner.fxaa?.enabled;
  const fusedMat = new THREE.RawShaderMaterial({
    name: 'GradeOutputShader',
    uniforms,
    defines: buildOutputDefines(owner.renderer, fxaaEnabled),
    vertexShader: FUSED_VERTEX_SHADER,
    fragmentShader: fusedFragment,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
  if (owner.fxaa?.material) {
    owner.fxaa.material.depthTest = false;
    owner.fxaa.material.depthWrite = false;
    owner.fxaa.material.blending = THREE.NoBlending;
  }
  owner._gradeLinearMat = linearMat;
  owner._gradeOutputMat = fusedMat;
  owner._gradeOutputState = {
    outputColorSpace: owner.renderer.outputColorSpace,
    toneMapping: owner.renderer.toneMapping,
    fxaaEnabled,
  };
  owner._syncGradeOutputFusion = syncGradeOutputFusionMethod;
  owner._extraOutputWarmMaterials = extraOutputWarmMaterialsMethod;
  if (owner.composer && typeof owner.composer === 'object') {
    owner.composer._onNativeCreated = () => {
      if (owner._composerWantPostTargetSrgb8) owner._syncGradeOutputFusion?.();
    };
  }
  if (owner.renderPass && typeof owner.renderPass.render === 'function' && !owner.renderPass._iwOrigRender) {
    const origRender = owner.renderPass.render;
    owner.renderPass._iwOrigRender = origRender;
    owner.renderPass.render = function (renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
      // Let Three clear after its shadow maps (see resource-adapter.mjs). A Three
      // build without the slot, or an unusual pass, keeps the explicit clear.
      const deferClear = this.clear === true && !this.clearDepth && !this.renderToScreen && !!readBuffer
        && renderer?._iwDeferredClearTarget === null && !renderer.xr?.isPresenting;
      let result;
      if (deferClear) {
        this.clear = false;
        renderer._iwDeferredClearTarget = readBuffer;
      }
      try {
        result = origRender.call(this, renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      } finally {
        if (deferClear) {
          this.clear = true;
          renderer._iwDeferredClearTarget = null;
        }
      }
      if (
        !this.renderToScreen
        && !owner.gtao?.enabled
        && readBuffer?.depthBuffer
        && !(readBuffer.samples > 0)
        && renderer?.getRenderTarget?.() === readBuffer
        && !!renderer.properties?.get?.(readBuffer)?.__webglFramebuffer
      ) {
        const gl = renderer.getContext?.();
        if (gl?.invalidateFramebuffer && !gl.isContextLost?.()) {
          gl.invalidateFramebuffer(
            gl.FRAMEBUFFER,
            [readBuffer.stencilBuffer ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT],
          );
        }
      }
      return result;
    };
  }
  syncGradeOutputFusion(owner);
  return true;
}

export function syncGradeOutputFusion(owner) {
  if (!owner?.grade || !owner?.outputPass || !owner._gradeLinearMat || !owner._gradeOutputMat) return false;
  if (owner.fxaa?.material) {
    const fm = owner.fxaa.material;
    if (fm.depthTest !== false) fm.depthTest = false;
    if (fm.depthWrite !== false) fm.depthWrite = false;
    if (fm.blending !== THREE.NoBlending) fm.blending = THREE.NoBlending;
  }
  const fxaaEnabled = !!owner.fxaa?.enabled;
  const extraEnabled = !!owner.extraPass?.enabled;
  const fuseGrade = !extraEnabled;

  let fuseExtra = false;
  let fuseGradeIntoExtra = false;
  if (extraEnabled) {
    fuseExtra = ensureExtraOutputFusion(owner);
    if (fuseExtra) {
      const extraUniforms = owner.extraPass.uniforms || owner._extraOutputMat.uniforms;
      fuseGradeIntoExtra = !!(owner._extraGradeOutputMat && canFuseGradeIntoExtra(extraUniforms, owner._extraGradeCoversAll));
      const activeExtraMat = fuseGradeIntoExtra ? owner._extraGradeOutputMat : owner._extraOutputMat;
      owner.extraPass.material = activeExtraMat;
      if (owner.extraPass._fsQuad) owner.extraPass._fsQuad.material = activeExtraMat;
      if (owner.renderer) {
        const r = owner.renderer;
        if (extraUniforms?.toneMappingExposure) {
          extraUniforms.toneMappingExposure.value = r.toneMappingExposure;
        }
        const linearDefines = owner._extraLinearMat?.defines;
        const taps = linearDefines?.TAPS;
        const st = owner._extraOutputState || (owner._extraOutputState = { outputColorSpace: null, toneMapping: null, taps: undefined, fxaaEnabled: undefined });
        if (st.outputColorSpace !== r.outputColorSpace || st.toneMapping !== r.toneMapping || st.taps !== taps || st.fxaaEnabled !== fxaaEnabled) {
          st.outputColorSpace = r.outputColorSpace;
          st.toneMapping = r.toneMapping;
          st.taps = taps;
          st.fxaaEnabled = fxaaEnabled;
          const nextDefines = { ...(linearDefines || {}), ...buildOutputDefines(r, fxaaEnabled) };
          owner._extraOutputMat.defines = nextDefines;
          owner._extraOutputMat.needsUpdate = true;
          if (owner._extraGradeOutputMat) {
            owner._extraGradeOutputMat.defines = { ...nextDefines };
            owner._extraGradeOutputMat.needsUpdate = true;
          }
        }
      }
    }
  } else if (owner._extraPassRef) {
    if (owner._extraPassRef !== owner.extraPass) {
      disposeExtraOutputFusion(owner);
    } else if (owner._extraLinearMat) {
      owner._extraPassRef.material = owner._extraLinearMat;
      if (owner._extraPassRef._fsQuad) owner._extraPassRef._fsQuad.material = owner._extraLinearMat;
    }
  }

  owner.grade.enabled = !fuseGradeIntoExtra;
  const nextGradeMat = fuseGrade ? owner._gradeOutputMat : owner._gradeLinearMat;
  owner.grade.material = nextGradeMat;
  if (owner.grade._fsQuad) owner.grade._fsQuad.material = nextGradeMat;
  owner.outputPass.enabled = !(fuseGrade || fuseExtra);

  if (fuseGrade && owner.renderer) {
    const r = owner.renderer;
    const uniforms = owner.grade.uniforms || owner._gradeOutputMat.uniforms;
    if (uniforms?.toneMappingExposure) {
      uniforms.toneMappingExposure.value = r.toneMappingExposure;
    }
    const st = owner._gradeOutputState || (owner._gradeOutputState = { outputColorSpace: null, toneMapping: null, fxaaEnabled: undefined });
    if (st.outputColorSpace !== r.outputColorSpace || st.toneMapping !== r.toneMapping || st.fxaaEnabled !== fxaaEnabled) {
      st.outputColorSpace = r.outputColorSpace;
      st.toneMapping = r.toneMapping;
      st.fxaaEnabled = fxaaEnabled;
      owner._gradeOutputMat.defines = buildOutputDefines(r, fxaaEnabled);
      owner._gradeOutputMat.needsUpdate = true;
    }
  }
  const fxaaUsesLumaAlpha = !!(fxaaEnabled && (fuseGrade || fuseExtra));
  if (owner.fxaa?.material) {
    const fm = owner.fxaa.material;
    const defines = fm.defines || (fm.defines = {});
    const hasDefine = Object.prototype.hasOwnProperty.call(defines, 'FXAA_LUMA_ALPHA');
    if (fxaaUsesLumaAlpha && !hasDefine) {
      defines.FXAA_LUMA_ALPHA = '';
      fm.needsUpdate = true;
    } else if (!fxaaUsesLumaAlpha && hasDefine) {
      delete defines.FXAA_LUMA_ALPHA;
      fm.needsUpdate = true;
    }
  }
  const srgb8PostTarget = !!(owner.mobile?.touch && !owner.bloom?.enabled && !owner.gtao?.enabled && owner.fxaa?.enabled && ((fuseGrade && !extraEnabled) || fuseGradeIntoExtra));
  owner._composerWantPostTargetSrgb8 = srgb8PostTarget;
  syncPostTargetSrgb8(owner, srgb8PostTarget);
  return fuseGrade || fuseExtra;
}

export function disposeGradeOutputFusion(owner, { gradeDisposed = false } = {}) {
  if (!owner) return;
  disposeExtraOutputFusion(owner);
  if (owner.grade && !gradeDisposed) owner.grade.enabled = true;
  const active = owner.grade?.material;
  const linear = owner._gradeLinearMat;
  const fused = owner._gradeOutputMat;
  if (linear && (!gradeDisposed || linear !== active)) linear.dispose?.();
  if (fused && fused !== linear && (!gradeDisposed || fused !== active)) fused.dispose?.();
  if (!gradeDisposed && owner.grade) {
    if (owner.grade.material === linear || owner.grade.material === fused) {
      owner.grade.material = null;
    }
    if (owner.grade._fsQuad && (owner.grade._fsQuad.material === linear || owner.grade._fsQuad.material === fused)) {
      owner.grade._fsQuad.material = null;
    }
  }
  if (owner.composer && typeof owner.composer === 'object') {
    owner.composer._onNativeCreated = null;
  }
  if (owner.fxaa?.material?.defines && Object.prototype.hasOwnProperty.call(owner.fxaa.material.defines, 'FXAA_LUMA_ALPHA')) {
    delete owner.fxaa.material.defines.FXAA_LUMA_ALPHA;
    owner.fxaa.material.needsUpdate = true;
  }
  if (owner.renderPass?._iwOrigRender) {
    owner.renderPass.render = owner.renderPass._iwOrigRender;
    delete owner.renderPass._iwOrigRender;
  }
  owner._composerWantPostTargetSrgb8 = false;
  owner._gradeLinearMat = null;
  owner._gradeOutputMat = null;
  owner._gradeOutputState = null;
  owner._syncGradeOutputFusion = null;
  owner._extraOutputWarmMaterials = null;
}
