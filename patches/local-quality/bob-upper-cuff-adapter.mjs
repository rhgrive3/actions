// Sculpt the bare close Bob using the existing cap and six welded cuffs.
// The final inward turn affects only the terminal rings of the cheek pair.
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
          if (cheekCuff) {
            // Roll the existing inner meridian forward. The cheek face
            // stays coloured; only an oblique view reveals the lining.
            const innerArc = side>0 ? (j<=steps ? j/steps : j/steps-2) : 1-j/steps;
            const ridge = (1-sstep(0.030,0.224,Math.abs(innerArc+0.11)))*sstep(0.79,0.94,u)*(1-sstep(0.9,1,u));
            vv.z+=0.009*ridge;
            vv.x+=side*0.004*ridge;
            const taper = 0.40*sstep(0.67,1,u)**1.04;
            vv.y+=0.001*sstep(0.91,1,u);
            vv.y-=0.008*sstep(0.48,0.80,u)*(1-sstep(0.80,1,u));
            vv.x = lerp(vv.x,dest.x-side*0.015,taper);
            vv.z = lerp(vv.z,dest.z+0.006,0.70*taper);
            const sweep=sstep(0.70,0.85,u)*(1-sstep(0.935,1.00,u))*(1-sstep(1.240,1.255,origin[j].y));
            vv.z-=sweep*0.007*sstep(0.003,0.035,0.127-vv.z);
          } else if (earCuff) {
            const drop = Math.max(0,-vv.z-0.070)*sstep(0.22,0.64,u);
            vv.x-=side*0.015*sstep(0.43,0.92,u);
            vv.x-=side*0.014*sstep(0.084,0.108,-vv.z)*sstep(0.16,0.65,u);
            vv.z-=(0.56+0.36*sstep(0.62,0.83,u))*drop;
            vv.y-=(0.21+0.38*sstep(0.62,0.83,u))*drop;
            vv.y-=0.013*gauss(vv.z+0.090,0.035)*sstep(0.53,0.91,u)-0.006*sstep(0.094,0.147,-vv.z)*sstep(0.44,0.69,u);
            // Tuck the face-side lower ear return behind the cheek.
            // Keep the outer purple lobe and the roots where they are.
            const tuck=sstep(0.58,0.87,u)*(1-sstep(0.120,0.143,Math.abs(vv.x)))*(1-sstep(1.114,1.134,vv.y));
            vv.x+=side*0.0125*tuck;
          } else {
            const curl=sstep(0.03,0.9,u);
            vv.z+=0.57*Math.max(0,-vv.z-0.152)*curl;
            vv.y+=0.014*sstep(0.130,0.165,-vv.z)*sstep(0,0.48,u);
          }
