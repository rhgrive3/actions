// Family-specific connections applied after the established visual adapter.
// Gameplay methods, generic particles and Slosher/roller paths are untouched.
// The pooled shooterMuzzleDroplets member now draws three independent 3D
// cosmetic beads at each admitted Shooter/Splatling/Dualies birth; the legacy
// property name is kept for pool ownership and test compatibility.
function once(code,before,after,label){const at=code.indexOf(before);if(at<0||code.indexOf(before,at+before.length)>=0)throw Error('firing cosmetics anchor: '+label);return code.slice(0,at)+after+code.slice(at+before.length);}
export function adaptFiringCosmetics(rel,code){
 if(rel!=='src/game/weapons.js')return code;
 code="import {isSplatlingCosmeticProjectile,appendSplatlingCosmetic} from '../../patches/splatoon3/runtime/splatling-cosmetics.mjs';\nimport {ShooterMuzzleDroplets} from '../../patches/splatoon3/runtime/shooter-muzzle-droplets.mjs';\n"+code;
 code=once(code,'    this.projectileVisuals = new ProjectileVisualRuntime(this, THREE, {','    this.shooterMuzzleDroplets = new ShooterMuzzleDroplets(THREE);\n    this.projectileVisuals = new ProjectileVisualRuntime(this, THREE, {','fixed records');
 code=once(code,'nativeShapeOwns: p => Object.hasOwn(', 'nativeShapeOwns: p => isSplatlingCosmeticProjectile(p) || Object.hasOwn(','Splatling owns its body');
 code=once(code,'    this.projectileVisuals.reset(p);','    this.projectileVisuals.reset(p);\n    p._iwShooterMuzzleSeen = false;','pooled birth');
 code=once(code,'    this.projectileVisuals.clear();','    this.shooterMuzzleDroplets.clear();\n    this.projectileVisuals.clear();','retirement');
 code=once(code,'      this.projectileVisuals.ensureBirth(p);',`      this.shooterMuzzleDroplets.observe(p, G.time, this, G.camera?.position);
      if (isSplatlingCosmeticProjectile(p)) continue;
      this.projectileVisuals.ensureBirth(p);`,'separate family draws');
 code=once(code,'    B.count = n;',`    // Existing native bodies, flight drops and sourced/S3 effects own their
    // previous slots. New family cosmetics may use only the remaining capacity.
    for (const p of this.list) {
      if (n >= MAX_BLOBS) break;
      if (isSplatlingCosmeticProjectile(p)) n = appendSplatlingCosmetic(p, B, shp, inkLook, fourPetals, n, MAX_BLOBS, _m, _q, _s, _dir, ZAX, G.camera?.position);
    }
    n = this.shooterMuzzleDroplets.append(G.time, B, shp, inkLook, fourPetals, n, MAX_BLOBS, _m, _q, _s, _v, _dir, ZAX, G.camera?.position);
    B.count = n;`,'shared mesh upload after existing effects');
 code=once(code,'disposeVisuals() { this.projectileVisuals.dispose(); }','disposeVisuals() { this.shooterMuzzleDroplets.clear(); this.projectileVisuals.dispose(); }','visual disposal');
 // Shooters: glow and puff only, no loose muzzle drops (fx.js 'shooter-rod').
 // The remote replay's audio call was already replaced, so anchor on its case.
 const muzzle="G.fx?.muzzle(m, dir, a.color, 'shooter');",rod="G.fx?.muzzle(m, dir, a.color, 'shooter-rod');";
 const inside=(from,to,label)=>{
  const start=code.indexOf(from),end=code.indexOf(to,start);
  if(start<0||end<0||code.indexOf(from,start+1)>=0)throw Error('firing cosmetics anchor: '+label);
  code=code.slice(0,start)+once(code.slice(start,end),muzzle,rod,label)+code.slice(end);
 };
 inside('  fireShooter(a, w, ','  _configureInkRound(','Shooter muzzle kind');
 inside("      case 'shooter': if (near) {","} break;",'remote Shooter muzzle kind');
 return code;
}
