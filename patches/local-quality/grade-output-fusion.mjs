// Fuse OutputPass (tone mapping + sRGB transfer) into the last active linear
// fullscreen pass: GradeShader when extraPass (ScreenFX) is disabled, or
// extraPass itself when ScreenFX is enabled. Keeps all passes in composer.passes
// (preserving pass array identity) and mirrors Three.js OutputPass tone-mapping
// & color-space defines dynamically for zero visual difference across all
// quality presets.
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
      #endif`;

export function buildOutputDefines(renderer) {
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
  return defines;
}

const EXTRA_VERTEX_SHADER = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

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
  return buildFusedFragmentWithAnchor(
    linearFragmentShader,
    'gl_FragColor = vec4(col, 1.0);',
    '#include <tonemapping_pars_fragment>\n',
  );
}

function disposeExtraOutputFusion(owner) {
  const prevPass = owner?._extraPassRef;
  const linear = owner?._extraLinearMat;
  const fused = owner?._extraOutputMat;
  if (prevPass && linear) {
    if (prevPass.material === fused) prevPass.material = linear;
    if (prevPass._fsQuad && prevPass._fsQuad.material === fused) prevPass._fsQuad.material = linear;
  }
  if (fused && fused !== linear) fused.dispose?.();
  if (owner) {
    owner._extraPassRef = null;
    owner._extraLinearMat = null;
    owner._extraOutputMat = null;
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
  const linearMat = extra.material;
  const uniforms = extra.uniforms || linearMat?.uniforms;
  const fusedFragment = linearMat ? buildExtraOutputFragmentShader(linearMat.fragmentShader) : null;
  owner._extraPassRef = extra;
  owner._extraLinearMat = linearMat || null;
  if (!uniforms || !fusedFragment) {
    owner._extraOutputMat = null;
    owner._extraOutputState = null;
    return false;
  }
  if (!uniforms.toneMappingExposure) {
    uniforms.toneMappingExposure = { value: owner.renderer.toneMappingExposure ?? 1.0 };
  }
  const fusedMat = new THREE.ShaderMaterial({
    name: 'ScreenFXOutputShader',
    uniforms,
    defines: { ...(linearMat.defines || {}), ...buildOutputDefines(owner.renderer) },
    vertexShader: linearMat.vertexShader || EXTRA_VERTEX_SHADER,
    fragmentShader: fusedFragment,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  owner._extraOutputMat = fusedMat;
  owner._extraOutputState = {
    outputColorSpace: owner.renderer.outputColorSpace,
    toneMapping: owner.renderer.toneMapping,
    taps: linearMat.defines?.TAPS,
  };
  return true;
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
  const fusedMat = new THREE.RawShaderMaterial({
    name: 'GradeOutputShader',
    uniforms,
    defines: buildOutputDefines(owner.renderer),
    vertexShader: FUSED_VERTEX_SHADER,
    fragmentShader: fusedFragment,
  });
  owner._gradeLinearMat = linearMat;
  owner._gradeOutputMat = fusedMat;
  owner._gradeOutputState = {
    outputColorSpace: owner.renderer.outputColorSpace,
    toneMapping: owner.renderer.toneMapping,
  };
  owner._syncGradeOutputFusion = syncGradeOutputFusionMethod;
  syncGradeOutputFusion(owner);
  return true;
}

export function syncGradeOutputFusion(owner) {
  if (!owner?.grade || !owner?.outputPass || !owner._gradeLinearMat || !owner._gradeOutputMat) return false;
  const extraEnabled = !!owner.extraPass?.enabled;
  const fuseGrade = !extraEnabled;
  const nextGradeMat = fuseGrade ? owner._gradeOutputMat : owner._gradeLinearMat;
  owner.grade.material = nextGradeMat;
  if (owner.grade._fsQuad) owner.grade._fsQuad.material = nextGradeMat;

  let fuseExtra = false;
  if (extraEnabled) {
    fuseExtra = ensureExtraOutputFusion(owner);
    if (fuseExtra) {
      owner.extraPass.material = owner._extraOutputMat;
      if (owner.extraPass._fsQuad) owner.extraPass._fsQuad.material = owner._extraOutputMat;
      if (owner.renderer) {
        const r = owner.renderer;
        const uniforms = owner.extraPass.uniforms || owner._extraOutputMat.uniforms;
        if (uniforms?.toneMappingExposure) {
          uniforms.toneMappingExposure.value = r.toneMappingExposure;
        }
        const linearDefines = owner._extraLinearMat?.defines;
        const taps = linearDefines?.TAPS;
        const st = owner._extraOutputState || (owner._extraOutputState = { outputColorSpace: null, toneMapping: null, taps: undefined });
        if (st.outputColorSpace !== r.outputColorSpace || st.toneMapping !== r.toneMapping || st.taps !== taps) {
          st.outputColorSpace = r.outputColorSpace;
          st.toneMapping = r.toneMapping;
          st.taps = taps;
          owner._extraOutputMat.defines = { ...(linearDefines || {}), ...buildOutputDefines(r) };
          owner._extraOutputMat.needsUpdate = true;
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

  owner.outputPass.enabled = !(fuseGrade || fuseExtra);
  if (fuseGrade && owner.renderer) {
    const r = owner.renderer;
    const uniforms = owner.grade.uniforms || owner._gradeOutputMat.uniforms;
    if (uniforms?.toneMappingExposure) {
      uniforms.toneMappingExposure.value = r.toneMappingExposure;
    }
    const st = owner._gradeOutputState || (owner._gradeOutputState = { outputColorSpace: null, toneMapping: null });
    if (st.outputColorSpace !== r.outputColorSpace || st.toneMapping !== r.toneMapping) {
      st.outputColorSpace = r.outputColorSpace;
      st.toneMapping = r.toneMapping;
      owner._gradeOutputMat.defines = buildOutputDefines(r);
      owner._gradeOutputMat.needsUpdate = true;
    }
  }
  return fuseGrade || fuseExtra;
}

export function disposeGradeOutputFusion(owner, { gradeDisposed = false } = {}) {
  if (!owner) return;
  disposeExtraOutputFusion(owner);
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
  owner._gradeLinearMat = null;
  owner._gradeOutputMat = null;
  owner._gradeOutputState = null;
  owner._syncGradeOutputFusion = null;
}
