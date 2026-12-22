// Revision-owned visual descriptors. Gameplay continues to use the original
// six main catalogue rows and nine official alternate kit rows.
import { buildSplatDualies } from './dualies-splat-rebuild.mjs';
import { buildDapple } from './dualies-dapple-rebuild.mjs';
import { buildGlooga, buildGloogaDeco } from './dualies-glooga-rebuild.mjs';
import { buildSquelchers } from './dualies-squelchers-rebuild.mjs';
import { buildTetra } from './dualies-tetra-rebuild.mjs';
import { buildDouser } from './dualies-douser-rebuild.mjs';

export const MODELS = Object.freeze({
  dualies: { sourceModel:'Wmn_Maneuver_NormalT', build:d=>buildSplatDualies(d) },
  's3-maneuver-short': { sourceModel:'Wmn_Maneuver_Short', build:d=>buildDapple(d) },
  's3-maneuver-gallon': { sourceModel:'Wmn_Maneuver_Gallon', build:d=>buildGlooga(d) },
  's3-maneuver-dual': { sourceModel:'Wmn_Maneuver_Dual_L', build:d=>buildSquelchers(d,'base','right'), buildLeft:d=>buildSquelchers(d,'base','left') },
  's3-maneuver-stepper': { sourceModel:'Wmn_Maneuver_Stepper', build:d=>buildTetra(d) },
  's3-maneuver-long': { sourceModel:'Wmn_Maneuver_Long', build:d=>buildDouser(d) },
});

const refUrl = 'https://github.com/Leanny/splat3/blob/7280ff9cde8bb1c5dcef46c700c326471584d2e6/images/weapon/Wst_';
function appearance(sourceRow, baseId, name, builder, leftBuilder = null, sourceModel = MODELS[baseId].sourceModel) {
  const wrap=build=>def=>{
    const d=build(def);
    d.variantSourceRow=sourceRow; d.baseModelId=baseId;
    return d;
  };
  return Object.freeze({ baseId, sourceRow, name, sourceModel, sourceUrl:refUrl+sourceRow+'.png', referenceVersion:'11.3.0',
    visualStatus:'reconstructed-procedural',
    build:wrap(builder), ...(leftBuilder ? {buildLeft:wrap(leftBuilder)} : {}),
  });
}

export const FOLLOWUP_MODELS = Object.freeze({
  Maneuver_Normal_01: appearance('Maneuver_Normal_01','dualies','Enperry Splat Dualies',d=>buildSplatDualies(d,'Maneuver_Normal_01')),
  Maneuver_Normal_02: appearance('Maneuver_Normal_02','dualies','Twinklez Splat Dualies',d=>buildSplatDualies(d,'Maneuver_Normal_02'),d=>buildSplatDualies(d,'Maneuver_Normal_02','left')),
  Maneuver_Short_01: appearance('Maneuver_Short_01','s3-maneuver-short','Dapple Dualies Nouveau',d=>buildDapple(d,'Maneuver_Short_01')),
  Maneuver_Short_02: appearance('Maneuver_Short_02','s3-maneuver-short','Dapple Dualies NOC-T',d=>buildDapple(d,'Maneuver_Short_02')),
  Maneuver_Gallon_01: appearance('Maneuver_Gallon_01','s3-maneuver-gallon','Glooga Dualies Deco',d=>buildGloogaDeco(d)),
  Maneuver_Dual_01: appearance('Maneuver_Dual_01','s3-maneuver-dual','Custom Dualie Squelchers',d=>buildSquelchers(d,'custom','right'),d=>buildSquelchers(d,'custom','left')),
  Maneuver_Dual_02: appearance('Maneuver_Dual_02','s3-maneuver-dual','Hoofz Dualie Squelchers',d=>buildSquelchers(d,'hoofz','right'),d=>buildSquelchers(d,'hoofz','left')),
  Maneuver_Stepper_01: appearance('Maneuver_Stepper_01','s3-maneuver-stepper','Light Tetra Dualies',d=>buildTetra(d,{light:true})),
  Maneuver_Long_01: appearance('Maneuver_Long_01','s3-maneuver-long','Custom Douser Dualies FF',d=>buildDouser(d,true)),
});

// Side Order replica is appearance only. Do not add a match weapon/kit row.
export const COSMETIC_MODELS = Object.freeze({
  Maneuver_Normal_O: Object.freeze({ ...appearance('Maneuver_Normal_O','dualies','Order Dualie Replicas',d=>buildSplatDualies(d,'Maneuver_Normal_O'),null,null),
    nameJa:'オーダーマニューバー レプリカ' }),
});
