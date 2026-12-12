// Turn the bottom loop of the bare cheek cuff inward, keeping the scalp,
// face-contact rings, external joins and both posterior pairs untouched.
const atPoint = '          line.push(vv.clone());\n        }\n        rows.push(line);\n      }\n      const end = dest.clone().addScaledVector(axis,Math.abs(az)<2.35 ? 0.006 : 0.010);';
const roll = `          if (Math.abs(az)<1.4 && (u===1 || (u>0.82 && D.lod==="hero"))) {
            const phase = side>0 ? j/origin.length : (1.5-j/origin.length)%1;
            if (D.lod==="game") {
              // Keep the whole coarse transition ring fixed: on airborne poses
              // that ring shares the cheek contact envelope. Turn only its end.
              // Broader falloff follows the full-resolution belly instead of a pointed hook.
              const turn = Math.exp(-((Math.sin(Math.PI*(phase-0.77))/0.642)**2));
              vv.x -= side*(0.0025 + 0.0179*turn);
              vv.y -= 0.012 + 0.0038*turn;
              vv.z -= 0.001 + 0.0081*turn;
            } else {
              const turn = Math.exp(-((Math.sin(Math.PI*(phase-0.776))/0.475)**2));
              const terminal = sstep(0.82,1.0,u);
              const roll = sstep(0.82,0.99,u);
              const outer = sstep(0.3,0.95,Math.cos(TAU*(phase-0.19)));
              const tipBlend = sstep(0.94,1.0,u);
              vv.x -= side*(0.004*terminal+0.037*turn*roll*(1-0.19*tipBlend));
              vv.y -= (0.012 + 0.002*outer)*terminal + 0.001*turn*roll - 0.0015*tipBlend;
              vv.z -= (0.001*terminal+0.024*turn*roll*(1-0.17*tipBlend)-0.004*outer*terminal);
            }
          }
`;
const tip = '      if (rearOuter){end.y-=0.012;end.x+=side*0.007;end.z+=0.002;}';
const shade = '                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.34, 0.316, 0.301), tc, 0.09), 0.78 * underside);';
const underside='                float underside = smoothstep(3.537, 3.665, vGearCol.r) * smoothstep(0.36, 0.92, depth);';
export function adaptBobUpperCuff(rel,code,once) {
  if(rel==='src/game/character-geo.js') {
    code=once(code,atPoint,roll+atPoint,'Bob ventral roll');
    return once(code,tip,tip+'\n      if (Math.abs(az)<1.4) {end.y-=0.015;end.x-=side*0.012;end.z+=D.lod==="game"?0.0025:0.004;}','Bob terminal');
  }
  if(rel==='src/game/character-mats.js') {
    code=once(code,underside,underside+'\n                if (vGearCol.b<2.10 && vGearCol.r>3.47) {\n                  float inner = 1.0-smoothstep(0.136,0.160,abs(vBindPos.x));\n                  float roll = max(smoothstep(3.5,3.538,vGearCol.r),inner);\n                  underside = max(underside,(1.0-smoothstep(1.100,1.141,vBindPos.y))*roll);\n                }','Bob ventral lining');
    return once(code,shade,shade+`
                if (vGearCol.b<2.10 && vGearCol.r>3.47) {
                  float lining=underside*(1.0-smoothstep(1.108,1.137,vBindPos.y));
                  diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(0.24,0.235,0.225),tc,0.012),0.82*lining);
                  iwBobPlatedReturn=max(iwBobPlatedReturn,lining);
                }`,'Bob inner cheek finish');
  }
  return code;
}
