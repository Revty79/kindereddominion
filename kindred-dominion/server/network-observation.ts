import type {PoolClient} from "pg";
import {reject} from "./errors";
import {contentVersion} from "./catalog";
import {projectedNetworkAppearances} from "./multiplayer-appearance";
import {battleView} from "../src/ui/battle-view";
import {participantObservation,publicObservation} from "../src/multiplayer/observation-v1";
import {GENERALIZED_FAMILY,GENERALIZED_ENGINE} from "../src/multiplayer/execution-policy";
import {SUPPORTED_ENGINES} from "../src/engine/versions";
import {privateReplayAt} from "../src/multiplayer/replay-v1";
import {replayAt} from "../src/replay/record";
import {validateStoredMatchReplay,storedReplayBudget} from "./replay-integrity";

export async function observerConsent(c:PoolClient,id:string){
  return (await c.query(`SELECT p.id,p.player_id,p.controller,a.display_name,coalesce(s.allowed,false) allowed,coalesce(s.revision,0) revision
    FROM kd.match_participant p LEFT JOIN kd.player a ON a.id=p.player_id LEFT JOIN kd.network_observer_consent s ON s.match_id=p.match_id AND s.participant_id=p.id WHERE p.match_id=$1 ORDER BY p.seat`,[id])).rows;
}
/** Authorization is re-evaluated for every snapshot, replay page and asset read. */
export async function observationAccess(c:PoolClient,id:string,playerId:string){
  const row=(await c.query("SELECT m.*,n.engine_family,n.ruleset_ref,n.lobby_id FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id WHERE m.id=$1 AND m.opponent_type='participants'",[id])).rows[0];
  if(!row)reject(404,"observation_missing","This private observation is unavailable.");
  const members=await observerConsent(c,id),member=members.find(p=>p.player_id===playerId&&p.controller==="human");
  if(member)return {...row,participant_id:member.id,seat:members.findIndex(p=>p.id===member.id),observationRole:"participant" as const};
  const grant=(await c.query("SELECT id FROM kd.network_observer_grant WHERE match_id=$1 AND player_id=$2 AND status='active' AND expires_at>clock_timestamp()",[id,playerId])).rows[0];
  const blocked=(await c.query(`SELECT 1 FROM kd.match_participant p JOIN kd.trading_block b ON (b.blocker_id=p.player_id AND b.blocked_id=$2) OR (b.blocked_id=p.player_id AND b.blocker_id=$2) WHERE p.match_id=$1`,[id,playerId])).rowCount;
  if(!grant||blocked||members.some(p=>p.controller==="human"&&!p.allowed))reject(404,"observation_missing","This private observation is unavailable.");
  return {...row,participant_id:null,seat:null,observationRole:"spectator" as const};
}

/** Same immutable mechanics and presentation as live play, with a closed perspective. */
export async function observationFrame(c:PoolClient,row:any,state:any,revision:number,includeContent=true,terminal=false){
  const pack=await contentVersion(c,row.version_id),members=(await c.query("SELECT p.id,p.seat,p.registration_order,p.controller,p.team_id,p.presentation,a.display_name FROM kd.match_participant p LEFT JOIN kd.player a ON a.id=p.player_id WHERE p.match_id=$1 ORDER BY p.seat",[row.id])).rows,
    appearances=await projectedNetworkAppearances(c,row.id,members,row.participant_id,revision),spectator=row.observationRole==="spectator";
  let view:any;
  if(row.engine_family===GENERALIZED_FAMILY){
    if(row.engine_version!==GENERALIZED_ENGINE||state.family!==GENERALIZED_FAMILY||state.engineVersion!==GENERALIZED_ENGINE||state.revision!==revision||members.length!==Object.keys(state.participants).length||members.some(p=>!Object.hasOwn(state.participants,p.id)))
      reject(409,"unsupported_observation","This captured generalized observation is unavailable or incompatible.");
    view=spectator?publicObservation(state):participantObservation(state,row.participant_id);
    view={...view,participants:members.map(p=>({...view.participants.find((v:any)=>v.id===p.id),seat:p.seat,registrationOrder:p.registration_order,controller:p.controller,displayName:p.display_name??"Private computer"})),
      participantPresentations:Object.fromEntries(members.map(p=>[p.id,appearances[p.seat]])),teams:(await c.query("SELECT id,label FROM kd.match_team WHERE lobby_id=$1 ORDER BY id",[row.lobby_id])).rows};
  }else{
    if(row.engine_family!=="classic-v1"||!SUPPORTED_ENGINES.includes(row.engine_version)||members.length!==2)reject(409,"unsupported_observation","This captured Classic observation is unavailable or incompatible.");
    view=battleView({...row,revision,completed_at:terminal?row.completed_at:null},pack,state,false,row.seat??0);
    // battleView is participant-oriented; remove private and actionable fields for observers.
    view={...view,hand:spectator?[]:view.hand,legalActions:[],opponent:{type:"participant",name:"Private participant"},cosmetics:{},personalCosmetics:{},rarities:{},
      participants:members.map(p=>({id:p.id,seat:p.seat,controller:p.controller,teamId:p.team_id,displayName:p.display_name})),
      participantPresentations:appearances,viewer:row.seat,participantId:row.participant_id};
  }
  return {...view,id:row.id,revision,network:true,readOnly:true,observationRole:row.observationRole,family:row.engine_family,
    classification:"private-development",public:false,rewardsEligible:false,contentVersion:row.version_id,engineVersion:row.engine_version,ruleset:row.ruleset_ref,
    ...(includeContent?{content:pack}:{}),...(terminal&&row.status==="finished"?{status:"finished",result:row.result}:{}),
    legalActions:[],...(terminal&&row.result?.source==="lifecycle"?{lifecycleEnding:{result:row.result,engineRecordComplete:false}}:{})};
}

export async function observedReplay(c:PoolClient,row:any,index:number,includeContent=true){
  await validateStoredMatchReplay(c,row);
  const count=row.record.actions.length,lifecycle=row.status==="finished"&&row.result?.source==="lifecycle",last=count+(lifecycle?1:0);
  if(index>last)reject(400,"replay_position","Choose a position within this saved history.");
  const position=Math.min(index,count),state=row.engine_family===GENERALIZED_FAMILY?await privateReplayAt(JSON.stringify(row.record),position,storedReplayBudget(row)):replayAt(row.record,position).state,
    frame=await observationFrame(c,row,state,index,includeContent,index===last),step=position?row.record.actions[position-1]:null;
  return {schema:1,id:row.id,index,last,engineActions:count,observationRole:row.observationRole,revealPolicy:"own-perspective-or-public-only-v1",
    action:index>count?"lifecycle-ending":step?(step.action.type):"initialization",view:frame};
}
