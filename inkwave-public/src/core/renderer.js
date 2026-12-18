// Renderer + post stack (MSAA HDR target → optional GTAO → bloom → grade/vignette → output → FXAA when there is no MSAA).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { effectiveQuality } from '../config.js';
import { G } from './ctx.js';
import { deviceProfile } from './device.js';

const BLOOM = [0.28, 0.45, 2.4];   // default bloom: strength, radius, HDR threshold

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSat: { value: 1.08 },
    uVib: { value: 0.12 },                               // extra saturation for muted colours only (ink never clips)
    uContrast: { value: 1.07 },                          // log-space contrast around mid grey
    uShadowTint: { value: new THREE.Vector3(0.975, 0.99, 1.035) },
    uHighTint: { value: new THREE.Vector3(1.025, 1.0, 0.972) },
    uLift: { value: 0.0 },
    uExposure: { value: 1.0 },                           // per-theme exposure (the renderer's own exposure stays fixed: the lobby set shares it)
    uVignette: { value: 0.22 },
    uHurt: { value: 0 },
    uHurtColor: { value: new THREE.Color(1, 0.2, 0.3) },
    uFlash: { value: 0 },
    uAspect: { value: 1.7 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uSat; uniform float uVignette; uniform float uHurt; uniform vec3 uHurtColor; uniform float uFlash; uniform float uAspect;
    uniform float uVib; uniform float uContrast; uniform vec3 uShadowTint; uniform vec3 uHighTint; uniform float uLift; uniform float uExposure;
    varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      c.rgb *= uExposure;
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // vibrance: muted colours gain saturation, already-saturated ones (team ink) barely move
      float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
      float chroma = (mx - mn) / max(mx, 1e-4);
      c.rgb = max(mix(vec3(l), c.rgb, uSat + uVib * (1.0 - smoothstep(0.1, 0.7, chroma))), 0.0);
      // contrast in log space around mid grey (keeps HDR highlights ordered), then a cool-shadow / warm-light split tone
      c.rgb = 0.18 * pow(max(c.rgb, vec3(1e-6)) / 0.18, vec3(uContrast)) + uLift;
      // split tone is for the world's neutrals: strongly saturated colours (team ink) keep their exact hue
      float lt = smoothstep(0.015, 0.55, l);
      c.rgb *= mix(vec3(1.0), mix(uShadowTint, uHighTint, lt), 1.0 - 0.85 * smoothstep(0.35, 0.8, chroma));
      vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0);
      float r = length(q);
      float v = smoothstep(0.55, 1.25, r);
      c.rgb *= 1.0 - uVignette * v;
      // low health: the HUD draws the coloured edge; here we only drain saturation + darken the rim slightly
      float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(c.rgb, vec3(lum), uHurt * 0.45);
      c.rgb *= 1.0 - uHurt * 0.25 * smoothstep(0.4, 1.2, r);
      c.rgb += uFlash;
      gl_FragColor = c;
    }`,
};

// FXAA (the classic 9-tap "reduce/span" variant) on the final sRGB image. Phones and tablets render without MSAA, so
// without it every railing, hair strand and ink edge stair-steps — and more so once dynamic resolution steps down.
// Flat areas exit after 5 taps; one light full-screen pass in all.
const FXAAShader = {
  uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) } },
  vertexShader: /* glsl */`
    uniform vec2 uTexel;
    varying vec2 vUv;
    varying vec4 vUvDiag0;
    varying vec4 vUvDiag1;
    void main() {
      vUv = uv;
      vUvDiag0 = vec4(uv + vec2(-1.0, -1.0) * uTexel, uv + vec2(1.0, -1.0) * uTexel);
      vUvDiag1 = vec4(uv + vec2(-1.0, 1.0) * uTexel, uv + vec2(1.0, 1.0) * uTexel);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec2 uTexel;
    varying vec2 vUv; varying vec4 vUvDiag0; varying vec4 vUvDiag1;
    float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
    void main() {
      vec4 cM = texture2D(tDiffuse, vUv);
    #ifdef FXAA_LUMA_ALPHA
      float lM = cM.a;
      float lNW = texture2D(tDiffuse, vUvDiag0.xy).a;
      float lNE = texture2D(tDiffuse, vUvDiag0.zw).a;
      float lSW = texture2D(tDiffuse, vUvDiag1.xy).a;
      float lSE = texture2D(tDiffuse, vUvDiag1.zw).a;
    #else
      float lM = lum(cM.rgb);
      float lNW = lum(texture2D(tDiffuse, vUvDiag0.xy).rgb);
      float lNE = lum(texture2D(tDiffuse, vUvDiag0.zw).rgb);
      float lSW = lum(texture2D(tDiffuse, vUvDiag1.xy).rgb);
      float lSE = lum(texture2D(tDiffuse, vUvDiag1.zw).rgb);
    #endif
      float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
      float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      if (lMax - lMin < max(0.0312, lMax * 0.125)) { gl_FragColor = vec4(cM.rgb, 1.0); return; }
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
      float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
      dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uTexel;
      vec3 a = 0.5 * (texture2D(tDiffuse, vUv - dir / 6.0).rgb + texture2D(tDiffuse, vUv + dir / 6.0).rgb);
      vec3 b = a * 0.5 + 0.25 * (texture2D(tDiffuse, vUv - dir * 0.5).rgb + texture2D(tDiffuse, vUv + dir * 0.5).rgb);
      float lB = lum(b);
      gl_FragColor = vec4((lB < lMin || lB > lMax) ? a : b, 1.0);
    }`,
};

// r186's PCF filter uses a 5-tap rotated Vogel disk with per-pixel noise, which reads as grainy stipple on every soft
// shadow edge. Swap it for a noise-free 3×3 grid of hardware-compared (bilinear) taps: smooth and temporally stable.
(function patchShadowFilter() {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const re = /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5, phi \) \* radius, shadowCoord\.z \) \)[\s\S]*?\) \* 0\.2;/;
  if (!re.test(chunk)) { console.warn('[inkwave] shadow chunk layout changed; keeping stock PCF'); return; }
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(re, `vec2 ts = texelSize * max( shadowRadius * 0.55, 0.6 );
				float s9 = 0.0;
				for ( int sx = -1; sx <= 1; sx ++ ) for ( int sy = -1; sy <= 1; sy ++ ) s9 += texture( shadowMap, vec3( shadowCoord.xy + vec2( float( sx ), float( sy ) ) * ts, shadowCoord.z ) );
				shadow = s9 * ( 1.0 / 9.0 );`);
})();

export class Renderer {
  constructor(container, settings) {
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false }));
    // Shader status checks make every compile synchronous (the main thread waits on the GPU process for the link
    // result): a mid-game compile then stalls input, netcode and all. Players run without them; ?shadercheck (the
    // smoke test and dev tools) turns them back on so a broken shader still fails loudly.
    r.debug.checkShaderErrors = typeof location !== 'undefined' && new URLSearchParams(location.search).has('shadercheck');
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.info.autoReset = false;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.setClearColor(0x9fd8f0, 1);
    container.appendChild(r.domElement);
    r.domElement.id = 'game-canvas';
    // GPU render targets (notably the paint atlas) do not survive WebGL context
    // restoration even if CPU turf ownership survives. Never silently resume
    // a match showing blank ink with an authoritative nonempty score.
    this._contextLost = false;
    this._contextRecoveryOverlay = null;
    r.domElement.addEventListener('webglcontextlost', event => this._onContextLost(event), false);
    r.domElement.addEventListener('webglcontextrestored', () => this._onContextRestored(), false);
    this.container = container;
    this.scene = null; this.camera = null;
    this.settings = settings;
    this.mobile = G.mobile || deviceProfile();
    this.q = effectiveQuality(settings, this.mobile);
    this._w = 0; this._h = 0;
  }

  _onContextLost(event) {
    event?.preventDefault?.(); // allow restoration notification on supporting browsers
    if (this._contextLost) return;
    this._contextLost = true;
    // The CPU turf grid may remain valid but the game-owned GPU atlas no
    // longer is. Freeze gameplay and stop sending divergent online updates.
    if (G.match) G.match.paused = true;
    if (G.net?.active) {
      try { G.net.leave(); } catch (error) { console.warn('[inkwave] relay leave on context loss',error); }
    }
    this._showContextRecovery();
  }

  _onContextRestored() {
    // Deliberately do not call _buildComposer() and resume: the ink render
    // target's *contents* are gone. A clean reload rebuilds CPU and GPU from
    // one consistent match state rather than displaying incorrect turf.
    this._contextLost = true;
    this._showContextRecovery();
  }

  _showContextRecovery() {
    if (this._contextRecoveryOverlay || typeof document === 'undefined') return;
    const overlay = document.createElement('div');
    overlay.className = 'iw-webgl-recovery';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Graphics recovery required');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483640;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;background:rgba(12,14,28,.94);color:#fff;font:600 16px/1.5 system-ui;text-align:center';
    const message = document.createElement('p');
    message.textContent = 'グラフィックの接続が失われたため、バトルを停止しました。塗りとスコアのずれを防ぐため、再読み込みしてください。';
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = 'ゲームを再読み込み';
    button.style.cssText = 'padding:12px 24px;border-radius:10px;border:2px solid #fff;background:#333e68;color:#fff;font:inherit;cursor:pointer';
    button.addEventListener('click', () => window.location.reload());
    overlay.append(message, button);
    (document.body || this.container).appendChild(overlay);
    this._contextRecoveryOverlay = overlay;
    button.focus?.();
  }

  setScene(scene, camera) {
    this.scene = scene; this.camera = camera;
    this._buildComposer();
  }

  _disposeComposer(preservedPass = this.extraPass) {
    const comp = this.composer;
    if (!comp) return;
    // ScreenFX owns extraPass and intentionally survives quality rebuilds.
    for (const pass of comp.passes || []) {
      if (!pass || pass === preservedPass) continue;
      try { pass.dispose?.(); } catch (e) { console.warn('[inkwave] post pass dispose', e); }
    }
    comp.dispose?.();
    this.composer = null;
    this.renderPass = this.gtao = this.bloom = this.grade = this.fxaa = null;
  }

  _buildComposer(preservedPass = this.extraPass) {
    const r = this.renderer, q = this.q;
    this._disposeComposer(preservedPass);
    this.dynScale = this.dynScale || 1;
    const mobileCap = this.mobile.touch ? (this.mobile.ios ? 1.2 : 1.35) : Infinity;
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio, mobileCap) * this.dynScale;
    r.setPixelRatio(pr);
    // Keep at least one physical pixel even at fractional quality/dynamic scale.
    const minDimension = Math.max(1, Math.ceil(1 / pr));
    const w = Math.max(minDimension, window.innerWidth), h = Math.max(minDimension, window.innerHeight);
    r.setSize(w, h);
    const samples = this.mobile.touch ? 0 : (q.msaa || 0);
    const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)), { type: THREE.HalfFloatType, samples });
    const comp = (this.composer = new EffectComposer(r, rt));
    comp.setPixelRatio(pr);
    comp.setSize(w, h);
    this.renderPass = new RenderPass(this.scene, this.camera);
    comp.addPass(this.renderPass);
    this.gtao = null;
    if (q.ao && !this.mobile.touch) {
      const ao = (this.gtao = new GTAOPass(this.scene, this.camera, w, h));
      ao.output = GTAOPass.OUTPUT.Default;
      ao.blendIntensity = 0.8;   // never crush to black: fully enclosed spots (tunnel mouths, under the overpass) keep 20 % of their light
      // contact AO: a metre-scale radius so crates, planters and pillar feet sit on the deck (it multiplies the lit
      // frame, so it stays short-range — no dirty halos on sunlit walls)
      ao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.6, thickness: 1.0, scale: 1.5, samples: 12, distanceFallOff: 1.0 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
      comp.addPass(ao);
    }
    this.bloom = null;
    // Effective quality decides whether bloom exists at all. Skip its render-target pyramid when the preset/device
    // forbids bloom; quality tiers that support it keep the pass so the user's Bloom toggle stays instant.
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), ...BLOOM);
      this.bloom.enabled = !!(q.bloom && this.settings.bloom);
      comp.addPass(this.bloom);
    }
    this.grade = new ShaderPass(GradeShader);
    this._gradeSrc = null;   // (re)apply the theme grade + bloom to the new passes
    comp.addPass(this.grade);
    // optional screen-FX pass (src/fx/screenfx.js) — runs in HDR linear space before tone mapping/output
    if (this.extraPass) comp.addPass(this.extraPass);
    comp.addPass(new OutputPass());
    this.fxaa = null;
    if (!samples && !/[?&]nofxaa\b/.test(location.search)) { this.fxaa = new ShaderPass(FXAAShader); comp.addPass(this.fxaa); }   // ?nofxaa: A/B
    this._fxaaTexel(w, h, pr);
    r.shadowMap.enabled = this.settings.shadows !== false;
    this._w = w; this._h = h;
    this._dpr = window.devicePixelRatio || 1;
    this.grade.uniforms.uAspect.value = w / h;
  }

  // Install (or replace) the screen-FX post pass; kept across quality/setting rebuilds.
  setExtraPass(pass) {
    if (pass === this.extraPass) return;
    const previous = this.extraPass, comp = this.composer;
    this.extraPass = pass;
    if (!this.scene) return;
    const gradeIndex = comp?.passes?.indexOf(this.grade) ?? -1;
    // A new pass may impose different packed-color constraints after a native
    // target exists. Rebuild that case through the existing format selector.
    if (gradeIndex < 0 || typeof comp.insertPass !== 'function' || typeof comp.removePass !== 'function' || (pass && this._composerUsesPackedTarget)) {
      // The old pass is still owned by its ScreenFX, even after extraPass
      // points at the replacement. Only dispose renderer-owned passes.
      this._buildComposer(previous);
      return;
    }
    if (previous) comp.removePass(previous);
    if (pass) comp.insertPass(pass, comp.passes.indexOf(this.grade) + 1);
  }

  applySettings(settings) {
    const prevQ = this.q;
    this.settings = settings;
    this.q = effectiveQuality(settings, this.mobile);
    const shadowChanged = this.renderer.shadowMap.enabled !== (settings.shadows !== false);
    const qualityChanged = prevQ !== this.q && (!prevQ || Object.keys(prevQ).length !== Object.keys(this.q).length || Object.keys(this.q).some(key => prevQ[key] !== this.q[key]));
    if (qualityChanged) {
      this.dynScale = 1;
      this._buildComposer();
    } else if (shadowChanged) {
      // Shadows change shader defines, not HDR/post-processing target formats.
      // Preserve the composer, accumulated dynamic resolution and ScreenFX passes.
      this.renderer.shadowMap.enabled = settings.shadows !== false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (qualityChanged || shadowChanged) {
      this.scene?.traverse((o) => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach((mm) => (mm.needsUpdate = true)); } });
    }
    if (this.bloom) this.bloom.enabled = !!(this.q.bloom && settings.bloom);
  }

  // Dynamic resolution (never on ultra): scale render density to 0.6 on touch devices, 0.75 on desktop.
  setDynamicScale(s) {
    s = Math.max(this.mobile.touch ? 0.6 : 0.75, Math.min(1, s));
    if (Math.abs(s - this.dynScale) < 0.02) return;
    this.dynScale = s;
    const mobileCap = this.mobile.touch ? (this.mobile.ios ? 1.2 : 1.35) : Infinity;
    const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio, mobileCap) * s;
    const dpr = window.devicePixelRatio || 1;
    const minDimension = Math.max(1, Math.ceil(1 / pr));
    const w = Math.max(minDimension, window.innerWidth), h = Math.max(minDimension, window.innerHeight);
    const sizeChanged = w !== this._w || h !== this._h;
    this._dpr = dpr;
    this._w = w; this._h = h;
    this.renderer.setPixelRatio(pr);
    if (sizeChanged) this.renderer.setSize(w, h);
    if (typeof this.composer.setPixelRatioAndSize === 'function') {
      this.composer.setPixelRatioAndSize(pr, w, h);
    } else {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
    this._fxaaTexel(w, h, pr);
    if (sizeChanged) {
      this.grade.uniforms.uAspect.value = w / h;
      const cam = this.camera;
      if (cam) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
    }
  }
  _fxaaTexel(w, h, pr = this.renderer.getPixelRatio()) {
    if (this.fxaa) this.fxaa.uniforms.uTexel.value.set(1 / Math.max(1, Math.floor(w * pr)), 1 / Math.max(1, Math.floor(h * pr)));
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    let pr = this.renderer.getPixelRatio();
    if (dpr !== this._dpr) {
      // A monitor/display-density change can leave CSS dimensions unchanged.
      // Preserve quality and dynamic-resolution limits while updating pixels.
      const mobileCap = this.mobile.touch ? (this.mobile.ios ? 1.2 : 1.35) : Infinity;
      pr = Math.round(Math.min(dpr, this.q.pixelRatio, mobileCap) * (this.dynScale || 1) * 1e6) / 1e6;
    }
    const minDimension = Math.max(1, Math.ceil(1 / pr));
    const w = Math.max(minDimension, window.innerWidth), h = Math.max(minDimension, window.innerHeight);
    if (w === this._w && h === this._h && dpr === this._dpr) return;
    if (pr !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(pr);
      this.composer.setPixelRatio(pr);
    }
    this._dpr = dpr;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this._fxaaTexel(w, h);
    this.gtao?.setSize(w, h);
    this.grade.uniforms.uAspect.value = w / h;
    if (this.camera) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  }

  render() {
    if (this._contextLost) return;
    this.resize();
    // colour grade recommended by the environment theme (day / dusk)
    const gr = G.env && G.env.grade;
    if (gr && gr !== this._gradeSrc && this.grade) {
      this._gradeSrc = gr;
      const u = this.grade.uniforms;
      for (const k of ['uSat', 'uVib', 'uContrast', 'uLift', 'uVignette', 'uExposure']) u[k].value = gr[k] ?? GradeShader.uniforms[k].value;
      u.uShadowTint.value.set(...(gr.uShadowTint || [0.975, 0.99, 1.035]));
      u.uHighTint.value.set(...(gr.uHighTint || [1.025, 1.0, 0.972]));
      // bloom per theme: [strength, radius, threshold] — dusk lets lamps / lit windows bloom, daylight keeps it to the sun
      const bl = gr.bloom || BLOOM;
      if (this.bloom) { this.bloom.strength = bl[0]; this.bloom.radius = bl[1]; this.bloom.threshold = bl[2]; }
    }
    this.composer.render();
  }
}
