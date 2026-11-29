import crypto from "node:crypto";
import {z} from "zod";
import type {PoolClient} from "pg";
import type {Actor} from "./auth";
import {profile} from "./auth";
import {digest} from "./security";
import {ApiError,reject} from "./errors";
import {contentVersion} from "./catalog";
import {privateRuleset,checkedPrivateDeck,samePrivateConfig} from "./multiplayer-rules";
import {libraryOf} from "../src/content/validation";
import {act,createMatch} from "../src/engine/game";
import type {Action,Player,GameState} from "../src/engine/types";
import {newRecord,appendRecord,type MatchRecord} from "../src/replay/record";
import {battleView} from "../src/ui/battle-view";
import {resolutionCapture,resolutionBatch} from "../src/ui/resolution-presentation";
import {saveRecent} from "./presentation";
import {matchActionInputFor} from "./match-input";
import {recordPublicNetworkAppearances,projectedNetworkAppearances} from "./multiplayer-appearance";
import {classicSeats} from "../src/multiplayer/classic-compatibility";
import {expandRecentMove} from "../src/ui/recent-moves";
import {blockedPlayers} from "./player-relationships";
export {blockedPlayers} from "./player-relationships";
import {initializeLifecycle,afterLifecycleAction,lifecycleView,processLockedDeadline,terminatePrivateMatch} from "./network-lifecycle";
import {untimedPrivateLifecyclePolicy,privateResultEligibility,type PrivateLifecyclePolicy} from "../src/multiplayer/lifecycle-policy";
import {GENERALIZED_FAMILY,GENERALIZED_ENGINE} from "../src/multiplayer/execution-policy";
import {generalizedNetworkView} from "./generalized-view";
import {generalizedLobby,executeGeneralizedCommand} from "./generalized-service";
import {executionSignature} from "../src/multiplayer/replay-v1";

/** Account-scoped durable mutation receipts; no gameplay or acquisition authority. */
export async function networkOperation(c:PoolClient,actorId:string,requestId:string,operation:string,intent:unknown,run:()=>Promise<Record<string,unknown>>){
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["network-operation:"+actorId+":"+requestId]);
  const fingerprint=digest({operation,intent}),prior=(await c.query("SELECT * FROM kd.network_operation WHERE actor_id=$1 AND request_id=$2",[actorId,requestId])).rows[0];
  if(prior){if(prior.operation!==operation||prior.fingerprint!==fingerprint)reject(409,"request_id_conflict","This operation identifier already belongs to different intent.");return {...prior.result,replayed:true};}
  const result=await run();
  await c.query("INSERT INTO kd.network_operation(actor_id,request_id,operation,fingerprint,result) VALUES($1,$2,$3,$4,$5)",[actorId,requestId,operation,fingerprint,result]);
  await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,$2,$3,$4)",[actorId,"private-network-"+operation,String(result.id??result.lobbyId??""),{requestId}]);
  return {...result,replayed:false};
}