`;
const tip = '      if (rearOuter){end.y-=0.012;end.x+=side*0.007;end.z+=0.002;}';
const shade = '                diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.34, 0.316, 0.301), tc, 0.09), 0.78 * underside);';
const underside='                float underside = smoothstep(3.537, 3.665, vGearCol.r) * smoothstep(0.36, 0.92, depth);';
export function adaptBobUpperCuff(rel,code,once) {
  if(rel==='src/game/character-geo.js') {
    code=once(code,atPoint,roll+atPoint,'Bob ventral roll');
    // Seat the blunt cut and its asymmetric split on actual meridians at
    // both close LODs. A raised bump at each temple reads as a sawtooth.
    const azimuths = 'const azs = []; for (let i = 0; i < nA; i++) azs.push(-Math.PI + (i / nA) * TAU);';
    const grid = azimuths+'\n  const iwBobProfile =';
    code=once(code,grid,azimuths+`
  if (iwBobHaircut) {
    // The cheek sectors start at the outer corners of the fringe, never
    // in front of the cut. Remap only front meridians, preserving the fold.
    const start = Math.ceil(0.62*nA/TAU), stop = Math.floor(1.34*nA/TAU);
    for (const sign of [-1,1]) {
      const edge = sign<0 ? 0.836 : 0.728, step = sign<0 ? 0.736 : 0.634;
      for (let j=1;j<stop;j++){
        let a=j<start ? step*j/(start-1) : lerp(edge,stop*TAU/nA,(j-start)/(stop-start));
        if (sign<0 && j<start-1) {
          const part=Math.round(0.325*(start-1)/step);
          if (j<part) a=0.247*j/(part-1);
          else if(j===part) a=0.325;
          else a=lerp(0.462,step,(j-part-1)/(start-part-2));
        }
        azs[nA/2+sign*j]=sign*a;
      }
    }
  }
  const iwBobProfile =`, 'Bob fringe columns');
    const fringe = 'lerp(iwBobBangs(az), iwBobHem(a), sstep(0.58, 0.83, a))';
    code=once(code,fringe,'iwBobCut(az,a)', 'Bob blunt cut');
    const temple = 'const temple = 0.0066 * gauss(a - 0.79, 0.20) * gauss(el + 0.03, 0.28);';
    code=once(code,temple,temple+'\n        const seal=(1-edge)*gauss(a-(az<0?0.836:0.728),0.055);\n        p.y-=0.019*seal; p.x+=Math.sign(az)*0.019*seal; p.z-=0.015*seal;\n        p.y += 0.005*sstep(2.39,2.62,a)*(1-sstep(2.80,2.985,a))*(1-sstep(1.13,1.21,p.y));\n        p.z += 0.010*sstep(2.74,3.13,a)*(1-sstep(1.13,1.21,p.y));','Bob nape taper');
    const line = '  const line = bob ? (az) =>';
    code=once(code,line,`  const iwBobCut = (az,a) => {
    const temple = az<0 ? 0.836 : 0.728;
    if (a>temple) return lerp(0.728,iwBobHem(a),sstep(temple,1.064,a))-0.13*gauss(a-2.36,0.26)-0.16*gauss(a-2.338,0.058);
    if (az<-0.736) return lerp(0.728,0.594,(az+0.836)/0.100);
    if (az<-0.462) return 0.594;
    if (az<-0.325) return lerp(0.594,0.780,(az+0.462)/0.137);
    if (az<-0.247) return lerp(0.780,0.627,(az+0.325)/0.078);
    if (az<=0.634) return 0.627;
    return lerp(0.627,0.728,sstep(0.634,0.728,az));
  };
