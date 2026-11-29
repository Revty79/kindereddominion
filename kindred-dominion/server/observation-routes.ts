import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance} from "fastify";
import type {DB} from "./db";
import {transaction} from "./db";
import type {BackendConfig} from "./config";
import type {Authentication} from "./auth";
import {uuid,operationKey} from "./auth";
import {reject} from "./errors";
import {privateSafetyAccess} from "./competitive-access";
import {networkMember,networkOperation} from "./multiplayer-service";
import {observerConsent,observationAccess,observationFrame,observedReplay} from "./network-observation";
import {allowedDirectInvitation,blockedPlayers,lockSocialAccounts,networkNotice} from "./player-relationships";
import {verifiedPrivateResult} from "./competitive-results";

const operation=z.object({requestId:operationKey}).strict(),page=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict();
export function observationRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  const actor=privateSafetyAccess(pool,config,auth);
  app.get<{Params:{id:string}}>("/api/multiplayer/matches/:id/observers",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id);return transaction(pool,async c=>{
      await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");const row=await networkMember(c,id,a.id),members=await observerConsent(c,id),self=members.find(p=>p.id===row.participant_id)!;
      const grants=row.player_id===a.id?(await c.query("SELECT g.id,g.status,g.expires_at,p.display_name FROM kd.network_observer_grant g JOIN kd.player p ON p.id=g.player_id WHERE g.match_id=$1 ORDER BY g.created_at DESC,g.id LIMIT 100",[id])).rows:[];
      return {schema:1,id,host:row.player_id===a.id,ownParticipantId:self.id,ownConsent:{allowed:self.allowed,revision:self.revision},enabled:members.every(p=>p.controller!=="human"||p.allowed),
        consent:members.map(p=>({id:p.id,controller:p.controller,displayName:p.display_name??"Computer",allowed:p.controller!=="human"||p.allowed})),grants,
        policy:{projection:"public-only-v1",unanimousHumanConsent:true,public:false,delay:{supported:false,reason:"Delayed observation needs a separately verified delivery policy."},actions:false}};
    });
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/matches/:id/observer-consent",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.extend({revision:z.number().int().nonnegative(),allowed:z.boolean()}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"observer-consent",{id,...b},async()=>{
      const row=await networkMember(c,id,a.id,true),self=(await observerConsent(c,id)).find(p=>p.id===row.participant_id)!;
      if(self.revision!==b.revision)reject(409,"stale_consent","Your spectator permission changed. Review it before saving.");
      await c.query("INSERT INTO kd.network_observer_consent(match_id,participant_id,allowed,revision) VALUES($1,$2,$3,$4) ON CONFLICT(match_id,participant_id) DO UPDATE SET allowed=excluded.allowed,revision=excluded.revision,updated_at=clock_timestamp()",[id,row.participant_id,b.allowed,b.revision+1]);
      return {id,allowed:b.allowed,revision:b.revision+1};
    }));
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/matches/:id/observers",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.extend({username:z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_-]+$/).transform(v=>v.toLowerCase()),minutes:z.number().int().min(1).max(1440)}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"observer-invite",{id,...b},async()=>{
      const row=await networkMember(c,id,a.id,true);if(row.player_id!==a.id)reject(403,"host_required","Only the match host may invite spectators after every human participant consents.");
      const members=await observerConsent(c,id),target=(await c.query("SELECT id FROM kd.player WHERE username=$1 AND status='active'",[b.username])).rows[0];
      if(!target||members.some(p=>p.player_id===target.id)||members.some(p=>p.controller==="human"&&!p.allowed))reject(400,"spectator_unavailable","Review all participant permissions and an eligible spectator username.");
      await lockSocialAccounts(c,[...members.flatMap(p=>p.player_id?[p.player_id]:[]),target.id]);
      if(!await allowedDirectInvitation(c,a.id,target.id))reject(400,"spectator_unavailable","This private invitation is unavailable.");
      for(const p of members)if(p.player_id&&await blockedPlayers(c,p.player_id,target.id))reject(400,"spectator_unavailable","This private invitation is unavailable.");
      await c.query("UPDATE kd.network_observer_grant SET status='revoked',revoked_at=clock_timestamp() WHERE match_id=$1 AND player_id=$2 AND status='active' AND expires_at<=clock_timestamp()",[id,target.id]);
      const grant=crypto.randomUUID();await c.query("INSERT INTO kd.network_observer_grant(id,match_id,player_id,actor_id,status,expires_at) VALUES($1,$2,$3,$4,'active',clock_timestamp()+make_interval(mins=>$5))",[grant,id,target.id,a.id,b.minutes]);
      await networkNotice(c,target.id,"spectator-invitation:"+grant,"spectator-invitation","Private spectator invitation","Watch public information only while every human participant permits it. This invitation grants no gameplay actions.",{matchId:id});
      return {id,grantId:grant};
    }));
  });
  app.post<{Params:{id:string;grant:string}}>("/api/multiplayer/matches/:id/observers/:grant/revoke",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),grant=uuid.parse(req.params.grant),b=operation.parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"observer-revoke",{id,grant},async()=>{
      const row=await networkMember(c,id,a.id,true);if(row.player_id!==a.id)reject(403,"host_required","Only the host may revoke this invitation. Every participant can withdraw their own consent.");
      const r=await c.query("UPDATE kd.network_observer_grant SET status='revoked',revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE match_id=$1 AND id=$2 RETURNING id",[id,grant]);
      if(!r.rowCount)reject(404,"observation_missing","The spectator invitation was not found.");return {id,revoked:true};
    }));
  });
  app.get("/api/multiplayer/observations",async req=>{
    const a=await actor(req),q=page.parse(req.query),rows=(await pool.query("SELECT g.id,g.match_id,g.status,g.expires_at,g.created_at,p.display_name AS host_name,(SELECT rule->>'name' FROM jsonb_array_elements(v.pack->'rulesets') rule WHERE rule->>'id'=n.ruleset_ref->>'id' LIMIT 1) AS ruleset_name FROM kd.network_observer_grant g JOIN kd.match m ON m.id=g.match_id JOIN kd.network_match n ON n.match_id=m.id JOIN kd.content_version v ON v.id=m.version_id JOIN kd.player p ON p.id=m.player_id WHERE g.player_id=$1 ORDER BY g.created_at DESC,g.id LIMIT 31 OFFSET $2",[a.id,q.page*30])).rows;
    return {page:q.page,hasMore:rows.length>30,observations:rows.slice(0,30)};
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/matches/:id/observe",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id),q=z.object({content:z.enum(["true","false"]).default("true")}).strict().parse(req.query);
    return transaction(pool,async c=>{await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");const row=await observationAccess(c,id,a.id);return observationFrame(c,row,row.state,row.revision,q.content==="true",true);});
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/matches/:id/replay",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id),q=z.object({index:z.coerce.number().int().min(0).default(0),content:z.enum(["true","false"]).default("true")}).strict().parse(req.query);
    return transaction(pool,async c=>{await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");return observedReplay(c,await observationAccess(c,id,a.id),q.index,q.content==="true");});
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/matches/:id/verified-result",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id);return transaction(pool,async c=>{await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");await networkMember(c,id,a.id);const result=await verifiedPrivateResult(c,id);return {contract:result.contract,eligibility:result.eligibility};});
  });
}