export async function lobbyMember(c:PoolClient,id:string,playerId:string,lock=false){
  const lobby=(await c.query(`SELECT l.* FROM kd.match_lobby l WHERE l.id=$1 AND EXISTS(SELECT 1 FROM kd.match_participant p WHERE p.lobby_id=l.id AND p.player_id=$2) ${lock?"FOR UPDATE OF l":""}`,[id,playerId])).rows[0];
  if(!lobby)reject(404,"lobby_missing","Private lobby was not found.");return lobby;
}
export function openLobby(lobby:any,revision:number){
  if(lobby.status!=="open")reject(409,"lobby_locked","This roster is locked or the lobby is closed.");
  if(lobby.revision!==revision)reject(409,"stale_lobby","The lobby changed. Review its current roster and settings.");
}
export async function lobbyView(c:PoolClient,lobby:any,playerId:string){
  const rows=(await c.query("SELECT m.*,p.display_name FROM kd.match_participant m LEFT JOIN kd.player p ON p.id=m.player_id WHERE m.lobby_id=$1 ORDER BY m.seat",[lobby.id])).rows;
  const self=rows.find(p=>p.player_id===playerId);if(!self)reject(404,"lobby_missing","Private lobby was not found.");
  const rules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:generalizedLobby(lobby),allowRetired:true});
  const invitations=lobby.host_id===playerId?(await c.query("SELECT i.id,i.status,i.expires_at,p.display_name FROM kd.match_invitation i JOIN kd.player p ON p.id=i.recipient_id WHERE lobby_id=$1 ORDER BY i.created_at DESC LIMIT 50",[lobby.id])).rows.map(r=>({id:r.id,status:r.status,expiresAt:r.expires_at,displayName:r.display_name})):[];
  return {schema:1,id:lobby.id,revision:lobby.revision,status:lobby.status,matchId:lobby.match_id,capacity:lobby.capacity,
    isHost:lobby.host_id===playerId,participantId:self.id,rulesetRef:rules.ref,rulesetName:rules.rule.name,futureStartsEnabled:!rules.retired,
    configuration:rules.rule.config,construction:rules.rule.construction??null,assignment:lobby.configuration.assignment,lifecyclePolicy:lobby.configuration.lifecyclePolicy??null,
    classification:"private-development",public:false,teamsSupported:generalizedLobby(lobby),
    ...(generalizedLobby(lobby)?{family:GENERALIZED_FAMILY,privateExecution:lobby.configuration.privateExecution,
      teams:(await c.query("SELECT id,label FROM kd.match_team WHERE lobby_id=$1 ORDER BY id",[lobby.id])).rows}:{}),
    participants:rows.map(p=>({id:p.id,seat:p.seat,registrationOrder:p.registration_order,controller:p.controller,teamId:p.team_id,
      displayName:p.display_name??"Computer",ready:p.ready,
      ...(p.id===self.id?{deck:p.ready_snapshot?{id:p.deck_id,revision:p.ready_snapshot.deckRevision,name:p.ready_snapshot.name,count:p.ready_snapshot.cards.length}:null}:{})})),
    invitations,createdAt:lobby.created_at,updatedAt:lobby.updated_at};
}

export async function networkMember(c:PoolClient,id:string,playerId:string,lock=false){
  const row=(await c.query(`SELECT m.*,p.id AS participant_id,p.seat,p.presentation,p.lobby_id,n.ruleset_ref,n.engine_family,n.protocol_version
    FROM kd.match m JOIN kd.match_participant p ON p.match_id=m.id JOIN kd.network_match n ON n.match_id=m.id
    WHERE m.id=$1 AND p.player_id=$2 AND p.controller='human' AND m.opponent_type='participants' ${lock?"FOR UPDATE OF m":""}`,[id,playerId])).rows[0];
  if(!row)reject(404,"match_missing","Private match was not found.");
  if(!(row.engine_family==="classic-v1"&&[0,1].includes(row.seat))&&!(row.engine_family===GENERALIZED_FAMILY&&row.engine_version===GENERALIZED_ENGINE))reject(409,"unsupported_match","This execution family is unavailable at this checkpoint.");
  return row;
}
export async function networkView(c:PoolClient,row:any,includeContent=true){
  if(row.engine_family===GENERALIZED_FAMILY)return generalizedNetworkView(c,row,includeContent);
  const pack=await contentVersion(c,row.version_id),members=(await c.query("SELECT m.id,m.seat,m.controller,m.team_id,m.presentation,p.display_name FROM kd.match_participant m LEFT JOIN kd.player p ON p.id=m.player_id WHERE m.match_id=$1 ORDER BY m.seat",[row.id])).rows;
  const self=members.find(p=>p.id===row.participant_id),opponent=members.find(p=>p.id!==row.participant_id);
  if(!self||!opponent||members.length!==2)reject(409,"invalid_roster","The accepted Classic roster is unavailable.");
  const presentation=self.presentation??{},view=battleView({...row,...presentation},pack,row.state,includeContent,row.seat as Player),rule=pack.rulesets.find(r=>r.id===row.ruleset_ref.id),participantPresentations=await projectedNetworkAppearances(c,row.id,members,row.participant_id);
  const history=(await c.query("SELECT history FROM kd.match_recent_presentation WHERE match_id=$1 AND revision=$2",[row.id,row.revision])).rows[0]?.history;
  let resolution:any=undefined;
  const newest=history?.moves?.at(-1);
  if(newest?.revision===row.revision){try{resolution={schema:1,id:`${row.id}:${row.revision}`,matchId:row.id,fromRevision:row.revision-1,toRevision:row.revision,events:expandRecentMove(newest),truncated:!newest.available};}catch{resolution={schema:1,id:`${row.id}:${row.revision}`,matchId:row.id,fromRevision:row.revision-1,toRevision:row.revision,events:[],truncated:true};}}
  const lifecycle=await lifecycleView(c,row),terminal=lifecycle?.terminal?{...lifecycle.terminal,
    winnerParticipantId:lifecycle.terminal.winner===null?null:members.find(p=>p.seat===lifecycle.terminal.winner)?.id??null}:null;
  return {...view,...(terminal?{status:"finished",result:terminal,legalActions:[]}:{}),lifecycle,schema:1,network:true,protocolVersion:row.protocol_version,viewer:row.seat,participantId:row.participant_id,
    classification:"private-development",public:false,rewardsEligible:false,lobbyId:row.lobby_id,
    ruleset:{...row.ruleset_ref,name:rule?.name??row.ruleset_ref.id},
    opponent:{type:"participant",id:opponent.id,name:opponent.display_name,kindred:"Private player",personalCosmetics:participantPresentations[opponent.seat]?.personalCosmetics??{}},
    participants:members.map(p=>({id:p.id,seat:p.seat,controller:p.controller,teamId:p.team_id,displayName:p.display_name})),
    participantLabels:members.map(p=>`${p.display_name} · ${p.id===row.participant_id?"You":"Opponent"}`),
    participantPresentations,
    result:terminal??(view.result?{...view.result,winnerParticipantId:view.result.winner===null?null:members.find(p=>p.seat===view.result!.winner)?.id??null}:null),
    recentPresentation:history??{schema:1,matchId:row.id,revision:row.revision,moves:[]},presentation:[],...(resolution?{resolution}:{})};
}