`+line,'Bob fringe and temple');
    // Put volume behind the ear rather than lengthening the central nape pair.
    // This is the main profile, independent of the smaller terminal roll.
    const dest = 'const dest = new V3(HEAD_C.x + side*x, HEAD_C.y+y, HEAD_C.z+z);';
    code=once(code,dest,dest+`
      const cheekCuff = Math.abs(az)<1.4;
      const earCuff = Math.abs(az)>1.4 && Math.abs(az)<2.35;
      if (cheekCuff) dest.z += 0.008;
      else if (!earCuff) {dest.y -= 0.006;}
      else {dest.z += 0.005;dest.x -= side*0.023;}`, 'Bob cheek sweep');
    // Keep the first ring tangent, but let the next two follow a uniform
    // downward sweep: the high-temple cap cannot fold over the cheek.
    code=once(code,'const blend = sstep(0.08,0.59,u);',
      'const blend = sstep(0.08,cheekCuff ? 0.615 : 0.59,u);','Bob cheek transition');
    const radial = 'const r = radius * fullness *';
    code=once(code,radial,`const cheekScale = cheekCuff ? 1+0.12*sstep(0.22,0.63,u)*(1-sstep(0.72,0.96,u)) : 1;
        const earScale = earCuff ? 1+0.010*sstep(0.10,0.56,u)*(1-sstep(0.74,1,u)) : 1;
        const earSweep = earCuff ? 0.024*sstep(0.12,0.57,u)*(1-sstep(0.70,1,u)) : 0;
        const r = radius * fullness * earScale *`, 'Bob posterior shoulder');
    code=once(code,'Math.cos(a)*r*flatten).addScaledVector(cross,Math.sin(a)*r);',
      `Math.cos(a)*r*flatten*cheekScale).addScaledVector(cross,Math.sin(a)*r*cheekScale);
          target.z -= earSweep;
          if (earCuff) target.y+=0.005*sstep(0.07,0.13,-target.z)*sstep(0.34,0.49,u)*(1-sstep(0.50,0.78,u));
          if (cheekCuff) target.y += (origin[j].y-center.y)*(1-u)*(1-sstep(0.28,0.78,u));`, 'Bob cuff profile');
    const cap = 'const g = gridGeo(bobRows, { wrapU: true, poles: under ? {} : { end: top }, skip: skipBob,';
    code=once(code,cap,`const bezelledNape = p => {
    // Same monotone rest-space bevel for the shell and welded cuff
    // roots. Leave the curl tips and paint/weight phase domains intact.
    const depth=Math.max(0.0,-p.z-0.143);
    const blend=depth*(1-sstep(1.119,1.168,p.y))*0.57;
    if(!blend) return p;
    const result=p.clone(); result.z+=blend; return result;
  };
  const g = gridGeo(iwBobHaircut ? bobRows.map(row=>row.map(bezelledNape)) : bobRows, { wrapU: true, poles: under ? {} : { end: top }, skip: skipBob,`, 'Bob welded nape bevel');
    const skin='      const skin = gridGeo(rows, {';
    code=once(code,skin,`      if (cheekCuff) {
        // Even out the shoulder along the outer meridians. Blending the
        // steep temple directly to the oval once doubled back on itself at
        // the middle ring. Keep the welded root, inner seam and tip locked.
        for (let j=1; j<steps; j++) {
          const a=rows[2][j], b=rows[5][j];
          const strength=0.88*(1-sstep(1.227,1.245,a.y));
          if (!strength) continue;
          for (let k=3; k<5; k++) {
            const t=(levels[k-1]-levels[1])/(levels[4]-levels[1]);
            nn.copy(a).lerp(b,t);
            nn.x+=side*0.0035*(4*t*(1-t));
            rows[k][j].lerp(nn,strength);
          }
        }
      }
      if (cheekCuff) {
        // Broaden only the terminal pair along the cheek tangent. The
        // shoulder, the root and the closing pole must not follow the roll.
        for (let k=levels.length-1; k<=levels.length; k++) {
          const extent=k===levels.length ? 0.64 : 1;
          for (let j=0; j<origin.length; j++) {
            const flank=side*Math.cos(Math.PI*j/steps)*extent;
            rows[k][j].z+=flank*0.0075;
            rows[k][j].x-=side*flank*0.0028;
          }
        }
      }
      // Relax just the freestanding mid-rings. Preserve both welded cap
      // tangents, each return and the angular parting cut.
      if (earCuff) {
        for(let pass=0;pass<3;pass++) {
          for (let j=0;j<origin.length;j++) {
            nn.copy(rows[3][j]);
            for (let k=4;k<rows.length-1;k++) {
              const p=rows[k][j];
              bs.copy(p);
              nn.lerp(rows[k+1][j],0.5);
              p.lerp(nn,0.23);
              nn.copy(bs);
            }
          }
        }
      }
`+skin,'Bob ear sweep');
    code=once(code,skin+"\n        wrapU: true, poles: { end },", `      let shellRows=rows, shellLevels=levels;
      if(earCuff) {
        // Replace the faceted lower envelope with a single swept cuff.
        // The first two rings carry the welded scalp tangent. Shape the
        // free meridians independently on the ear and nape sides.
        const n=origin.length;
        end.y-=0.0025;
        for(let k=3;k<rows.length;k++) {
          const u=levels[k-1];
          for(let j=0;j<n;j++) {
            const phase = (side>0 ? TAU*j/n : Math.PI-TAU*j/n)+0.35;
            const c=Math.cos(phase);
            const front=sstep(-0.25,1,c);
            const back=sstep(0.0,0.98,-c);
            const p=rows[k][j];
            const rise=sstep(0.31,0.76,u);
            p.z+=front*(0.012*rise*(1-0.70*sstep(0.923,1,u)));
            p.z-=back*(0.0225*sstep(0.265,0.625,u)*(1-sstep(0.701,0.917,u))+(0.0055+0.007*sstep(0.93,1,u))*sstep(0.82,0.93,u));
            p.x+=side*back*(0.014*sstep(0.30,0.67,u)*(1-sstep(0.79,0.99,u)));
            p.y-=front*(0.006*sstep(0.55,0.899,u));
            p.y-=0.0025*sstep(0.935,1.0,u);
            p.y-=back*0.005*sstep(0.36,0.76,u)*(1-sstep(0.80,0.936,u));
            p.x+=side*0.005*sstep(-0.03,0.88,Math.sin(phase))*sstep(0.26,0.58,u)*(1-sstep(0.66,0.954,u));
          }
          const row=rows[k];
          rows[k]=row.map((p,j)=>p.clone().multiplyScalar(0.8).addScaledVector(row[(j+n-1)%n],0.1).addScaledVector(row[(j+1)%n],0.1));
        }
        // Closed cubic spans share first derivatives at each station.
        // Continue each rail through the bottom along its opposite partner.
        const last=rows.length-1;
        const smooth=(a,b,c)=>b.clone().multiplyScalar(0.75).addScaledVector(a,0.125).addScaledVector(c,0.125);
        shellRows=rows.slice(0,3); shellLevels=levels.slice(0,2);
        for(let k=3;k<=last;k++){
          const top=rows[k-1], mid=rows[k], low=rows[k+1];
          if(k===3 && D.lod==="game") {
            shellRows.push(mid.map((p,j)=>{
              const shoulder=top[j].clone().lerp(p,0.70);
              const a=(side>0 ? TAU*j/n : Math.PI-TAU*j/n)+0.35;
              shoulder.y+=0.004*sstep(0.10,0.90,-Math.cos(a));
              return shoulder;
            }));
            shellLevels.push(lerp(levels[k-2],levels[k-1],0.70));
          } else if(k>3) {
            shellRows.push(mid.map((p,j)=>top[j].clone().lerp(p,0.5)));
            shellLevels.push((levels[k-2]+levels[k-1])*0.5);
          }
          shellRows.push(levels[k-1]<0.48 ? mid : mid.map((p,j)=>smooth(top[j],p,low?low[j]:end)));
          shellLevels.push(levels[k-1]);
        }
        shellRows.push(rows[last].map((p,j)=>{
          const q=rows[last][(j+n/2)%n];
          return end.clone().addScaledVector(p.clone().sub(q),0.15)
            .addScaledVector(p.clone().add(q).addScaledVector(end,-2),0.125);
        }));
        shellLevels.push(1);
      }
      const skin = gridGeo(shellRows.map(row=>row.map(bezelledNape)), {
        wrapU: true, poles: { end: bezelledNape(end) },`,'Bob continuous cuff');
    code=once(code,"(row === 0 ? 0 : levels[row-1] ?? 1)","(row === 0 ? 0 : shellLevels[row-1] ?? 1)",'Bob cuff paint depth');
    code=once(code,"row > levels.length ? 0.25","row > shellLevels.length ? 0.25",'Bob cuff phase');
    const join = '      // Coincident outer boundary vertices share normals with the shell.';
    code=once(code,join,`      // Relax only the free walls of the two exposed cuffs, in rest
      // space. The scalp weld and angular fringe retain their own normals.
      if (cheekCuff || earCuff) {
        const n = origin.length, lo = 1, hi = shellLevels.length;
        const buf = new Float32Array(N.array.length);
        for (let pass=0;pass<3;pass++) {
          buf.set(N.array);
          for (let k=lo;k<=hi;k++) for (let j=0;j<n;j++) {
            const at=k*stride+j;
            const shoulder = cheekCuff && j>0 && j<steps ? 1-sstep(1.253,1.264,
              Math.max(P.getY(at-stride-1), P.getY(at-stride), P.getY(at-stride+1))) : 0;
            const weight=0.71*Math.max(shoulder,1-sstep(1.185,1.214,P.getY(at)));
            if (weight===0) continue;
            const left=at+(j===0?n-1:-1), right=at+(j===n-1?1-n:1);
            const down=k===hi?P.count-1:at+stride;
            vv.fromArray(buf,at*3);
            nn.fromArray(buf,left*3).add(bs.fromArray(buf,right*3)).multiplyScalar(1.38);
            nn.add(bs.fromArray(buf,(at-stride)*3)).add(bs.fromArray(buf,down*3)).normalize();
            if (vv.dot(nn)>0.2) vv.lerp(nn,weight).normalize();
            if (cheekCuff && shoulder>0 && j<=steps) {
              // Angularly fair the ridge where the temple unwraps into
              // the rounded cheek lock; keep the unit surface normal.
              const u=levels[k-1];
              const blend=0.66*shoulder*(1-sstep(0.43,0.78,u));
              const a=az + (j/steps-0.5)*2.67;
              nn.set(Math.sin(a), 0.279*(1-sstep(0.22,0.65,u)), Math.cos(a)).normalize();
              if (vv.dot(nn)>0.15) vv.lerp(nn,blend).normalize();
            }
            N.setXYZ(at,vv.x,vv.y,vv.z);
            if (!j) N.setXYZ(at+n,vv.x,vv.y,vv.z);
          }
        }
      }
`+join,'Bob cuff normal continuity');
    return once(code,tip,tip+'\n      if (earCuff) {end.x-=side*0.015;end.y-=0.005;}\n      if (Math.abs(az)>2.35) {end.z+=0.57*Math.max(0,-end.z-0.152);end.y+=0.014*sstep(0.130,0.165,-end.z);}\n      if (Math.abs(az)<1.4) {end.y-=0.012;end.x-=side*0.016;end.z-=0.003;}','Bob terminal');
  }
  if(rel==='src/game/character-mats.js') {
    code=once(code,'vec3(0.118, 0.080, 0.170) + oppose * vec3(0.025, 0.015, 0.050)','(vGearCol.r>3.47 ? vec3(0.082,0.076,0.135) : vec3(0.118, 0.080, 0.170)) + oppose * vec3(0.025, 0.015, 0.050)','Bob darker lower dye');
    code=once(code,underside,underside+'\n                if (vGearCol.b<2.10 && vGearCol.r>3.47) {\n                  float inner = 1.0-smoothstep(0.136,0.160,abs(vBindPos.x));\n                  float roll = max(smoothstep(3.5,3.538,vGearCol.r),inner);\n                  underside = max(underside,(1.0-smoothstep(1.100,1.141,vBindPos.y))*roll);\n                }','Bob ventral lining');
    // Match the underpaint to the raised bare fringe. Leaving it at the
    // shared hairline fills both notches with an opaque band of ink.
    code=once(code,'uIwSpikeLift: { value: 0 },','uIwSpikeLift: { value: 0 },\n    uIwBobLift: { value: 0 },','Bob skin uniform');
    code=once(code,'shader.uniforms.uIwSpikeLift =','shader.uniforms.uIwBobLift = u.uIwBobLift || { value: 0 };\n    shader.uniforms.uIwSpikeLift =','Bob skin binding');
    code=once(code,'uniform float uIwSpikeLift;', 'uniform float uIwSpikeLift; uniform float uIwBobLift;', 'Bob skin declaration');
    code=once(code,'float hs = el - iwHairline(az)', 'float hs = el - iwHairline(az) - uIwBobLift * 0.225 * (1.0-smoothstep(0.76,0.98,abs(az)))', 'Bob skin underpaint');
    // Blend the colour along the molded cheek, independent of view or motion.
    code=once(code,'if (innerBobCuff) depth = min(depth, 1.0 - smoothstep(1.138, 1.175, vBindPos.y));',
      'if (innerBobCuff) depth = min(depth, 1.0 - smoothstep(1.120, 1.176, vBindPos.y));\n              if (vGearCol.b<2.10 && vGearCol.r>3.47) depth = (1.0 - smoothstep(1.157, 1.246, vBindPos.y))*smoothstep(0.0,0.25,1.0-vGearCol.g);\n              if (vGearCol.b>2.12 && vGearCol.r>3.47) depth = (1.0-smoothstep(1.126,1.230,vBindPos.y))*smoothstep(0.0,0.56,1.0-vGearCol.g);','Bob ventral dye');
    code=once(code,'(spotUV.x - 0.64) * 1.68, 1.0 - vGearCol.g',
      '0.45 + 5.1*(abs(vBindPos.x)-0.16) - 5.65*(vBindPos.z-0.136), 0.70 - 4.2*(vBindPos.y-1.162)','Bob ventral spot placement');
    code=once(code,'vec3(0.258,0.205,0.287)+tc*0.07',
      '(vGearCol.r>3.47 ? vec3(0.21,0.209,0.386)+tc*0.015 : vec3(0.258,0.205,0.287)+tc*0.07)','Bob ventral spot tone');
    code=once(code,'if (vGearCol.r > 3.43 && spotUV.x < 1.44)', 'if (vGearCol.r > 3.43 && vGearCol.b < 2.1)','Bob cheek pigment');
    code=once(code,'float edge = mix(0.90,0.47+0.255*pointProfile,rearward);',
      'float edge = mix(0.977,0.81+0.085*pointProfile,rearward);','Bob rear lining');
    code=once(code,'vec2 p = vec2(phase,stem);',
      'vec2 p = vec2(0.135-3.20*(vBindPos.z+0.066),0.45-5.90*(vBindPos.y-1.150));','Bob ear spot wrap');
    const plum='                  diffuseColor.rgb = mix(diffuseColor.rgb, warmStone*polish, 0.92*iwBobPlatedReturn);';
    code=once(code,plum,plum+`
                  // The outer return recedes into the warmer nape. Its
                  // curved edge stays locked to the rest surface as it sways.
                  vec2 lobe = (vBindPos.zy-vec2(-0.068,1.147))*vec2(18.9,16.5);
                  float back=smoothstep(0.011,0.076,-vBindPos.z);
                  float fade=smoothstep(0.56,1.38,dot(lobe,lobe))*back*smoothstep(0.04,0.63,depth);
                  vec3 nape=mix(tc*0.38,gel,0.45);
                  diffuseColor.rgb=mix(diffuseColor.rgb,nape,fade*0.95);
                  iwBobPlatedReturn*=1.0-fade;
                  iwBobWet*=1.0-0.51*fade;`, 'Bob ear shoulder');
    // Keep the freckles beneath the dye rather than painting pale circles
    // on the highlight. Their soft edge remains filtered at a distance.
    code=once(code,'smoothstep(0.75-aa, 1.0+aa, dp)','smoothstep(0.25-aa, 1.56+aa, dp)','Bob cheek fleck diffusion');
    code=once(code,'smoothstep(0.34-aa,1.04+aa,dp)','smoothstep(0.18-aa,1.76+aa,dp)','Bob ear fleck diffusion');
    code=once(code,'0.88*rearPlumStrength','0.64*rearPlumStrength','Bob muted ear pigment');
    code=once(code,'innerBobCuff ? 0.20 : 0.78','innerBobCuff ? 0.20 : 0.72','Bob muted cheek pigment');
    const finish='            if (iwBobPlatedReturn > 0.0) {';
    code=once(code,finish,`            // Feather the cheek's clearcoat on its actual surface normal.
            // Keep the base lobe and the gray return untouched.
            if (vGearCol.r>3.47 && vGearCol.r<3.73 && iwGear<0.5) {
              float cuff=(1.0-smoothstep(1.223,1.248,vBindPos.y))*(1.0-iwHurtM)*(1.0-iwBobPlatedReturn);
              float glaze=1.0-smoothstep(1.147,1.211,vBindPos.y);
              if (vGearCol.b<2.10) {
                // A broad tinted lobe beneath the narrow neutral dielectric
                // film. F0 follows the ink/gel, not spots or the camera.
                vec3 inkTone = uTeam / max(max(uTeam.r,max(uTeam.g,uTeam.b)),0.16);
                vec3 gelTone = mix(vec3(0.23,0.28,1.0),inkTone,0.17);
                vec3 bodyF0=mix(vec3(0.041)+0.025*inkTone,vec3(0.056)+0.049*gelTone,glaze);
                material.specularColor=mix(material.specularColor,bodyF0,cuff);
                material.specularColorBlended=mix(material.specularColorBlended,bodyF0,cuff);
                material.roughness=mix(material.roughness,min(mix(0.464,0.413,glaze)+geometryRoughness,1.0),cuff);
                material.clearcoat=mix(material.clearcoat,mix(0.432,0.91,glaze)*mix(0.61,1.0,iwAO),cuff);
                // Micro-rough film across the cheek shoulder spreads the
                // pinched upper glint; the purple tip retains its wet finish.
                float shoulderFilm = smoothstep(1.178,1.204,vBindPos.y);
                float filmRoughness = mix(0.255,0.149,glaze) + 0.108*shoulderFilm;
                material.clearcoatRoughness=mix(material.clearcoatRoughness,min(filmRoughness+geometryRoughness,1.0),cuff);
                // The outer skin's microscopic film follows the rounded cup
                // instead of duplicating every small fold in the base normal.
                float skinFilm = cuff * smoothstep(1.104,1.135,vBindPos.y) * (1.0-smoothstep(1.168,1.208,vBindPos.y));
                vec3 shell = vec3(abs(vBindPos.x)-0.151, vBindPos.y-1.154, vBindPos.z-0.125);
                shell *= vec3(sign(vBindPos.x),0.48,1.42);
                vec3 smoothN=iwBindToView(shell);
                vec3 shellN=smoothN*inversesqrt(max(dot(smoothN,smoothN),1e-8));
                float fit = smoothstep(0.20,0.65,dot(clearcoatNormal,shellN));
                vec3 viewDir = isOrthographic ? vec3(0.0,0.0,1.0) : normalize(vViewPosition);
                float tangentGuard = smoothstep(0.12,0.54,dot(clearcoatNormal,viewDir));
                clearcoatNormal=normalize(mix(clearcoatNormal,shellN,0.46*skinFilm*fit*tangentGuard));
              } else {
                material.roughness=mix(material.roughness,min(mix(0.468,0.351,glaze)+geometryRoughness,1.0),cuff);
                material.clearcoat=mix(material.clearcoat,mix(0.455,0.92,glaze)*mix(0.61,1.0,iwAO),cuff);
                material.clearcoatRoughness=mix(material.clearcoatRoughness,min(mix(0.246,0.169,glaze)+geometryRoughness,1.0),cuff);
              }
            }
`+finish,'Bob gel finish');
    return once(code,shade,shade+`
                if (vGearCol.b<2.10 && vGearCol.r>3.47) {
                  float fillet=smoothstep(0.075,0.118,vBindPos.z)*smoothstep(3.5,3.537,vGearCol.r)*(1.0-smoothstep(1.148,1.178,vBindPos.y));
                  float lining=max(fillet,underside*(1.0-smoothstep(1.102,1.128,vBindPos.y)));
                  diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(0.32,0.305,0.303),tc,0.009),0.96*lining);
                  iwBobPlatedReturn=max(iwBobPlatedReturn,lining);
                }`,'Bob inner cheek finish');
  }
  if (rel==='src/game/character.js') {
    // Skin is shared between tiers. Swap its underpaint with the rigid props
    // at the midpoint of a fade, and on every forced LOD change.
    const tier = '  _tierProps(t) {';
    return once(code,tier,tier+`
    if (this.u?.uIwBobLift) this.u.uIwBobLift.value =
      t !== T_FAR && this.style.hair === 3 && !this.style.hat ? 1 : 0;`, 'Bob tier underpaint');
  }
  if (rel==='src/game/character-style.js') {
    return once(code,'if (u.uIwSpikeLift)', 'if (u.uIwBobLift) u.uIwBobLift.value = st.hair === 3 && !st.hat ? 1 : 0;\n  if (u.uIwSpikeLift)','Bob bare fringe');
  }
  return code;
}
