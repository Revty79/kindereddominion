import type {PoolClient} from "pg";
import type {ContentPack} from "../src/content/types";
import {multiplayerRegression,rulesetExecutionDefinition,type MultiplayerScenario,type LaboratoryEligibility} from "../src/sandbox/multiplayer-laboratory";
import {executionCanonical,executionSignature} from "../src/multiplayer/replay-v1";
import {gameplayFingerprint} from "../src/engine/identity";
import {selectedConfiguration} from "./configuration";
import {shopSchema} from "./shop-rules";
import {reject} from "./errors";

export const isMultiplayerLaboratory=(s:any):s is MultiplayerScenario=>s?.format==="kindred-multiplayer-laboratory";
export function changedMultiplayerRules(base:ContentPack,next:ContentPack,ids:readonly string[]){
  return ids.filter(id=>{const after=next.rulesets.find(r=>r.id===id),before=base.rulesets.find(r=>r.id===id);return after?.multiplayer&&after.availability!=="retired"&&(!before?.multiplayer||executionCanonical(rulesetExecutionDefinition(before))!==executionCanonical(rulesetExecutionDefinition(after)));});
}
export async function publicationLaboratoryEligibility(c:PoolClient,actor?:{id:string;role:string},shopDraft?:{id:string;revision:number},document?:unknown):Promise<LaboratoryEligibility>{
  let value=document;
  if(shopDraft){const row=(await c.query("SELECT revision,created_by,document,published_version FROM kd.configuration_draft WHERE id=$1 AND domain='shop'",[shopDraft.id])).rows[0];
    if(!row||!actor||actor.role!=="administrator"&&row.created_by!==actor.id)reject(404,"configuration_missing","Select your own saved Shop draft for this laboratory dependency.");
    if(row.revision!==shopDraft.revision||row.published_version)reject(409,"stale_configuration","Select the current unpublished Shop draft and run fresh laboratory evidence.");value=row.document;
  }
  if(value===undefined)value=(await selectedConfiguration(c,"shop"))?.document;
  if(value===undefined)return {collections:[],rarities:{}};
  const rules=shopSchema.parse(value);return {collections:rules.collections.map(r=>({id:r.id,name:r.name,status:r.status,cards:[...r.cards]})),rarities:{...rules.rarities}};
}
export async function candidateMultiplayerRegression(original:MultiplayerScenario,candidate:ContentPack,eligibility:LaboratoryEligibility,shopDraft?:{id:string;revision:number}){
  const after=candidate.rulesets.find(r=>r.id===original.rule.id);
  if(!after||executionCanonical(rulesetExecutionDefinition(after))!==executionCanonical(rulesetExecutionDefinition(original.rule)))reject(409,"laboratory_ruleset_revision","The saved scenario declaration or construction differs from this exact release. Refresh its immutable private revision.");
  for(const id of new Set(original.decks.flat())){const before=original.content.cards.find(c=>c.id===id),next=candidate.cards.find(c=>c.id===id);
    if(!before||!next||before.kindred!==next.kindred||gameplayFingerprint(before)!==gameplayFingerprint(next))reject(409,"laboratory_revision","A used scenario definition differs from this release. Save a fresh scenario against its exact definitions.");}
  const scenario:MultiplayerScenario={...structuredClone(original),content:structuredClone(candidate),contentChecksum:await executionSignature(candidate),rule:structuredClone(after),eligibility:structuredClone(eligibility),eligibilityContext:shopDraft?{kind:"private-shop-draft",...shopDraft}:{kind:"published"}},
    result=await multiplayerRegression(scenario,eligibility),report={...result,coveredRules:scenario.classification==="production-representative"?result.coveredRules:[],eligibilityChecksum:await executionSignature(eligibility)};
  return {scenario,report};
}
/** Restore uses captured membership; live release review explicitly supplies its exact selected membership. */
export async function verifyMultiplayerLaboratoryReceipt(row:any,candidate:ContentPack,eligibility?:LaboratoryEligibility){
  const scenario=typeof row.report.scenarioJSON==="string"?JSON.parse(row.report.scenarioJSON):row.scenario;
  if(!isMultiplayerLaboratory(scenario)||scenario.content.id!==candidate.id||scenario.contentChecksum!==await executionSignature(candidate))throw Error("Multiplayer laboratory receipt has incompatible candidate content.");
  const captured=scenario.eligibility??{collections:[],rarities:{}},selected=eligibility??captured;
  if(await executionSignature(captured)!==row.report.eligibilityChecksum||await executionSignature(selected)!==row.report.eligibilityChecksum)throw Error("Multiplayer laboratory eligibility dependencies changed. Run and review fresh evidence.");
  const result=await multiplayerRegression(scenario,selected),covered=scenario.classification==="production-representative"?result.coveredRules:[];
  const {scenarioJSON:_,eligibilityChecksum:__,...stored}=row.report;
  if(executionCanonical({...result,coveredRules:covered})!==executionCanonical(stored))
    throw Error("Multiplayer laboratory receipt differs from the actual captured executor result.");
  return result;
}
