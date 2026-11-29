import crypto from "node:crypto";
import type {PoolClient} from "pg";
import {profile,type Actor} from "./auth";
import {ApiError,reject} from "./errors";
import {privateRuleset,checkedPrivateDeck,type PrivateRules} from "./multiplayer-rules";
import {blockedPlayers} from "./player-relationships";
import {libraryOf} from "../src/content/validation";
import {bindPrivateTemplate,readPrivateTemplate,type PrivateExecutionTemplate,type ExecutionMember} from "../src/multiplayer/template";
import type {ModelLimits,DeckPolicy} from "../src/multiplayer/foundation";
import {createPrivateExecution,executePrivateAction,executionActionSchema,type ExecutionState} from "../src/multiplayer/engine-v1";
import {GENERALIZED_ENGINE,GENERALIZED_FAMILY,generalizedDeckCapabilityIssues} from "../src/multiplayer/execution-policy";
import {executionSignature,newPrivateRecord,appendPrivateRecord,type PrivateExecutionRecord} from "../src/multiplayer/replay-v1";
import {privateDealsForModel} from "./generalized-entropy";
import {recordPublicNetworkAppearances} from "./multiplayer-appearance";

export const generalizedLobby=(lobby:any):boolean=>lobby.configuration?.privateExecution?.family===GENERALIZED_FAMILY;
export function checkedPrivateTemplate(value:unknown,limits:ModelLimits){
  try{return readPrivateTemplate(value,limits);}catch{reject(400,"invalid_private_execution","The provisional template is unsupported or exceeds this server's configured capacity. Review teams, starting resources, orientation, geometry and policy dependencies.");}
}
export function checkGeneralizedDeck(checked:Awaited<ReturnType<typeof checkedPrivateDeck>>,rules:PrivateRules){
  const issues=generalizedDeckCapabilityIssues(checked.deck.cards,libraryOf(rules.pack));
  if(issues.length)reject(400,"unsupported_private_cards",issues.join(" "));
}
function acceptedDeckPolicy(checked:Awaited<ReturnType<typeof checkedPrivateDeck>>,rules:PrivateRules):DeckPolicy{
  const construction=rules.rule.construction;
  return {id:"accepted-deck",size:construction?structuredClone(construction.size):{kind:"exact",count:checked.config.deckSize},
    openingHand:checked.config.openingHand,maxCopies:checked.config.maxCopies,cardLimits:construction?{...construction.cardLimits}:{},formatId:checked.snapshot.formatId??null};
}
export async function createGeneralizedLobby(c:PoolClient,actor:Actor,rules:PrivateRules,template:PrivateExecutionTemplate,limits:ModelLimits){
  if(template.controllers[0]!=="human")reject(400,"host_seat_required","The host requires the first human roster slot.");
  const id=crypto.randomUUID(),teamIds=new Map(template.teams.map(team=>[team.id,crypto.randomUUID()]));
  await c.query("INSERT INTO kd.match_lobby(id,host_id,schema_version,version_id,ruleset_id,ruleset_revision,capacity,configuration,status) VALUES($1,$2,1,$3,$4,$5,$6,$7,'open')",
    [id,actor.id,rules.pack.id,rules.ref.id,rules.ref.revision,template.participantCount,{schema:1,classification:"private-development",teams:template.policy.territory==="shared-team-v1"?"shared":"independent",
      assignment:template.assignment,policyVersion:GENERALIZED_ENGINE,privateExecution:template,templateChecksum:await executionSignature(template),admissionLimits:limits,lifecyclePolicy:null,public:false,
      teamIds:Object.fromEntries(teamIds)}]);
  for(const team of template.teams)await c.query("INSERT INTO kd.match_team(lobby_id,id,label) VALUES($1,$2,$3)",[id,teamIds.get(team.id),team.label]);
  await c.query("INSERT INTO kd.match_participant(id,lobby_id,seat,registration_order,controller,player_id,team_id) VALUES($1,$2,0,0,'human',$3,$4)",
    [crypto.randomUUID(),id,actor.id,teamForSlot(template,teamIds,0)]);
  return {id};
}
export function teamForSlot(template:PrivateExecutionTemplate,ids:ReadonlyMap<string,string>,seat:number){
  const team=template.teams.find(t=>t.slots.includes(seat));return team?ids.get(team.id)??null:null;
}
/** A virtual AI deck is copied from the host's owned eligible deck. No inventory is issued. */
export async function configurePrivateComputer(c:PoolClient,lobby:any,actor:Actor,seat:number,deckId:string,deckRevision:number,limits:ModelLimits){
  const template=checkedPrivateTemplate(lobby.configuration.privateExecution,limits);
  if(lobby.host_id!==actor.id)reject(403,"host_required","Only the host may configure private computer seats.");
  if(template.controllers[seat]!=="computer")reject(400,"unsupported_computer_slot","This reviewed roster slot is not a computer participant.");
  const rules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:true,limits}),checked=await checkedPrivateDeck(c,actor,deckId,deckRevision,rules);
  checkGeneralizedDeck(checked,rules);
  const existing=(await c.query("SELECT id FROM kd.match_participant WHERE lobby_id=$1 AND seat=$2",[lobby.id,seat])).rows[0],ai={id:"private-first-legal-v1",revision:1,sourceAccountId:actor.id,sourceDeckId:deckId,sourceDeckRevision:deckRevision};
  if(existing)await c.query("UPDATE kd.match_participant SET ai_profile=$2,ready=true,ready_snapshot=$3 WHERE id=$1 AND controller='computer'",[existing.id,ai,checked.snapshot]);
  else{
    const order=(await c.query("SELECT coalesce(max(registration_order),-1)+1 AS n FROM kd.match_participant WHERE lobby_id=$1",[lobby.id])).rows[0].n;
    await c.query("INSERT INTO kd.match_participant(id,lobby_id,seat,registration_order,controller,ai_profile,team_id,ready,ready_snapshot) VALUES($1,$2,$3,$4,'computer',$5,$6,true,$7)",
      [crypto.randomUUID(),lobby.id,seat,order,ai,teamForSlot(template,new Map(Object.entries(lobby.configuration.teamIds)),seat),checked.snapshot]);
  }
}
/** Existing roster, ownership, ruleset and content services remain authoritative. Caller locks lobby. */
export async function startGeneralizedPrivateMatch(c:PoolClient,lobby:any,limits:ModelLimits){
  await c.query("SELECT pg_advisory_xact_lock(hashtext('private-matchmaking-v1'))");
  const template=checkedPrivateTemplate(lobby.configuration.privateExecution,limits),members=(await c.query("SELECT * FROM kd.match_participant WHERE lobby_id=$1 ORDER BY seat",[lobby.id])).rows;
  const declaredRules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:true,limits});
  if(declaredRules.rule.multiplayer&&await executionSignature(declaredRules.rule.multiplayer)!==await executionSignature(template))reject(409,"published_ruleset_override","The lobby differs from its published immutable declaration.");
  if(lobby.configuration.templateChecksum!==await executionSignature(template))reject(409,"private_configuration_changed","The private configuration differs from its captured review. Prepare a new reviewed lobby.");
  if(members.length!==template.participantCount||members.some((p,i)=>p.seat!==i||p.controller!==template.controllers[i]||!p.ready||!p.ready_snapshot))
    reject(400,"roster_not_ready","Every reviewed human or computer slot must be claimed and ready.");
  const ids=[...new Set([lobby.host_id,...members.filter(p=>p.controller==="human").map(p=>p.player_id)])].sort(),accounts=(await c.query("SELECT * FROM kd.player WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[ids])).rows;
  if(accounts.length!==ids.length||accounts.some(p=>p.status!=="active"))reject(400,"participant_unavailable","A private participant is unavailable.");
  for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)if(await blockedPlayers(c,ids[i],ids[j]))reject(403,"invitation_unavailable","This private roster is unavailable.");
  const rules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:true,limits}),checked:Awaited<ReturnType<typeof checkedPrivateDeck>>[]=[];
  for(const p of members){
    const computer=p.controller==="computer",source=computer?p.ai_profile?.sourceAccountId:p.player_id;
    if(computer&&(p.ai_profile?.id!=="private-first-legal-v1"||p.ai_profile?.revision!==1||source!==lobby.host_id))reject(400,"invalid_computer_profile","The private computer policy or owned source is unsupported.");
    const account=accounts.find(a=>a.id===source);
    try{
      const d=await checkedPrivateDeck(c,profile(account),computer?p.ai_profile.sourceDeckId:p.deck_id,p.ready_snapshot.deckRevision,rules,true);
      checkGeneralizedDeck(d,rules);checked.push(d);
    }catch(error){if(!(error instanceof ApiError))throw error;reject(error.status,"participant_deck_not_ready","A participant must review its compatible owned deck again. Private deck details are visible only to its owner.");}
  }
  const executionMembers:ExecutionMember[]=members.map((p,i)=>({id:p.id,seat:p.seat,registrationOrder:p.registration_order,controller:p.controller==="human"?{kind:"human",accountRef:p.player_id}:{kind:"computer",profile:{id:"private-first-legal-v1",revision:1}},
    teamId:p.team_id,deck:checked[i].deck.cards,deckPolicy:acceptedDeckPolicy(checked[i],rules)}));
  let state:ExecutionState;
  try{
    const bound=bindPrivateTemplate(template,executionMembers,{content:{version:rules.pack.id,checksum:await executionSignature(rules.pack)},ruleset:{id:rules.ref.id,revision:rules.ref.revision},teamIds:new Map(Object.entries(lobby.configuration.teamIds))},limits);
    state=createPrivateExecution({...bound,library:libraryOf(rules.pack),deals:privateDealsForModel(bound.model)});
  }catch{reject(400,"invalid_private_execution","The accepted roster, decks and template cannot execute together under this server's supported private policies.");}
  const record=await newPrivateRecord(state),id=crypto.randomUUID(),decks=Object.fromEntries(members.map((p,i)=>[p.id,checked[i].deck.cards]));
  await c.query("INSERT INTO kd.match(id,player_id,opponent_type,version_id,engine_version,config,decks,seed,starting_player,state,record,status,testing_access) VALUES($1,$2,'participants',$3,$4,$5,$6,NULL,NULL,$7,$8,$9,true)",
    [id,lobby.host_id,rules.pack.id,GENERALIZED_ENGINE,{schema:1,family:GENERALIZED_FAMILY,template,templateChecksum:await executionSignature(template)},decks,state,record,state.phase]);
  for(let i=0;i<members.length;i++){
    // AI never inherits the source account's limited cosmetics or personal selections.
    members[i].presentation=members[i].controller==="human"?checked[i].presentation:{};
    await c.query("UPDATE kd.match_participant SET match_id=$2,accepted_snapshot=$3,presentation=$4 WHERE id=$1",[members[i].id,id,checked[i].snapshot,members[i].presentation]);
  }
  await c.query("INSERT INTO kd.network_match(match_id,lobby_id,protocol_version,engine_family,ruleset_ref,initialization) VALUES($1,$2,1,$3,$4,$5)",
    [id,lobby.id,GENERALIZED_FAMILY,rules.ref,{schema:1,classification:"private-development",contentVersion:rules.pack.id,contentChecksum:await executionSignature(rules.pack),engineVersion:GENERALIZED_ENGINE,
      rulesetRef:rules.ref,template,templateChecksum:await executionSignature(template),initialSignature:record.initialSignature,
      participants:await Promise.all(members.map(async(p,i)=>({id:p.id,seat:p.seat,registrationOrder:p.registration_order,controller:p.controller,teamId:p.team_id,deckChecksum:await executionSignature(checked[i].snapshot)})))}]);
  await recordPublicNetworkAppearances(c,id,members,[state],0);
  await c.query("UPDATE kd.network_queue SET status='invalidated',updated_at=clock_timestamp() WHERE player_id=ANY($1::uuid[]) AND status='searching'",[ids]);
  await c.query("UPDATE kd.match_invitation SET status='cancelled',responded_at=clock_timestamp() WHERE lobby_id=$1 AND status='pending'",[lobby.id]);
  await c.query("UPDATE kd.match_lobby SET status='started',match_id=$2,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[lobby.id,id]);
  return id;
}

