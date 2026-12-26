// Same authored press and pivots, with the kit's separate fixed finish.
import { MODELS as BASES, buildStamper } from './splatanas.mjs';
export const FOLLOWUP_MODELS=Object.freeze({
 Saber_Normal_02:Object.freeze({...BASES['s3-saber-normal'],sourceRow:'Saber_Normal_02',baseId:'s3-saber-normal',
   name:'Stickerz Splatana Stamper',sourceUrl:'https://splatoonwiki.org/wiki/File:S3_Weapon_Main_Stickerz_Splatana_Stamper.png',
   build(d){return buildStamper(d,'stickerz');}
 })
});
