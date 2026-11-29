import {beforeAll,beforeEach,afterAll,describe,it,expect} from "vitest";
import crypto from "node:crypto";
import {readConfig} from "../config";
import {database,target,transaction} from "../db";
import {applyMigrations} from "../migrations";
import {seedRepository,publishContent} from "../catalog";
import {createApi} from "../app";
import {currentOwnerContent} from "../../src/content/current";
import {collectibleRegistry} from "../../src/content/owner";
import {DEFAULT_SHOP} from "../shop-rules";
import {DEFAULT_ECONOMY} from "../economy-rules";
import {DEFAULT_STARTERS} from "../starter-rules";
import {selectedConfiguration} from "../configuration";
import {privateLifecyclePolicy} from "../../src/multiplayer/lifecycle-policy";
import {privateClock,advancePrivateClock,sweepPrivateLifecycles} from "../network-lifecycle";
import {executeSystemPass} from "../multiplayer-service";
import {matchPrivateQueue} from "../matchmaking";
import {validateRecord,replayAt} from "../../src/replay/record";
import {withMatchEntropy} from "./match-entropy";
import {documentOf} from "../deck-schema";

const base=readConfig();if(base.environment!=="integration")throw Error("Social/lifecycle tests require a registered disposable PostgreSQL target.");
const config={...base,privateMultiplayer:true,privateLifecycle:privateLifecyclePolicy({turnSeconds:60,openingSeconds:60,reconnectSeconds:60,abandonSeconds:120})},pool=database(config),
  pack=currentOwnerContent(),ref={contentVersion:pack.id,id:"classic",revision:1},run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url");