/** No binary actor aliases, client randomness, rewards or mutable historic definitions. */
export async function executeGeneralizedCommand(c:PoolClient,row:any,input:{participantId:string;requestId:string;expectedRevision:number;action:unknown},fingerprint:string){
  if(row.engine_family!==GENERALIZED_FAMILY||row.engine_version!==GENERALIZED_ENGINE||row.state.family!==GENERALIZED_FAMILY||row.state.engineVersion!==GENERALIZED_ENGINE||row.revision!==row.state.revision)
    reject(409,"unsupported_match","The captured generalized engine is incompatible.");
  const action=executionActionSchema.parse(input.action),before=row.state as ExecutionState;
  let state:ExecutionState;
  try{state=executePrivateAction(before,row.participant_id,action);}catch{reject(400,"illegal_action","This action is not legal for the authenticated participant and saved state.");}
  const record=await appendPrivateRecord(row.record as PrivateExecutionRecord,before,row.participant_id,action,state),revision=state.revision;
  await c.query("INSERT INTO kd.match_action(match_id,sequence,request_id,action,signature,participant_id) VALUES($1,$2,$3,$4,$5,$6)",
    [row.id,revision,input.requestId,{actor:row.participant_id,action},record.finalSignature,row.participant_id]);
  const updated=(await c.query("UPDATE kd.match SET state=$2,record=$3,revision=$4,status=$5,result=$6,completed_at=CASE WHEN $5='finished' THEN clock_timestamp() ELSE NULL END WHERE id=$1 RETURNING completed_at",
    [row.id,state,record,revision,state.phase,state.result])).rows[0];
  await c.query("INSERT INTO kd.match_request(match_id,request_id,fingerprint,revision,participant_id,expected_revision,protocol_version) VALUES($1,$2,$3,$4,$5,$6,1)",
    [row.id,input.requestId,fingerprint,revision,row.participant_id,input.expectedRevision]);
  const members=(await c.query("SELECT id,seat,presentation FROM kd.match_participant WHERE match_id=$1",[row.id])).rows;
  await recordPublicNetworkAppearances(c,row.id,members,[before,state],revision);
  if(state.phase==="finished"){
    const result={schema:1,source:"engine",family:GENERALIZED_FAMILY,engineVersion:GENERALIZED_ENGINE,rulesetRef:row.ruleset_ref,result:state.result,revision,sequence:revision,
      engineRecordComplete:true,eligibility:{eligible:false,classification:"private-development",rewards:false,ratings:false}};
    await c.query("INSERT INTO kd.network_result(match_id,schema_version,result,fingerprint,eligibility) VALUES($1,1,$2,$3,'private-testing')",[row.id,result,await executionSignature(result)]);
  }
  return {...row,state,record,revision,status:state.phase,result:state.result,completed_at:updated.completed_at};
}
