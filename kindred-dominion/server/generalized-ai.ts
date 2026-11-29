import type {DB} from "./db";
import {transaction} from "./db";
import {GENERALIZED_ENGINE,GENERALIZED_FAMILY} from "../src/multiplayer/execution-policy";
import {choosePrivateBasicAi,participantObservation} from "../src/multiplayer/observation-v1";
import {acceptNetworkCommand} from "./multiplayer-service";

/** One persisted action per selected match. Human absence never authorizes substitution. */
export async function advancePrivateComputer(pool:DB,id:string){
  return transaction(pool,async c=>{
    const row=(await c.query("SELECT m.*,n.engine_family,n.ruleset_ref,n.protocol_version,n.lobby_id FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id WHERE m.id=$1 AND m.status<>'finished' AND n.engine_family=$2 AND m.engine_version=$3 FOR UPDATE OF m SKIP LOCKED",[id,GENERALIZED_FAMILY,GENERALIZED_ENGINE])).rows[0];
    if(!row)return false;
    // Opening choices are independent. Let human clients save theirs first so
    // background keep-hand decisions cannot repeatedly invalidate that review.
    if(row.state.phase==="mulligan"&&row.state.initialization.model.participants.some((p:any)=>p.controller.kind==="human"&&!row.state.participants[p.id].openingDone))return false;
    const computers=(await c.query("SELECT id,seat,ai_profile FROM kd.match_participant WHERE match_id=$1 AND controller='computer' ORDER BY registration_order",[id])).rows;
    for(const member of computers){
      if(member.ai_profile?.id!=="private-first-legal-v1"||member.ai_profile?.revision!==1)throw Error("Unsupported persisted private AI policy.");
      const action=choosePrivateBasicAi(participantObservation(row.state,member.id));if(!action)continue;
      await acceptNetworkCommand(c,{...row,participant_id:member.id,seat:member.seat},{schema:1,participantId:member.id,
        requestId:`policy:ai:${member.id}:${row.revision}`,expectedRevision:row.revision,action},true);
      return true;
    }
    return false;
  });
}
export function startPrivateComputerMaintenance(pool:DB,interval=1000){
  let stopped=false,current:Promise<unknown>|undefined,cursor:string|null=null;
  const sweep=async()=>{
    const select=async(after:string|null)=>(await pool.query(`SELECT DISTINCT m.id FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id JOIN kd.match_participant p ON p.match_id=m.id AND p.controller='computer'
      WHERE n.engine_family=$1 AND m.engine_version=$2 AND m.status<>'finished' AND ($3::uuid IS NULL OR m.id>$3)
      AND ((m.state->>'phase'='mulligan' AND m.state->'participants'->p.id::text->>'openingDone'='false') OR (m.state->>'phase'='playing' AND m.state->>'active'=p.id::text)) ORDER BY m.id LIMIT 50`,[GENERALIZED_FAMILY,GENERALIZED_ENGINE,after])).rows;
    let rows=await select(cursor);if(!rows.length&&cursor)rows=await select(null);cursor=rows.at(-1)?.id??null;
    for(const row of rows)await advancePrivateComputer(pool,row.id);
  };
  const tick=()=>{if(stopped||current)return;current=sweep().catch(()=>console.error(JSON.stringify({event:"private-computer-maintenance-deferred"}))).finally(()=>{current=undefined;});};
  const timer=setInterval(tick,interval);timer.unref();return async()=>{stopped=true;clearInterval(timer);await current;};
}
