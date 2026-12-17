// Splatoon 3 does not label hair tiles in Player Settings. These are the matching
// Japanese and English in-game Splatfest call signs (CommonMsg/VS/CallSign,
// Inkling 0100–0115, Octoling 0130–0137), keyed by the exact model-pack slot.
// https://github.com/Leanny/splat3/tree/main/data/language
const pack=(rows)=>Object.freeze(rows.map(([slot,fallback,guide,ja,en])=>Object.freeze({slot,fallback,guide,ja,en})));
export const PACK_HAIR_STYLES=Object.freeze({
  inkling:pack([
    ["012",0,1,"ミツアミ","Braid"],
    ["015",4,2,"コーンロウ","Cornrows"],
    ["013",7,3,"むぞうさ","Bed Head"],
    ["014",4,4,"ウェット","Wet Hair"],
    ["000",0,5,"ロングヘア","Hippie"],
    ["006",6,6,"ちょんまげ","Topknot"],
    ["001",3,7,"ショートカット","Short Trim"],
    ["007",1,8,"オールバック","Slick"],
    ["003",7,9,"ウェービー","Wave"],
    ["008",3,10,"ボウズ","Buzz-Cut"],
    ["002",4,11,"おだんご","Double-Bun"],
    ["009",4,12,"アシメ","Hipster"],
    ["005",2,13,"ぱっつん","Banger"],
    ["010",3,14,"ツンツン","Spike Hair"],
    ["004",2,15,"ツインテ","Pigtail"],
    ["011",5,16,"マッシュ","Bowl Cut"],
  ]),
  octoling:pack([
    ["004",3,17,"タテロール","Tentatwists"],
    ["006",7,18,"ロンゲ","Octolocks"],
    ["005",6,19,"フェード","Fade"],
    ["007",5,20,"リーゼント","Surfcurl"],
    ["000",0,21,"カーリーヘア","Tentacurl"],
    ["002",1,22,"モヒカン","Punk"],
    ["001",4,23,"ポニテ","Pony"],
    ["003",2,24,"アフロ","Afro"],
  ]),
});

// Stored eight-slot indices stay unchanged; these are the slots the installer displays.
export const NATIVE_PACK_HAIR_SLOTS=Object.freeze({
  inkling:Object.freeze(['000','007','002','001','005','011','006','003']),
  octoling:Object.freeze(['000','002','003','004','001','007','005','006']),
});
const SPECIES_DISPLAY=Object.freeze({
  inkling:Object.freeze({ja:'インクリング',en:'Inkling'}),
  octoling:Object.freeze({ja:'オクトリング',en:'Octoling'}),
});
const localized=(entry,lang)=>entry?.[/^ja(?:[-_]|$)/i.test(String(lang))?'ja':'en']??'';
export function playerHairLabel(species,slot,lang){
  return localized(PACK_HAIR_STYLES[species]?.find((entry)=>entry.slot===slot),lang);
}
export function playerSpeciesLabel(species,lang){
  return localized(SPECIES_DISPLAY[species],lang);
}
