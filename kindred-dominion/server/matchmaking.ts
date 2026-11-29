import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance,FastifyRequest} from "fastify";
import type {PoolClient} from "pg";
import {transaction,type DB} from "./db";
import type {BackendConfig} from "./config";
import {profile,uuid,operationKey,type Authentication} from "./auth";
import {ApiError,reject} from "./errors";
import {digest,keyed,rateLimit} from "./security";
import {rulesetRefSchema} from "../src/content/deck-construction";
import {privateLifecyclePolicySchema,untimedPrivateLifecyclePolicy,type PrivateLifecyclePolicy} from "../src/multiplayer/lifecycle-policy";
import {privateRuleset,checkedPrivateDeck,privateDeckChoices} from "./multiplayer-rules";
import {networkOperation,startPrivateMatch} from "./multiplayer-service";
import {blockedPlayers,lockSocialAccounts,networkNotice} from "./player-relationships";

const pageInput=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict();
const joinInput=z.object({requestId:operationKey,rulesetRef:rulesetRefSchema,deckId:uuid,deckRevision:z.number().int().positive(),lifecyclePolicyChecksum:z.string().regex(/^[a-f0-9]{64}$/),
  timing:z.enum(["casual","timed"]).optional(),
  participantCount:z.number().int().positive().default(2),teams:z.enum(["independent","shared"]).default("independent"),region:z.enum(["any","local-dev"]).default("local-dev")}).strict();
async function queueLock(c:PoolClient){await c.query("SELECT pg_advisory_xact_lock(hashtext('private-matchmaking-v1'))");}
async function expireQueue(c:PoolClient){await c.query("UPDATE kd.network_queue SET status='expired',updated_at=clock_timestamp() WHERE id IN(SELECT id FROM kd.network_queue WHERE status='searching' AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT 100 FOR UPDATE SKIP LOCKED)");}
async function busy(c:PoolClient,ids:string[],policy:PrivateLifecyclePolicy){if(policy.id==="private-classic-untimed-v1")return false;return !!(await c.query("SELECT 1 FROM kd.match_participant p JOIN kd.match m ON m.id=p.match_id JOIN kd.network_lifecycle l ON l.match_id=m.id WHERE p.player_id=ANY($1::uuid[]) AND m.status<>'finished' AND l.policy->>'id'='private-classic-lifecycle-v1' LIMIT 1",[ids])).rowCount;}
async function queueView(c:PoolClient,id:string,playerId:string){
  const row=(await c.query("SELECT *,expires_at<=clock_timestamp() AS expired FROM kd.network_queue WHERE id=$1 AND player_id=$2",[id,playerId])).rows[0];
  if(!row)reject(404,"queue_missing","This private queue entry was not found.");
  return {id:row.id,status:row.status==="searching"&&row.expired?"expired":row.status,rulesetRef:row.ruleset_ref,deckId:row.deck_id,deckRevision:row.deck_revision,
    policy:row.policy,timing:row.policy.lifecyclePolicy.id==="private-classic-untimed-v1"?"casual":"timed",region:row.region,expiresAt:row.expires_at,createdAt:row.created_at,lobbyId:row.lobby_id,matchId:row.match_id,reason:row.failure_reason,public:false,ranked:false};
}

