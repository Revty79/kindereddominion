import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance} from "fastify";
import type {DB} from "./db";
import {transaction} from "./db";
import type {BackendConfig} from "./config";
import type {Authentication} from "./auth";
import {uuid,operationKey} from "./auth";
import {reject} from "./errors";
import {digest,rateLimit,keyed} from "./security";
import {privateSafetyAccess} from "./competitive-access";
import {networkMember,networkOperation} from "./multiplayer-service";
import {observationFrame} from "./network-observation";
import {socialPreference,friends,blockedPlayers,lockSocialAccounts} from "./player-relationships";

const reason=z.string().trim().min(5).max(1000),operation=z.object({requestId:operationKey}).strict(),page=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict();
export function playerSafetyRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  const actor=privateSafetyAccess(pool,config,auth);
  app.get("/api/social/notification-preferences",async req=>{
    const a=await actor(req),row=(await pool.query("SELECT mute_friend_notices,mute_match_notices,revision FROM kd.social_preference WHERE player_id=$1",[a.id])).rows[0];
    return {muteFriendNotices:row?.mute_friend_notices??false,muteMatchNotices:row?.mute_match_notices??false,revision:row?.revision??0};
  });
  app.post("/api/social/notification-preferences",async req=>{
    const a=await actor(req,true),b=operation.extend({revision:z.number().int().nonnegative(),muteFriendNotices:z.boolean(),muteMatchNotices:z.boolean()}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"notification-preferences",b,async()=>{
      await lockSocialAccounts(c,[a.id]);const pref=await socialPreference(c,a.id);if(pref.revision!==b.revision)reject(409,"stale_preferences","Your preferences changed. Review them before saving.");
      await c.query("INSERT INTO kd.social_preference(player_id,visibility,friend_requests,direct_invites,mute_friend_notices,mute_match_notices,revision) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(player_id) DO UPDATE SET mute_friend_notices=excluded.mute_friend_notices,mute_match_notices=excluded.mute_match_notices,revision=excluded.revision,updated_at=clock_timestamp()",[a.id,pref.visibility,pref.friendRequests,pref.directInvites,b.muteFriendNotices,b.muteMatchNotices,b.revision+1]);
      return {id:a.id,muteFriendNotices:b.muteFriendNotices,muteMatchNotices:b.muteMatchNotices,revision:b.revision+1};
    }));
  });
  app.post("/api/safety/reports",async req=>{
    const a=await actor(req,true),b=operation.extend({context:z.enum(["profile","match"]),reportedId:uuid.optional(),reportedParticipantId:uuid.optional(),matchId:uuid.optional(),category:z.enum(["harassment","cheating","privacy","inappropriate-profile","other"]),explanation:reason}).parse(req.body);
    if((b.context==="match")!==(b.matchId!==undefined)||(b.reportedId===undefined)===(b.reportedParticipantId===undefined)||b.context==="profile"&&!b.reportedId)reject(400,"report_context","Choose another player and the correct report context.");
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"safety-report",b,async()=>{
      await rateLimit(c,"player-report:"+keyed(a.id,config),10,3600);
      const targetId=b.reportedId??(await c.query("SELECT player_id FROM kd.match_participant WHERE match_id=$1 AND id=$2 AND controller='human'",[b.matchId,b.reportedParticipantId])).rows[0]?.player_id;
      const target=(await c.query("SELECT id,username,display_name FROM kd.player WHERE id=$1 AND status='active'",[targetId??null])).rows[0];if(!target||target.id===a.id)reject(404,"report_context","This report context is unavailable.");
      let evidence:unknown;
      if(b.context==="profile"){
        const pref=await socialPreference(c,target.id);
        if(await blockedPlayers(c,a.id,target.id)||pref.visibility==="private"||pref.visibility==="friends"&&!await friends(c,a.id,target.id))reject(404,"report_context","This report context is unavailable.");
        evidence={schema:1,context:"profile",profile:{id:target.id,username:target.username,displayName:target.display_name}};
      }else{
        const row=await networkMember(c,b.matchId!,a.id);
        if(!(await c.query("SELECT 1 FROM kd.match_participant WHERE match_id=$1 AND player_id=$2 AND controller='human'",[row.id,target.id])).rowCount)reject(404,"report_context","This player is outside the accepted match roster.");
        const view=await observationFrame(c,{...row,participant_id:null,seat:null,observationRole:"spectator"},row.state,row.revision,false,true);
        evidence={schema:1,context:"match",matchId:row.id,engine:{family:row.engine_family,version:row.engine_version},ruleset:row.ruleset_ref,recordChecksum:digest(row.record),revision:row.revision,
          publicSnapshot:{status:view.status,participants:view.participants,board:view.board,score:view.score??view.scores,result:view.result,events:view.events??view.log}};
      }
      if(Buffer.byteLength(JSON.stringify(evidence))>1_000_000)reject(413,"report_evidence_budget","This snapshot exceeds the current report evidence budget. Preserve the match identifier for an administrator.");
      const id=crypto.randomUUID();await c.query("INSERT INTO kd.player_safety_report(id,reporter_id,reported_id,context,match_id,category,explanation,evidence) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id,a.id,target.id,b.context,b.matchId??null,b.category,b.explanation,evidence]);
      return {id,recorded:true,notice:"A report is an allegation, not a finding. Evidence and reviews remain restricted."};
    }));
  });
  app.get("/api/safety/reports",async req=>{
    const a=await actor(req),q=page.parse(req.query),rows=(await pool.query("SELECT id,context,category,created_at FROM kd.player_safety_report WHERE reporter_id=$1 ORDER BY created_at DESC,id LIMIT 31 OFFSET $2",[a.id,q.page*30])).rows;
    return {reports:rows.slice(0,30),hasMore:rows.length>30,page:q.page};
  });
  app.get("/api/admin/safety/reports",async req=>{
    const a=await actor(req,false,true),q=page.parse(req.query);return transaction(pool,async c=>{
      const rows=(await c.query("SELECT r.id,r.context,r.category,r.created_at,coalesce(v.state,'pending') AS state FROM kd.player_safety_report r LEFT JOIN LATERAL(SELECT state FROM kd.player_safety_review WHERE report_id=r.id ORDER BY created_at DESC,id DESC LIMIT 1)v ON true ORDER BY r.created_at DESC,r.id LIMIT 31 OFFSET $1",[q.page*30])).rows;
      await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'safety-report-queue-read','safety',$2)",[a.id,{page:q.page,reportIds:rows.slice(0,30).map(r=>r.id)}]);
      return {reports:rows.slice(0,30),hasMore:rows.length>30,page:q.page};
    });
  });
  app.get<{Params:{id:string}}>("/api/admin/safety/reports/:id",async req=>{
    const a=await actor(req,false,true),id=uuid.parse(req.params.id);return transaction(pool,async c=>{
      const report=(await c.query("SELECT * FROM kd.player_safety_report WHERE id=$1",[id])).rows[0];if(!report)reject(404,"report_missing","This restricted report was not found.");
      await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'safety-report-evidence-read',$2,'{}')",[a.id,id]);
      return {report,reviews:(await c.query("SELECT * FROM kd.player_safety_review WHERE report_id=$1 ORDER BY created_at,id",[id])).rows,
        retention:(await c.query("SELECT * FROM kd.player_safety_retention WHERE report_id=$1 ORDER BY created_at,id",[id])).rows,retentionPolicy:{automaticDeletion:false,hook:"append-only-policy-and-hold-v1"},
        audit:(await c.query("SELECT actor_id,operation,created_at FROM kd.audit_event WHERE target_id=$1 ORDER BY created_at DESC,id LIMIT 100",[id])).rows};
    });
  });
  for(const kind of ["reviews","retention"] as const)app.post<{Params:{id:string}}>(`/api/admin/safety/reports/:id/${kind}`,async req=>{
    const a=await actor(req,true,true),id=uuid.parse(req.params.id),b=(kind==="reviews"?operation.extend({state:z.enum(["investigating","resolved","dismissed"]),note:reason}):operation.extend({hold:z.boolean(),policyKey:z.string().trim().min(1).max(80),reason})).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"safety-"+kind,{id,...b},async()=>{
      if(!(await c.query("SELECT id FROM kd.player_safety_report WHERE id=$1 FOR SHARE",[id])).rowCount)reject(404,"report_missing","This restricted report was not found.");
      const entry=crypto.randomUUID();if("state" in b)await c.query("INSERT INTO kd.player_safety_review(id,report_id,actor_id,state,note) VALUES($1,$2,$3,$4,$5)",[entry,id,a.id,b.state,b.note]);
      else await c.query("INSERT INTO kd.player_safety_retention(id,report_id,actor_id,hold,policy_key,reason) VALUES($1,$2,$3,$4,$5,$6)",[entry,id,a.id,b.hold,b.policyKey,b.reason]);
      return {id,entryId:entry,deleted:false};
    }));
  });
}
