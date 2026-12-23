// Splatling rounds are drawn by s3-projectile-shapes ('spinner' rods). This
// only keeps the older volume and history backends from drawing them as well.
export function isSplatlingCosmeticProjectile(p){
 return !!p&&!p.s3SpecialWeapon&&p.type==='shot'&&(p.catalog?.r?.family==='splatling'||p.s3Weapon?.kind==='splatling'||p.wid==='splatling');
}
