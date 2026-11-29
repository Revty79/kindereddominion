import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance} from "fastify";
import type {DB} from "./db";
import {transaction} from "./db";
import type {BackendConfig} from "./config";
import type {Authentication} from "./auth";
import {uuid,operationKey} from "./auth";
import {reject} from "./errors";
import {digest} from "./security";
import {privateSafetyAccess} from "./competitive-access";
import {networkOperation} from "./multiplayer-service";
import {fixtureRatingPolicySchema} from "../src/multiplayer/competitive";
import {observeFixtureResult,correctFixtureResult,reconcileFixtureRatings} from "./fixture-ratings";
const reason=z.string().trim().min(5).max(1000),operation=z.object({requestId:operationKey,reason}).strict();
export function fixtureRatingRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  const access=privateSafetyAccess(pool,config,auth),actor=async(req:any,write=false)=>{
    const a=await access(req,write,true);if(!["dev","integration"].includes(config.environment))reject(404,"fixture_disabled","Experimental rating fixtures are restricted to isolated development.");return a;
  };
  app.get("/api/admin/fixture-ratings",async req=>{
    await actor(req);const q=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict().parse(req.query),rows=(await pool.query("SELECT id,definition,checksum,reason,created_at FROM kd.fixture_rating_policy ORDER BY created_at DESC,id LIMIT 31 OFFSET $1",[q.page*30])).rows;
    return {policies:rows.slice(0,30),hasMore:rows.length>30,page:q.page,actualRatings:false,notice:"Isolated provisional observations only. No player ratings, rewards, penalties or public ranking."};
  });
  app.post("/api/admin/fixture-ratings",async req=>{
    const a=await actor(req,true),b=operation.extend({definition:fixtureRatingPolicySchema}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"fixture-rating-policy",b,async()=>{
      const content=(await c.query("SELECT pack FROM kd.content_version WHERE id=$1 AND channel='official'",[b.definition.ruleset.contentVersion])).rows[0];
      if(!content?.pack.rulesets.some((r:any)=>r.id===b.definition.ruleset.id&&(r.revision??1)===b.definition.ruleset.revision))reject(400,"fixture_ruleset","Select an existing immutable published ruleset revision.");
      const id=crypto.randomUUID();await c.query("INSERT INTO kd.fixture_rating_policy(id,definition,checksum,actor_id,reason) VALUES($1,$2,$3,$4,$5)",[id,b.definition,digest(b.definition),a.id,b.reason]);return {id,actualRatings:false};
    }));
  });
  app.get<{Params:{id:string}}>("/api/admin/fixture-ratings/:id",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id);return transaction(pool,async c=>{
      await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");const reconciliation=await reconcileFixtureRatings(c,id),policy=(await c.query("SELECT * FROM kd.fixture_rating_policy WHERE id=$1",[id])).rows[0];
      await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'fixture-rating-read',$2,'{}')",[a.id,id]);
      return {policy,reconciliation,heads:(await c.query("SELECT subject,rating,revision FROM kd.fixture_rating_head WHERE policy_id=$1 ORDER BY subject LIMIT 1000",[id])).rows,
        history:(await c.query("SELECT id,match_id,kind,corrects_id,reason,created_at FROM kd.fixture_rating_settlement WHERE policy_id=$1 ORDER BY created_at DESC,id LIMIT 100",[id])).rows,actualRatings:false};
    });
  });
  app.post<{Params:{id:string}}>("/api/admin/fixture-ratings/:id/observe",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.extend({matchId:uuid}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"fixture-rating-observe",{id,...b},()=>observeFixtureResult(c,id,b.matchId,a.id,b.reason,config.privateModelLimits.maxParticipants)));
  });
  app.post<{Params:{id:string}}>("/api/admin/fixture-ratings/:id/corrections",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.extend({correctsId:uuid,entries:z.array(z.object({subject:z.string().min(1).max(220),delta:z.number().finite()}).strict()).min(1).max(1000)}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"fixture-rating-correction",{id,...b},()=>correctFixtureResult(c,id,b.correctsId,a.id,b.reason,b.entries,config.privateModelLimits.maxParticipants)));
  });
}