/** The global reservation lock always precedes account locks and queue row locks. */
export async function matchPrivateQueue(pool:DB){return transaction(pool,async c=>{
  await queueLock(c);await expireQueue(c);
  const entries=(await c.query("SELECT * FROM kd.network_queue WHERE status='searching' ORDER BY last_checked_at NULLS FIRST,created_at,id LIMIT 50")).rows;
  for(const entry of entries){
    await c.query("UPDATE kd.network_queue SET last_checked_at=clock_timestamp() WHERE id=$1",[entry.id]);
    const peers=(await c.query(`SELECT q.* FROM kd.network_queue q WHERE q.status='searching' AND q.id<>$1 AND q.player_id<>$2 AND q.bucket=$3
      AND q.expires_at>clock_timestamp() AND ($4='any' OR q.region='any' OR q.region=$4)
      AND NOT EXISTS(SELECT 1 FROM kd.trading_block b WHERE (b.blocker_id=$2 AND b.blocked_id=q.player_id) OR (b.blocker_id=q.player_id AND b.blocked_id=$2))
      ORDER BY q.created_at,q.id LIMIT 1`,[entry.id,entry.player_id,entry.bucket,entry.region])).rows;
    for(const peer of peers){
      const ids=[entry.player_id,peer.player_id],accounts=(await c.query("SELECT * FROM kd.player WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[ids])).rows;
      for(const candidate of [entry,peer])if(!accounts.some(a=>a.id===candidate.player_id&&a.status==="active"))
        await c.query("UPDATE kd.network_queue SET status='invalidated',failure_reason='Account unavailable',updated_at=clock_timestamp() WHERE id=$1",[candidate.id]);
      // End this transaction after one account pair: no accumulation of locks
      // from earlier candidates that could reverse the canonical account order.
      if(accounts.length!==2||accounts.some(a=>a.status!=="active"))return {matched:false};
      if(await blockedPlayers(c,...ids as [string,string]))return {matched:false};
      const selectedPolicy=privateLifecyclePolicySchema.parse(entry.policy.lifecyclePolicy);
      if(await busy(c,ids,selectedPolicy)){
        for(const candidate of [entry,peer])if(await busy(c,[candidate.player_id],selectedPolicy))await c.query("UPDATE kd.network_queue SET status='invalidated',failure_reason='An active timed private match already reserves this account',updated_at=clock_timestamp() WHERE id=$1",[candidate.id]);
        return {matched:false};
      }
      const locked=(await c.query("SELECT * FROM kd.network_queue WHERE id=ANY($1::uuid[]) AND status='searching' AND expires_at>clock_timestamp() ORDER BY id FOR UPDATE",[[entry.id,peer.id]])).rows;
      if(locked.length!==2)return {matched:false};
      const validated=[];let invalid=false;
      for(const candidate of [entry,peer]){
        // Validation errors are ordinary queue invalidation, not partial starts.
        await c.query("SAVEPOINT queue_deck_review");
        try{
          const rules=await privateRuleset(c,candidate.ruleset_ref),account=accounts.find(a=>a.id===candidate.player_id)!;
          const checked=await checkedPrivateDeck(c,profile(account),candidate.deck_id,candidate.deck_revision,rules,true);
          if(digest(checked.config)!==digest(candidate.configuration))reject(409,"queue_configuration_changed","The queued construction no longer matches the reviewed configuration.");
          validated.push(checked);await c.query("RELEASE SAVEPOINT queue_deck_review");
        }catch(e){
          await c.query("ROLLBACK TO SAVEPOINT queue_deck_review");await c.query("RELEASE SAVEPOINT queue_deck_review");
          if(!(e instanceof ApiError))throw e;invalid=true;
          await c.query("UPDATE kd.network_queue SET status='invalidated',failure_reason=$2,updated_at=clock_timestamp() WHERE id=$1",[candidate.id,e.message.slice(0,300)]);
        }
      }
      if(invalid)return {matched:false};
      const ordered=[entry,peer].sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime()||a.id.localeCompare(b.id)),host=ordered[0],id=crypto.randomUUID(),ref=entry.ruleset_ref,
        policy=selectedPolicy;
      await c.query("INSERT INTO kd.match_lobby(id,host_id,schema_version,version_id,ruleset_id,ruleset_revision,capacity,configuration,status) VALUES($1,$2,1,$3,$4,$5,2,$6,'open')",[id,host.player_id,ref.contentVersion,ref.id,ref.revision,
        {schema:1,classification:"private-development",teams:"independent",assignment:{kind:"registration-order",version:1},policyVersion:"private-classic-unrated-v1",lifecyclePolicy:policy,public:false}]);
      for(let seat=0;seat<ordered.length;seat++){
        const candidate=ordered[seat],checked=validated[[entry,peer].findIndex(q=>q.id===candidate.id)];
        await c.query("INSERT INTO kd.match_participant(id,lobby_id,seat,registration_order,controller,player_id,deck_id,ready,ready_snapshot) VALUES($1,$2,$3,$3,'human',$4,$5,true,$6)",
          [crypto.randomUUID(),id,seat,candidate.player_id,candidate.deck_id,checked.snapshot]);
      }
      const lobby=(await c.query("SELECT * FROM kd.match_lobby WHERE id=$1",[id])).rows[0],matchId=await startPrivateMatch(c,lobby,policy,[entry.id,peer.id]);
      const changed=await c.query("UPDATE kd.network_queue SET status='matched',lobby_id=$2,match_id=$3,updated_at=clock_timestamp() WHERE id=ANY($1::uuid[]) AND status='searching'",[[entry.id,peer.id],id,matchId]);
      if(changed.rowCount!==2)throw Error("The private matchmaking reservation changed unexpectedly.");
      for(const candidate of ordered)await networkNotice(c,candidate.player_id,"queue-match:"+matchId,"queue-match","Private Classic match ready","Your reviewed owned deck was accepted into a private unrated match. Open private play to join.",{lobbyId:id,matchId});
      await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'private-queue-match',$2,$3)",[host.player_id,matchId,{queueIds:[entry.id,peer.id],policy:"private-classic-unrated-v1",public:false}]);
      return {matched:true,matchId};
    }
  }
  return {matched:false};
});}

export function startPrivateQueueMaintenance(pool:DB,interval=1000){
  let stopped=false,current:Promise<unknown>|undefined;
  const timer=setInterval(()=>{if(stopped||current)return;current=matchPrivateQueue(pool).catch(()=>console.error(JSON.stringify({event:"private-queue-maintenance-deferred"}))).finally(()=>{current=undefined;});},interval);
  timer.unref();return async()=>{stopped=true;clearInterval(timer);await current;};
}

