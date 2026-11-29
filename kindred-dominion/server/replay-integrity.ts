/** One restore dispatcher; original Classic archives retain their established reader. */
import type {DB} from "./db";
import {validateRecord,replayAt} from "../src/replay/record";
import {canonical,digest} from "./security";
import {libraryOf} from "../src/content/validation";
import {createMatch} from "../src/engine/game";
import {scoreGame} from "../src/engine/scoring";
import {privateResultEligibility} from "../src/multiplayer/lifecycle-policy";
import {privateClassicResultProvenance} from "../src/multiplayer/classic-result";
import {GENERALIZED_ENGINE,GENERALIZED_FAMILY} from "../src/multiplayer/execution-policy";
import {executionCanonical,executionSignature,readPrivateRecord,type ReplayBudget} from "../src/multiplayer/replay-v1";

/** Trusted materialized database snapshots, never a budget supplied by a replay uploader. */
export function storedReplayBudget(row:any):ReplayBudget{
  const state=row.state,record=row.record,model=state.initialization.model;
  return {maxRecordBytes:Buffer.byteLength(JSON.stringify(record))+1,maxActions:record.actions.length,model:{
    maxModelBytes:Buffer.byteLength(JSON.stringify(model))+1024,maxParticipants:Object.keys(state.participants).length,maxTeams:model.teams.length,
    maxBoardCells:state.board.length,maxDeckSize:Math.max(...model.deckPolicies.map((d:any)=>d.size?.kind==="exact"?d.size.count:d.size?.maximum),...model.participants.map((p:any)=>p.deck?.length??0)),
    maxTotalCards:Object.keys(state.cards).length}};
}
export async function validateStoredGeneralizedSnapshot(row:any){
  const state=row.state,record=row.record,init=state?.initialization,model=init?.model;
  if(row.opponent_type!=="participants"||row.engine_version!==GENERALIZED_ENGINE||row.engine_family!==GENERALIZED_FAMILY||
    state?.family!==GENERALIZED_FAMILY||state?.engineVersion!==GENERALIZED_ENGINE||record?.format!=="kindred-private-execution-record")
    throw Error("Stored generalized record has incompatible match/version metadata.");
  if(!Array.isArray(state.board)||!Array.isArray(model?.participants)||!Array.isArray(model?.teams)||!Array.isArray(model?.deckPolicies)||
    !state.cards||typeof state.cards!=="object"||!state.participants||typeof state.participants!=="object"||!Array.isArray(record.actions))
    throw Error("Stored generalized snapshot is malformed.");
  const cells=init.topology?.rows*init.topology?.cols;
  if(!Number.isSafeInteger(cells)||cells<1||cells!==state.board.length||executionCanonical(init)!==executionCanonical(record.initialization))
    throw Error("Stored topology differs from its materialized battlefield.");
  // Historical replay must not inherit today's possibly lower admission limits.
  // The real stored board/cards bound allocation before the private constructor.
  const budget=storedReplayBudget(row);
  const verified=await readPrivateRecord(JSON.stringify(record),budget);
  if(executionCanonical(verified.state)!==executionCanonical(state)||row.revision!==state.revision||row.status!==state.phase||
    executionCanonical(row.result)!==executionCanonical(state.result))throw Error("Stored generalized state/result does not match its deterministic record.");
  return {family:GENERALIZED_FAMILY,engineVersion:GENERALIZED_ENGINE,revision:state.revision,engineComplete:state.phase==="finished"};
}

export async function validateStoredMatchReplay(db:Pick<DB,"query">,row:{id:string;record:any;opponent_type?:string}){
  if(row.record?.format==="kindred-private-execution-record"){
    const stored=(await db.query("SELECT m.*,n.engine_family,n.ruleset_ref,n.initialization AS network_initialization FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id WHERE m.id=$1",[row.id])).rows[0];
    if(!stored)throw Error("Generalized replay lacks its authoritative network initialization.");
    const verified=await validateStoredGeneralizedSnapshot(stored);await validateStoredGeneralizedRelations(db,stored);return verified;
  }
  if(row.record?.family!==undefined||row.record?.format!==undefined)throw Error("Unknown stored replay family.");
  validateRecord(row.record);
  // Only an explicitly identified private record acquires network dependencies.
  // Original solo archives retain their table-independent Classic reader.
  if(row.opponent_type==="participants"){
    const stored=(await db.query("SELECT m.*,n.engine_family,n.ruleset_ref,n.initialization AS network_initialization FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id WHERE m.id=$1",[row.id])).rows[0];
    if(!stored)throw Error("Private Classic replay lacks its authoritative network initialization.");
    await validateStoredClassicRelations(db,stored);
  }
  return {family:"classic",engineVersion:row.record.engineVersion};
}

