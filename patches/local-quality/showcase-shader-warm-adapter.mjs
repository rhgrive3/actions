// Build-time: the showcase warm-ups compile for the HDR target the showcase
// draws into (showcase-shader-warm.mjs). Runs after the other showcase
// adapters, on their final text; the results warm-up is in resource-adapter.mjs.
const IMPORT = "import { compileForTarget } from '../../patches/local-quality/showcase-shader-warm.mjs';\n";

export function adaptShowcaseShaderWarm(rel, code, replaceOnce) {
  if (rel !== 'src/game/showcase.js') return code;
  // resource-adapter.mjs already imports it for the results warm-up.
  if (!/^import \{[^}]*\bcompileForTarget\b[^}]*\} from '\.\.\/\.\.\/patches\/local-quality\/showcase-shader-warm\.mjs';$/m.test(code)) code = IMPORT + code;
  // Boot warm-up: the portrait kid and the portrait presentation pass, which
  // draw into _prt / _prt8.
  code = replaceOnce(code,
    '      const p1 = r.compileAsync ? r.compileAsync(this.scene, this.camera) : Promise.resolve(r.compile(this.scene, this.camera));\n' +
    '      const p2 = r.compileAsync ? r.compileAsync(this._presScene, this.compCam) : Promise.resolve(r.compile(this._presScene, this.compCam));\n',
    '      const p1 = compileForTarget(r, this.scene, this.camera, THREE);   // drawn into _prt (showcase-shader-warm.mjs)\n' +
    '      const p2 = compileForTarget(r, this._presScene, this.compCam, THREE);   // drawn into _prt8\n',
    'showcase boot warm-up compiles for its render target');
  // Lobby set warm-up: render() draws the set into the showcase HDR target.
  code = replaceOnce(code,
    'try { if (this.r.compileAsync) await this.r.compileAsync(L.scene, L.cam); else this.r.compile(L.scene, L.cam); }',
    'try { await compileForTarget(this.r, L.scene, L.cam, THREE); }   // drawn into the showcase target (showcase-shader-warm.mjs)',
    'lobby set warm-up compiles for its render target');
  return code;
}
