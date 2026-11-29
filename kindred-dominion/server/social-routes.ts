import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance,FastifyRequest} from "fastify";
import type {PoolClient} from "pg";
import type {DB} from "./db";
import {transaction} from "./db";
import type {BackendConfig} from "./config";
import type {Authentication} from "./auth";
import {uuid,operationKey} from "./auth";
import {reject} from "./errors";
import {keyed,rateLimit} from "./security";
import {networkOperation} from "./multiplayer-service";
import {blockedPlayers,friends,socialPreference,lockSocialAccounts,networkNotice} from "./player-relationships";

const username=z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_-]+$/).transform(v=>v.toLowerCase());
const pageInput=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict();
const operation=z.object({requestId:operationKey}).strict();
export function socialRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  async function actor(req:FastifyRequest,write=false){
    if(!config.privateMultiplayer)reject(404,"private_multiplayer_disabled","Private social play is disabled pending owner acceptance.");
    if(req.headers.origin&&req.headers.origin!==config.origin||req.headers["sec-fetch-site"]==="cross-site")reject(403,"origin_rejected","Request origin is not permitted.");
    const a=await auth.actor(req);if(write)await rateLimit(pool,"social-write:"+keyed(a.id,config),60,60);return a;
  }
  async function read<T>(run:(c:PoolClient)=>Promise<T>){return transaction(pool,async c=>{await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");return run(c);});}

  app.get("/api/social",async req=>{
    const a=await actor(req),q=pageInput.parse(req.query);return read(async c=>{
      const relationships=(await c.query(`SELECT p.id,p.username,p.display_name AS "displayName",f.created_at AS "since"
        FROM kd.friendship f JOIN kd.player p ON p.id=CASE WHEN f.player_low=$1 THEN f.player_high ELSE f.player_low END
        WHERE (f.player_low=$1 OR f.player_high=$1) AND p.status='active'
        AND NOT EXISTS(SELECT 1 FROM kd.trading_block b WHERE (b.blocker_id=$1 AND b.blocked_id=p.id) OR (b.blocker_id=p.id AND b.blocked_id=$1))
        ORDER BY f.created_at DESC,p.id LIMIT 31 OFFSET $2`,[a.id,q.page*30])).rows;
      const requests=(await c.query(`SELECT r.id,r.status,r.created_at AS "createdAt",r.responded_at AS "respondedAt",
        r.recipient_id=$1 AS incoming,p.id AS "playerId",p.username,p.display_name AS "displayName"
        FROM kd.friend_request r JOIN kd.player p ON p.id=CASE WHEN r.sender_id=$1 THEN r.recipient_id ELSE r.sender_id END
        WHERE r.sender_id=$1 OR r.recipient_id=$1 ORDER BY r.created_at DESC,r.id LIMIT 31 OFFSET $2`,[a.id,q.page*30])).rows;
      return {preferences:await socialPreference(c,a.id),friends:relationships.slice(0,30),requests:requests.slice(0,30),page:q.page,
        moreFriends:relationships.length>30,moreRequests:requests.length>30,public:false,
        privacy:"Only exact shared usernames and explicit relationships are discoverable. Email, accounts, inventories, decks and private activity are never public profile fields."};
    });
  });
  app.get<{Params:{username:string}}>("/api/social/profiles/:username",async req=>{
    const a=await actor(req),name=username.parse(req.params.username);return read(async c=>{
      const p=(await c.query("SELECT id,username,display_name FROM kd.player WHERE username=$1 AND status='active'",[name])).rows[0];
      if(!p||await blockedPlayers(c,a.id,p.id))reject(404,"profile_missing","This private player profile is unavailable.");
      const pref=await socialPreference(c,p.id),friend=await friends(c,a.id,p.id);
      if(p.id!==a.id&&(pref.visibility==="private"||pref.visibility==="friends"&&!friend))reject(404,"profile_missing","This private player profile is unavailable.");
      return {id:p.id,username:p.username,displayName:p.display_name,self:p.id===a.id,friend,
        friendRequestAllowed:p.id!==a.id&&pref.friendRequests&&!friend,
        directInvitationAllowed:p.id!==a.id&&(pref.directInvites==="everyone"||pref.directInvites==="friends"&&friend)};
    });
  });
  app.post("/api/social/preferences",async req=>{
    const a=await actor(req,true),b=operation.extend({revision:z.number().int().nonnegative(),visibility:z.enum(["known-username","friends","private"]),friendRequests:z.boolean(),directInvites:z.enum(["everyone","friends","none"])}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"social-preferences",b,async()=>{
      await lockSocialAccounts(c,[a.id]);const current=await socialPreference(c,a.id);
      if(current.revision!==b.revision)reject(409,"stale_preferences","Your privacy preferences changed. Review them before saving.");
      await c.query(`INSERT INTO kd.social_preference(player_id,visibility,friend_requests,direct_invites,revision) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(player_id) DO UPDATE SET visibility=excluded.visibility,friend_requests=excluded.friend_requests,direct_invites=excluded.direct_invites,revision=excluded.revision,updated_at=clock_timestamp()`,
        [a.id,b.visibility,b.friendRequests,b.directInvites,b.revision+1]);
      return {saved:true,preferences:await socialPreference(c,a.id)};
    }));
  });
  app.post("/api/social/requests",async req=>{
    const a=await actor(req,true),b=operation.extend({username}).parse(req.body);
    await rateLimit(pool,"friend-request:"+keyed(a.id,config),10,600);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"friend-request",b,async()=>{
      const p=(await c.query("SELECT id FROM kd.player WHERE username=$1 AND status='active'",[b.username])).rows[0];
      if(!p||p.id===a.id)reject(400,"friend_request_unavailable","This private friend request is unavailable.");
      await lockSocialAccounts(c,[a.id,p.id]);
      if(await blockedPlayers(c,a.id,p.id)||!(await socialPreference(c,p.id)).friendRequests)reject(400,"friend_request_unavailable","This private friend request is unavailable.");
      if(await friends(c,a.id,p.id))reject(409,"already_friends","This friendship is already accepted.");
      if((await c.query("SELECT 1 FROM kd.friend_request WHERE status='pending' AND least(sender_id,recipient_id)=least($1::uuid,$2::uuid) AND greatest(sender_id,recipient_id)=greatest($1::uuid,$2::uuid)",[a.id,p.id])).rowCount)
        reject(409,"friend_request_pending","A friend request is already pending. Review your received requests.");
      const id=crypto.randomUUID();await c.query("INSERT INTO kd.friend_request(id,sender_id,recipient_id,status) VALUES($1,$2,$3,'pending')",[id,a.id,p.id]);
      await networkNotice(c,p.id,"friend-request:"+id,"friend-request","Private friend request","Review the player and choose whether to accept or decline. No message was sent.",{requestId:id});
      return {id,status:"pending"};
    }));
  });
  app.post<{Params:{id:string}}>("/api/social/requests/:id/respond",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.extend({accept:z.boolean()}).parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"friend-response",{id,...b},async()=>{
      const prior=(await c.query("SELECT sender_id FROM kd.friend_request WHERE id=$1 AND recipient_id=$2",[id,a.id])).rows[0];
      if(!prior)reject(404,"friend_request_missing","This private friend request was not found.");
      await lockSocialAccounts(c,[a.id,prior.sender_id]);
      const request=(await c.query("SELECT * FROM kd.friend_request WHERE id=$1 AND recipient_id=$2 FOR UPDATE",[id,a.id])).rows[0];
      if(request.status!=="pending")reject(409,"friend_request_closed","This friend request has already been resolved.");
      if(await blockedPlayers(c,a.id,request.sender_id))reject(400,"friend_request_unavailable","This private friend request is unavailable.");
      const status=b.accept?"accepted":"declined";
      await c.query("UPDATE kd.friend_request SET status=$2,responded_at=clock_timestamp() WHERE id=$1",[id,status]);
      if(b.accept)await c.query("INSERT INTO kd.friendship(player_low,player_high,request_id) VALUES(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$3)",[a.id,request.sender_id,id]);
      await networkNotice(c,request.sender_id,"friend-response:"+id,"friend-response",b.accept?"Friend request accepted":"Friend request declined","Your private request has been reviewed. Open social play to inspect its status.",{requestId:id});
      return {id,status};
    }));
  });
  app.post<{Params:{id:string}}>("/api/social/requests/:id/cancel",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.parse(req.body);
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"friend-cancel",{id,...b},async()=>{
      const prior=(await c.query("SELECT recipient_id FROM kd.friend_request WHERE id=$1 AND sender_id=$2",[id,a.id])).rows[0];
      if(!prior)reject(404,"friend_request_missing","This private friend request was not found.");await lockSocialAccounts(c,[a.id,prior.recipient_id]);
      const changed=await c.query("UPDATE kd.friend_request SET status='cancelled',responded_at=clock_timestamp() WHERE id=$1 AND sender_id=$2 AND status='pending' RETURNING id",[id,a.id]);
      if(!changed.rowCount)reject(409,"friend_request_closed","This friend request has already been resolved.");return {id,status:"cancelled"};
    }));
  });
  app.post<{Params:{id:string}}>("/api/social/friends/:id/remove",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=operation.parse(req.body);if(id===a.id)reject(400,"invalid_friend","Choose another player.");
    return transaction(pool,async c=>networkOperation(c,a.id,b.requestId,"friend-remove",{id,...b},async()=>{
      await lockSocialAccounts(c,[a.id,id]);await c.query("DELETE FROM kd.friendship WHERE player_low=least($1::uuid,$2::uuid) AND player_high=greatest($1::uuid,$2::uuid)",[a.id,id]);return {id,removed:true};
    }));
  });
}