export function matchmakingRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  async function actor(req:FastifyRequest,write=false){
    if(!config.privateMultiplayer)reject(404,"private_multiplayer_disabled","Private matchmaking is disabled pending owner acceptance.");
    if(req.headers.origin&&req.headers.origin!==config.origin||req.headers["sec-fetch-site"]==="cross-site")reject(403,"origin_rejected","Request origin is not permitted.");
    const a=await auth.actor(req);if(write)await rateLimit(pool,"queue-write:"+keyed(a.id,config),60,60);return a;
  }
  app.get("/api/multiplayer/queue/decks",async req=>{
    const a=await actor(req),ref=rulesetRefSchema.extend({revision:z.coerce.number().int().positive()}).parse(req.query);
    return transaction(pool,async c=>{await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");return {decks:await privateDeckChoices(c,a,await privateRuleset(c,ref))};});
  });
  app.get("/api/multiplayer/queue",async req=>{
    const a=await actor(req),q=pageInput.parse(req.query),rows=(await pool.query("SELECT id FROM kd.network_queue WHERE player_id=$1 ORDER BY created_at DESC,id LIMIT 31 OFFSET $2",[a.id,q.page*30])).rows;
    return transaction(pool,async c=>({entries:await Promise.all(rows.slice(0,30).map(row=>queueView(c,row.id,a.id))),page:q.page,hasMore:rows.length>30,public:false,ranked:false}));
  });
  app.post("/api/multiplayer/queue",async req=>{
    const a=await actor(req,true),b=joinInput.parse(req.body);
    if(b.participantCount!==2||b.teams!=="independent")reject(400,"unsupported_queue","Only private unrated two-human independent Classic matchmaking is executable at this checkpoint.");
    const joined=await transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"queue-join",b,async()=>{
      // Preserve old timed queue intents/receipts; new clients submit their
      // explicit choice and its reviewed checksum. Missing choice can only
      // retain the policy identified by the legacy reviewed checksum.
      const selectedPolicy=b.timing==="timed"||b.timing===undefined&&b.lifecyclePolicyChecksum===digest(config.privateLifecycle)?config.privateLifecycle:untimedPrivateLifecyclePolicy();
      if(b.lifecyclePolicyChecksum!==digest(selectedPolicy))reject(409,"queue_policy_changed","The private timing choice changed. Refresh and review it before joining.");
      await queueLock(c);await expireQueue(c);await lockSocialAccounts(c,[a.id]);
      await c.query("UPDATE kd.network_queue SET status='expired',updated_at=clock_timestamp() WHERE player_id=$1 AND status='searching' AND expires_at<=clock_timestamp()",[a.id]);
      if(await busy(c,[a.id],selectedPolicy))reject(409,"participant_busy","An active timed match reserves your timed queue entry. Casual matches remain available.");
      if((await c.query("SELECT 1 FROM kd.network_queue WHERE player_id=$1 AND status='searching'",[a.id])).rowCount)reject(409,"already_queued","A private queue entry already reserves this account. Cancel or resume it.");
      const rules=await privateRuleset(c,b.rulesetRef),checked=await checkedPrivateDeck(c,a,b.deckId,b.deckRevision,rules,true),id=crypto.randomUUID(),
        policy={schema:1,id:"private-classic-unrated-v1",classification:"private-provisional",participantCount:2,teams:"independent",public:false,ranked:false,lifecyclePolicy:selectedPolicy},
        bucket=digest({rulesetRef:b.rulesetRef,configuration:checked.config,policy});
      await c.query("INSERT INTO kd.network_queue(id,player_id,status,ruleset_ref,deck_id,deck_revision,configuration,policy,bucket,region,expires_at) VALUES($1,$2,'searching',$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+interval '5 minutes')",[id,a.id,b.rulesetRef,b.deckId,b.deckRevision,checked.config,policy,bucket,b.region]);return {id};
    }));
    // A committed searching entry survives pairing failure or service interruption.
    let pairingDeferred=false;try{await matchPrivateQueue(pool);}catch{pairingDeferred=true;}
    return transaction(pool,async c=>({...await queueView(c,String(joined.id),a.id),replayed:joined.replayed,pairingDeferred}));
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/queue/:id/cancel",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=z.object({requestId:operationKey}).strict().parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"queue-cancel",{id,...b},async()=>{
      await queueLock(c);const view=await queueView(c,id,a.id);if(view.status==="matched")reject(409,"queue_already_matched","This entry already created a match. Open that match to review or forfeit under its private policy.");
      await c.query("UPDATE kd.network_queue SET status=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'cancelled' END,updated_at=clock_timestamp() WHERE id=$1 AND player_id=$2 AND status='searching'",[id,a.id]);
      return await queueView(c,id,a.id);
    }));
  });
}
