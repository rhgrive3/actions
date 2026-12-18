import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { adaptSource } from '../../splatoon3/adapter.mjs';
import { adaptTouchLayout } from '../../touch-layout/adapter.mjs';
import { adaptReliability } from '../../reliability/adapter.mjs';
import { adaptQualitySource, qualityIdentity } from '../adapter.mjs';
import { adaptS3HairLook } from '../s3-hair-look-adapter.mjs';
import { readSource } from '../../reliability/tests/hud-fixture.mjs';
import { sourceLoadedActorFixture } from '../../splatoon3/tests/source-loaded-actor-fixture.mjs';
import { BUILD_ONLY_PATCH_MODULES } from '../../../scripts/lib/inkwave-build-only-modules.mjs';

const MATS = 'src/game/character-mats.js';
const GEO = 'src/game/character-geo.js';
const compose = (rel, input = readSource(rel)) => adaptQualitySource(rel, adaptReliability(rel, adaptTouchLayout(rel, adaptSource(rel, input))));
const hairBody = (src) => {
  const at = src.indexOf('export function makeHairMaterial');
  assert.ok(at >= 0, 'makeHairMaterial');
  const end = src.indexOf('\nexport function ', at + 10);
  return src.slice(at, end < 0 ? undefined : end);
};

test('S3 hair look: composed materials parse and the adapter is a build-only quality module', () => {
  new vm.SourceTextModule(compose(MATS));
  assert.ok(JSON.stringify(qualityIdentity()).includes('s3-hair-look-adapter.mjs'));
  assert.ok(BUILD_ONLY_PATCH_MODULES.has('patches/local-quality/s3-hair-look-adapter.mjs'));
});

test('S3 hair look: cap rim and generic strand inner faces use ink-tinted cream', () => {
  const hair = hairBody(compose(MATS));
  // the pale side is the team ink mixed toward cream, never a fixed white
  assert.match(hair, /vec3 iwHairCream\(vec3 tint\) \{ return mix\(tint, vec3\(1\.000, 0\.965, 0\.920\), 0\.80\); \}/);
  assert.match(hair, /vec3 iwPale = iwHairCream\(tc\);/);
  assert.match(hair, /vec3 iwPaleS = iwHairCream\(base\);/);
  assert.doesNotMatch(hair, /diffuseColor\.rgb = vec3\(1\.0\)/);
  // a rim only along the hairline rows of the cap, and only on the side toward the face (no seam around the nape)
  assert.match(hair, /float front = smoothstep\(-0\.15, 0\.5, q\.y \/ max\(length\(q\), 1e-4\)\);/);
  assert.match(hair, /return 0\.54 \* \(1\.0 - smoothstep\(0\.02, 0\.16, aboveLip\)\) \* front;/);
  assert.match(hair, /float iwRim = iwHairFrontRim\(vBindPos, vGearCol\.g\);/);
  assert.match(hair, /vec3 lipTint = vHair\.x > 0\.5 \? mix\(vec3\(0\.30, 0\.27, 0\.29\), tc, 0\.29\) : iwPale;/);
  // strands: only the scalp-facing side, never the dedicated brow tint or the cup faces
  assert.match(hair, /float iwInnerS = iwHairInner\(cs\) \* step\(0\.001, abs\(vTint \+ 0\.25\)\) \* step\(iwCup, 0\.5\);/);
  // the bright ink over the lip replaces the dark blend exactly once
  assert.equal(hair.split('mix(mix(core, tc, 0.7), tc, 0.6 + 0.4 * edge)').length, 2);
  assert.ok(!hair.includes('mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge)'));
});

