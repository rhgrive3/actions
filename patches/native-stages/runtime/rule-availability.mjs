import {SOURCE_STAGES} from './source-catalog.mjs';
import {NATIVE_MAPS} from './registry.mjs';
/** Local build capability only. This does not classify retail rule availability
 * or prove that compound human jump/climb routes are physically impossible. */
export function nativeStageRuleStatus(id,mode,stages=SOURCE_STAGES){
 const stage=stages.find(s=>s.id===id);if(!stage)return null;
 if (mode==='boss' && NATIVE_MAPS.some(map=>map.id===id && map.noBoss)) {
  return {id,mode,name:stage.name,supported:false,status:'native-boss-unsupported',reason:'このネイティブステージはボスバトルに対応していません。'};
 }
 const status=stage.ruleAvailability?.[mode];
 return {id,mode,name:stage.name,supported:status?.supported!==false,...status};
}
