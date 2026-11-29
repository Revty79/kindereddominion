import crypto from "node:crypto";
import type {PoolClient} from "pg";
import type {ContentPack,Scenario} from "../src/content/types";
import {gameplayFingerprint} from "../src/engine/identity";
import {regressionResult} from "../src/sandbox/laboratory";
import {validateScenario} from "../src/sandbox/scenario";
import {publicationDraft} from "./runtime-publication";
import {activeContent} from "./catalog";
import {digest} from "./security";
import {reject} from "./errors";
import {isMultiplayerLaboratory,publicationLaboratoryEligibility,candidateMultiplayerRegression,verifyMultiplayerLaboratoryReceipt,changedMultiplayerRules} from "./multiplayer-release-laboratory";

export function gameplayChanges(base:ContentPack,next:ContentPack,ids:string[]){
  return ids.filter(id=>{const card=next.cards.find(c=>c.id===id),old=base.cards.find(c=>c.id===id);return card&&(!old||old.kindred!==card.kindred||gameplayFingerprint(old)!==gameplayFingerprint(card));});
}
export async function runPublicationLaboratory(c:PoolClient,draftId:string,scenarioId:string,actor:{id:string;role:string},shopDraft?:{id:string;revision:number}){
  const draft=await publicationDraft(c,draftId,actor),workspace=(await c.query("SELECT workspace FROM kd.studio_workspace WHERE player_id=$1",[actor.id])).rows[0]?.workspace;
  const multiplayer=workspace?.multiplayerScenarios?.find((s:any)=>s.id===scenarioId);
  if(multiplayer){
    const eligibility=await publicationLaboratoryEligibility(c,actor,shopDraft),{scenario,report}=await candidateMultiplayerRegression(multiplayer,draft.payload.pack,eligibility,shopDraft),id=crypto.randomUUID(),scenarioJSON=JSON.stringify(scenario);
    await c.query("INSERT INTO kd.content_release_lab(id,draft_id,actor_id,scenario_id,draft_digest,scenario_digest,scenario,report) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id,draftId,actor.id,scenarioId,draft.payload_digest,digest(scenario),scenario,{...report,scenarioJSON}]);
    return {id,draftId,scenarioId,report};
  }
  const original:Scenario|undefined=workspace?.scenarios.find((s:Scenario)=>s.id===scenarioId);
  if(!original)reject(404,"scenario_missing","Select a saved scenario from your own private Battle Laboratory.");
  const candidate=draft.payload.pack as ContentPack,library=new Map(candidate.cards.map(card=>[card.id,card]));
  for(const instance of Object.values(original.state.cards)){
    const before=original.content.cards.find(card=>card.id===instance.definitionId),after=library.get(instance.definitionId);
    if(!before||!after||before.kindred!==after.kindred||gameplayFingerprint(before)!==gameplayFingerprint(after))reject(409,"laboratory_revision","A used scenario definition differs from the release. Refresh the scenario with the exact candidate definitions.");
  }
  const scenario:Scenario={...structuredClone(original),content:structuredClone(candidate)};
  if(scenario.laboratory)scenario.laboratory={...scenario.laboratory,contentRevision:{id:candidate.id,createdAt:candidate.createdAt,engineVersion:candidate.engineVersion}};
  if(validateScenario(scenario).some(i=>i.severity==="error"))reject(400,"laboratory_invalid","The saved scenario does not pass the shared Battle Laboratory validators.");
  const action=scenario.laboratory?.intendedAction;
  if(!action)reject(400,"laboratory_action_required","Save a legal intended regression action in Battle Laboratory first.");
  // Legacy replay signatures intentionally retain ordered JSON. Keep this new
  // evidence's exact representation rather than changing historical signatures
  // or relying on PostgreSQL jsonb's object ordering.
  const scenarioJSON=JSON.stringify(scenario),result=regressionResult(JSON.parse(scenarioJSON)),covered=action.type==="play"?[scenario.state.cards[action.card]?.definitionId].filter(Boolean):[];
  const report={...result,covered,classification:scenario.laboratory?.classification??"artificial",engineVersion:candidate.engineVersion,competitive:false,rewardsGranted:false};
  const id=crypto.randomUUID();await c.query("INSERT INTO kd.content_release_lab(id,draft_id,actor_id,scenario_id,draft_digest,scenario_digest,scenario,report) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id,draftId,actor.id,scenarioId,draft.payload_digest,digest(scenario),scenario,{...report,scenarioJSON}]);
  return {id,draftId,scenarioId,report};
}
export async function requireLaboratory(c:PoolClient,content:any,ids:string[],shopDocument?:unknown){
  if(!content)return [];
  const draft=await publicationDraft(c,content.id,{id:"",role:"administrator"}),base=await activeContent(c),changed=gameplayChanges(base,draft.payload.pack,draft.payload.cardIds),changedRules=changedMultiplayerRules(base,draft.payload.pack,draft.payload.ruleIds??[]);
  const rows=ids.length?(await c.query("SELECT id,actor_id,scenario_id,draft_digest,scenario_digest,scenario,report FROM kd.content_release_lab WHERE id=ANY($1::uuid[]) AND draft_id=$2",[ids,content.id])).rows:[];
  if(rows.length!==ids.length||rows.some(r=>r.draft_digest!==draft.payload_digest||digest(r.scenario)!==r.scenario_digest||!r.report.passed))reject(400,"laboratory_receipt","Select passing server-verified Battle Laboratory results for this exact content draft.");
  let eligibility:Awaited<ReturnType<typeof publicationLaboratoryEligibility>>|undefined;
  for(const row of rows){const exact=row.report.scenarioJSON?JSON.parse(row.report.scenarioJSON):row.scenario;if(digest(exact)!==row.scenario_digest)reject(409,"laboratory_receipt","The laboratory evidence failed checksum verification.");
    if(isMultiplayerLaboratory(exact)){eligibility??=await publicationLaboratoryEligibility(c,undefined,undefined,shopDocument);try{await verifyMultiplayerLaboratoryReceipt(row,draft.payload.pack,eligibility);}catch{reject(409,"laboratory_engine_changed","The exact multiplayer ruleset, content, eligibility or expected outcome changed. Run and review fresh laboratory evidence.");}}
    else{if(exact.format!==undefined)reject(409,"laboratory_engine_changed","This laboratory receipt family is unsupported.");const current=regressionResult(exact);if(!current.passed||current.stateSignature!==row.report.stateSignature)reject(409,"laboratory_engine_changed","The deployed engine no longer reproduces this result. Run and review fresh laboratory evidence.");}
  }
  const coveredRules=new Set(rows.filter(r=>r.report.classification==="production-representative").flatMap(r=>r.report.coveredRules??[]));
  if(changedRules.some(id=>!coveredRules.has(id)))reject(400,"laboratory_ruleset_coverage","Run a representative saved legal placement regression for each new or changed multiplayer declaration before release review.");
  const covered=new Set(rows.flatMap(r=>r.report.covered));
  if(changed.some(id=>!covered.has(id)))reject(400,"laboratory_coverage","Run a saved legal placement regression for each new or changed gameplay card before release approval.");
  return rows.map(r=>{const {scenarioJSON:_,...report}=r.report;return {id:r.id,scenarioId:r.scenario_id,report};});
}
