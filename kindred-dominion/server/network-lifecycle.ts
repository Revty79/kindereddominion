import crypto from "node:crypto";
import type {PoolClient} from "pg";
import type {DB} from "./db";
import {transaction} from "./db";
import {digest} from "./security";
import {contentVersion} from "./catalog";
import {libraryOf} from "../src/content/validation";
import {scoreGame} from "../src/engine/scoring";
import {privateLifecyclePolicySchema,privateResultEligibility,type PrivateLifecyclePolicy} from "../src/multiplayer/lifecycle-policy";
import {networkNotice} from "./player-relationships";

type Member={id:string;player_id:string;seat:number};
export type SystemPass=(c:PoolClient,row:any,member:Member,requestId:string)=>Promise<void>;
const iso=(ms:number)=>new Date(ms).toISOString();

/** Persisted availability clock: real service gaps pause all private deadlines. */
export async function privateClock(c:PoolClient){
  const row=(await c.query("SELECT clock_timestamp() AS now,last_tick,paused_milliseconds FROM (SELECT 1) s LEFT JOIN kd.network_policy_clock ON singleton")).rows[0];
  const real=Math.max(new Date(row.now).getTime(),row.last_tick?new Date(row.last_tick).getTime():0),paused=Number(row.paused_milliseconds??0);
  return {real,paused,logical:real-paused};
}
export async function advancePrivateClock(pool:DB,resuming=false){return transaction(pool,async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtext('private-network-policy-clock-v1'))");
  await c.query("INSERT INTO kd.network_policy_clock(singleton,last_tick) VALUES(true,clock_timestamp()) ON CONFLICT DO NOTHING");
  const row=(await c.query("SELECT *,clock_timestamp() AS now FROM kd.network_policy_clock WHERE singleton FOR UPDATE")).rows[0],
    previous=new Date(row.last_tick).getTime(),now=Math.max(previous,new Date(row.now).getTime()),gap=now-previous;
  if(gap>10000||resuming&&gap>0){
    await c.query("INSERT INTO kd.network_clock_pause(id,from_timestamp,to_timestamp,milliseconds) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[crypto.randomUUID(),iso(previous),iso(now),gap]);
    await c.query("UPDATE kd.network_policy_clock SET last_tick=$1,paused_milliseconds=paused_milliseconds+$2 WHERE singleton",[iso(now),gap]);
  }else await c.query("UPDATE kd.network_policy_clock SET last_tick=$1 WHERE singleton",[iso(now)]);
});}

export async function lifecycleEvent(c:PoolClient,id:string,revision:number,key:string,type:string,actor:unknown,publicValue:unknown){
  await c.query("INSERT INTO kd.network_event(id,match_id,revision,event_key,type,actor,public) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(match_id,event_key) DO NOTHING",[crypto.randomUUID(),id,revision,key,type,actor,publicValue]);
}
export async function initializeLifecycle(c:PoolClient,id:string,members:Member[],state:any,policy:PrivateLifecyclePolicy){
  const approved=privateLifecyclePolicySchema.parse(policy);
  await c.query("INSERT INTO kd.network_policy_clock(singleton,last_tick) VALUES(true,clock_timestamp()) ON CONFLICT DO NOTHING");
  const clock=await privateClock(c);
  await c.query("INSERT INTO kd.network_lifecycle(match_id,policy,status,turn_revision,turn_deadline,opening_deadline,abandon_deadline) VALUES($1,$2,'active',0,$3,$4,$5)",
    [id,approved,state.phase==="playing"&&approved.id==="private-classic-lifecycle-v1"?iso(clock.logical+approved.turnSeconds*1000):null,
      approved.id==="private-classic-lifecycle-v1"?iso(clock.logical+approved.openingSeconds*1000):null,approved.id==="private-classic-lifecycle-v1"?iso(clock.logical+approved.abandonSeconds*1000):null]);
  for(const member of members)await c.query("INSERT INTO kd.network_presence(match_id,participant_id,last_seen_at,reconnect_deadline) VALUES($1,$2,$3,$4)",[id,member.id,iso(clock.logical),approved.id==="private-classic-lifecycle-v1"?iso(clock.logical+approved.reconnectSeconds*1000):null]);
  await lifecycleEvent(c,id,0,"initialized","initialized",{kind:"policy",id:approved.id},{policy:approved,engineRecordComplete:false});
}
export async function lifecycleView(c:PoolClient,row:any){
  const life=(await c.query("SELECT * FROM kd.network_lifecycle WHERE match_id=$1",[row.id])).rows[0];if(!life)return null;
  const clock=await privateClock(c),policy=privateLifecyclePolicySchema.parse(life.policy),presence=(await c.query("SELECT participant_id,last_seen_at,reconnect_deadline FROM kd.network_presence WHERE match_id=$1 ORDER BY participant_id",[row.id])).rows;
  const realDeadline=(value:any)=>value?iso(new Date(value).getTime()+clock.paused):null;
  const active=life.status==="active",timed=policy.id==="private-classic-lifecycle-v1",freshness=policy.id==="private-classic-lifecycle-v1"?Math.min(30000,policy.reconnectSeconds*500):30000;
  return {schema:1,policy,timing:timed?"timed":"casual",status:life.status,serverNow:iso(clock.real),turnDeadline:active&&timed?realDeadline(life.turn_deadline):null,
    openingDeadline:active&&timed?realDeadline(life.opening_deadline):null,abandonDeadline:active&&timed?realDeadline(life.abandon_deadline):null,
    presence:active?presence.map(p=>({participantId:p.participant_id,connected:clock.logical-new Date(p.last_seen_at).getTime()<freshness,reconnectUntil:timed?realDeadline(p.reconnect_deadline):null})):[],
    terminal:life.result,engineRecordComplete:row.state.phase==="finished"};
}
export async function afterLifecycleAction(c:PoolClient,row:any,state:any,revision:number){
  const life=(await c.query("SELECT policy FROM kd.network_lifecycle WHERE match_id=$1 AND status='active'",[row.id])).rows[0];if(!life)return;
  const policy=privateLifecyclePolicySchema.parse(life.policy),clock=await privateClock(c),finished=state.phase==="finished";
  await c.query("UPDATE kd.network_lifecycle SET turn_revision=$2,turn_deadline=$3,status=$4,result=$5,completed_at=CASE WHEN $4='finished' THEN clock_timestamp() ELSE NULL END WHERE match_id=$1 AND status='active'",
    [row.id,revision,state.phase==="playing"&&policy.id==="private-classic-lifecycle-v1"?iso(clock.logical+policy.turnSeconds*1000):null,finished?"finished":"active",finished?{...state.result,source:"engine",engineRecordComplete:true}:null]);
  if(finished)await lifecycleEvent(c,row.id,revision,"engine-completed","engine-completed",{kind:"engine",version:row.engine_version},{result:state.result,engineRecordComplete:true});
}