let app:Awaited<ReturnType<typeof createApi>>,serial=0,admin:Client;
class Client{
  cookie="";csrf="";player:any;username="";ip=`127.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}`;
  async request(method:string,path:string,payload?:unknown,headers:Record<string,string>={}){
    const response=await app.inject({method:method as any,url:"/api"+path,remoteAddress:this.ip,headers:{origin:config.origin,cookie:this.cookie,"x-csrf-token":this.csrf,...headers},...(payload===undefined?{}:{payload:payload as any})});
    const set=response.headers["set-cookie"];if(set)this.cookie=(Array.isArray(set)?set[0]:set).split(";")[0];const body=response.json();if(body.csrf)this.csrf=body.csrf;if(body.player)this.player=body.player;return {status:response.statusCode,body};
  }
  async register(starter=false){await this.request("GET","/session");this.username=`social_${run}_${serial++}`;
    const created=await this.request("POST","/accounts",{username:this.username,email:this.username+"@example.test",password,displayName:"Private social participant "+serial});expect(created.status,JSON.stringify(created.body)).toBe(201);
    if(starter)expect((await this.request("POST","/starting-collection",{kindred:"Nature",idempotencyKey:crypto.randomUUID()})).status).toBe(200);return this;
  }
}
async function publish(domain:string,document:unknown){
  const active=await selectedConfiguration(pool,domain as any),draft=await admin.request("POST",`/admin/configuration/${domain}/drafts`,{document});expect(draft.status,JSON.stringify(draft.body)).toBe(200);
  const published=await admin.request("POST",`/admin/configuration/${domain}/drafts/${draft.body.id}/publish`,{revision:1,expectedActiveId:active?.id??null,reason:"Declared isolated social/lifecycle integration fixture"});expect(published.status,JSON.stringify(published.body)).toBe(200);
}
const command=(v:any,action:unknown,requestId=crypto.randomUUID())=>({schema:1,participantId:v.participantId,requestId,expectedRevision:v.revision,action});
async function view(c:Client,id:string){const r=await c.request("GET",`/multiplayer/matches/${id}`);expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function action(c:Client,id:string,a:unknown){const r=await c.request("POST",`/multiplayer/matches/${id}/actions`,command(await view(c,id),a));expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function pair(timing:"casual"|"timed"="timed",existing?:{a:Client;b:Client}){
  const a=existing?.a??await new Client().register(true),b=existing?.b??await new Client().register(true);let l=(await a.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref,timing})).body;
  const invited=await a.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:b.username});expect(invited.status,JSON.stringify(invited.body)).toBe(200);l=invited.body;
  expect((await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,{requestId:crypto.randomUUID(),accept:true})).status).toBe(200);
  for(const c of [a,b]){l=(await c.request("GET",`/multiplayer/lobbies/${l.id}`)).body;const deck=(await c.request("GET","/decks")).body.decks[0];const ready=await c.request("POST",`/multiplayer/lobbies/${l.id}/ready`,{requestId:crypto.randomUUID(),revision:l.revision,ready:true,deckId:deck.id,deckRevision:deck.revision});expect(ready.status,JSON.stringify(ready.body)).toBe(200);l=ready.body;}
  const started=await withMatchEntropy(14,0,()=>a.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision}));expect(started.status,JSON.stringify(started.body)).toBe(200);
  return {a,b,id:started.body.matchId};
}
async function playing(p:Awaited<ReturnType<typeof pair>>){await action(p.a,p.id,{type:"mulligan",cards:[]});await action(p.b,p.id,{type:"mulligan",cards:[]});}
async function stored(id:string){return (await pool.query("SELECT *,md5(state::text) AS state_hash,md5(record::text) AS record_hash FROM kd.match WHERE id=$1",[id])).rows[0];}
async function logical(){return transaction(pool,async c=>(await privateClock(c)).logical);}
async function queueInput(c:Client,timing:"casual"|"timed"="timed"){const deck=(await c.request("GET","/decks")).body.decks[0],cap=(await c.request("GET","/multiplayer/capabilities")).body;return {requestId:crypto.randomUUID(),rulesetRef:ref,deckId:deck.id,deckRevision:deck.revision,timing,lifecyclePolicyChecksum:cap.timingChoices.find((p:any)=>p.value===timing).checksum};}
async function closeQueues(...clients:Client[]){for(const c of clients){const r=await c.request("GET","/multiplayer/queue");for(const e of r.body.entries??[])if(e.status==="searching")await c.request("POST",`/multiplayer/queue/${e.id}/cancel`,{requestId:crypto.randomUUID()});}}
async function noSettlement(id:string){
  expect((await pool.query("SELECT (SELECT count(*)::int FROM kd.network_result WHERE match_id=$1) results,(SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[id])).rows[0]).toEqual({results:1,rewards:0,completions:0});
  const contract=(await pool.query("SELECT result,eligibility FROM kd.network_result WHERE match_id=$1",[id])).rows[0];expect(contract.eligibility).toBe("private-testing");expect(contract.result.eligibility).toMatchObject({eligible:false,currency:false,ownership:false,achievements:false,ratings:false,penalties:false});
}
beforeAll(async()=>{
  await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);await publishContent(pool,pack,"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");app=await createApi(config,pool);
  admin=await new Client().register();await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[admin.player.id]);await publish("shop",DEFAULT_SHOP);await publish("economy",DEFAULT_ECONOMY);await publish("starters",{...structuredClone(DEFAULT_STARTERS),recipeVersion:"private-social-inactive-"+run});
});
beforeEach(async()=>{await advancePrivateClock(pool);});
afterAll(async()=>{await app?.close();await pool.end();});

describe.sequential("Private social, matchmaking and lifecycle integration",()=>{
  it("keeps social and queue activation private and rejects foreign origins and anonymous membership",async()=>{
    const c=await new Client().register();await app.close();app=await createApi({...config,privateMultiplayer:false},pool);
    expect((await c.request("GET","/social")).status).toBe(404);expect((await c.request("GET","/multiplayer/queue")).status).toBe(404);
    await app.close();app=await createApi(config,pool);expect((await new Client().request("GET","/social")).status).toBe(401);
    expect((await c.request("GET","/social",undefined,{origin:"https://foreign.example.test"})).status).toBe(403);expect((await c.request("GET","/social?playerId="+crypto.randomUUID())).status).toBe(400);
  });
  it("deduplicates explicit friend approval, preserves request history and exposes only minimal public profiles",async()=>{
    const a=await new Client().register(),b=await new Client().register(),other=await new Client().register();
    const profile=await a.request("GET","/social/profiles/"+b.username);expect(profile.status).toBe(200);expect(Object.keys(profile.body).sort()).toEqual(["directInvitationAllowed","displayName","friend","friendRequestAllowed","id","self","username"]);
    const input={requestId:crypto.randomUUID(),username:b.username},created=await a.request("POST","/social/requests",input);expect(created.status).toBe(200);
    expect((await a.request("GET","/social")).body.requests.find((r:any)=>r.id===created.body.id).incoming).toBe(false);
    expect((await b.request("GET","/social")).body.requests.find((r:any)=>r.id===created.body.id).incoming).toBe(true);
    expect((await a.request("POST","/social/requests",input)).body).toMatchObject({id:created.body.id,replayed:true});expect((await b.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:a.username})).status).toBe(409);
    const accept={requestId:crypto.randomUUID(),accept:true};expect((await other.request("POST",`/social/requests/${created.body.id}/respond`,accept)).status).toBe(404);
    expect((await b.request("POST",`/social/requests/${created.body.id}/respond`,accept)).status).toBe(200);expect((await b.request("POST",`/social/requests/${created.body.id}/respond`,accept)).body.replayed).toBe(true);
    expect((await a.request("GET","/social")).body.friends.map((p:any)=>p.id)).toEqual([b.player.id]);expect((await b.request("GET","/social")).body.friends.map((p:any)=>p.id)).toEqual([a.player.id]);
    expect((await a.request("POST",`/social/friends/${b.player.id}/remove`,{requestId:crypto.randomUUID()})).status).toBe(200);expect((await b.request("GET","/social")).body.friends).toEqual([]);expect((await a.request("GET","/social")).body.requests[0].status).toBe("accepted");
  });
  it("requires explicit decline/cancellation and protects privacy preference revisions",async()=>{
    const a=await new Client().register(),b=await new Client().register();let r=await a.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:b.username});
    expect((await b.request("POST",`/social/requests/${r.body.id}/respond`,{requestId:crypto.randomUUID(),accept:false})).body.status).toBe("declined");
    r=await a.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:b.username});expect((await a.request("POST",`/social/requests/${r.body.id}/cancel`,{requestId:crypto.randomUUID()})).body.status).toBe("cancelled");
    const prefs={requestId:crypto.randomUUID(),revision:0,visibility:"private",friendRequests:false,directInvites:"none"};expect((await b.request("POST","/social/preferences",prefs)).status).toBe(200);
    expect((await b.request("POST","/social/preferences",{...prefs,requestId:crypto.randomUUID()})).status).toBe(409);expect((await a.request("GET","/social/profiles/"+b.username)).status).toBe(404);
    expect((await a.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:b.username})).status).toBe(400);expect((await b.request("GET","/social/profiles/"+b.username)).status).toBe(200);
  });
  it("integrates canonical blocking, friend-only invitations and concurrent invitation cancellation",async()=>{
    const a=await new Client().register(),b=await new Client().register();
    expect((await b.request("POST","/social/preferences",{requestId:crypto.randomUUID(),revision:0,visibility:"friends",friendRequests:true,directInvites:"friends"})).status).toBe(200);
    const l=(await a.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref})).body,invite=()=>a.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:b.username});
    expect((await invite()).status).toBe(400);const request=await a.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:b.username});expect((await b.request("POST",`/social/requests/${request.body.id}/respond`,{requestId:crypto.randomUUID(),accept:true})).status).toBe(200);
    const results=await Promise.all([invite(),b.request("POST",`/trading/blocks/${a.player.id}`,{blocked:true,idempotencyKey:crypto.randomUUID()})]);expect(results[1].status).toBe(200);expect([200,400]).toContain(results[0].status);
    expect((await b.request("GET","/social")).body.friends).toEqual([]);expect((await a.request("GET","/social/profiles/"+b.username)).status).toBe(404);
    expect((await pool.query("SELECT count(*)::int n FROM kd.match_invitation WHERE lobby_id=$1 AND status='pending'",[l.id])).rows[0].n).toBe(0);
    expect((await b.request("POST",`/trading/blocks/${a.player.id}`,{blocked:false,idempotencyKey:crypto.randomUUID()})).status).toBe(200);expect((await b.request("GET","/social")).body.friends).toEqual([]);
  });
  it("delivers deduplicated social notices through the existing private inbox and denies cross-account reads",async()=>{
    const a=await new Client().register(),b=await new Client().register();const input={requestId:crypto.randomUUID(),username:b.username};await a.request("POST","/social/requests",input);await a.request("POST","/social/requests",input);
    const inbox=(await b.request("GET","/notifications")).body,notices=inbox.notifications.filter((n:any)=>n.network&&n.kind==="friend-request");expect(notices).toHaveLength(1);
    expect((await a.request("POST",`/notifications/${notices[0].id}/read`,{})).status).toBe(404);expect((await b.request("POST",`/notifications/${notices[0].id}/read`,{})).status).toBe(200);expect((await b.request("GET","/notifications")).body.unreadCount).toBe(0);
    expect((await b.request("POST","/notifications/read-all",{})).status).toBe(200);
  });
  it("pairs reviewed owned decks once, honors compatible region preferences and recovers queue receipts after restart",async()=>{
    const a=await new Client().register(true),b=await new Client().register(true),input=await queueInput(a);
    try{
      const first=await a.request("POST","/multiplayer/queue",{...input,region:"any"});expect(first.status,JSON.stringify(first.body)).toBe(200);expect(first.body.status).toBe("searching");
      await app.close();app=await createApi(config,pool);const second=await withMatchEntropy(14,0,async()=>b.request("POST","/multiplayer/queue",{...await queueInput(b),region:"local-dev"}));expect(second.status,JSON.stringify(second.body)).toBe(200);expect(second.body.status).toBe("matched");
      const replay=await a.request("POST","/multiplayer/queue",{...input,region:"any"});expect(replay.body).toMatchObject({id:first.body.id,matchId:second.body.matchId,status:"matched",replayed:true});
      expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE match_id=$1",[second.body.matchId])).rows[0].n).toBe(2);
      expect((await a.request("POST","/multiplayer/queue",await queueInput(a))).status).toBe(409);await action(a,second.body.matchId,{type:"forfeit"});await noSettlement(second.body.matchId);
    }finally{await closeQueues(a,b);}
  });
  it("serializes queue cancellation against pairing without duplicate matches or stale reservations",async()=>{
    const a=await new Client().register(true),b=await new Client().register(true);try{
      const entry=await a.request("POST","/multiplayer/queue",await queueInput(a));const results=await Promise.all([a.request("POST",`/multiplayer/queue/${entry.body.id}/cancel`,{requestId:crypto.randomUUID()}),b.request("POST","/multiplayer/queue",await queueInput(b))]);
      expect([200,409]).toContain(results[0].status);expect(results[1].status).toBe(200);
      const own=(await a.request("GET","/multiplayer/queue")).body.entries[0],peer=(await b.request("GET","/multiplayer/queue")).body.entries[0];
      if(own.status==="matched"){expect(peer.matchId).toBe(own.matchId);expect(results[0].status).toBe(409);await action(a,own.matchId,{type:"forfeit"});await noSettlement(own.matchId);}
      else{expect(own.status).toBe("cancelled");expect(peer.status).toBe("searching");expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE player_id=ANY($1::uuid[]) AND match_id IS NOT NULL",[[a.player.id,b.player.id]])).rows[0].n).toBe(0);}
    }finally{await closeQueues(a,b);}
  });
  it("rejects unsupported or unreviewed queues and revalidates stale decks before atomic match creation",async()=>{
    const a=await new Client().register(true),b=await new Client().register(true);try{
      const input=await queueInput(a);for(const change of [{participantCount:4},{teams:"shared"},{lifecyclePolicyChecksum:"f".repeat(64)},{seed:1}])expect((await a.request("POST","/multiplayer/queue",{...input,requestId:crypto.randomUUID(),...change})).status).toBe(change.lifecyclePolicyChecksum?409:400);
      const own=await a.request("POST","/multiplayer/queue",input),deck=(await a.request("GET","/decks")).body.decks.find((d:any)=>d.id===input.deckId);
      const saved=await a.request("PUT",`/decks/${deck.id}`,{...documentOf(deck),name:deck.name+" reviewed edit",revision:deck.revision});expect(saved.status,JSON.stringify(saved.body)).toBe(200);
      expect((await b.request("POST","/multiplayer/queue",await queueInput(b))).status).toBe(200);
      const after=(await a.request("GET","/multiplayer/queue")).body.entries.find((e:any)=>e.id===own.body.id);expect(after.status).toBe("invalidated");expect(after.reason).toMatch(/deck changed/i);
      expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE player_id=ANY($1::uuid[]) AND match_id IS NOT NULL",[[a.player.id,b.player.id]])).rows[0].n).toBe(0);
    }finally{await closeQueues(a,b);}
  });
  it("expires persisted queue entries, denies foreign cancellation and preserves history",async()=>{
    const a=await new Client().register(true),b=await new Client().register();const entry=await a.request("POST","/multiplayer/queue",await queueInput(a));expect(entry.status).toBe(200);
    expect((await b.request("POST",`/multiplayer/queue/${entry.body.id}/cancel`,{requestId:crypto.randomUUID()})).status).toBe(404);
    await pool.query("UPDATE kd.network_queue SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[entry.body.id]);await matchPrivateQueue(pool);
    expect((await a.request("GET","/multiplayer/queue")).body.entries[0].status).toBe("expired");expect((await pool.query("SELECT count(*)::int n FROM kd.network_queue WHERE id=$1",[entry.body.id])).rows[0].n).toBe(1);
  });
  it("keeps Classic surrender unchanged and records concurrent private forfeits exactly once without rewriting core history",async()=>{
    const p=await pair(),before=await stored(p.id),v=await view(p.b,p.id),input=command(v,{type:"forfeit"});
    expect((await p.b.request("POST",`/multiplayer/matches/${p.id}/actions`,command(v,{type:"surrender"}))).status).toBe(400);
    const results=await Promise.all([p.b.request("POST",`/multiplayer/matches/${p.id}/actions`,input),p.b.request("POST",`/multiplayer/matches/${p.id}/actions`,input)]);expect(results.map(r=>r.status)).toEqual([200,200]);
    expect(results[0].body.result).toMatchObject({reason:"forfeit",winner:0,engineRecordComplete:false});const after=await stored(p.id);expect(after.record_hash).toBe(before.record_hash);expect(after.state_hash).toBe(before.state_hash);validateRecord(after.record);expect(after.state.phase).toBe("mulligan");
    await app.close();app=await createApi(config,pool);expect((await p.b.request("POST",`/multiplayer/matches/${p.id}/actions`,input)).body.ack.replayed).toBe(true);expect((await view(p.a,p.id)).legalActions).toEqual([]);await noSettlement(p.id);
    await expect(pool.query("DELETE FROM kd.network_event WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"P0001"});await expect(pool.query("UPDATE kd.network_lifecycle SET policy=policy WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"P0001"});
    const classic=await pair();await playing(classic);expect((await classic.b.request("POST",`/multiplayer/matches/${classic.id}/actions`,command(await view(classic.b,classic.id),{type:"surrender"}))).status).toBe(400);
    const ended=await action(classic.a,classic.id,{type:"surrender"});expect(ended.result).toMatchObject({reason:"surrender",engineRecordComplete:true});const record=await stored(classic.id);validateRecord(record.record);expect(replayAt(record.record,record.record.actions.length).state.phase).toBe("finished");await noSettlement(classic.id);
  });
  it("commits a legal server-policy timeout before rejecting a stale client command and preserves deterministic replay",async()=>{
    const p=await pair();await playing(p);let v=await view(p.a,p.id);const input=command(v,{type:"pass"}),now=await logical();
    await pool.query("UPDATE kd.network_lifecycle SET turn_deadline=$2 WHERE match_id=$1",[p.id,new Date(now-1)]);
    const result=await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,input);expect(result.status,JSON.stringify(result.body)).toBe(409);let row=await stored(p.id);expect(row.revision).toBe(v.revision+1);expect(row.state.passes).toBe(1);validateRecord(row.record);
    const events=(await pool.query("SELECT actor,public FROM kd.network_event WHERE match_id=$1 AND type='turn-timeout'",[p.id])).rows;expect(events).toHaveLength(1);expect(events[0].actor).toMatchObject({kind:"policy",id:config.privateLifecycle.id});
    expect((await pool.query("SELECT count(*)::int n FROM kd.match_request WHERE match_id=$1 AND request_id=$2",[p.id,input.requestId])).rows[0].n).toBe(0);
    const b=await view(p.b,p.id);expect((await p.b.request("POST",`/multiplayer/matches/${p.id}/actions`,command(b,{type:"pass"},events[0].public.requestId))).status).toBe(400);
    await pool.query("UPDATE kd.network_lifecycle SET turn_deadline=$2 WHERE match_id=$1",[p.id,new Date((await logical())-1)]);await sweepPrivateLifecycles(pool,executeSystemPass);
    row=await stored(p.id);expect(row.state.result.reason).toBe("passes");validateRecord(row.record);expect(replayAt(row.record,row.record.actions.length).state).toEqual(row.state);await noSettlement(p.id);
  });
  it("recovers an earlier accepted command after disconnect forfeit, without duplicating the lifecycle result",async()=>{
    const p=await pair(),initial=await view(p.a,p.id),keep=command(initial,{type:"mulligan",cards:[]});expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,keep)).status).toBe(200);await action(p.b,p.id,{type:"mulligan",cards:[]});
    const before=await stored(p.id),now=await logical();await pool.query("UPDATE kd.network_presence SET last_seen_at=$3,reconnect_deadline=$4 WHERE match_id=$1 AND participant_id=$2",[p.id,initial.participantId,new Date(now-180000),new Date(now-1)]);
    expect((await p.b.request("POST",`/multiplayer/matches/${p.id}/presence`,{})).body.advanced).toBe(true);const after=await stored(p.id);expect(after.result).toMatchObject({reason:"forfeit",winner:1});expect(after.record_hash).toBe(before.record_hash);
    const retry=await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,keep);expect(retry.status).toBe(200);expect(retry.body.ack).toMatchObject({replayed:true,acceptedRevision:1});expect(retry.body.revision).toBe(after.revision);await noSettlement(p.id);
  });
  it("abandons two absent participants without a winner and rejects late presence recovery",async()=>{
    const p=await pair(),before=await stored(p.id),now=await logical();
    await pool.query("UPDATE kd.network_presence SET last_seen_at=$2,reconnect_deadline=$3 WHERE match_id=$1",[p.id,new Date(now-180000),new Date(now-1)]);await pool.query("UPDATE kd.network_lifecycle SET abandon_deadline=$2 WHERE match_id=$1",[p.id,new Date(now-1)]);
    const recovered=await p.a.request("POST",`/multiplayer/matches/${p.id}/presence`,{});expect(recovered.status).toBe(200);expect(recovered.body.advanced).toBe(true);expect((await view(p.a,p.id)).result).toMatchObject({reason:"abandoned",winner:null,engineRecordComplete:false});
    const after=await stored(p.id);expect(after.record_hash).toBe(before.record_hash);expect(after.state_hash).toBe(before.state_hash);await noSettlement(p.id);
  });
  it("persists outage pauses and immutable timing policies rather than penalizing server downtime",async()=>{
    const p=await pair(),before=await view(p.a,p.id),clockBefore=await logical();await pool.query("UPDATE kd.network_policy_clock SET last_tick=clock_timestamp()-interval '20 seconds' WHERE singleton");
    await advancePrivateClock(pool);const after=await view(p.a,p.id);expect(await logical()).toBeLessThan(clockBefore-19000);expect(Date.parse(after.lifecycle.openingDeadline)-Date.parse(before.lifecycle.openingDeadline)).toBeGreaterThan(19000);
    expect(after.lifecycle.policy).toEqual(before.lifecycle.policy);expect(after.status).toBe("mulligan");
    await pool.query("UPDATE kd.network_policy_clock SET last_tick=clock_timestamp()-interval '2 seconds' WHERE singleton");await advancePrivateClock(pool,true);
    expect(Date.parse((await view(p.a,p.id)).lifecycle.openingDeadline)-Date.parse(after.lifecycle.openingDeadline)).toBeGreaterThan(1900);
    await expect(pool.query("UPDATE kd.network_lifecycle SET policy=jsonb_set(policy,'{turnSeconds}','5') WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"P0001"});
    await app.close();app=await createApi({...config,privateLifecycle:privateLifecyclePolicy({turnSeconds:5})},pool);expect((await view(p.a,p.id)).lifecycle.policy).toEqual(before.lifecycle.policy);await action(p.a,p.id,{type:"forfeit"});await app.close();app=await createApi(config,pool);
  });
  it("rechecks actual owned quantities at pairing and rejects unauthorized inventory changes",async()=>{
    const a=await new Client().register(true),b=await new Client().register(true),input=await queueInput(a),deck=(await a.request("GET","/decks")).body.decks[0],card=pack.cards.find(c=>c.id===deck.cards[0])!,editionId=`${card.collectible!.gameplayId}:${card.collectible!.edition}`,
      quantity=(await pool.query("SELECT quantity FROM kd.inventory WHERE player_id=$1 AND edition_id=$2",[a.player.id,editionId])).rows[0].quantity;
    let revoked=false;try{
      expect((await a.request("POST","/multiplayer/queue",input)).status).toBe(200);
      const change={playerId:a.player.id,idempotencyKey:crypto.randomUUID(),source:"Declared private queue ownership fixture",changes:[{editionId,quantity:-quantity}]};
      expect((await a.request("POST","/admin/inventory",change)).status).toBe(403);expect((await admin.request("POST","/admin/inventory",change)).status).toBe(200);revoked=true;
      expect((await b.request("POST","/multiplayer/queue",await queueInput(b))).status).toBe(200);
      const entry=(await a.request("GET","/multiplayer/queue")).body.entries[0];expect(entry.status).toBe("invalidated");expect(entry.reason).toMatch(/owned|own|quantity/i);
      expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE player_id=ANY($1::uuid[]) AND match_id IS NOT NULL",[[a.player.id,b.player.id]])).rows[0].n).toBe(0);
    }finally{
      if(revoked)expect((await admin.request("POST","/admin/inventory",{playerId:a.player.id,idempotencyKey:crypto.randomUUID(),source:"Restore declared private queue ownership fixture",changes:[{editionId,quantity}]})).status).toBe(200);
      await closeQueues(a,b);
    }
  });
  it("retains public Last Move across an external forfeit and never exposes the partial core record",async()=>{
    const p=await pair();await playing(p);let placements=0;
    for(let n=0;n<4;n++){const first=await view(p.a,p.id),c=first.active===0?p.a:p.b,v=await view(c,p.id);expect(v.status).toBe("playing");const move=v.legalActions[0];await action(c,p.id,move??{type:"pass"});if(move)placements++;}
    expect(placements).toBeGreaterThan(0);const before=await stored(p.id),recent=(await p.a.request("GET",`/multiplayer/matches/${p.id}/recent-presentation`)).body;
    const ended=await action(p.a,p.id,{type:"forfeit"}),after=(await p.b.request("GET",`/multiplayer/matches/${p.id}/recent-presentation`)).body;
    expect(after.revision).toBe(ended.revision);expect(after.moves).toEqual(recent.moves);expect((await stored(p.id)).record_hash).toBe(before.record_hash);expect(ended.record).toBeUndefined();expect(ended.state).toBeUndefined();expect(ended.seed).toBeUndefined();
    expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/preview`,{revision:ended.revision,action:{type:"play",card:before.state.players[0].hand[0],row:0,col:0}})).status).toBe(409);await noSettlement(p.id);
  });
  it("authenticates presence independently, rejects spoofed actors and expires sessions without revealing match data",async()=>{
    const p=await pair(),other=await new Client().register(),v=await view(p.a,p.id),before=await stored(p.id);
    expect((await other.request("POST",`/multiplayer/matches/${p.id}/presence`,{})).status).toBe(404);
    expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/presence`,{participantId:v.participantId})).status).toBe(400);
    expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/presence`,{},{origin:"https://foreign.example.test"})).status).toBe(403);
    await pool.query("UPDATE kd.session SET expires_at=clock_timestamp()-interval '1 second' WHERE player_id=$1",[p.a.player.id]);
    const expiredWrite=await p.a.request("POST",`/multiplayer/matches/${p.id}/presence`,{});expect(expiredWrite.status).toBe(403);expect(expiredWrite.body.error.code).toBe("csrf_rejected");
    const expiredRead=await p.a.request("GET",`/multiplayer/matches/${p.id}?afterRevision=${v.revision}`);expect(expiredRead.status).toBe(401);expect(expiredRead.body.error.code).toBe("login_required");
    const after=await stored(p.id);expect(after.state_hash).toBe(before.state_hash);expect(after.record_hash).toBe(before.record_hash);await action(p.b,p.id,{type:"forfeit"});
  });
  it("enforces friend-request and private-invitation limits while retaining committed request history",async()=>{
    const sender=await new Client().register();let accepted=0;
    for(let n=0;n<11;n++){
      const recipient=await new Client().register(),response=await sender.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:recipient.username});
      if(n<10){expect(response.status,JSON.stringify(response.body)).toBe(200);accepted++;}else{expect(response.status).toBe(429);expect(response.body.error.code).toBe("rate_limited");}
    }
    expect(accepted).toBe(10);expect((await pool.query("SELECT count(*)::int n FROM kd.friend_request WHERE sender_id=$1",[sender.player.id])).rows[0].n).toBe(10);
    const host=await new Client().register(),recipient=await new Client().register(),lobbies:string[]=[];try{
      for(let n=0;n<11;n++){
        const lobby=(await host.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref})).body;lobbies.push(lobby.id);
        const response=await host.request("POST",`/multiplayer/lobbies/${lobby.id}/invitations`,{requestId:crypto.randomUUID(),revision:lobby.revision,username:recipient.username});
        expect(response.status,JSON.stringify(response.body)).toBe(n<10?200:429);
      }
      expect((await recipient.request("GET","/multiplayer/invitations")).body.invitations).toHaveLength(10);
    }finally{for(const id of lobbies){const lobby=(await host.request("GET",`/multiplayer/lobbies/${id}`)).body;await host.request("POST",`/multiplayer/lobbies/${id}/cancel`,{requestId:crypto.randomUUID(),revision:lobby.revision});}}
  });
  it("defaults to casual and preserves indefinitely absent games without automatic actions or results",async()=>{
    const p=await pair("casual"),v=await view(p.a,p.id),before=await stored(p.id);
    expect(v.lifecycle).toMatchObject({timing:"casual",turnDeadline:null,openingDeadline:null,abandonDeadline:null,policy:{id:"private-classic-untimed-v1",timeoutAction:"none"}});
    expect(v.lifecycle.presence.every((h:any)=>h.reconnectUntil===null)).toBe(true);
    await pool.query("UPDATE kd.network_presence SET last_seen_at=$2 WHERE match_id=$1",[p.id,new Date((await logical())-30*86400000)]);
    await expect(pool.query("UPDATE kd.network_lifecycle SET opening_deadline=clock_timestamp()-interval '1 day' WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"23514"});
    await expect(pool.query("UPDATE kd.network_presence SET reconnect_deadline=clock_timestamp()-interval '1 day' WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"23514"});
    await sweepPrivateLifecycles(pool,executeSystemPass);const present=await p.a.request("POST",`/multiplayer/matches/${p.id}/presence`,{});expect(present.body.advanced).toBe(false);
    const after=await stored(p.id);expect(after.state_hash).toBe(before.state_hash);expect(after.record_hash).toBe(before.record_hash);expect(after.revision).toBe(before.revision);expect(after.status).toBe("mulligan");
    expect((await pool.query("SELECT count(*)::int n FROM kd.network_result WHERE match_id=$1",[p.id])).rows[0].n).toBe(0);
    await action(p.a,p.id,{type:"forfeit"});await noSettlement(p.id);
    const defaults=(await p.a.request("GET","/multiplayer/capabilities")).body;expect(defaults.defaultTiming).toBe("casual");
    const lobby=(await p.a.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref})).body;expect(lobby.lifecyclePolicy.id).toBe("private-classic-untimed-v1");
  });
  it("keeps timed and untimed queue reservations separate until both players choose the same policy",async()=>{
    const a=await new Client().register(true),b=await new Client().register(true);try{
      const qa=await a.request("POST","/multiplayer/queue",await queueInput(a,"casual")),qb=await b.request("POST","/multiplayer/queue",await queueInput(b,"timed"));
      expect(qa.body.status).toBe("searching");expect(qb.body.status).toBe("searching");expect(qb.body.timing).toBe("timed");expect(qa.body.timing).toBe("casual");
      expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE player_id=ANY($1::uuid[]) AND match_id IS NOT NULL",[[a.player.id,b.player.id]])).rows[0].n).toBe(0);
      expect((await b.request("POST",`/multiplayer/queue/${qb.body.id}/cancel`,{requestId:crypto.randomUUID()})).status).toBe(200);
      const joined=await b.request("POST","/multiplayer/queue",await queueInput(b,"casual"));expect(joined.status,JSON.stringify(joined.body)).toBe(200);expect(joined.body.status).toBe("matched");
      expect((await view(a,joined.body.matchId)).lifecycle.policy.id).toBe("private-classic-untimed-v1");await action(a,joined.body.matchId,{type:"forfeit"});await noSettlement(joined.body.matchId);
    }finally{await closeQueues(a,b);}
  });
  it("retains multiple saved casual games without forcing forfeits or changing either accepted deck snapshot",async()=>{
    const first=await pair("casual"),before=await stored(first.id),snapshots=(await pool.query("SELECT id,md5(accepted_snapshot::text) AS h FROM kd.match_participant WHERE match_id=$1 ORDER BY id",[first.id])).rows;
    const second=await pair("casual",first);expect(second.id).not.toBe(first.id);
    expect((await stored(first.id)).record_hash).toBe(before.record_hash);expect((await stored(first.id)).state_hash).toBe(before.state_hash);
    expect((await pool.query("SELECT id,md5(accepted_snapshot::text) AS h FROM kd.match_participant WHERE match_id=$1 ORDER BY id",[first.id])).rows).toEqual(snapshots);
    const history=(await first.a.request("GET","/multiplayer/matches")).body.matches;expect(history.filter((m:any)=>[first.id,second.id].includes(m.id)).every((m:any)=>m.status==="mulligan"&&m.timing==="casual")).toBe(true);
    const aQueue=await first.a.request("POST","/multiplayer/queue",await queueInput(first.a,"timed"));expect(aQueue.status,JSON.stringify(aQueue.body)).toBe(200);expect(aQueue.body.status).toBe("searching");await closeQueues(first.a);
    const timed=await pair("timed",first),older=(await first.a.request("GET","/multiplayer/matches?page=1")).body;expect(older.matches).toEqual([]);expect(older.hasActiveTimedMatch).toBe(true);
    expect((await first.a.request("POST","/multiplayer/queue",await queueInput(first.a,"timed"))).status).toBe(409);
    expect((await first.a.request("POST","/multiplayer/queue",await queueInput(first.a,"casual"))).status).toBe(200);await closeQueues(first.a);await action(first.a,timed.id,{type:"forfeit"});await noSettlement(timed.id);
    await action(first.a,first.id,{type:"forfeit"});await action(first.b,second.id,{type:"forfeit"});await noSettlement(first.id);await noSettlement(second.id);
  });
});