/** Revalidate all ready decks while locking account ownership in a stable order. */
export async function startPrivateMatch(c:PoolClient,lobby:any,policy:PrivateLifecyclePolicy|null=untimedPrivateLifecyclePolicy(),queueEntries:string[]=[]){
  // Queue mutations take this lock before account locks, including manual starts.
  await c.query("SELECT pg_advisory_xact_lock(hashtext('private-matchmaking-v1'))");
  const members=(await c.query("SELECT * FROM kd.match_participant WHERE lobby_id=$1 ORDER BY seat",[lobby.id])).rows;
  if(lobby.capacity!==2||members.length!==2||members.some((p:any,i:number)=>p.seat!==i||p.controller!=="human"||!p.ready||!p.ready_snapshot))
    reject(400,"roster_not_ready","Both independent human seats must be claimed and ready with compatible decks.");
  const legacySeats=classicSeats(members.map(p=>p.id));
  const accounts=(await c.query("SELECT * FROM kd.player WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[members.map(p=>p.player_id)])).rows;
  if(accounts.length!==2||accounts.some(p=>p.status!=="active"))reject(400,"participant_unavailable","A participant is unavailable.");
  if(policy?.id==="private-classic-lifecycle-v1"&&(await c.query("SELECT 1 FROM kd.match_participant p JOIN kd.match m ON m.id=p.match_id JOIN kd.network_lifecycle l ON l.match_id=m.id WHERE p.player_id=ANY($1::uuid[]) AND m.status<>'finished' AND l.policy->>'id'='private-classic-lifecycle-v1' LIMIT 1",[members.map(p=>p.player_id)])).rowCount)
    reject(409,"participant_busy","A participant already has an active timed private match. Saved casual matches remain independently resumable.");
  if(await blockedPlayers(c,members[0].player_id,members[1].player_id))reject(403,"invitation_unavailable","This private pairing is unavailable.");
  const rules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision});
  const checked:Awaited<ReturnType<typeof checkedPrivateDeck>>[]=[];
  for(const member of members){
    const account=accounts.find(p=>p.id===member.player_id)!;
    try{checked.push(await checkedPrivateDeck(c,profile(account),member.deck_id,member.ready_snapshot.deckRevision,rules,true));}
    catch(error){if(!(error instanceof ApiError)||member.player_id===lobby.host_id)throw error;reject(error.status,error.code,"A participant must review its compatible owned deck again. Private deck details are visible only to its owner.");}
  }
  if(!samePrivateConfig(checked[0].config,checked[1].config))reject(400,"unequal_classic_decks","This Classic engine requires equal deck sizes and identical match settings. Review both formations.");
  const config=checked[0].config,decks:[string[],string[]]=[checked[0].deck.cards,checked[1].deck.cards],library=libraryOf(rules.pack),
    seed=crypto.randomBytes(4).readUInt32LE(),startingPlayer=crypto.randomInt(2) as Player,
    state=createMatch(decks,library,config,seed,startingPlayer);
  let record=newRecord(state,library,decks,rules.pack.id,"Private authenticated Classic match; no progression or rewards");
  record={...record,rulesetRef:structuredClone(rules.ref)};
  const id=crypto.randomUUID();
  await c.query("INSERT INTO kd.match(id,player_id,opponent_type,version_id,engine_version,config,decks,seed,starting_player,state,record,status,testing_access) VALUES($1,$2,'participants',$3,$4,$5,$6,$7,$8,$9,$10,$11,true)",
    [id,lobby.host_id,rules.pack.id,record.engineVersion,config,JSON.stringify(decks),seed,startingPlayer,state,record,state.phase]);
  for(let seat=0;seat<members.length;seat++)await c.query("UPDATE kd.match_participant SET match_id=$2,accepted_snapshot=$3,presentation=$4 WHERE id=$1",[members[seat].id,id,checked[seat].snapshot,checked[seat].presentation]);
  await c.query("INSERT INTO kd.network_match(match_id,lobby_id,protocol_version,engine_family,ruleset_ref,initialization) VALUES($1,$2,1,'classic-v1',$3,$4)",[id,lobby.id,rules.ref,
    {schema:1,classification:"private-development",contentVersion:rules.pack.id,contentChecksum:digest(rules.pack),engineVersion:record.engineVersion,rulesetRef:rules.ref,
      assignment:lobby.configuration.assignment,startingPlayer,startingTiles:config.battlefield.starts,legacySeats:Object.fromEntries(legacySeats),lifecyclePolicy:policy,lifecyclePolicyChecksum:policy?digest(policy):null,
      participants:members.map((p:any,i:number)=>({id:p.id,seat:p.seat,controller:p.controller,teamId:p.team_id,deckChecksum:digest(checked[i].snapshot)}))}]);
  await recordPublicNetworkAppearances(c,id,members.map((p,i)=>({...p,presentation:checked[i].presentation})),[state],0);
  if(policy)await initializeLifecycle(c,id,members,state,policy);
  await c.query("UPDATE kd.network_queue SET status='invalidated',updated_at=clock_timestamp() WHERE player_id=ANY($1::uuid[]) AND status='searching' AND id<>ALL($2::uuid[])",[members.map(p=>p.player_id),queueEntries]);
  await c.query("UPDATE kd.match_lobby SET status='started',match_id=$2,revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[lobby.id,id]);
  return id;
}

export async function executeSystemPass(c:PoolClient,row:any,member:{id:string;seat:number},requestId:string){
  await acceptNetworkCommand(c,{...row,participant_id:member.id,seat:member.seat},
    {schema:1,participantId:member.id,requestId,expectedRevision:row.revision,action:{type:"pass"}},true);
}
export async function acceptNetworkCommand(c:PoolClient,row:any,input:{schema:1;participantId:string;requestId:string;expectedRevision:number;action:unknown},system=false,includeContent=true):Promise<any>{
  if(input.participantId!==row.participant_id)reject(403,"actor_mismatch","The command actor must be this account's accepted participant.");
  if(!system&&input.requestId.startsWith("policy:"))reject(400,"reserved_request_id","This command identifier is reserved for explicit server policy events.");
  // Receipts precede action parsing/execution, so an accepted exact command can
  // always recover after restart or completion without being executed again.
  const fingerprint=row.engine_family===GENERALIZED_FAMILY?await executionSignature(input):digest(input);
  const prior=(await c.query("SELECT * FROM kd.match_request WHERE match_id=$1 AND request_id=$2",[row.id,input.requestId])).rows[0];
  if(prior){
    if(prior.participant_id!==row.participant_id||prior.fingerprint!==fingerprint)reject(409,"request_id_conflict","This command identifier already belongs to different intent.");
    return {...await networkView(c,row,includeContent),ack:{requestId:input.requestId,acceptedRevision:prior.revision,replayed:true}};
  }
  if(row.engine_family!==GENERALIZED_FAMILY&&!system&&await processLockedDeadline(c,row,executeSystemPass))return {commandRejected:{code:"stale_match",message:"An authoritative private deadline advanced the match. Review the saved state."}};
  if(row.revision!==input.expectedRevision)reject(409,"stale_match","The match advanced. Resynchronize before choosing a new command.");
  if(row.status==="finished")reject(409,"match_finished","This match is complete.");
  if(row.engine_family===GENERALIZED_FAMILY){
    const updated=await executeGeneralizedCommand(c,row,input,fingerprint);
    return {...await networkView(c,updated,includeContent),ack:{requestId:input.requestId,acceptedRevision:updated.revision,replayed:false}};
  }
  if((input.action as any)?.type==="forfeit"){
    z.object({type:z.literal("forfeit")}).strict().parse(input.action);
    if(!await terminatePrivateMatch(c,row,"forfeit",row.participant_id,{kind:"participant",id:row.participant_id},"participant-forfeit:"+input.requestId))
      reject(400,"lifecycle_unavailable","This older private match has no captured forfeit policy. Its original Classic actions remain available.");
    const updated=(await c.query("SELECT state,record,revision,status,result,completed_at FROM kd.match WHERE id=$1",[row.id])).rows[0];
    await c.query("INSERT INTO kd.match_request(match_id,request_id,fingerprint,revision,participant_id,expected_revision,protocol_version) VALUES($1,$2,$3,$4,$5,$6,1)",[row.id,input.requestId,fingerprint,updated.revision,row.participant_id,input.expectedRevision]);
    return {...await networkView(c,{...row,...updated},includeContent),ack:{requestId:input.requestId,acceptedRevision:updated.revision,replayed:false}};
  }
  const action=matchActionInputFor(row.state.config.openingHand).parse(input.action);
  const pack=await contentVersion(c,row.version_id),library=libraryOf(pack),before=row.state as GameState,
    capture=resolutionCapture(before),command={...action,player:row.seat as Player} as Action;
  let state:GameState;
  try{state=act(before,command,library,capture.observer);}catch{reject(400,"illegal_action","This action is not legal for the authenticated participant and saved state.");}
  if(state.fault)reject(422,"resolution_fault","The resolution could not complete safely; no command was committed.");
  const record=appendRecord(row.record as MatchRecord,command,state),revision=row.revision+1,sequence=record.actions.length;
  await c.query("INSERT INTO kd.match_action(match_id,sequence,request_id,action,signature,participant_id) VALUES($1,$2,$3,$4,$5,$6)",[row.id,sequence,input.requestId,command,record.actions.at(-1)!.signature,row.participant_id]);
  const updated=(await c.query("UPDATE kd.match SET state=$2,record=$3,revision=$4,status=$5,result=$6,completed_at=CASE WHEN $5='finished' THEN clock_timestamp() ELSE NULL END WHERE id=$1 RETURNING completed_at",[row.id,state,record,revision,state.phase,state.result])).rows[0];
  await c.query("INSERT INTO kd.match_request(match_id,request_id,fingerprint,revision,participant_id,expected_revision,protocol_version) VALUES($1,$2,$3,$4,$5,$6,1)",[row.id,input.requestId,fingerprint,revision,row.participant_id,input.expectedRevision]);
  const resolution=resolutionBatch(row.id,row.revision,revision,[{action:command,sequence,before,after:state,steps:capture.steps}],library,capture.truncated);
  const recentPresentation=await saveRecent(c,row.id,revision,resolution,[{action:command,sequence,before,after:state,steps:capture.steps}]);
  const members=(await c.query("SELECT id,seat,presentation FROM kd.match_participant WHERE match_id=$1",[row.id])).rows;
  await recordPublicNetworkAppearances(c,row.id,members,[before,...capture.steps.flatMap(s=>s.state?[s.state]:[]),state],revision);
  await afterLifecycleAction(c,row,state,revision);
  if(state.phase==="finished"){
    const accounts=(await c.query("SELECT player_id FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[row.id])).rows;
    const result={schema:1,source:"engine",engineVersion:row.engine_version,rulesetRef:row.ruleset_ref,result:state.result,revision,sequence,
      engineRecordComplete:true,eligibility:privateResultEligibility(accounts.map(p=>p.player_id),true)};
    await c.query("INSERT INTO kd.network_result(match_id,schema_version,result,fingerprint,eligibility) VALUES($1,1,$2,$3,'private-testing') ON CONFLICT(match_id) DO NOTHING",[row.id,result,digest(result)]);
  }
  return {...await networkView(c,{...row,state,record,revision,status:state.phase,result:state.result,completed_at:updated.completed_at},includeContent),resolution,recentPresentation,
    ack:{requestId:input.requestId,acceptedRevision:revision,replayed:false}};
}