test('S3 hair look: Tide keeps contrast pigment outside and matte lining on inside', () => {
  const hair = hairBody(compose(MATS));
  const outer = hair.slice(hair.indexOf('float tideU ='), hair.indexOf('if (panelInner > 0.0)'));
  assert.match(outer, /vHair\.x > 1\.5.*panelInner < 0\.001/);
  assert.match(outer, /pigment = contrast \* contrast/);
  assert.match(outer, /vec2 tideFootprint = fwidth\(tideUV\);\s*if/);
  assert.match(outer, /diffuseColor\.rgb = mix\(diffuseColor\.rgb, mix\(shoulder, rind, depth\), stain\)/);
  assert.match(outer, /dye.*pigment/);
  assert.doesNotMatch(outer, /iwSaucerLip|iwSuck|iwH \+=|Emissive/);
  assert.match(hair, /if \(iwTideCoat > 0\.0\) \{\s*\/\/[^\n]+\s*float coat = smoothstep\(0\.40, 0\.56, iwTideCoat\) \* \(1\.0 - iwHurtM\);/);
  const lining = hair.slice(hair.indexOf('if (panelInner > 0.0)'), hair.indexOf('if (vHair.x < -0.5) {'));
  assert.match(lining, /diffuseColor\.rgb = mix\(diffuseColor\.rgb, tissue, iwTideLining\)/);
  assert.match(lining, /vec2 insetUV = \(vec2\(tideU, across\) - vec2\(0\.69, 0\.50\)\)/);
  const longBasin = lining.slice(lining.indexOf('vec2 insetUV ='), lining.indexOf('Existing smaller nape'));
  assert.doesNotMatch(longBasin, /fract\(|iwH \+=/);
  assert.doesNotMatch(lining, /iwPale|iwTideFleck/);
  assert.match(hair, /if \(iwTideLining > 0\.0\) \{\s*float lining = iwTideLining \* \(1\.0 - iwHurtM\);/);
});

test('S3 hair look: orange warm-pigment lobe varies continuously without replacing yellow or cool inks', () => {
  const hair = hairBody(compose(MATS));
  const hue = hair.match(/return smoothstep\(([.\d]+), ([.\d]+), hue\.x\) \* smoothstep\(([-.\d]+), ([.\d]+), hue\.y\);/);
  assert.ok(hue, 'read ordered smooth ramps from the emitted shader');
  assert.match(hair, /vec2 hue = \(tint\.rg - tint\.gb\) \/ peak;/);
  const [, x0, x1, y0, y1] = hue.map(Number);
  const smooth = (lo, hi, x) => {
    const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
    return t*t*(3 - 2*t);
  };
  const warm = (r, g, b) => {
    const peak = Math.max(r, g, b, 0.08);
    return smooth(x0, x1, (r - g) / peak) * smooth(y0, y1, (g - b) / peak);
  };
  const css = hex => hex.match(/../g).map(code => {
    const x = parseInt(code, 16) / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  assert.equal(warm(...css('f35c27')), 1, 'orange reference receives rose-violet flecks');
  assert.ok(warm(...css('f9892e')) > 0.55, 'neighboring orange is not a hard-coded color');
  for (const hex of ['f8d14e', 'c9e933', '3e60e5', 'e841a7', '000000', 'ffffff'])
    assert.equal(warm(...css(hex)), 0, 'preserve prior tint for ' + hex);
  let last = warm(0.9, 0, 0.03);
  for (let i = 1; i <= 1000; i++) {
    const next = warm(0.9, i / 1000, 0.03);
    assert.ok(Number.isFinite(next) && Math.abs(next - last) < 0.015);
    last = next;
  }
  assert.match(hair, /rind = mix\(rind, vec3\([^\n]+warmTint\);/);
  const flecks = hair.match(/dye = mix\(dye \+ ([\d.]+)\*pigment\*smoothstep\(([\d.]+),([\d.]+),tideU\), (vec3\([^\n]*?\)), warmTint\);/);
  assert.ok(flecks, 'only the cold arm receives the extra late tip dye; the warm arm retains its own pigment');
  const [boost, start, full] = flecks.slice(1, 4).map(Number);
  assert.ok(boost > 0 && boost <= 0.04 && start >= 0.82 && full > start && full <= 1, 'only a subtle, distal boost');
  assert.equal(flecks[4], 'vec3(0.249, 0.147, 0.197)', 'authored warm fleck pigment stays separate');
});

test('S3 hair look: long Tide outer sheen is a physically lit dielectric and clearcoat', () => {
  const hair = hairBody(compose(MATS));
  const start = hair.indexOf('if (iwTideCoat > 0.0)');
  const end = hair.indexOf('// The narrow rolled rim', start);
  assert.ok(start > 0 && end > start);
  const coat = hair.slice(start, end);
  assert.match(coat, /material\.clearcoat = mix/);
  assert.match(coat, /material\.roughness = mix/);
  assert.match(coat, /geometryRoughness/);
  assert.doesNotMatch(coat, /diffuseColor|Emissive|dot\(/);
});

test('Swoop read: only the bare joined scalp can carry the distal pigment coordinates', async () => {
  const hair = hairBody(compose(MATS));
  assert.match(hair, /bool swoopCap = vGearCol\.r > 1\.01 && vGearCol\.r < 2\.40/);
  assert.match(hair, /vec2 swoopFoot\s*=\s*fwidth\(swoopUV\);\s*if \(swoopCap\)/);
  assert.match(hair, /float finish = iwSwoopCoat \* \(1\.0 - iwHurtM\);/);
  const {getHairStyle} = await sourceLoadedActorFixture({
    sourceOnly:true, extraExports: "export {getHairStyle} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero','game','far']) {
    let tagged = 0, lower = 0;
    for (let style = 0; style < 8; style++) for (const hat of [0,1]) {
      const {position,color} = getHairStyle({hair:style,hat,brows:0},lod).geo.attributes;
      for (let i=0;i<position.count;i++) {
        if (color.getZ(i)!==2 || color.getX(i)<=1.01 || color.getX(i)>=2.4) continue;
        assert.equal(style,7,'no other cap carries the Swoop tag');
        assert.equal(hat,0,'hats retain their original hair contract');
        assert.ok(color.getX(i)>=1.3999 && color.getX(i)<=2.3201);
        tagged++; if (position.getY(i)<1.105) lower++;
      }
    }
    assert.ok(tagged>0 && lower>0 && lower<tagged, 'only the lower joined lock gains visible pigment: '+lod);
  }
});

test('S3 hair look: joined Twin cap and tails use their own cream masks', () => {
  const hair = hairBody(compose(MATS));
  const start = hair.indexOf('else if (vHair.y < -2.5)');
  const end = hair.indexOf('else if (vGearCol.b >= 1.5)', start);
  assert.ok(start >= 0 && end > start);
  const twin = hair.slice(start, end);
  assert.match(twin, /float capRim = iwHairFrontRim\(vBindPos, vGearCol.g\) \* \(1.0 - smoothstep\(-3.9, -3.6, vHair.y\)\);/);
  assert.match(twin, /float tailInner = iwHairInner\(vStrand.w\) \* smoothstep\(-3.35, -3.05, vHair.y\) \* smoothstep\(0.2, 0.42, vStrand.x\);/);
  assert.match(twin, /bool foldedRibbon = vHair\.y > -3\.46 && vHair\.z > 1\.04/);
  assert.match(twin, /foldedRibbon \? foldLining : iwHairCream\(tc\)/);
  assert.match(twin, /foldedRibbon \? 0\.92 \* foldInside : tailInner/);
  assert.match(twin, /capRim \* \(1\.0 - 0\.86 \* foldCrown\)/);
});

test('S3 hair look: actual composed meshes supply distinct brows, Tide front lips, and Twin sections', async () => {
  const { getHairStyle, BONE_INDEX } = await sourceLoadedActorFixture({
    extraExports: "export {getHairStyle, BONE_INDEX} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero', 'game', 'far']) {
    const tide = getHairStyle({ hair: 0, hat: 0, brows: 0 }, lod).geo.attributes;
    let browCount = 0, lipCount = 0, rearCount = 0, innerCount = 0, longOuterLeft = 0, longOuterRight = 0, longInner = 0;
    for (let i = 0; i < tide.position.count; i++) {
      const bone = tide.skinIndex.getX(i);
      if (bone === BONE_INDEX.browL || bone === BONE_INDEX.browR) {
        ++browCount;
        assert.equal(tide.aTint.getX(i), -0.25, `${lod} brow material discriminator`);
        assert.equal(tide.uv.getY(i), 0, `${lod} brow has no sectional UV`);
      }
      if (tide.color.getZ(i) !== 2) continue;
      // Tide's terminal color coordinate is carried by both sides of the two long panels,
      // not by the cap or the four nape lobes.
      if (tide.aHair.getX(i) > 1.5) {
        assert.ok(tide.aHair.getX(i) >= 2 && tide.aHair.getX(i) <= 3, 'registered across-ribbon coordinate');
        assert.ok(tide.color.getX(i) > 0 && tide.color.getX(i) <= 1, 'registered along-ribbon coordinate');
        if (tide.aHair.getY(i) === -1) ++longInner;
        else if (tide.position.getX(i) < 0) ++longOuterLeft;
        else ++longOuterRight;
      } else {
        assert.equal(tide.aHair.getX(i), 1, 'Tide cap/nape marker is distinct from ordinary hair and Crest');
        assert.ok(tide.color.getX(i) <= 0, 'scalp/nape do not read as long-side pigment');
      }

      if (tide.aHair.getY(i) === -1) {
        ++innerCount;
        assert.equal(tide.color.getY(i), 1, `${lod} inner panel uses its existing material mask`);
      }
      if (tide.position.getZ(i) < -0.08) {
        ++rearCount;
        assert.equal(tide.color.getY(i), 1, `${lod} nape must not get a fringe stripe`);
      }
      if (tide.color.getY(i) <= 0.02 && tide.position.getZ(i) > 0.09) ++lipCount;
    }
    assert.ok(browCount && lipCount && rearCount && innerCount && longOuterLeft && longOuterRight && longInner, `${lod} all authored mesh regions exercised`);
    const twin = getHairStyle({ hair: 2, hat: 0, brows: 2 }, lod).geo.attributes;
    let capCount = 0, innerTailCount = 0, outerTailCount = 0;
    for (let i = 0; i < twin.position.count; i++) {
      const marker = twin.aHair.getY(i);
      if (marker === -4) ++capCount;
      if (marker !== -3 || twin.color.getX(i) < 0.42) continue;
      if (twin.uv.getY(i) < -0.32) ++innerTailCount;
      if (twin.uv.getY(i) > 0.12) ++outerTailCount;
    }
    assert.ok(innerTailCount && outerTailCount, `${lod} both sides of the tail use the same color owner`);
    if (lod === 'far') assert.equal(capCount, 0, 'far retains its non-joined scalp geometry');
    else assert.ok(capCount, `${lod} scalp stays joined`);
  }
});

test('S3 hair look: only resolved cup lips receive the tighter clearcoat', () => {
  const hair = hairBody(compose(MATS));
  assert.match(hair, /float iwSaucerLip = 0\.0;/);
  // Crest and printed Twin retain their rim; Tide keeps its matte underside even near a cup. All fade at distance.
  assert.equal((hair.match(/iwSaucerLip = rim \* resolved;/g) || []).length, 1, 'printed Twin retains its original rim');
  assert.equal((hair.match(/iwSaucerLip = 0\.23 \* rim \* resolved;/g) || []).length, 1, 'only the main Crest terminal rim uses the subdued clearcoat');
  assert.match(hair, /iwSaucerLip = rim \* resolved \* 0\.40;/);
  // Modelled Twin confines the effect to the rim and the existing cup detail level.
  assert.match(hair, /if \(twinDisc\) iwSaucerLip = cupLod \* smoothstep/);
  assert.match(hair, /float cupSpec = iwSaucerLip \* \(1\.0 - iwHurtM\);/);
  assert.match(hair, /clearcoatNormal = normalize\(mix\(clearcoatNormal, normal, 0\.80 \* cupSpec\)\);/);
  assert.match(hair, /material.clearcoatRoughness = mix\(material.clearcoatRoughness, min\(0\.125 \+ geometryRoughness, 1\.0\), cupSpec\);/);
});

test('S3 hair look: the hair program key is unchanged and other files pass through', () => {
  const src = compose(MATS);
  assert.ok(src.includes("m.customProgramCacheKey = () => 'iw-hair4'"));
  const other = 'export const x = 1;\n';
  assert.equal(adaptS3HairLook('src/game/character-face.js', other), other);
});

test('S3 hair look: a missing or doubled anchor fails the build closed', () => {
  const raw = readSource(MATS);
  assert.throws(() => adaptS3HairLook(MATS, raw.replace('mix(mix(core, tc, 0.5), tc, 0.45 + 0.55 * edge)', 'core')), /S3 hair look conflict/);
  assert.throws(() => adaptS3HairLook(MATS, 'x'), /S3 hair look conflict/);
});

test('S3 hair look: the gloss is softer and broader, not a hard plastic coat', () => {
  const hair = hairBody(compose(MATS));
  assert.ok(hair.includes('roughness: 0.44, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 1, sheenRoughness: 0.4'));
  assert.ok(!hair.includes('roughness: 0.34, metalness: 0, clearcoat: 1,'));
  assert.match(hair, /material\.clearcoat = 0\.6 \* mix\(1\.0, 0\.55, /);
  assert.ok(hair.includes('(iwCup > 0.5 ? 0.2 : 0.18) + geometryRoughness'));
});

test('S3 hair look: the cap fringe retains points; bare Bob retains its offset step and two shallow shoulders', () => {
  const geo = compose(GEO);
  new vm.SourceTextModule(geo);
  assert.equal(geo.split('function iwTooth(u)').length, 2);
  assert.match(geo, /const S3_TEETH = \{"depth":0\.13,"period":0\.62,"phase":0\.31,"reach":0\.95\};/);
  assert.match(geo, /const capLine = spike \? iwSpikeLine : iwPony \|\| foldedPigtails \|\| crest \|\| swoop && !hat\?\.rim \|\| D && D\.lod === 'far' \? iwLine0 : \(az\) => iwLine0\(az\) - S3_TEETH\.depth \* /);
  assert.match(geo, /const topknotForehead = gathered && !hat\?\.rim;/);
  assert.match(geo, /const knotCloseCap = topknotForehead && D\?\.lod !== "far";/);
  assert.match(geo, /const knotFront = \(az\) => 1-sstep\(0\.49,knotCloseCap \? 1\.66 : 1\.06,Math\.abs\(az\)\);/);
  assert.match(geo, /const line = topknotForehead \? \(az\) => lerp\(capLine\(az\),hairline\(az\)-0\.047\*gauss\(az,0\.27\),knotFront\(az\)\) \+ \(knotCloseCap \? 0\.156\*knotTempleFront\(az\) : 0\) : capLine;/);
  assert.match(geo, /return \(iwBobHaircut \|\| D && D\.lod === 'far' \? 0 : -S3_TEETH\.depth \* sstep\(0\.62, 0\.3, a\) \* iwTooth\(/);
  assert.match(geo, /const iwBobHaircut = bob && D\?\.lod !== "far" && !hat\?\.rim;/);
  const sstep = (a,b,v) => { const t = Math.min(1, Math.max(0, (v-a)/(b-a))); return t*t*(3-2*t); };
  assert.match(geo, /const iwBobFront = iwBobHaircut && !hat\?\.rim;/);
  const makeBangs = new Function('sstep', 'iwBobFront', geo.match(/const iwBobBangs = [^;]+;/)[0] + '\nreturn iwBobBangs;');
  const bangs = makeBangs(sstep, true);
  const accessoryBangs = makeBangs(sstep, false);
  const priorBangs = az => 0.460 - 0.020 * az + 0.138 * sstep(-0.37, -0.21, az) * (1 - sstep(-0.21, -0.13, az)) + 0.028 * sstep(0.37, 0.52, az);
  for (let i = -100; i <= 100; i++) assert.equal(accessoryBangs(i / 100), priorBangs(i / 100), 'accessories retain R28 fringe shape');
  assert.ok(bangs(-0.21) - bangs(0.21) > 0.1, 'the notch is an offset step, not a centered V');
  assert.ok(Math.abs(bangs(0.0) - bangs(0.37)) < 0.02, 'the long side keeps a broad blunt edge');
  for (const n of [80, 112]) {
    // Probe actual game and hero meridians, not just a continuous peak between vertices.
    const tip = Math.round(0.48 * n / (2 * Math.PI)) * (2 * Math.PI / n);
    const shoulder = x => bangs(x) - (0.460 - 0.020 * x + 0.028 * sstep(0.37, 0.52, x));
    assert.ok(shoulder(-tip) > 0.07 && shoulder(-tip) < 0.10, 'left shoulder below the main part');
    assert.ok(shoulder(tip) > 0.025 && shoulder(tip) < 0.05, 'right shoulder is shallower');
    for (const x of [-0.549, -0.39, 0.39, 0.549]) assert.ok(Math.abs(shoulder(x)) < 1e-6);
  }
  // the tooth profile is a unit triangle wave: 0 at the notches, 1 at the points
  const iwTooth = new Function(geo.match(/function iwTooth\(u\) \{[^\n]*\}/)[0] + '\nreturn iwTooth;')();
  for (const [u, v] of [[0, 0], [0.25, 0.5], [0.5, 1], [0.75, 0.5], [1, 0], [-0.5, 1]]) assert.ok(Math.abs(iwTooth(u) - v) < 1e-12, String(u));
});

test('S3 hair look: only the exact pre-fdb74165 cap passes through without the fringe points', () => {
  const prior = 'function buildCap(pole = null, hat = null, D = null) {\n  return 1;\n}\n';
  assert.equal(adaptS3HairLook(GEO, prior), prior);
  assert.throws(() => adaptS3HairLook(GEO, 'function buildCap(pole = null, hat = null, D = null, spike = false) {\n'), /S3 hair look conflict/);
  const raw = readSource(GEO);
  assert.throws(() => adaptS3HairLook(GEO, raw.replace('function buildBobCap(pole = null, hat = null, D = null, bob = true) {\n', '')), /S3 hair look conflict/);
});

test('S3 hair look: the cap breaks into rounded tentacle bundles that never sink into the skin', () => {
  const geo = compose(GEO);
  const grooves = geo.match(/const gd = (?:crest \|\| iwWave \? 0 : )?0\.016 \* sstep\(50, 90, nA\), dd = new V3\(\);/g);
  assert.equal(grooves?.length,2,'both cap builders retain the existing depth budget');
  assert.ok(grooves.some(g=>g.includes('crest || iwWave ? 0 :')), 'Crest and welded Swoop avoid double-sculpting their joined crowns');
  assert.ok(!geo.includes('const gd = 0.00045 * sstep(50, 90, nA)'));
  const capWave = '(1 - Math.sqrt(Math.abs(Math.sin(a * 4 + 0.2 * Math.sin(e * 5)))) - 0.45) * ';
  assert.equal(geo.split('return Math.min(gd * '+capWave).length, 2, 'Bob keeps the existing cap groove');
  assert.equal(geo.split('return Math.min(gd * (knotCloseCap ? lerp(0.10,0.66,sstep(1.24,2.75,Math.abs(az))) : topknotForehead ? 1-0.77*knotFront(az) : 1) * '+capWave).length, 2,
    'only bare near Knot softens the scalloped crown; far retains its original front window');
  assert.equal(geo.split(', capOffset(az, el) - 0.0022);').length, 3);
  const mats = hairBody(compose(MATS));
  assert.ok(mats.includes('iwAO *= (1.0 - 0.32 * groove)'));
});

test('S3 hair look: the nape splits between the bundles and the long curtain hangs as separate tentacles', () => {
  const geo = compose(GEO);
  assert.match(geo, /const S3_NAPE = \{"depth":0\.32,"from":1\.2,"full":2,"sharp":1\.2\};/);
  assert.match(geo, /\+ S3_NAPE\.depth \* sstep\(S3_NAPE\.from, S3_NAPE\.full, Math\.abs\(az\)\) \* iwNotch\(iwPoleQ, az, iwLine0\(az\)\);/);
  assert.equal(geo.split('function iwNotch(q, az, el)').length, 2);
  assert.match(geo, /const split = D\.lod === 'far' \? 0 : sstep\(splitStart, 0\.50, u\);/);
  assert.match(geo, /const iwSideLock = si === 2 \|\| si === 3;/);
});


test('S3 hair look: Bob lower tint only receives the connected Bob cap and never the brows', async () => {
  const { getHairStyle, BONE_INDEX } = await sourceLoadedActorFixture({
    extraExports: "export {getHairStyle, BONE_INDEX} from './src/game/character-geo.js';",
  });
  for (const lod of ['hero', 'game', 'far']) {
    for (const hair of [0, 1, 2, 3, 4, 5]) {
      const { color, skinIndex, position } = getHairStyle({ hair, hat: 0, brows: 0 }, lod).geo.attributes;
      let bob = 0, brows = 0, film = 0;
      for (let i = 0; i < position.count; i++) {
        const filmTag = color.getX(i) === 3 && color.getZ(i) === Math.fround(2.07);
        if (filmTag) ++film;
        const marker = color.getX(i) === 3 && (color.getZ(i) === 2 || filmTag);
        const brow = [BONE_INDEX.browL, BONE_INDEX.browR].includes(skinIndex.getX(i));
        if (brow) { ++brows; assert.ok(!marker, 'brows must keep their existing response'); }
        if (marker) { ++bob; assert.equal(hair, 3, 'a non-Bob mesh must not receive this material') }
      }
      assert.equal(film > 0, hair === 3 && lod !== "far", "fringe coat must stay on bare close Bob");
      if (hair === 3) assert.ok(bob > 100 && brows > 0, `${lod}: both connected hair and ordinary brows`);
    }
  }
  for (const lod of ['hero', 'game']) for (const hat of [1, 2, 3, 8, 10]) {
    const { color } = getHairStyle({ hair: 3, hat, brows: 0 }, lod).geo.attributes;
    let film = 0;
    for (let i = 0; i < color.count; ++i) if (color.getX(i) === 3 && color.getZ(i) === Math.fround(2.07)) ++film;
    // Rimmed hats keep the old coat; rimless face accessories (8, 10) preserve the bare hair exactly.
    assert.equal(film > 0, hat === 8 || hat === 10, `${lod}/${hat}: headgear coat`);
  }
  const hair = hairBody(compose(MATS));
  assert.match(hair, /float capFilm = smoothstep\(2.001,2.069,vGearCol.b\) \* \(1.0 - iwHurtM\)/);
  const dye = hair.match(/if \(bobDye\) \{\n[\s\S]*?\n {12}\}/)?.[0];
  assert.ok(dye, 'expected the complete scoped Bob dye block');
  assert.match(dye, /if \(bobDye\) \{/);
  assert.match(dye, /fwidth\(spotUV\)/);
  assert.doesNotMatch(dye, /iwH\s*\+=|iwSuck|iwCup/, 'Bob speckles must not become bump or suction geometry');
  assert.match(hair, /float bobFinish = iwBobWet \* \(1\.0 - iwHurtM\)/);
});

test('Bob rear plated return has an exclusive paired mesh marker and stays out of forward hair and gear', async () => {
  const hair = hairBody(compose(MATS));
  assert.equal(hair.match(/float iwBobPlatedReturn = 0\.0;/g)?.length, 1, 'all other material starts unchanged');
  const dyeBlock = hair.match(/if \(bobDye\) \{\n[\s\S]*?\n {12}\}/)?.[0];
  assert.ok(dyeBlock, 'Bob-only material block');
  const guard = dyeBlock.match(/bool rearBobCuff = vGearCol\.b > ([\d.]+) && vGearCol\.r > ([\d.]+);/);
  assert.ok(guard, 'phase and cuff distinction are both required');
  assert.match(dyeBlock,/if \(rearBobCuff\) \{\s*float phase = mix\(rearCuffUV\.x,0\.5-rearCuffUV\.x,step\(0\.0,vBindPos\.x\)\)/);
  assert.equal(dyeBlock.match(/iwBobPlatedReturn = smoothstep\(/g)?.length, 1, 'one derived scope-local write');
  assert.match(dyeBlock,/if \(rearBobCuff\) \{\s*\/\/[^\n]+\s*vec3 warmStone/);
  assert.match(hair,/if \(iwBobPlatedReturn > 0\.0\) \{\s*float m = iwBobPlatedReturn \* \(1\.0 - iwHurtM\);/);
  assert.doesNotMatch(dyeBlock, /cameraPosition|vViewPosition|iwH\s*[+-]?=|iwSuck|iwCup|[Ee]missive/, 'ink and satin remain attached to tissue, not the camera, relief, or glowing effects');

  const { getHairStyle, BONE_INDEX } = await sourceLoadedActorFixture({
    extraExports: "export {getHairStyle, BONE_INDEX} from './src/game/character-geo.js';",
  });
  const [, blueFloor, redFloor] = guard.map(Number);
  for (const lod of ['hero', 'game', 'far']) {
    for (const hat of [0, 1, 2]) {
      for (let style=0; style<8; style++) {
        const { color, position, skinIndex } = getHairStyle({hair: style, hat, brows: 0},lod).geo.attributes;
        const enabled = style===3 && hat===0 && lod!=='far';
        const sides = [0,0];
        let rejectedCuff = 0;
        for (let i=0; i<position.count; i++) {
          const brow = [BONE_INDEX.browL, BONE_INDEX.browR].includes(skinIndex.getX(i));
          const red=color.getX(i), blue=color.getZ(i);
          const selected = red > redFloor && blue > blueFloor;
          if (enabled && !brow && red > redFloor && blue===2) ++rejectedCuff;
          if (!selected) continue;
          assert.ok(enabled && !brow, 'rear marker must not leak outside un-hatted near Bob');
          sides[position.getX(i)>=0 ? 1 : 0]++;
        }
        if (enabled) {
          assert.ok(sides.every(n=>n>50), 'both rear cuffs are selected');
          assert.ok(rejectedCuff>50, 'tagged forward tissue still rejects the rear phase');
        }
      }
    }
  }
});

test('Pony tail pigment follows the entire rounded section without changing its coating or Knot', () => {
  const hair = hairBody(compose(MATS));
  const first = hair.indexOf('if (vHair.y < -2.12) {');
  const end = hair.indexOf('float iwRipple', first);
  assert.ok(first >= 0 && end > first);
  const tied = hair.slice(first, end);
  const branch = tied.indexOf('} else {');
  assert.ok(branch >= 0);
  assert.match(tied.slice(0, branch), /bool knotFold = vHair.y < -2\.30;[\s\S]*?if \(knotFold\)/);
  assert.doesNotMatch(tied.slice(0, branch), /ringMark|freckle|ringPigment/);
  // Stop at a separately owned physical cup: pigment itself must not change lighting.
  const relief = tied.indexOf('if (abs(vHair.y + 2.1953125) < 0.00390625)');
  assert.ok(relief > branch);
  const pony = tied.slice(branch, relief);
  assert.match(pony, /normalize\(vec2\(cs,vSinA\)/, 'both angular axes follow the same tube, including the seam');
  assert.match(pony, /smallLobe \? mat2\(/, 'a different motif phase on the shorter lobe avoids visible stamping');
  assert.match(pony, /float fwr = fwidth\(ring\), fwf = fwidth\(fleck\);/);
  assert.match(pony, /ringMark[^\n]+smoothstep\(0\.32,1\.14,fwr\)/, 'unresolved subpixel rings fade with distance');
  assert.match(pony, /vec3 pigment=mix\(ringPigment,centerPigment,ringCenter/);
  assert.doesNotMatch(pony, /iwH\s*[+\-]?=|iwAO\s*\*=|clearcoat|roughness|Emissive/i, 'pigment is not bump, ambient shade, reflected enamel, or a painted light source');
});

test('Pony uses one signed physical well in the visible outer-fold sector and no extra draw', () => {
  const geo=compose(GEO), hair=hairBody(compose(MATS));
  assert.match(geo,/const ponySculpt = styleIdx === 4 && !hat.rim && lod !== 'far'/);
  assert.match(geo,/ponyBulbCup: sd.ponySculpt === 2/);
  assert.match(geo,/o\.ponySculpt \? -2\.1953125 : -2\.1875/);
  const a=geo.indexOf('if (o.ponyBulbCup)');
  const b=geo.indexOf('tube.geo.computeVertexNormals();',a);
  assert.ok(a>=0 && b>a);
  const seat=geo.slice(a,b);
  assert.match(seat,/tube\.cs\[i\].*tube\.sn\[i\]/);
  assert.match(seat,/0\.0038\*lip-0\.0031\*bowl/);
  assert.match(seat,/P\.setXYZ/);
  assert.doesNotMatch(seat,/B\.add|addGroup|geometry.*index/);
  assert.match(hair,/if \(abs\(vHair\.y \+ 2\.1953125\) < 0\.00390625\)/);
  assert.match(hair,/iwPonyWell=max\(iwPonyWell,cap\*outer\*0\.72\)/);
  assert.match(hair,/clearcoat \*= mix\(1\.0,0\.49,iwPonyWell\)/);
});

test('Pony bind-space markings have dark centres on the actual skin at both detail levels',async()=>{
  const hair=hairBody(compose(MATS));
  const marks=[...hair.matchAll(/vec3 (back|crown|flank|lower|speck|fleckBack)=\(vBindPos-vec3\(([^)]+)\)\)\*vec3\(([^)]+)\)/g)];
  assert.equal(new Set(marks.map(m=>m[1])).size,6);
  const {getHairStyle,THREE}=await sourceLoadedActorFixture({extraExports:"export {getHairStyle} from './src/game/character-geo.js';"});
  const triangle=new THREE.Triangle(),closest=new THREE.Vector3(),origin=new THREE.Vector3();
  for (const lod of ['hero','game']) {
    const g=getHairStyle({hair:4,hat:0,brows:0},lod).geo;
    const {aHair,position}=g.attributes,ix=g.index.array;
    for (const [,name,xyz,radii] of marks) {
      const centre=new THREE.Vector3(...xyz.split(',').map(Number));
      const scale=new THREE.Vector3(...radii.split(',').map(Number));
      const marker=name==='back'||name==='crown' ? -2.1953125 : -2.265625;
      // A centre offset from the surface can still produce a visible rim,
      // but no fragment reaches the inner colour. Evaluate the ellipsoid
      // against triangles, not just the nearest coarse LOD vertex.
      let minD2=Infinity;
      for(let k=0;k<ix.length;k+=3){
        if(aHair.getY(ix[k])!==marker) continue;
        triangle.a.fromBufferAttribute(position,ix[k]).sub(centre).multiply(scale);
        triangle.b.fromBufferAttribute(position,ix[k+1]).sub(centre).multiply(scale);
        triangle.c.fromBufferAttribute(position,ix[k+2]).sub(centre).multiply(scale);
        const d2=triangle.closestPointToPoint(origin,closest).lengthSq();
        if(Number.isFinite(d2))minD2=Math.min(minD2,d2);
      }
      assert.ok(minD2<.08,lod+' '+name+' lost the pigment core: '+minD2);
    }
  }
  assert.equal((hair.match(/=iwPonyDish\(/g)||[]).length,2,'one physical stem dish and one scalp treatment');
  const dish=hair.slice(hair.indexOf('vec3 iwPonyDish('),hair.indexOf('vec3 iwTideContrast('));
  assert.match(dish,/return mix\(skin,albedo\*tissue,resolved/);
  assert.doesNotMatch(dish,/cameraPosition|vViewPosition|emissive|gl_FragCoord|uTeam/i);
});

test('Pony near lobes take different directed return paths while the distant and hatted variants retain the original rig', async () => {
  const {getHairStyle}=await sourceLoadedActorFixture({extraExports:"export {getHairStyle} from './src/game/character-geo.js';"});
  const sample=(g,marker,from,to) => {
    const {aHair,position,color}=g.attributes;
    const values=[];
    for(let i=0;i<aHair.count;i++) if(aHair.getY(i)===marker && color.getX(i)>=from && color.getX(i)<=to) {
      values.push([position.getX(i),position.getY(i),position.getZ(i)]);
    }
    return values;
  };
  const mean=(a,k)=>a.reduce((n,p)=>n+p[k],0)/a.length;
  for (const [lod,hairBudget] of [['hero',16336],['game',7696]]) {
    const g=getHairStyle({hair:4,hat:0,brows:0},lod).geo;
    assert.ok(g.index.count/3<=hairBudget,'the closed lobes stay in the previous mesh budget');
    const bulbBody=sample(g,-2.265625,.32,.51),bulbBeforeTip=sample(g,-2.265625,.76,.84);
    const bulb=sample(g,-2.265625,.96,1),spur=sample(g,-2.1953125,.94,1);
    assert.ok(bulb.length>=8&&spur.length>=8&&bulbBody.length>=36,'separate existing skinned tube sections, not painted outlines');
    // The two exposed vaults separate above one elastic; the shorter,
    // pale-cupped one is visibly higher, not an undersized buried return.
    const outer=sample(g,-2.1953125,.39,.55),inner=sample(g,-2.265625,.39,.55);
    const crown=points=>Math.max(...points.map(p=>p[1]));
    assert.ok(mean(outer,0)-mean(inner,0)>.055,'both crests fan out at the crown');
    assert.ok(crown(outer)>crown(inner)+.009,'outer crest sits above the long lobe');
    // Both branches must enter the nape after the arch, not turn away
    // from the head. Check a section, not the pole alone, at both LODs.
    const spurBeforeTip=sample(g,-2.1953125,.76,.84);
    for(const [end,mid] of [[bulb,bulbBeforeTip],[spur,spurBeforeTip]]) {
      const reach=mean(end,2)-mean(mid,2);
      assert.ok(reach>.004 && reach<.034,'inward return without a hooked tip: '+lod+' '+reach);
      assert.ok(mean(end,0)<mean(mid,0)-.007,'free points gather across the arch');
    }
    assert.ok(mean(spur,2)<mean(bulb,2)-.022,'the shorter tip separates sideways in real profile');
    assert.ok(mean(spur,1)>mean(bulb,1)+.010,'two different tip heights');
  }
  for (const [lod,hat] of [['far',0],['hero',1],['game',2]]) {
    const g=getHairStyle({hair:4,hat,brows:0},lod).geo;
    assert.equal(sample(g,-2.265625,0,1).length+sample(g,-2.1953125,0,1).length,0,'detail scope cannot leak into far/hat branches');
  }
});

test('Pony opposite points separate below the fold and share one rear projection', async () => {
  const {Character,THREE,S3_BODY_PROPORTION}=await sourceLoadedActorFixture({
    sourceOnly:true,extraExports:"export {S3_BODY_PROPORTION} from './patches/splatoon3/runtime/body-proportion.mjs';",
  });
  const character=new Character({name:'Pony side regression',sourceMotion:true,color:'#2b2cdf',
    style:{hair:4,hat:0,skin:1,outfit:0,eyes:1,brows:0}});
  character.setLod('hero');
  await character._sourceMotionLoader;
  await character.sourceMotion?.ready;
  assert.equal(character.sourceMotion.status,'ready','use actual source idle rig');
  for(let i=0;i<20;i++)character.update(1/60,{localMove:{x:0,z:0},grounded:true});
  character.root.updateMatrixWorld(true);
  const mesh=character.meshes.hair;
  mesh.skeleton.update();
  const {position,aHair,color}=mesh.geometry.attributes, indices=mesh.geometry.index.array;
  const world=Array.from({length:position.count},(_,i)=>mesh.applyBoneTransform(i,
    new THREE.Vector3().fromBufferAttribute(position,i)).applyMatrix4(mesh.matrixWorld));
  const cam=new THREE.PerspectiveCamera(27,1,.01,30);
  // These crop coordinates were authored with the native 0.04 m head drop.
  // Follow the shorter neck without moving or resizing the air/edge probes.
  const headShift=0.04-S3_BODY_PROPORTION.head.drop;
  const cameraY=1.22+headShift, targetY=1.16+headShift;
  // Scan all triangles, not just the lobes, so the opening cannot be
  // satisfied by painting the inside edge dark or filling it with scalp.
  cam.position.set(3.5,cameraY,0);cam.lookAt(0,targetY,0);cam.updateMatrixWorld();
  const profile=world.map(p=>{const q=p.clone().project(cam);return [320+320*q.x,320-320*q.y];});
  // The arch is forward of the old rearward sweep. Translate the fixed
  // 28px aperture without changing its size or its required open air.
  const probe=405,windowStart=392,windowEnd=windowStart+28;
  let openRows=0;
  for (let y=258;y<=267;y++) {
    const hits=[];
    let blocked=false;
    for(let j=0;j<indices.length;j+=3){
      const at=hits.length;
      for(let k=0;k<3;k++){
        const a=profile[indices[j+k]],b=profile[indices[j+(k+1)%3]];
        if((a[1]>y)!==(b[1]>y))hits.push(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]));
      }
      if(hits.length===at+2&&(hits[at]<probe)!==(hits[at+1]<probe))blocked=true;
    }
    const left=Math.max(...hits.filter(x=>x<probe)), right=Math.min(...hits.filter(x=>x>=probe));
    if(!blocked&&left>380&&right<455&&Math.min(windowEnd,right)-Math.max(windowStart,left)>=14) openRows++;
  }
  assert.ok(openRows>=8,'the side arch must have real open space between its two edges');
  // Sample triangle cross-sections over the last 30 rendered rows.
  // Keep the return gentle in profile; a mirrored pose is not the
  // opposite point in a moving turntable shot.
  for(const yaw of [90,270]) {
    const a=yaw*Math.PI/180;
    cam.position.set(3.5*Math.sin(a),cameraY,3.5*Math.cos(a));
    cam.lookAt(0,targetY,0); cam.updateMatrixWorld();
    const screen=world.map(p=>{const q=p.clone().project(cam);return [320+320*q.x,320-320*q.y];});
    for(const tag of [-2.265625,-2.1953125]) {
      const tip=i=>aHair.getY(i)===tag&&color.getX(i)>.53;
      const bottom=Math.max(...screen.filter((_,i)=>tip(i)).map(p=>p[1]));
      const centres=[];
      for(let row=0;row<30;row++) {
        const y=bottom-29.5+row, xs=[];
        for(let j=0;j<indices.length;j+=3) {
          if(!tip(indices[j])||!tip(indices[j+1])||!tip(indices[j+2]))continue;
          for(let k=0;k<3;k++) {
            const p=screen[indices[j+k]],q=screen[indices[j+(k+1)%3]];
            if((p[1]>y)!==(q[1]>y))xs.push(p[0]+(y-p[1])*(q[0]-p[0])/(q[1]-p[1]));
          }
        }
        assert.ok(xs.length>=2,'both boundaries must remain visible in the lobe projection');
        centres.push((Math.min(...xs)+Math.max(...xs))/2);
      }
      const avg=a=>a.reduce((s,v)=>s+v,0)/a.length;
      const turn=avg(centres.slice(-6))-avg(centres.slice(0,6));
      assert.ok(yaw===90 ? turn<0&&turn> -5 : Math.abs(turn)<1.75,
        'bounded signed projection '+yaw+' '+tag+': '+turn);
    }
  }
  // Two neighbouring side views are the held-out production camera witnesses.
  // Deposit all actor-hair faces into the small depth window, so an overlapping
  // blade or its dark pigment cannot fool the genuinely unoccupied raster.
  for(const [yaw,rowsNeeded,gapNeeded] of [[270,17,14],[277,16,12],[180,18,0]]) {
    const r=yaw*Math.PI/180;
    cam.position.set(3.5*Math.sin(r),cameraY,3.5*Math.cos(r)); cam.lookAt(0,targetY,0); cam.updateMatrixWorld();
    const projected=world.map(p=>{const q=p.clone().project(cam);return [320+320*q.x,320-320*q.y,q.z];});
    const rear=yaw===180;
    // Keep the calibrated side windows and air thresholds; in back, require
    // two distinct owners under a single taper rather than a fused surface.
    const tipOwner=i=>aHair.getY(i)===-2.265625?1:aHair.getY(i)===-2.1953125?2:0;
    const tips=projected.map((_,i)=>i).filter(i=>tipOwner(i)&&color.getX(i)>.70);
    const center=owner=>{
      const points=tips.filter(i=>tipOwner(i)===owner&&color.getX(i)>.94);
      return points.reduce((sum,i)=>sum+projected[i][0],0)/points.length;
    };
    const inside=center(1),outside=center(2),mid=Math.round((inside+outside)/2);
    if(!rear){
      assert.ok(inside>=229&&inside<=243,'inner point must return toward the nape: '+inside);
      assert.ok(outside>=198&&outside<=218,'outer point must stay on the free side: '+outside);
      assert.ok(inside-outside>=20&&inside-outside<=32,'preserve the lateral parting: '+(inside-outside));
    }
    // Both tip tapers are visible in this band. The shorter branch
    // terminates above the lower pole; a rear view follows the latter.
    const left=rear?310:mid-23,right=rear?370:mid+23;
    const top=rear?295:286,bottom=rear?320:310,width=right-left+1;
    const assess=(screen,progress=color)=>{
      // In the rear view the tips should overlap in projection, not be fused.
      const footprints=rear?new Uint8Array(width*(bottom-top+1)):null;
      const tags=new Uint8Array(width*(bottom-top+1)), depth=new Float32Array(tags.length).fill(Infinity);
      for(let j=0;j<indices.length;j+=3){
        const [a,b,c]=[screen[indices[j]],screen[indices[j+1]],screen[indices[j+2]]];
        const y0=Math.max(top,Math.ceil(Math.min(a[1],b[1],c[1]))),y1=Math.min(bottom,Math.floor(Math.max(a[1],b[1],c[1])));
        const x0=Math.max(left,Math.ceil(Math.min(a[0],b[0],c[0]))),x1=Math.min(right,Math.floor(Math.max(a[0],b[0],c[0])));
        if(y1<y0||x1<x0)continue;
        const det=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
        if(Math.abs(det)<1e-9)continue;
        const owner=tipOwner(indices[j]);
        const t0=progress.getX(indices[j]),t1=progress.getX(indices[j+1]),t2=progress.getX(indices[j+2]);
        for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
          const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/det;
          const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/det,w=1-u-v;
          if(Math.min(u,v,w)<-1e-6)continue;
          const z=a[2]*u+b[2]*v+c[2]*w,k=(x-left)+(y-top)*width;
          // Hidden roots must not pose as a point or supply a false overlap.
          const id=owner&&(u*t0+v*t1+w*t2)>.70?owner:3;
          if(rear&&id!==3)footprints[k]|=id;
          if(z<depth[k]){depth[k]=z;tags[k]=id;}
        }
      }
      if(rear){
        let shared=0,base=0,end=0;
        for(let y=top;y<=bottom;y++){
          const i=(y-top)*width,row=footprints.subarray(i,i+width);
          if(y<=314&&row.includes(3))shared++;
          if(y>=296&&y<=300)base+=row.reduce((n,q)=>n+(q!==0),0);
          if(y>=316)end+=row.reduce((n,q)=>n+(q!==0),0);
        }
        return {rows:shared,largest:0,base,end};
      }
      let rows=0,largest=0;
      for(let y=top;y<=bottom;y++){
        const row=tags.subarray((y-top)*width,(y-top+1)*width);
        const a=row.lastIndexOf(2),b=row.indexOf(1);
        if(a<0||b-a<2||row.reduce((s,t)=>s+(t===2),0)<3||row.reduce((s,t)=>s+(t===1),0)<3)continue;
        if(row.subarray(a+1,b).some(id=>id))continue;
        rows++;largest=Math.max(largest,b-a-1);
      }
      return {rows,largest};
    };
    const {rows,largest,base,end}=assess(projected);
    assert.ok(rows>=rowsNeeded&&largest>=gapNeeded,
      `distal projection at ${yaw}° (${rows} rows / ${largest}px)`);
    assert.equal(assess(projected,{getX:()=>.55}).rows,0,'hidden root fragments never count as tips');
    if(rear){
      // Compare equal bands of the last visible section. A valid overlap must
      // actually narrow towards the pole, rather than terminate in a round bead.
      assert.ok(end>0&&end<base*.55,'the lower rear contour must taper');
      const blunt=projected.map(([x,y,z],i)=>[x,tipOwner(i)?Math.min(y,314):y,z]);
      assert.equal(assess(blunt).end,0,'a cut-off taper is not a point');
      const split=projected.map(([x,y,z],i)=>[x+(tipOwner(i)===2?12:0),y,z]);
      assert.ok(assess(split).rows<rowsNeeded,'a divided rear silhouette must fail');
    }else{
      // Mutation: put both point centrelines together without hiding either by
      // colour. Their fused silhouette must not pass the open-air check.
      const dx=inside-outside;
      const fused=projected.map(([x,y,z],i)=>[x+(tipOwner(i)===2?dx:0),y,z]);
      const bad=assess(fused);
      assert.ok(bad.rows<rowsNeeded||bad.largest<gapNeeded,'fused tips must fail');
    }
  }
});

test('Pony distal recurve preserves both closed oriented tube surfaces at hero and game detail', async () => {
  const {getHairStyle}=await sourceLoadedActorFixture({extraExports:"export {getHairStyle} from './src/game/character-geo.js';"});
  for(const lod of ['hero','game'])for(const tag of [-2.265625,-2.1953125]){
    const mesh=getHairStyle({hair:4,hat:0,brows:0},lod).geo,{position,aHair,normal}=mesh.attributes;
    const welded=new Map(),edges=new Map(),a=mesh.index.array, xyz=i=>[position.getX(i),position.getY(i),position.getZ(i)];
    function weld(i) {
      const k=xyz(i).map(x=>Math.round(x*1e6)).join('/');
      if(!welded.has(k))welded.set(k,welded.size);
      return welded.get(k);
    }
    let count=0;
    for(let j=0;j<a.length;j+=3){
      const triangle=[a[j],a[j+1],a[j+2]];
      if(!triangle.every(i=>aHair.getY(i)===tag))continue;
      const vertices=triangle.map(weld);
      assert.equal(new Set(vertices).size,3,'no newly collapsed cap/ring face');
      const [p,q,r]=triangle.map(xyz),x=q.map((v,j)=>v-p[j]),y=r.map((v,j)=>v-p[j]);
      const n=[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]],area=Math.hypot(...n);
      assert.ok(area>1e-11,'finite nonzero triangle area');
      for(let k=0;k<3;k++){
        const u=vertices[k],v=vertices[(k+1)%3],e=u<v?u+'/'+v:v+'/'+u,o=edges.get(e)??[0,0];
        o[0]++;o[1]+=u<v?1:-1;edges.set(e,o);
        // Both tubes remain outward; the short-lobe floor is unchanged.
        {
          const i=triangle[k];
          const dot=normal.getX(i)*n[0]+normal.getY(i)*n[1]+normal.getZ(i)*n[2];
          assert.ok(dot>(tag===-2.1953125 ? .25 : 0)*area,'lobe normals point outward');
        }
      }
      count++;
    }
    assert.ok(count>1000);
    assert.ok([...edges.values()].every(([faces,winding])=>faces===2&&winding===0),
      'both welded seams and poles remain watertight with opposite half-edges');
  }
});

test('Pony elastic meets the gathered cap all the way around, not a long bare stem', async () => {
  const {getHairStyle,THREE}=await sourceLoadedActorFixture({extraExports:"export {getHairStyle} from './src/game/character-geo.js';"});
  for(const lod of ['hero','game']) {
    const {attributes:{position,color,aTint},index}=getHairStyle({hair:4,hat:0,brows:0},lod).geo;
    const cuff=[], cap=[], center=new THREE.Vector3(),point=i=>new THREE.Vector3().fromBufferAttribute(position,i);
    // Fabric and scalp are separate surfaces. Exclude the shoulder that
    // emerges through the band: its distance to the band is always zero.
    for(let i=0;i<position.count;i++)if(aTint.getX(i)===-4 && position.getY(i)>1.3) {
      const p=point(i); cuff.push(p); center.add(p);
    }
    assert.ok(cuff.length);
    center.multiplyScalar(1/cuff.length);
    for(let i=0;i<index.count;i+=3){
      const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2);
      if([a,b,c].every(j=>Math.abs(color.getX(j)-2.6)<1e-4))
        cap.push(new THREE.Triangle(point(a),point(b),point(c)));
    }
    assert.ok(cap.length);
    // Infer the elastic's tilt from its section rather than assuming
    // world Y. A good fit in one profile can hide a long opposite gap.
    let yy=0,yz=0,zz=0;
    for(const p of cuff){
      const y=p.y-center.y,z=p.z-center.z;
      yy+=y*y;yz+=y*z;zz+=z*z;
    }
    const angle=.5*Math.atan2(-2*yz,zz-yy),axis=new THREE.Vector3(0,Math.cos(angle),Math.sin(angle));
    const fits=offset=>{
      const gaps=Array(8).fill(Infinity),nearest=new THREE.Vector3();
      for(const p of cuff){
        const tangent=axis.y*(p.z-center.z)-axis.z*(p.y-center.y);
        const sector=Math.floor((Math.atan2(tangent,p.x-center.x)+Math.PI)*4/Math.PI)%8;
        const moved=p.clone().addScaledVector(axis,offset);
        for(const tri of cap){
          tri.closestPointToPoint(moved,nearest);
          gaps[sector]=Math.min(gaps[sector],moved.distanceToSquared(nearest));
        }
      }
      return gaps.every(gap=>gap<=.010**2);
    };
    assert.ok(fits(0),'all eight sectors sit within .010 of the cap at '+lod);
    assert.ok(!fits(.035),'lifting the elastic must expose a detectable stem');
  }
});

test('Pony cheek locks reach the jaw and taper toward the ears without replacing the tied lobes', async () => {
  const {getHairStyle}=await sourceLoadedActorFixture({extraExports:"export {getHairStyle} from './src/game/character-geo.js';"});
  const marker=-1.75;
  for (const [lod,budget] of [['hero',15496],['game',7388],['far',2168]]) {
    const {geo}=getHairStyle({hair:4,hat:0,brows:0},lod);
    assert.ok(geo.index.count/3<=budget,lod+' cheek detail reuses the strand budget');
    const {position:p,color:c,aHair:h}=geo.attributes;
    for (const side of [-1,1]) {
      const cheek=[],end=[];
      for (let i=0;i<p.count;i++) {
        if (h.getY(i)!==marker || Math.sign(p.getX(i))!==side) continue;
        const t=c.getX(i);
        if (t===1) end.push(i);
        if (t>=.51 && t<=.72) cheek.push(i);
      }
      assert.ok(cheek.length>=6 && end.length>=6,lod+' resolves each cheek and free tip');
      const low=Math.min(...end.map(i=>p.getY(i)));
      const avgZ=g=>g.reduce((s,i)=>s+p.getZ(i),0)/g.length;
      const width=g=>Math.max(...g.map(i=>p.getX(i)))-Math.min(...g.map(i=>p.getX(i)));
      assert.ok(low>1.090 && low<1.127,lod+' falls to the jaw rather than mid-cheek');
      assert.ok(avgZ(cheek)-avgZ(end)>.015,lod+' turns back toward the ear, not forward toward the nose');
      assert.ok(width(cheek)>.015 && width(end)<.60*width(cheek),lod+' tapered cheek section');
    }
    for (const hat of [1,2,3]) {
      const {aHair}=getHairStyle({hair:4,hat,brows:0},lod).geo.attributes;
      for(let i=0;i<aHair.count;i++)assert.notEqual(aHair.getY(i),marker,lod+' leaves the brim-specific cut untouched');
    }
  }
});
