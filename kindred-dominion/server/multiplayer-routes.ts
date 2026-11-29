import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance,FastifyRequest} from "fastify";
import type {PoolClient} from "pg";
import type {DB} from "./db";
import {transaction} from "./db";
import type {BackendConfig} from "./config";
import type {Authentication} from "./auth";
import {uuid,operationKey} from "./auth";
import {activeContent} from "./catalog";
import {ApiError,reject} from "./errors";
import {rateLimit,keyed,digest} from "./security";
import {privateRuleset,privateRulesetChoices,checkedPrivateDeck,privateDeckChoices} from "./multiplayer-rules";
import {rulesetRefSchema} from "../src/content/deck-construction";
import {blockedPlayers,networkOperation,lobbyMember,openLobby,lobbyView,networkMember,networkView,startPrivateMatch,acceptNetworkCommand} from "./multiplayer-service";
import {classicCommandInput,classicActionInputFor} from "../src/multiplayer/classic-protocol";
import {placementIssue} from "../src/engine/game";
import {libraryOf} from "../src/content/validation";
import {contentVersion} from "./catalog";
import {placementDestinations,tacticalPreview} from "../src/ui/tactical-preview";
import {PreviewCache} from "./preview-cache";
import {allowedDirectInvitation,lockSocialAccounts,networkNotice} from "./player-relationships";
import {lifecycleView,processLockedDeadline,touchPrivatePresence} from "./network-lifecycle";
import {executeSystemPass} from "./multiplayer-service";
import {untimedPrivateLifecyclePolicy} from "../src/multiplayer/lifecycle-policy";
import {GENERALIZED_FAMILY} from "../src/multiplayer/execution-policy";
import {generalizedLobby,checkedPrivateTemplate,createGeneralizedLobby,startGeneralizedPrivateMatch,configurePrivateComputer,teamForSlot,checkGeneralizedDeck} from "./generalized-service";
import {executionCanonical} from "../src/multiplayer/replay-v1";
import {executionLegalPlays} from "../src/multiplayer/engine-v1";

const revision=z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const request=z.object({requestId:operationKey,revision}).strict();
const createInput=z.object({requestId:operationKey,rulesetRef:rulesetRefSchema,
  timing:z.enum(["casual","timed"]).optional(),
  privateExecution:z.unknown().optional(),
  participantCount:z.number().int().min(2).max(1000000).default(2),
  teams:z.enum(["independent","shared"]).default("independent"),
  assignment:z.enum(["registration-order","deterministic-random","competitive-seeding","administrator","player-selected"]).default("registration-order")}).strict();