/** External termination preserves the untouched, possibly unfinished core replay. */
export async function terminatePrivateMatch(c:PoolClient,row:any,reason:"forfeit"|"opening-timeout"|"abandoned",loserId:string|null,actor:unknown,eventKey:string){
  const life=(await c.query("SELECT * FROM kd.network_lifecycle WHERE match_id=$1 AND status='active' FOR UPDATE",[row.id])).rows[0];if(!life||row.status==="finished")return false;
  const policy=privateLifecyclePolicySchema.parse(life.policy);
  if(policy.id==="private-classic-untimed-v1"&&(reason!=="forfeit"||(actor as any)?.kind!=="participant"||(actor as any)?.id!==loserId))
    throw Error("Casual matches cannot end through an automatic timeout policy.");
  const members=(await c.query("SELECT id,player_id,seat FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[row.id])).rows as Member[];
  const loser=members.find(p=>p.id===loserId),winner=loser?members.find(p=>p.id!==loser.id):null,
    pack=await contentVersion(c,row.version_id),scores=scoreGame(row.state,libraryOf(pack)).totals,revision=row.revision+1,
    result={winner:winner?.seat??null,winnerParticipantId:winner?.id??null,reason,scores,source:"lifecycle",engineRecordComplete:false};
  if(loserId&&!loser)throw Error("Private termination references an unknown participant.");
  const contract={schema:1,source:"lifecycle",policyVersion:life.policy.id,engineVersion:row.engine_version,rulesetRef:row.ruleset_ref,
    revision,result,engineRecordComplete:false,engineRecordChecksum:digest(row.record),eligibility:privateResultEligibility(members.map(p=>p.player_id),false)};
  await c.query("UPDATE kd.match SET revision=$2,status='finished',result=$3,completed_at=clock_timestamp() WHERE id=$1",[row.id,revision,result]);
  await c.query("UPDATE kd.match_recent_presentation SET revision=$2,history=jsonb_set(history,'{revision}',to_jsonb($2::integer)),updated_at=clock_timestamp() WHERE match_id=$1",[row.id,revision]);
  await c.query("UPDATE kd.network_lifecycle SET status='finished',turn_revision=$2,turn_deadline=NULL,result=$3,completed_at=clock_timestamp() WHERE match_id=$1",[row.id,revision,result]);
  await c.query("INSERT INTO kd.network_result(match_id,schema_version,result,fingerprint,eligibility) VALUES($1,1,$2,$3,'private-testing')",[row.id,contract,digest(contract)]);
  await lifecycleEvent(c,row.id,revision,eventKey,reason,actor,{result,policyVersion:life.policy.id});
  for(const member of members)await networkNotice(c,member.player_id,"lifecycle:"+row.id,"lifecycle",reason==="abandoned"?"Private match abandoned":"Private match ended","Review the saved private result and its provisional lifecycle policy. No currency, rating or penalty was applied.",{matchId:row.id});
  return true;
}

/** Caller holds the authoritative match row. A true return means it advanced. */
export async function processLockedDeadline(c:PoolClient,row:any,pass:SystemPass){
  const life=(await c.query("SELECT * FROM kd.network_lifecycle WHERE match_id=$1 AND status='active' FOR UPDATE",[row.id])).rows[0];
  if(!life||row.status==="finished")return false;
  const policy=privateLifecyclePolicySchema.parse(life.policy);if(policy.id==="private-classic-untimed-v1")return false;
  const clock=await privateClock(c),members=(await c.query(
    "SELECT p.id,p.player_id,p.seat,h.last_seen_at,h.reconnect_deadline FROM kd.match_participant p JOIN kd.network_presence h ON h.match_id=p.match_id AND h.participant_id=p.id WHERE p.match_id=$1 ORDER BY p.seat",[row.id])).rows;
  if(members.length!==2)throw Error("The private Classic lifecycle roster is invalid.");
  const absent=members.filter(p=>clock.logical-new Date(p.last_seen_at).getTime()>=Math.min(30000,policy.reconnectSeconds*500)),expired=members.filter(p=>new Date(p.reconnect_deadline).getTime()<=clock.logical),origin={kind:"policy",id:policy.id};
  if(absent.length===2&&new Date(life.abandon_deadline).getTime()<=clock.logical)
    return terminatePrivateMatch(c,row,"abandoned",null,origin,"abandoned");
  if(absent.length<2&&expired.length){const loser=expired.find(p=>absent.some(a=>a.id===p.id));if(loser)return terminatePrivateMatch(c,row,"forfeit",loser.id,origin,"disconnect-forfeit");}
  if(row.state.phase==="mulligan"&&new Date(life.opening_deadline).getTime()<=clock.logical){
    const missing=members.filter(p=>!row.state.players[p.seat].mulliganDone);
    return terminatePrivateMatch(c,row,missing.length===1?"opening-timeout":"abandoned",missing.length===1?missing[0].id:null,origin,"opening-deadline");
  }
  if(row.state.phase==="playing"&&life.turn_deadline&&new Date(life.turn_deadline).getTime()<=clock.logical&&absent.length<2){
    const member=members.find(p=>p.seat===row.state.active)!;const requestId=`policy:turn:${row.id}:${row.revision}`;
    await pass(c,row,member,requestId);
    await lifecycleEvent(c,row.id,row.revision+1,"turn-timeout:"+row.revision,"turn-timeout",origin,{participantId:member.id,requestId,action:"pass"});return true;
  }
  return false;
}
export async function touchPrivatePresence(c:PoolClient,row:any){
  const life=(await c.query("SELECT policy FROM kd.network_lifecycle WHERE match_id=$1 AND status='active'",[row.id])).rows[0];if(!life)return false;
  const policy=privateLifecyclePolicySchema.parse(life.policy),clock=await privateClock(c);
  await c.query("UPDATE kd.network_presence SET last_seen_at=$3,reconnect_deadline=$4 WHERE match_id=$1 AND participant_id=$2",[row.id,row.participant_id,iso(clock.logical),policy.id==="private-classic-lifecycle-v1"?iso(clock.logical+policy.reconnectSeconds*1000):null]);
  if(policy.id==="private-classic-lifecycle-v1")await c.query("UPDATE kd.network_lifecycle SET abandon_deadline=$2 WHERE match_id=$1 AND status='active'",[row.id,iso(clock.logical+policy.abandonSeconds*1000)]);return true;
}
export async function sweepPrivateLifecycles(pool:DB,pass:SystemPass){
  await advancePrivateClock(pool);
  // A durable rotating cursor bounds work without starving later matches.
  const ids=await transaction(pool,async c=>{
    const cursor=(await c.query("SELECT sweep_after FROM kd.network_policy_clock WHERE singleton FOR UPDATE")).rows[0]?.sweep_after;
    let rows=(await c.query("SELECT match_id FROM kd.network_lifecycle WHERE status='active' AND ($1::uuid IS NULL OR match_id>$1) ORDER BY match_id LIMIT 50",[cursor??null])).rows;
    if(!rows.length&&cursor)rows=(await c.query("SELECT match_id FROM kd.network_lifecycle WHERE status='active' ORDER BY match_id LIMIT 50")).rows;
    await c.query("UPDATE kd.network_policy_clock SET sweep_after=$1 WHERE singleton",[rows.at(-1)?.match_id??null]);return rows;
  });
  let changed=0;for(const {match_id:id} of ids)await transaction(pool,async c=>{
    const row=(await c.query("SELECT m.*,n.ruleset_ref,n.engine_family,n.protocol_version FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id WHERE m.id=$1 AND m.status<>'finished' FOR UPDATE OF m SKIP LOCKED",[id])).rows[0];
    if(row&&await processLockedDeadline(c,row,pass))changed++;
  });return changed;
}
export function startPrivateLifecycleMaintenance(pool:DB,pass:SystemPass,interval=1000){
  let stopped=false,current:Promise<unknown>|undefined;
  const tick=()=>{if(stopped||current)return;current=sweepPrivateLifecycles(pool,pass).catch(()=>console.error(JSON.stringify({event:"private-lifecycle-maintenance-deferred"}))).finally(()=>{current=undefined;});};
  const timer=setInterval(tick,interval);timer.unref();return async()=>{stopped=true;clearInterval(timer);await current;};
}
