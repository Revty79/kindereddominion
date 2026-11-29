import type {PoolClient} from "pg";
import {contentVersion} from "./catalog";
import {reject} from "./errors";
import {projectedNetworkAppearances} from "./multiplayer-appearance";
import {GENERALIZED_ENGINE,GENERALIZED_FAMILY} from "../src/multiplayer/execution-policy";
import type {ExecutionState} from "../src/multiplayer/engine-v1";
import {participantObservation} from "../src/multiplayer/observation-v1";

/** Member authorization happens in networkMember. This projection never returns raw state or record. */
export async function generalizedNetworkView(c:PoolClient,row:any,includeContent=true){
  const state=row.state as ExecutionState,viewer=row.participant_id as string;
  if(row.engine_family!==GENERALIZED_FAMILY||row.engine_version!==GENERALIZED_ENGINE||state.family!==GENERALIZED_FAMILY||state.engineVersion!==GENERALIZED_ENGINE||!Object.hasOwn(state.participants,viewer)||row.revision!==state.revision)
    reject(409,"unsupported_match","This private execution snapshot is unavailable or incompatible.");
  const pack=await contentVersion(c,row.version_id),members=(await c.query("SELECT p.id,p.seat,p.registration_order,p.controller,p.team_id,p.presentation,a.display_name FROM kd.match_participant p LEFT JOIN kd.player a ON a.id=p.player_id WHERE p.match_id=$1 ORDER BY p.seat",[row.id])).rows;
  if(members.length!==Object.keys(state.participants).length||members.some(p=>!Object.hasOwn(state.participants,p.id)))reject(409,"unsupported_match","The accepted private roster is unavailable.");
  const self=members.find(p=>p.id===viewer);if(!self)reject(404,"match_missing","Private match was not found.");
  const appearances=await projectedNetworkAppearances(c,row.id,members,viewer),view=participantObservation(state,viewer),teams=(await c.query("SELECT id,label FROM kd.match_team WHERE lobby_id=$1 ORDER BY id",[row.lobby_id])).rows;
  return {...view,protocolVersion:1,network:true,id:row.id,classification:"private-development",public:false,rewardsEligible:false,lobbyId:row.lobby_id,
    contentVersion:row.version_id,...(includeContent?{content:pack}:{}),ruleset:{...row.ruleset_ref},
    participants:members.map(p=>({...view.participants.find(player=>player.id===p.id)!,seat:p.seat,registrationOrder:p.registration_order,controller:p.controller,
      displayName:p.display_name??`Private computer ${p.seat+1}`})),
    participantPresentations:Object.fromEntries(members.map(p=>[p.id,appearances[p.seat]])),
    lifecycle:null,teams,
  };
}