/** Reconstruct private Classic authority without rechecking today's inventory or policies. */
async function validateStoredClassicRelations(db:Pick<DB,"query">,row:any){
  const same=(a:unknown,b:unknown)=>canonical(a)===canonical(b),assert=(condition:unknown)=>{if(!condition)throw Error("Stored private Classic initialization, command receipt or settlement differs from its immutable replay.");},
    record=row.record,init=row.network_initialization,ref=row.ruleset_ref;
  assert(row.opponent_type==="participants"&&row.engine_family==="classic-v1"&&row.engine_version===record.engineVersion&&init?.schema===1&&init.classification==="private-development");
  assert(ref.contentVersion===row.version_id&&record.contentVersion===row.version_id&&same(record.rulesetRef,ref)&&same(init.rulesetRef,ref)&&init.engineVersion===row.engine_version);
  const content=(await db.query("SELECT pack,channel FROM kd.content_version WHERE id=$1",[row.version_id])).rows[0];
  assert(content?.channel==="official"&&digest(content.pack)===init.contentChecksum&&init.contentVersion===row.version_id&&same(libraryOf(content.pack),record.library));
  assert(same(row.config,record.config)&&same(row.decks,record.decks)&&String(row.seed)===String(record.seed)&&row.starting_player===record.startingPlayer&&init.startingPlayer===record.startingPlayer&&same(init.startingTiles,row.config.battlefield.starts));
  assert(same(createMatch(record.decks,record.library,record.config,record.seed,record.startingPlayer),record.initialState));
  const members=(await db.query("SELECT * FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[row.id])).rows;
  assert(members.length===2&&Array.isArray(init.participants)&&init.participants.length===2);
  for(let seat=0;seat<2;seat++){
    const member=members[seat],snapshot=member.accepted_snapshot;
    assert(member.seat===seat&&member.controller==="human"&&member.player_id&&member.team_id===null&&member.ready&&snapshot?.schema===1&&same(snapshot.cards,record.decks[seat])&&same(snapshot.configuration,record.config)&&same(snapshot.rulesetRef,ref));
    assert(member.deck_id===snapshot.deckId&&snapshot.deckRevision===member.ready_snapshot?.deckRevision&&init.legacySeats[member.id]===seat&&same(init.participants[seat],{id:member.id,seat,controller:member.controller,teamId:member.team_id,deckChecksum:digest(snapshot)}));
  }
  const actions=(await db.query("SELECT * FROM kd.match_action WHERE match_id=$1 ORDER BY sequence",[row.id])).rows,
    receipts=(await db.query("SELECT * FROM kd.match_request WHERE match_id=$1 ORDER BY revision",[row.id])).rows;
  assert(actions.length===record.actions.length);
  for(let i=0;i<actions.length;i++){
    const action=actions[i],step=record.actions[i],member=members[step.action.player],receipt=receipts.find(r=>r.request_id===action.request_id);
    const {player:_,...command}=step.action;
    assert(action.sequence===i+1&&action.participant_id===member?.id&&same(action.action,step.action)&&action.signature===step.signature);
    assert(receipt&&receipt.revision===i+1&&receipt.expected_revision===i&&receipt.participant_id===member.id&&receipt.protocol_version===1&&receipt.fingerprint===digest({schema:1,participantId:member.id,requestId:action.request_id,expectedRevision:i,action:command}));
  }
  assert(same(replayAt(record,actions.length).state,row.state)&&same(record.finalResult,row.state.result));
  const results=(await db.query("SELECT * FROM kd.network_result WHERE match_id=$1",[row.id])).rows;
  if(row.status==="finished"){
    assert(results.length===1);const stored=results[0],result=stored.result,provenance=privateClassicResultProvenance(init,result),engine=provenance.source==="engine";
    assert(stored.schema_version===1&&stored.eligibility==="private-testing"&&stored.fingerprint===digest(result)&&result.schema===1&&result.engineVersion===row.engine_version&&same(result.rulesetRef,ref)&&same(result.result,row.result)&&result.revision===row.revision);
    if(provenance.version==="private-classic-lifecycle-result-v1")assert(result.engineRecordComplete===engine&&same(result.eligibility,privateResultEligibility(members.map(p=>p.player_id),engine)));
    if(engine)assert(row.state.phase==="finished"&&row.revision===actions.length&&receipts.length===actions.length&&result.sequence===actions.length&&same(row.result,row.state.result));
    else {
      assert(row.state.phase!=="finished"&&row.revision===actions.length+1&&result.engineRecordChecksum===digest(record)&&same(row.result.scores,scoreGame(row.state,record.library).totals));
      const life=(await db.query("SELECT * FROM kd.network_lifecycle WHERE match_id=$1",[row.id])).rows[0];
      assert(life?.status==="finished"&&same(life.result,row.result)&&same(life.policy,init.lifecyclePolicy)&&digest(life.policy)===init.lifecyclePolicyChecksum&&result.policyVersion===life.policy.id);
      assert(["forfeit","abandoned"].includes(row.result.reason)&&[null,0,1].includes(row.result.winner)&&row.result.winnerParticipantId===(row.result.winner===null?null:members[row.result.winner].id));
      const extra=receipts.filter(r=>!actions.some(a=>a.request_id===r.request_id));assert(extra.length<=1&&receipts.length===actions.length+extra.length);
      if(extra.length){const r=extra[0];assert(r.revision===row.revision&&r.expected_revision===actions.length&&r.protocol_version===1&&members.some(p=>p.id===r.participant_id)&&r.fingerprint===digest({schema:1,participantId:r.participant_id,requestId:r.request_id,expectedRevision:actions.length,action:{type:"forfeit"}}));}
      const events=(await db.query("SELECT public FROM kd.network_event WHERE match_id=$1 AND revision=$2 AND type=$3",[row.id,row.revision,row.result.reason])).rows;
      assert(events.some(e=>same(e.public.result,row.result)));
    }
  }else assert(results.length===0&&row.revision===actions.length&&receipts.length===actions.length&&row.status===row.state.phase&&same(row.result,row.state.result));
  const economy=(await db.query("SELECT (SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[row.id])).rows[0];assert(economy.rewards===0&&economy.completions===0);
}

/** Restore checks include captured authorization/receipts, not today's ownership or admission policies. */
async function validateStoredGeneralizedRelations(db:Pick<DB,"query">,row:any){
  const same=(a:unknown,b:unknown)=>executionCanonical(a)===executionCanonical(b),assert=(condition:unknown)=>{if(!condition)throw Error("Stored generalized roster, policy, command receipt or private settlement differs from its immutable execution.");},
    init=row.network_initialization,model=row.state.initialization.model,record=row.record,ref=row.ruleset_ref;
  assert(row.seed===null&&row.starting_player===null&&init?.schema===1&&init.engineVersion===GENERALIZED_ENGINE&&init.classification==="private-development");
  assert(ref?.contentVersion===row.version_id&&ref.id===model.ruleset.id&&ref.revision===model.ruleset.revision&&same(init.rulesetRef,ref));
  assert(model.content.version===row.version_id&&init.contentVersion===row.version_id&&init.contentChecksum===model.content.checksum&&init.initialSignature===record.initialSignature);
  assert(row.config?.family===GENERALIZED_FAMILY&&same(row.config.template,init.template)&&row.config.templateChecksum===init.templateChecksum&&await executionSignature(init.template)===init.templateChecksum);
  const content=(await db.query("SELECT pack,channel FROM kd.content_version WHERE id=$1",[row.version_id])).rows[0];
  assert(content?.channel==="official"&&await executionSignature(content.pack)===model.content.checksum);
  const rules=content.pack.rulesets.find((r:any)=>r.id===ref.id&&(r.revision??1)===ref.revision);assert(rules);
  const members=(await db.query("SELECT * FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[row.id])).rows;
  assert(members.length===model.participants.length&&Array.isArray(init.participants)&&init.participants.length===members.length);
  const captured=[];
  for(const p of members){
    const accepted=p.accepted_snapshot,participant=model.participants.find((m:any)=>m.id===p.id),policy=model.deckPolicies.find((d:any)=>d.id===participant?.deckPolicyId);
    assert(participant&&policy&&accepted?.schema===1&&same(accepted.cards,participant.deck)&&same(accepted.rulesetRef,ref)&&same(row.decks[p.id],participant.deck));
    assert(p.registration_order===participant.registrationOrder&&p.controller===participant.controller.kind&&p.team_id===participant.teamId&&p.ready===true&&accepted.deckRevision===p.ready_snapshot?.deckRevision);
    assert(policy.openingHand===accepted.configuration.openingHand&&policy.maxCopies===accepted.configuration.maxCopies&&policy.formatId===(accepted.formatId??null));
    assert(same(policy.size,rules.construction?.size??{kind:"exact",count:accepted.configuration.deckSize})&&same(policy.cardLimits,rules.construction?.cardLimits??{}));
    if(p.controller==="human")assert(p.player_id===participant.controller.accountRef&&p.deck_id===accepted.deckId&&p.ai_profile===null);
    else assert(p.player_id===null&&p.ai_profile?.id==="private-first-legal-v1"&&p.ai_profile.revision===1&&same(participant.controller.profile,{id:p.ai_profile.id,revision:p.ai_profile.revision})&&
      p.ai_profile.sourceAccountId===row.player_id&&accepted.deckId===p.ai_profile.sourceDeckId&&accepted.deckRevision===p.ai_profile.sourceDeckRevision);
    captured.push({id:p.id,seat:p.seat,registrationOrder:p.registration_order,controller:p.controller,teamId:p.team_id,deckChecksum:await executionSignature(accepted)});
  }
  assert(same(init.participants,captured)&&Object.keys(row.decks).length===members.length);
  const actions=(await db.query("SELECT * FROM kd.match_action WHERE match_id=$1 ORDER BY sequence",[row.id])).rows,
    receipts=(await db.query("SELECT * FROM kd.match_request WHERE match_id=$1 ORDER BY revision",[row.id])).rows;
  assert(actions.length===record.actions.length&&receipts.length===actions.length);
  for(let i=0;i<actions.length;i++){
    const action=actions[i],step=record.actions[i],receipt=receipts[i];
    assert(action.sequence===i+1&&action.participant_id===step.actor&&same(action.action,{actor:step.actor,action:step.action})&&action.signature===step.signature);
    assert(receipt.revision===i+1&&receipt.expected_revision===i&&receipt.protocol_version===1&&receipt.participant_id===step.actor&&receipt.request_id===action.request_id);
    assert(receipt.fingerprint===await executionSignature({schema:1,participantId:step.actor,requestId:action.request_id,expectedRevision:i,action:step.action}));
  }
  const results=(await db.query("SELECT * FROM kd.network_result WHERE match_id=$1",[row.id])).rows;
  if(row.status==="finished"){
    assert(results.length===1);const stored=results[0],result=stored.result;
    assert(stored.schema_version===1&&stored.eligibility==="private-testing"&&stored.fingerprint===await executionSignature(result)&&result.schema===1&&result.source==="engine"&&result.family===GENERALIZED_FAMILY&&result.engineVersion===GENERALIZED_ENGINE&&
      same(result.rulesetRef,ref)&&same(result.result,row.result)&&result.revision===row.revision&&result.sequence===actions.length&&result.engineRecordComplete===true&&
      same(result.eligibility,{eligible:false,classification:"private-development",rewards:false,ratings:false}));
  }else assert(results.length===0);
  const economy=(await db.query("SELECT (SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[row.id])).rows[0];assert(economy.rewards===0&&economy.completions===0);
}