export function multiplayerRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  const previews=new PreviewCache();
  function enabled(){if(!config.privateMultiplayer)reject(404,"private_multiplayer_disabled","Private multiplayer is disabled on this server pending owner acceptance.");}
  function origin(req:FastifyRequest){if(req.headers.origin&&req.headers.origin!==config.origin||req.headers["sec-fetch-site"]==="cross-site")reject(403,"origin_rejected","Request origin is not permitted.");}
  async function actor(req:FastifyRequest,write=false){enabled();origin(req);const a=await auth.actor(req);if(write)await rateLimit(pool,"network-write:"+keyed(a.id,config),60,60);return a;}
  async function read<T>(run:(c:PoolClient)=>Promise<T>){return transaction(pool,async c=>{await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");return run(c);});}

  app.get("/api/multiplayer/capabilities",async req=>{
    await auth.actor(req);origin(req);
    return {schema:1,enabled:config.privateMultiplayer,fixtureRatings:config.privateMultiplayer&&["dev","integration"].includes(config.environment),public:false,classification:"private-development",transport:"authenticated-revision-polling",pollMilliseconds:2000,
      privateLifecycle:config.privateLifecycle,lifecyclePolicyChecksum:digest(config.privateLifecycle),matchmaking:{id:"private-classic-unrated-v1",public:false,ranked:false,regions:["local-dev","any"],queueSeconds:300},
      defaultTiming:"casual",timingChoices:[
        {value:"casual",label:"Casual — no time limits or timeouts",policy:untimedPrivateLifecyclePolicy(),checksum:digest(untimedPrivateLifecyclePolicy())},
        {value:"timed",label:"Timed private test",policy:config.privateLifecycle,checksum:digest(config.privateLifecycle)},
      ],
      execution:[{family:"classic-v1",participantCounts:[2],controllers:["human"],teams:"independent",battlefield:{rows:3,cols:5},assignment:["registration-order"]},
        {family:GENERALIZED_FAMILY,classification:"private-provisional",limits:config.privateModelLimits,controllers:["human","computer"],territory:["individual-v1","shared-team-v1"],
          targeting:"basic-influence-only-v1",timing:"untimed-v1",assignment:["registration-order","deterministic-random","competitive-seeding","administrator"],capacityEvidence:"See the accepted execution evidence; admission limits are not capacity guarantees."}],
      observation:{projection:"public-only-v1",unanimousHumanConsent:true,public:false,delayed:false,replays:"own-perspective-or-public-only-v1"},
      unsupported:{advancedAbilities:"Generalized cards with unimplemented ability semantics are rejected. Original Classic retains its complete card mechanics.",rewards:"Private matches grant no progression, currency, ownership, rating or achievements."}};
  });
  app.get("/api/multiplayer/rulesets",async req=>{
    const a=await actor(req);return read(async c=>{
      const current=await activeContent(c),older=(await c.query("SELECT v.id,v.pack FROM kd.content_version v WHERE v.channel='official' AND v.id<>$2 AND EXISTS(SELECT 1 FROM kd.deck d WHERE d.player_id=$1 AND d.version_id=v.id AND d.deleted_at IS NULL AND d.ruleset_id IS NOT NULL) LIMIT 100",[a.id,current.id])).rows;
      return {rulesets:[...privateRulesetChoices(current,current,config.privateModelLimits),...older.flatMap(r=>privateRulesetChoices(r.pack,current,config.privateModelLimits))]};
    });
  });
  app.get("/api/multiplayer/lobbies",async req=>{
    const a=await actor(req),q=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict().parse(req.query);
    const rows=(await pool.query("SELECT l.*,p.id AS participant_id,h.display_name FROM kd.match_lobby l JOIN kd.match_participant p ON p.lobby_id=l.id JOIN kd.player h ON h.id=l.host_id WHERE p.player_id=$1 ORDER BY l.updated_at DESC,l.id LIMIT 51 OFFSET $2",[a.id,q.page*50])).rows;
    return {page:q.page,hasMore:rows.length>50,lobbies:rows.slice(0,50).map(r=>({id:r.id,status:r.status,revision:r.revision,matchId:r.match_id,participantId:r.participant_id,hostName:r.display_name,rulesetRef:{contentVersion:r.version_id,id:r.ruleset_id,revision:r.ruleset_revision},createdAt:r.created_at}))};
  });
  app.post("/api/multiplayer/lobbies",async req=>{
    const a=await actor(req,true),b=createInput.parse(req.body);
    return transaction(pool,async c=>{
      const result=await networkOperation(c,a.id,b.requestId,"create-lobby",b,async()=>{
        const rules=await privateRuleset(c,b.rulesetRef,{generalized:true,limits:config.privateModelLimits}),id=crypto.randomUUID(),published=rules.rule.multiplayer;
        const supplied=b.privateExecution===undefined?null:checkedPrivateTemplate(b.privateExecution,config.privateModelLimits);
        if(published&&supplied&&executionCanonical(published)!==executionCanonical(supplied))reject(400,"published_ruleset_override","Published multiplayer declarations are immutable. Create a separate reviewed ruleset revision to change this format.");
        const template=published?checkedPrivateTemplate(published,config.privateModelLimits):supplied;
        if(template){
          if(b.timing==="timed")reject(400,"unsupported_private_timing","This generalized policy is casual with no time limits or timeouts.");
          const has=(key:string)=>Object.hasOwn(req.body as object,key);
          if((!published||has("participantCount"))&&b.participantCount!==template.participantCount||(!published||has("assignment"))&&b.assignment!==template.assignment.kind||(!published||has("teams"))&&b.teams!==(template.policy.territory==="shared-team-v1"?"shared":"independent"))reject(400,"private_configuration_mismatch","The roster, territory and assignment must match the captured declaration.");
        }else{
          if(b.participantCount!==2)reject(400,"unsupported_participant_count","Select a complete reviewed private template for larger rosters.");
          if(b.teams!=="independent")reject(400,"unsupported_teams","Shared territory requires a complete reviewed private template.");
          if(b.assignment!=="registration-order")reject(400,"unsupported_assignment","This Classic adapter supports registration-order seating.");
        }
        if(template)return createGeneralizedLobby(c,a,rules,template,config.privateModelLimits);
        await c.query("INSERT INTO kd.match_lobby(id,host_id,schema_version,version_id,ruleset_id,ruleset_revision,capacity,configuration,status) VALUES($1,$2,1,$3,$4,$5,$6,$7,'open')",[id,a.id,rules.pack.id,rules.ref.id,rules.ref.revision,b.participantCount,
          {schema:1,classification:"private-development",teams:b.teams,assignment:{kind:b.assignment,version:1},policyVersion:"classic-private-transport-v1",lifecyclePolicy:b.timing==="timed"?config.privateLifecycle:untimedPrivateLifecyclePolicy(),public:false}]);
        await c.query("INSERT INTO kd.match_participant(id,lobby_id,seat,registration_order,controller,player_id) VALUES($1,$2,0,0,'human',$3)",[crypto.randomUUID(),id,a.id]);return {id};
      });
      return {...await lobbyView(c,await lobbyMember(c,String(result.id),a.id),a.id),replayed:result.replayed};
    });
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/lobbies/:id",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id);return read(async c=>lobbyView(c,await lobbyMember(c,id,a.id),a.id));
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/lobbies/:id/decks",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id);return read(async c=>{
      const lobby=await lobbyMember(c,id,a.id),rules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:generalizedLobby(lobby),limits:config.privateModelLimits});
      const decks=await privateDeckChoices(c,a,rules);
      if(generalizedLobby(lobby))for(const deck of decks){if(!deck.compatible)continue;try{checkGeneralizedDeck(await checkedPrivateDeck(c,a,deck.id,deck.revision,rules),rules);}catch(e){if(!(e instanceof ApiError))throw e;deck.compatible=false;deck.reasons=[e.message];}}
      return {decks};
    });
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/lobbies/:id/invitations",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=request.extend({username:z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_-]+$/).transform(v=>v.toLowerCase())}).parse(req.body);
    await rateLimit(pool,"private-invite:"+keyed(a.id,config),10,600);
    return transaction(pool,async c=>{
      const result=await networkOperation(c,a.id,b.requestId,"invite",{id,...b},async()=>{
        const lobby=await lobbyMember(c,id,a.id,true);if(lobby.host_id!==a.id)reject(403,"host_required","Only the private lobby host may invite a participant.");openLobby(lobby,b.revision);
        await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:generalizedLobby(lobby),limits:config.privateModelLimits});
        if(generalizedLobby(lobby)){
          const template=checkedPrivateTemplate(lobby.configuration.privateExecution,config.privateModelLimits),seats=new Set((await c.query("SELECT seat FROM kd.match_participant WHERE lobby_id=$1",[id])).rows.map(p=>p.seat));
          if(!template.controllers.some((controller,seat)=>controller==="human"&&!seats.has(seat)))reject(409,"no_human_slot","Every reviewed human slot is already claimed. Reserved computer slots cannot accept an invitation.");
        }
        const recipient=(await c.query("SELECT id FROM kd.player WHERE username=$1 AND status='active'",[b.username])).rows[0];
        if(!recipient||recipient.id===a.id)reject(400,"invitation_unavailable","This private invitation is unavailable.");
        await lockSocialAccounts(c,[a.id,recipient.id]);
        if(!await allowedDirectInvitation(c,a.id,recipient.id))reject(400,"invitation_unavailable","This private invitation is unavailable.");
        if((await c.query("SELECT 1 FROM kd.match_participant WHERE lobby_id=$1 AND player_id=$2",[id,recipient.id])).rowCount)reject(409,"already_seated","This account already has a seat in the lobby.");
        await c.query("UPDATE kd.match_invitation SET status='expired',responded_at=clock_timestamp() WHERE lobby_id=$1 AND recipient_id=$2 AND status='pending' AND expires_at<=clock_timestamp()",[id,recipient.id]);
        if((await c.query("SELECT 1 FROM kd.match_invitation WHERE lobby_id=$1 AND recipient_id=$2 AND status='pending'",[id,recipient.id])).rowCount)reject(409,"invitation_pending","An invitation is already pending for this player.");
        const invitationId=crypto.randomUUID();
        await c.query("INSERT INTO kd.match_invitation(id,lobby_id,sender_id,recipient_id,status,expires_at) VALUES($1,$2,$3,$4,'pending',clock_timestamp()+interval '1 hour')",[invitationId,id,a.id,recipient.id]);
        await networkNotice(c,recipient.id,"match-invitation:"+invitationId,"match-invitation","Private match invitation","Review the immutable ruleset and roster before accepting a private challenge.",{lobbyId:id});
        await c.query("UPDATE kd.match_lobby SET revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[id]);return {id,invitationId};
      });
      return {...await lobbyView(c,await lobbyMember(c,id,a.id),a.id),invitationId:result.invitationId,replayed:result.replayed};
    });
  });
  app.get("/api/multiplayer/invitations",async req=>{
    const a=await actor(req),q=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict().parse(req.query);
    const rows=(await pool.query("SELECT i.id,i.lobby_id,i.status,i.expires_at,i.created_at,l.status AS lobby_status,l.version_id,l.ruleset_id,l.ruleset_revision,p.display_name,clock_timestamp()>=i.expires_at AS expired FROM kd.match_invitation i JOIN kd.match_lobby l ON l.id=i.lobby_id JOIN kd.player p ON p.id=i.sender_id WHERE i.recipient_id=$1 ORDER BY i.created_at DESC,i.id LIMIT 51 OFFSET $2",[a.id,q.page*50])).rows;
    return {page:q.page,hasMore:rows.length>50,invitations:rows.slice(0,50).map(r=>({id:r.id,lobbyId:r.lobby_id,status:r.status==="pending"&&r.expired?"expired":r.status,lobbyStatus:r.lobby_status,senderName:r.display_name,expiresAt:r.expires_at,createdAt:r.created_at,rulesetRef:{contentVersion:r.version_id,id:r.ruleset_id,revision:r.ruleset_revision}}))};
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/invitations/:id/respond",async(req,reply)=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=z.object({requestId:operationKey,accept:z.boolean()}).strict().parse(req.body);
    const result=await transaction(pool,async c=>{
      const receipt=await networkOperation(c,a.id,b.requestId,"respond-invitation",{id,...b},async()=>{
        const preview=(await c.query("SELECT lobby_id FROM kd.match_invitation WHERE id=$1 AND recipient_id=$2",[id,a.id])).rows[0];if(!preview)reject(404,"invitation_missing","Private invitation was not found.");
        const lobby=(await c.query("SELECT * FROM kd.match_lobby WHERE id=$1 FOR UPDATE",[preview.lobby_id])).rows[0];
        await lockSocialAccounts(c,[a.id,lobby.host_id]);
        const invitation=(await c.query("SELECT *,expires_at<=clock_timestamp() AS expired FROM kd.match_invitation WHERE id=$1 AND recipient_id=$2 FOR UPDATE",[id,a.id])).rows[0];
        if(invitation.status!=="pending")reject(409,"invitation_closed","This invitation is no longer pending.");
        if(invitation.expired){await c.query("UPDATE kd.match_invitation SET status='expired',responded_at=clock_timestamp() WHERE id=$1",[id]);return {id,lobbyId:lobby.id,status:"expired"};}
        if(lobby.status!=="open")reject(409,"lobby_locked","The lobby is closed or its accepted roster is locked.");
        if(!b.accept){await c.query("UPDATE kd.match_invitation SET status='declined',responded_at=clock_timestamp() WHERE id=$1",[id]);return {id,lobbyId:lobby.id,status:"declined"};}
        await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:generalizedLobby(lobby),limits:config.privateModelLimits});
        if(!await allowedDirectInvitation(c,lobby.host_id,a.id))reject(400,"invitation_unavailable","This private invitation is unavailable.");
        const members=(await c.query("SELECT * FROM kd.match_participant WHERE lobby_id=$1 ORDER BY seat",[lobby.id])).rows;
        if(members.some(p=>p.player_id===a.id))reject(409,"already_seated","This account already has a seat in the lobby.");
        if(members.length>=lobby.capacity)reject(409,"lobby_full","All supported seats are already claimed.");
        const occupied=new Set(members.map(p=>p.seat)),template=generalizedLobby(lobby)?checkedPrivateTemplate(lobby.configuration.privateExecution,config.privateModelLimits):null;
        let seat=0;while(occupied.has(seat)||template&&template.controllers[seat]!=="human"&&seat<lobby.capacity)seat++;
        if(seat>=lobby.capacity)reject(409,"lobby_full","All reviewed human slots have been claimed.");
        const teamId=template?teamForSlot(template,new Map(Object.entries(lobby.configuration.teamIds)),seat):null;
        await c.query("INSERT INTO kd.match_participant(id,lobby_id,seat,registration_order,controller,player_id,team_id) VALUES($1,$2,$3,$4,'human',$5,$6)",[crypto.randomUUID(),lobby.id,seat,Math.max(-1,...members.map(p=>p.registration_order))+1,a.id,teamId]);
        await c.query("UPDATE kd.match_participant SET ready=false,ready_snapshot=NULL WHERE lobby_id=$1 AND controller='human'",[lobby.id]);
        await c.query("UPDATE kd.match_invitation SET status='accepted',responded_at=clock_timestamp() WHERE id=$1",[id]);
        if(members.length+1===lobby.capacity||template&&members.filter(p=>p.controller==="human").length+1===template.controllers.filter(c=>c==="human").length)await c.query("UPDATE kd.match_invitation SET status='cancelled',responded_at=clock_timestamp() WHERE lobby_id=$1 AND status='pending'",[lobby.id]);
        await c.query("UPDATE kd.match_lobby SET revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[lobby.id]);return {id,lobbyId:lobby.id,status:"accepted"};
      });
      if(receipt.status!=="accepted")return receipt;
      return {...receipt,lobby:await lobbyView(c,await lobbyMember(c,String(receipt.lobbyId),a.id),a.id)};
    });
    if(result.status==="expired")return reply.code(410).send({error:{code:"invitation_expired",message:"This invitation expired before a seat was claimed."}});
    return result;
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/lobbies/:id/ready",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=request.extend({ready:z.boolean(),deckId:uuid.optional(),deckRevision:revision.optional()}).parse(req.body);
    if(b.ready&&(!b.deckId||!b.deckRevision))reject(400,"deck_required","Select a compatible saved deck and its reviewed revision.");
    return transaction(pool,async c=>{
      const receipt=await networkOperation(c,a.id,b.requestId,"ready",{id,...b},async()=>{
        const lobby=await lobbyMember(c,id,a.id,true);openLobby(lobby,b.revision);
        if(b.ready){const rules=await privateRuleset(c,{contentVersion:lobby.version_id,id:lobby.ruleset_id,revision:lobby.ruleset_revision},{generalized:generalizedLobby(lobby),limits:config.privateModelLimits}),checked=await checkedPrivateDeck(c,a,b.deckId!,b.deckRevision!,rules);
          if(generalizedLobby(lobby))checkGeneralizedDeck(checked,rules);
          await c.query("UPDATE kd.match_participant SET ready=true,deck_id=$3,ready_snapshot=$4 WHERE lobby_id=$1 AND player_id=$2",[id,a.id,b.deckId,checked.snapshot]);
        }else await c.query("UPDATE kd.match_participant SET ready=false,ready_snapshot=NULL WHERE lobby_id=$1 AND player_id=$2",[id,a.id]);
        await c.query("UPDATE kd.match_lobby SET revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[id]);return {id};
      });
      return {...await lobbyView(c,await lobbyMember(c,id,a.id),a.id),replayed:receipt.replayed};
    });
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/lobbies/:id/computer",async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=request.extend({seat:z.number().int().nonnegative(),deckId:uuid,deckRevision:revision}).parse(req.body);
    return transaction(pool,async c=>{
      const receipt=await networkOperation(c,a.id,b.requestId,"configure-computer",{id,...b},async()=>{
        const lobby=await lobbyMember(c,id,a.id,true);openLobby(lobby,b.revision);
        if(!generalizedLobby(lobby))reject(400,"unsupported_computer","Computer seats require a reviewed generalized private template.");
        await configurePrivateComputer(c,lobby,a,b.seat,b.deckId,b.deckRevision,config.privateModelLimits);
        await c.query("UPDATE kd.match_participant SET ready=false,ready_snapshot=NULL WHERE lobby_id=$1 AND controller='human'",[id]);
        await c.query("UPDATE kd.match_lobby SET revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[id]);return {id};
      });return {...await lobbyView(c,await lobbyMember(c,id,a.id),a.id),replayed:receipt.replayed};
    });
  });
  for(const operation of ["cancel","start"] as const)app.post<{Params:{id:string}}>(`/api/multiplayer/lobbies/:id/${operation}`,async req=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=request.parse(req.body);
    return transaction(pool,async c=>{
      const receipt=await networkOperation(c,a.id,b.requestId,operation,{id,...b},async()=>{
        const lobby=await lobbyMember(c,id,a.id,true);if(lobby.host_id!==a.id)reject(403,"host_required","Only the private lobby host may start or cancel it.");openLobby(lobby,b.revision);
        if(operation==="start")return {id,matchId:generalizedLobby(lobby)?await startGeneralizedPrivateMatch(c,lobby,config.privateModelLimits):await startPrivateMatch(c,lobby,lobby.configuration.lifecyclePolicy??null)};
        await c.query("UPDATE kd.match_invitation SET status='cancelled',responded_at=clock_timestamp() WHERE lobby_id=$1 AND status='pending'",[id]);
        await c.query("UPDATE kd.match_lobby SET status='cancelled',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1",[id]);return {id};
      });
      return {...await lobbyView(c,await lobbyMember(c,id,a.id),a.id),replayed:receipt.replayed};
    });
  });
  app.get("/api/multiplayer/matches",async req=>{
    const a=await actor(req),q=z.object({page:z.coerce.number().int().min(0).max(10000).default(0)}).strict().parse(req.query);
    const rows=(await pool.query("SELECT m.id,m.status,m.revision,m.created_at,m.completed_at,m.result,p.id AS participant_id,l.policy->>'id' AS lifecycle_policy_id FROM kd.match m JOIN kd.match_participant p ON p.match_id=m.id LEFT JOIN kd.network_lifecycle l ON l.match_id=m.id WHERE p.player_id=$1 AND m.opponent_type='participants' ORDER BY m.created_at DESC,m.id LIMIT 51 OFFSET $2",[a.id,q.page*50])).rows;
    const reservation=(await pool.query("SELECT EXISTS(SELECT 1 FROM kd.match_participant p JOIN kd.match m ON m.id=p.match_id JOIN kd.network_lifecycle l ON l.match_id=m.id WHERE p.player_id=$1 AND m.status<>'finished' AND l.policy->>'id'='private-classic-lifecycle-v1') AS active",[a.id])).rows[0];
    return {page:q.page,hasMore:rows.length>50,hasActiveTimedMatch:reservation.active,matches:rows.slice(0,50).map(r=>({id:r.id,status:r.status,revision:r.revision,participantId:r.participant_id,timing:r.lifecycle_policy_id==="private-classic-lifecycle-v1"?"timed":"casual",createdAt:r.created_at,completedAt:r.completed_at,result:r.result}))};
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/matches/:id",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id),q=z.object({afterRevision:z.coerce.number().int().nonnegative().optional()}).strict().parse(req.query);
    return read(async c=>{const row=await networkMember(c,id,a.id);if(q.afterRevision===row.revision)return {schema:1,id,revision:row.revision,participantId:row.participant_id,unchanged:true,lifecycle:await lifecycleView(c,row)};return networkView(c,row,q.afterRevision===undefined);});
  });
  app.get<{Params:{id:string}}>("/api/multiplayer/matches/:id/recent-presentation",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id),q=z.object({revision:z.coerce.number().int().nonnegative().optional()}).strict().parse(req.query);
    return read(async c=>{const row=await networkMember(c,id,a.id);if(q.revision!==undefined&&q.revision!==row.revision)reject(409,"stale_match","Resynchronize the current battlefield before inspecting its latest move.");return (await c.query("SELECT history FROM kd.match_recent_presentation WHERE match_id=$1 AND revision=$2",[id,row.revision])).rows[0]?.history??{schema:1,matchId:id,revision:row.revision,moves:[]};});
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/matches/:id/actions",async(req,reply)=>{
    const a=await actor(req,true),id=uuid.parse(req.params.id),b=classicCommandInput.parse(req.body);
    const result=await transaction(pool,async c=>{
      const row=await networkMember(c,id,a.id,true);
      // Exact immutable version only; an absent/unknown hint retains the full
      // response for old clients. Never affects membership or command intent.
      return acceptNetworkCommand(c,row,b,false,req.headers["x-kindred-content-version"]!==row.version_id);
    });
    if(result.commandRejected)return reply.code(409).send({error:result.commandRejected});return result;
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/matches/:id/presence",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id);z.object({}).strict().parse(req.body);
    await rateLimit(pool,"network-presence:"+keyed(a.id,config),120,60);
    return transaction(pool,async c=>{
      let row=await networkMember(c,id,a.id,true);const advanced=await processLockedDeadline(c,row,executeSystemPass);
      if(advanced)row=await networkMember(c,id,a.id,true);await touchPrivatePresence(c,row);
      return {id,revision:row.revision,participantId:row.participant_id,advanced,lifecycle:await lifecycleView(c,row)};
    });
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/matches/:id/placement-options",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id),b=z.object({revision:z.number().int().nonnegative(),card:z.string().min(1).max(80)}).strict().parse(req.body);
    await rateLimit(pool,"network-preview:"+keyed(a.id,config),120,60);
    return read(async c=>{
      const row=await networkMember(c,id,a.id);if(row.revision!==b.revision)reject(409,"stale_match","Resynchronize before previewing a placement.");
      if(row.status==="finished")reject(409,"match_finished","This private match is complete.");
      if(row.engine_family===GENERALIZED_FAMILY)return {matchId:id,revision:row.revision,card:b.card,destinations:executionLegalPlays(row.state,row.participant_id).filter(p=>p.card===b.card).map(p=>({row:p.row,col:p.col}))};
      if(row.state.phase!=="playing"||row.state.active!==row.seat||!row.state.players[row.seat].hand.includes(b.card))reject(400,"illegal_action","Choose a card from your own hand during your turn.");
      const key=`${row.participant_id}:${id}:${row.revision}:${b.card}:options`,cached=previews.get(key);if(cached)return cached;
      const pack=await contentVersion(c,row.version_id);return previews.put(key,{matchId:id,revision:row.revision,card:b.card,destinations:placementDestinations(row.state,libraryOf(pack),row.seat,b.card)});
    });
  });
  app.post<{Params:{id:string}}>("/api/multiplayer/matches/:id/preview",async req=>{
    const a=await actor(req),id=uuid.parse(req.params.id),input=z.object({revision:z.number().int().nonnegative(),action:z.unknown()}).strict().parse(req.body);
    await rateLimit(pool,"network-preview:"+keyed(a.id,config),120,60);
    return read(async c=>{
      const row=await networkMember(c,id,a.id);
      if(row.engine_family===GENERALIZED_FAMILY)reject(400,"preview_unavailable","The generalized tactical consequence preview is not implemented. Its own-hand legal destinations remain available.");
      const action=classicActionInputFor(row.state.config.openingHand).parse(input.action);
      if(row.revision!==input.revision)reject(409,"stale_match","Resynchronize before previewing a placement.");
      if(row.status==="finished")reject(409,"match_finished","This private match is complete.");
      if(action.type!=="play")reject(400,"preview_play_only","Select a legal placement for a preview.");
      if(row.state.phase!=="playing"||row.state.active!==row.seat||!row.state.players[row.seat].hand.includes(action.card))reject(400,"illegal_action","Choose a card from your own hand during your turn.");
      const key=`${row.participant_id}:${id}:${row.revision}:${JSON.stringify(action)}`,cached=previews.get(key);if(cached)return cached;
      const pack=await contentVersion(c,row.version_id),library=libraryOf(pack),issue=placementIssue(row.state,library,row.seat,action.card,action.row,action.col);if(issue)reject(400,"illegal_action",issue.message);
      const p=tacticalPreview(row.state,library,row.seat,action.card,action.row,action.col);if(p.fault)reject(400,"illegal_action","This action cannot resolve safely.");return previews.put(key,{...p,matchId:id,revision:row.revision});
    });
  });
}
