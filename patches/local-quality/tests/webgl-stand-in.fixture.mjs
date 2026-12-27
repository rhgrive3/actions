// The real renderer on a WebGL stand-in that records every call which selects
// a program, sends a value, changes state or draws.
export function webglStandIn(more = []) {
  const log = [], consts = new Map(), sources = new WeakMap(), uniforms = ['diffuse', 'opacity', 'roughness', 'modelViewMatrix', ...more.map(u => u[0])];
  const types = [0x8B51, 0x1406, 0x1406, 0x8B5C, ...more.map(u => u[1])];
  let serial = 1;
  const name = v => (ArrayBuffer.isView(v) || Array.isArray(v) ? Array.from(v).join() : v && typeof v === 'object' ? v.tag ?? 'object' : v);
  const special = {
    getContextAttributes: () => ({ alpha: true, depth: true, stencil: false, antialias: false }),
    getExtension: () => null, getSupportedExtensions: () => [], isContextLost: () => false,
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getParameter: p => (p === gl.VERSION ? 'WebGL 2.0' : p === gl.SCISSOR_BOX || p === gl.VIEWPORT ? [0, 0, 8, 8] : 16),
    createShader: () => ({}), shaderSource: (s, text) => { s.text = text; }, getShaderParameter: () => true,
    createProgram: () => { const p = { text: '' }; return p; }, attachShader: (p, s) => { p.text += s.text; p.tag = 'program' + hash(p.text); },
    getShaderInfoLog: () => '', getProgramInfoLog: () => '',
    getProgramParameter: (p, k) => (k === gl.ACTIVE_UNIFORMS ? uniforms.length : k === gl.ACTIVE_ATTRIBUTES ? 0 : true),
    getActiveUniform: (p, i) => ({ name: uniforms[i], size: 1, type: types[i] }),
    getUniformLocation: (p, n) => ({ tag: n }), getError: () => 0, checkFramebufferStatus: () => gl.FRAMEBUFFER_COMPLETE,
  };
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = Math.imul(h, 31) + s.charCodeAt(i) | 0; return h; };
  const gl = new Proxy({}, {
    get(_, key) {
      if (typeof key !== 'string') return undefined;
      if (/^[A-Z0-9_]+$/.test(key)) { if (!consts.has(key)) consts.set(key, 0x10000 + consts.size); return consts.get(key); }
      if (special[key]) return special[key];
      if (/^(create|fence)/.test(key)) return () => ({ tag: key + serial++ });
      const record = /^(useProgram|uniform|draw|cullFace|frontFace|enable|disable|blend|depth)/.test(key);
      return (...args) => { if (record) log.push(key + '(' + args.map(name).join('|') + ')'); };
    },
  });
  return { gl, log };
}

export function canvasStandIn() {
  const listeners = {};
  return { width: 8, height: 8, style: {}, addEventListener(type, f) { listeners[type] = f; }, removeEventListener() {},
    send: type => listeners[type]({ preventDefault() {} }) };
}
export const quiet = f => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try { return f(); } finally { Object.assign(console, { warn, error }); }
};
