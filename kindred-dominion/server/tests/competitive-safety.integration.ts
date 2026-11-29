import {beforeAll,afterAll,describe,it,expect} from "vitest";
import crypto from "node:crypto";
import {readConfig} from "../config";
import {database,target} from "../db";
import {applyMigrations} from "../migrations";
import {seedRepository,publishContent} from "../catalog";
import {createApi} from "../app";
import {currentOwnerContent} from "../../src/content/current";
import {collectibleRegistry} from "../../src/content/owner";
import {selectedConfiguration} from "../configuration";
import {DEFAULT_SHOP} from "../shop-rules";
import {DEFAULT_ECONOMY} from "../economy-rules";
import {DEFAULT_STARTERS} from "../starter-rules";
import {documentOf} from "../deck-schema";
import {validateRecord,replayAt} from "../../src/replay/record";
import {withMatchEntropy} from "./match-entropy";
import path from "node:path";
import {cosmeticFixtures} from "./cosmetic-fixtures";
import {transaction} from "../db";
import {currentEconomy} from "../economy";
import {moveCurrency} from "../economy-assets";
import {validateStoredMatchReplay} from "../replay-integrity";
import {verifiedPrivateResult} from "../competitive-results";

const base=readConfig();if(base.environment!=="integration")throw Error("Multiplayer integration requires a registered disposable PostgreSQL target.");
const config={...base,privateMultiplayer:true},pool=database(config),run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url");
const ref={contentVersion:currentOwnerContent().id,id:"classic",revision:1};
let app:Awaited<ReturnType<typeof createApi>>,serial=0,admin:Client;
class Client{
  cookie="";csrf="";player:any;username="";ip=`127.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}`;
  async request(method:string,path:string,payload?:unknown,headers:Record<string,string>={}){
    const r=await app.inject({method:method as any,url:"/api"+path,remoteAddress:this.ip,headers:{origin:config.origin,cookie:this.cookie,"x-csrf-token":this.csrf,...headers},...(payload===undefined?{}:{payload:payload as any})});
    const cookie=r.headers["set-cookie"];if(cookie)this.cookie=(Array.isArray(cookie)?cookie[0]:cookie).split(";")[0];
    const body=r.headers["content-type"]?.includes("json")?r.json():null;if(body?.csrf)this.csrf=body.csrf;if(body?.player)this.player=body.player;
    return {status:r.statusCode,body,headers:r.headers,bytes:r.rawPayload};
  }
  async register(starter=true){await this.request("GET","/session");this.username=`safety_${run}_${serial++}`;
    const created=await this.request("POST","/accounts",{username:this.username,email:this.username+"@example.test",password,displayName:"Private participant "+serial});expect(created.status,JSON.stringify(created.body)).toBe(201);
    if(starter){const selected=await this.request("POST","/starting-collection",{kindred:"Nature",idempotencyKey:crypto.randomUUID()});expect(selected.status,JSON.stringify(selected.body)).toBe(200);}return this;}
}
async function publish(domain:string,document:unknown){const current=await selectedConfiguration(pool,domain as any),draft=await admin.request("POST",`/admin/configuration/${domain}/drafts`,{document});expect(draft.status,JSON.stringify(draft.body)).toBe(200);const result=await admin.request("POST",`/admin/configuration/${domain}/drafts/${draft.body.id}/publish`,{revision:1,expectedActiveId:current?.id??null,reason:"Declared isolated private multiplayer integration fixture"});expect(result.status,JSON.stringify(result.body)).toBe(200);}
async function lobby(a:Client){const r=await a.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function invite(a:Client,b:Client,l:any){const r=await a.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:b.username});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function readyLobby(rankOne=false,beforeReady?:(a:Client,b:Client)=>Promise<void>){
  const a=await new Client().register(),b=await new Client().register();let l=await invite(a,b,await lobby(a));
  const accepted=await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,{requestId:crypto.randomUUID(),accept:true});expect(accepted.status,JSON.stringify(accepted.body)).toBe(200);
  if(beforeReady)await beforeReady(a,b);
  for(const client of [a,b]){
    l=(await client.request("GET",`/multiplayer/lobbies/${l.id}`)).body;let deck=(await client.request("GET","/decks")).body.decks[0];
    if(rankOne){const cards:string[]=[];for(const card of currentOwnerContent().cards.filter(c=>c.kindred==="Nature"&&c.type==="standard"&&c.rank===1))for(let copy=0;copy<Math.min(2,card.maxCopies??2)&&cards.length<15;copy++)cards.push(card.id);
      expect(cards).toHaveLength(15);const changes=[...new Set(cards)].filter(id=>cards.filter(c=>c===id).length===2).map(id=>{const card=currentOwnerContent().cards.find(c=>c.id===id)!;return {editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity:1};});
      expect((await admin.request("POST","/admin/inventory",{playerId:client.player.id,idempotencyKey:crypto.randomUUID(),source:"Declared owned rank-one preview integration fixture",changes})).status).toBe(200);
      const created=await client.request("POST","/decks",{name:"Private preview owned formation",cards,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(created.status,JSON.stringify(created.body)).toBe(201);deck=created.body;
    }
    const ready=await client.request("POST",`/multiplayer/lobbies/${l.id}/ready`,{requestId:crypto.randomUUID(),revision:l.revision,ready:true,deckId:deck.id,deckRevision:deck.revision});expect(ready.status,JSON.stringify(ready.body)).toBe(200);l=ready.body;
  }
  return {a,b,lobby:l};
}
async function pair(rankOne=false,beforeReady?:(a:Client,b:Client)=>Promise<void>){
  const {a,b,lobby:l}=await readyLobby(rankOne,beforeReady);
  const started=await withMatchEntropy(14,0,()=>a.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision}));expect(started.status,JSON.stringify(started.body)).toBe(200);
  const id=started.body.matchId,va=(await a.request("GET",`/multiplayer/matches/${id}`)).body,vb=(await b.request("GET",`/multiplayer/matches/${id}`)).body;
  return {a,b,id,lobby:started.body,va,vb};
}
const command=(view:any,action:unknown,requestId=crypto.randomUUID())=>({schema:1,participantId:view.participantId,requestId,expectedRevision:view.revision,action});
async function act(c:Client,id:string,action:unknown){const view=(await c.request("GET",`/multiplayer/matches/${id}`)).body,r=await c.request("POST",`/multiplayer/matches/${id}/actions`,command(view,action));expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function playing(p:Awaited<ReturnType<typeof pair>>){await act(p.a,p.id,{type:"mulligan",cards:[]});await act(p.b,p.id,{type:"mulligan",cards:[]});}
beforeAll(async()=>{await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);await publishContent(pool,currentOwnerContent(),"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");app=await createApi(config,pool);admin=await new Client().register(false);await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[admin.player.id]);await publish("shop",DEFAULT_SHOP);await publish("economy",DEFAULT_ECONOMY);await publish("starters",{...structuredClone(DEFAULT_STARTERS),recipeVersion:"private-safety-inactive-"+run});});
afterAll(async()=>{await app?.close();await pool.end();});

async function consent(p:Awaited<ReturnType<typeof pair>>,allowed=true){for(const c of [p.a,p.b]){const view=(await c.request("GET",`/multiplayer/matches/${p.id}/observers`)).body;const r=await c.request("POST",`/multiplayer/matches/${p.id}/observer-consent`,{requestId:crypto.randomUUID(),revision:view.ownConsent.revision,allowed});expect(r.status,JSON.stringify(r.body)).toBe(200);}}
async function watch(p:Awaited<ReturnType<typeof pair>>,viewer:Client){const r=await p.a.request("POST",`/multiplayer/matches/${p.id}/observers`,{requestId:crypto.randomUUID(),username:viewer.username,minutes:60});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body.grantId;}
const forbidden=(value:any,hidden:string[])=>{for(const field of ["state","record","seed","rng","decks","deals"])expect(value).not.toHaveProperty(field);for(const id of hidden)expect(JSON.stringify(value)).not.toContain(JSON.stringify(id));};

describe.sequential("Private verified results, observation and player safety",()=>{
  it("requires unanimous human consent and an expiring host grant; spectators never obtain membership or diagnostics",async()=>{
    const p=await pair(),viewer=await new Client().register(false),outside=await new Client().register(false),root=`/multiplayer/matches/${p.id}`;
    expect((await viewer.request("GET",root+"/observe")).status).toBe(404);expect((await watchAttempt()).status).toBe(400);
    async function watchAttempt(){return p.a.request("POST",root+"/observers",{requestId:crypto.randomUUID(),username:viewer.username,minutes:60});}
    await consent(p);const grant=await watch(p,viewer),stored=(await pool.query("SELECT state FROM kd.match WHERE id=$1",[p.id])).rows[0].state,
      response=await viewer.request("GET",root+"/observe");expect(response.status,JSON.stringify(response.body)).toBe(200);expect(response.body).toMatchObject({observationRole:"spectator",readOnly:true,hand:[],legalActions:[],viewer:null});
    forbidden(response.body,stored.players.flatMap((p:any)=>[...p.hand,...p.draw]));
    for(const path of [root,root+"/observers",root+"/verified-result",`/matches/${p.id}/replay`,`/developer/matches/${p.id}/diagnostics`])expect((await viewer.request("GET",path)).status).toBe(path.startsWith("/developer/")?403:404);
    expect((await viewer.request("POST",root+"/actions",command(p.va,{type:"surrender"}))).status).toBe(404);
    expect((await outside.request("GET",root+"/observe")).status).toBe(404);expect((await viewer.request("GET",root+"/observe",undefined,{origin:"https://foreign.example"})).status).toBe(403);
    expect((await p.b.request("POST",root+"/observers",{requestId:crypto.randomUUID(),username:outside.username,minutes:10})).status).toBe(403);
    const notices=(await viewer.request("GET","/notifications")).body.notifications;expect(notices.some((n:any)=>n.kind==="spectator-invitation"&&n.matchId===p.id)).toBe(true);
    const revoke={requestId:crypto.randomUUID()};expect((await p.a.request("POST",root+`/observers/${grant}/revoke`,revoke)).status).toBe(200);
    expect((await viewer.request("GET",root+"/observe")).status).toBe(404);expect((await viewer.request("GET",root+"/replay?index=0")).status).toBe(404);
  });
  it("reconstructs full Classic participant/public replays without future cosmetic or opposing hand disclosure and verifies exact engine completion",async()=>{
    const p=await pair(),viewer=await new Client().register(false),root=`/multiplayer/matches/${p.id}`;await consent(p);await watch(p,viewer);await playing(p);
    const v=(await p.a.request("GET",root)).body;await act(p.a,p.id,v.legalActions[0]);await act(p.b,p.id,{type:"surrender"});
    const row=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[p.id])).rows[0];expect(await validateStoredMatchReplay(pool,row)).toMatchObject({family:"classic"});
    const result=await p.a.request("GET",root+"/verified-result");expect(result.status,JSON.stringify(result.body)).toBe(200);expect(result.body.contract).toMatchObject({source:"engine",engineRecordComplete:true,revision:4,commands:4,effects:{ratings:false,rewards:false}});
    for(let i=0;i<=4;i++){
      const observed=await viewer.request("GET",root+`/replay?index=${i}`),own=await p.a.request("GET",root+`/replay?index=${i}`);expect(observed.status,JSON.stringify(observed.body)).toBe(200);expect(own.status,JSON.stringify(own.body)).toBe(200);
      const state=replayAt(row.record,i).state;expect(own.body.view.hand.map((c:any)=>c.id)).toEqual(state.players[0].hand);expect(observed.body.view.hand).toEqual([]);
      forbidden(observed.body,state.players.flatMap(p=>[...p.hand,...p.draw]));forbidden(own.body,[...state.players[1].hand,...state.players[1].draw]);
      expect(observed.body.view.board).toEqual(own.body.view.board);expect(observed.body.view.legalActions).toEqual([]);
    }
    expect((await p.a.request("GET",root+"/replay?index=5")).status).toBe(400);expect((await p.a.request("GET",root+"/replay?perspective=opponent")).status).toBe(400);
    for(const fault of ["receipt","roster","initialization","state","result"]){const reader={query:async(sql:string,params?:any[])=>{
      const r=await pool.query(sql,params),rows=structuredClone(r.rows);
      if(fault==="receipt"&&sql.startsWith("SELECT * FROM kd.match_request"))rows[0].fingerprint="0".repeat(64);
      if(fault==="roster"&&sql.startsWith("SELECT * FROM kd.match_participant"))rows[0].accepted_snapshot.cards.pop();
      if(fault==="initialization"&&sql.startsWith("SELECT m.*,n.engine_family"))rows[0].network_initialization.contentChecksum="0".repeat(64);
      if(fault==="state"&&sql.startsWith("SELECT m.*,n.engine_family"))rows[0].state.turn++;
      if(fault==="result"&&sql.startsWith("SELECT * FROM kd.network_result"))rows[0].fingerprint="0".repeat(64);
      return {...r,rows};}};await expect(validateStoredMatchReplay(reader as any,row),fault).rejects.toThrow();}
    expect((await p.b.request("GET",root+"/verified-result")).body.contract).toEqual(result.body.contract);
  });
  it("keeps lifecycle terminal frames distinct, honors consent withdrawal and canonical blocks, and retains expiring access across restart",async()=>{
    const p=await pair(),viewer=await new Client().register(false),root=`/multiplayer/matches/${p.id}`;await consent(p);const grant=await watch(p,viewer);await playing(p);await act(p.a,p.id,{type:"forfeit"});
    const result=await p.a.request("GET",root+"/verified-result");expect(result.status,JSON.stringify(result.body)).toBe(200);expect(result.body.contract).toMatchObject({source:"lifecycle",engineRecordComplete:false,revision:3,commands:2,reason:"forfeit"});
    const end=await viewer.request("GET",root+"/replay?index=3"),engine=await viewer.request("GET",root+"/replay?index=2");expect(end.body).toMatchObject({action:"lifecycle-ending",last:3,engineActions:2,view:{status:"finished",lifecycleEnding:{engineRecordComplete:false}}});expect(engine.body.view.status).toBe("playing");
    await app.close();app=await createApi(config,pool);expect((await viewer.request("GET",root+"/observe")).status).toBe(200);
    let pref=(await p.b.request("GET",root+"/observers")).body.ownConsent;expect((await p.b.request("POST",root+"/observer-consent",{requestId:crypto.randomUUID(),revision:pref.revision,allowed:false})).status).toBe(200);
    expect((await viewer.request("GET",root+"/observe")).status).toBe(404);await consent(p);
    expect((await p.b.request("POST",`/trading/blocks/${viewer.player.id}`,{idempotencyKey:crypto.randomUUID(),blocked:true})).status).toBe(200);expect((await viewer.request("GET",root+"/replay?index=3")).status).toBe(404);
    expect((await p.b.request("POST",`/trading/blocks/${viewer.player.id}`,{idempotencyKey:crypto.randomUUID(),blocked:false})).status).toBe(200);
    await pool.query("UPDATE kd.network_observer_grant SET expires_at=created_at+interval '1 millisecond' WHERE id=$1",[grant]);expect((await viewer.request("GET",root+"/observe")).status).toBe(404);
    await pool.query("UPDATE kd.session SET expires_at=clock_timestamp()-interval '1 second' WHERE player_id=$1",[viewer.player.id]);expect((await viewer.request("GET",root+"/observe")).status).toBe(401);expect((await viewer.request("GET",root+"/replay?index=0")).status).toBe(401);
    const anonymous=new Client();await anonymous.request("GET","/session");expect((await anonymous.request("GET",root+"/observe")).status).toBe(401);
  });
  it("records bounded private reports, preserves append-only review/retention and mutes optional notices without altering invitation history",async()=>{
    const p=await pair(),outside=await new Client().register(false),input={requestId:crypto.randomUUID(),context:"match",reportedId:p.b.player.id,matchId:p.id,category:"cheating",explanation:"Declared isolated report fixture; no allegation against an actual owner."};
    const report=await p.a.request("POST","/safety/reports",input);expect(report.status,JSON.stringify(report.body)).toBe(200);expect((await p.a.request("POST","/safety/reports",input)).body).toMatchObject({id:report.body.id,replayed:true});
    expect((await outside.request("POST","/safety/reports",{...input,requestId:crypto.randomUUID()})).status).toBe(404);
    for(const client of [p.a,p.b,outside])expect((await client.request("GET","/admin/safety/reports")).status).toBe(403);
    const review=await admin.request("GET",`/admin/safety/reports/${report.body.id}`);expect(review.status).toBe(200);expect(review.body.report.evidence).toMatchObject({context:"match",revision:0});
    forbidden(review.body.report.evidence,(await pool.query("SELECT state FROM kd.match WHERE id=$1",[p.id])).rows[0].state.players.flatMap((p:any)=>[...p.hand,...p.draw]));
    expect((await admin.request("POST",`/admin/safety/reports/${report.body.id}/reviews`,{requestId:crypto.randomUUID(),state:"dismissed",note:"Declared fixture dismissed; no finding about a real player."})).status).toBe(200);
    expect((await admin.request("POST",`/admin/safety/reports/${report.body.id}/retention`,{requestId:crypto.randomUUID(),hold:true,policyKey:"dev-evidence-hold-v1",reason:"Retain isolated acceptance evidence without automatic deletion."})).status).toBe(200);
    await expect(pool.query("DELETE FROM kd.player_safety_report WHERE id=$1",[report.body.id])).rejects.toMatchObject({code:"P0001"});
    expect((await pool.query("SELECT count(*)::int n FROM kd.audit_event WHERE target_id=$1 AND operation='safety-report-evidence-read'",[report.body.id])).rows[0].n).toBe(1);
    const before=(await outside.request("GET","/social/notification-preferences")).body,changed=await outside.request("POST","/social/notification-preferences",{...before,requestId:crypto.randomUUID(),muteFriendNotices:true,muteMatchNotices:true});expect(changed.status).toBe(200);
    const request=await p.a.request("POST","/social/requests",{requestId:crypto.randomUUID(),username:outside.username});expect(request.status).toBe(200);expect((await outside.request("GET","/social")).body.requests).toHaveLength(1);
    expect((await outside.request("GET","/notifications")).body.notifications.some((n:any)=>n.kind==="friend-request")).toBe(false);
  });
  it("settles isolated verified observations once under races and appends explicit corrections without touching legitimate results or economy",async()=>{
    const p=await pair();await playing(p);await act(p.a,p.id,{type:"surrender"});
    const definition={schema:1,classification:"isolated-development",adapter:"pairwise-provisional-v1",ruleset:ref,competition:"individual",seasonKey:"dev-only-"+run,initialRating:1200,kFactor:24,scale:400,rankPolicy:"declared-winner-then-score-v1",engineCompleteOnly:true,humanOnly:true,actualRatings:false},
      input={requestId:crypto.randomUUID(),reason:"Explicit provisional isolated fixture; no real ratings or public policy.",definition};
    expect((await p.a.request("POST","/admin/fixture-ratings",input)).status).toBe(403);const policy=await admin.request("POST","/admin/fixture-ratings",input);expect(policy.status,JSON.stringify(policy.body)).toBe(200);
    const uri=`/admin/fixture-ratings/${policy.body.id}`,body={requestId:crypto.randomUUID(),matchId:p.id,reason:"Observe verified private fixture only."};
    const results=await Promise.all([admin.request("POST",uri+"/observe",body),admin.request("POST",uri+"/observe",body),admin.request("POST",uri+"/observe",{...body,requestId:crypto.randomUUID()})]);for(const r of results)expect(r.status,JSON.stringify(r.body)).toBe(200);expect(new Set(results.map(r=>r.body.id)).size).toBe(1);
    let detail=(await admin.request("GET",uri)).body;expect(detail.reconciliation).toMatchObject({ok:true,subjects:2,entries:2});expect(detail.actualRatings).toBe(false);
    const correction={requestId:crypto.randomUUID(),correctsId:results[0].body.id,reason:"Explicit isolated arithmetic correction; original observation retained.",entries:detail.heads.map((h:any)=>({subject:h.subject,delta:h.rating>1200?-2:2}))};
    const corrected=await admin.request("POST",uri+"/corrections",correction);expect(corrected.status,JSON.stringify(corrected.body)).toBe(200);expect((await admin.request("POST",uri+"/corrections",correction)).body.replayed).toBe(true);
    expect((await admin.request("POST",uri+"/corrections",{...correction,requestId:crypto.randomUUID()})).status).toBe(409);
    detail=(await admin.request("GET",uri)).body;expect(detail.reconciliation).toMatchObject({ok:true,entries:4});expect(detail.history).toHaveLength(2);
    await expect(pool.query("DELETE FROM kd.fixture_rating_settlement WHERE id=$1",[results[0].body.id])).rejects.toMatchObject({code:"P0001"});
    const effects=(await pool.query("SELECT (SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions,(SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards",[p.id])).rows[0];expect(effects).toEqual({completions:0,rewards:0});
    expect((await p.a.request("GET",uri)).status).toBe(403);expect((await admin.request("POST",uri+"/observe",{...body,requestId:crypto.randomUUID(),result:{winner:p.a.player.id}})).status).toBe(400);
    let next=await invite(p.a,p.b,await lobby(p.a));next=(await p.b.request("POST",`/multiplayer/invitations/${next.invitationId}/respond`,{requestId:crypto.randomUUID(),accept:true})).body.lobby;
    for(const client of [p.a,p.b]){const deck=(await client.request("GET","/decks")).body.decks[0];next=(await client.request("POST",`/multiplayer/lobbies/${next.id}/ready`,{requestId:crypto.randomUUID(),revision:next.revision,ready:true,deckId:deck.id,deckRevision:deck.revision})).body;}
    const started=await withMatchEntropy(14,0,()=>p.a.request("POST",`/multiplayer/lobbies/${next.id}/start`,{requestId:crypto.randomUUID(),revision:next.revision}));expect(started.status).toBe(200);const second=started.body.matchId;
    await act(p.a,second,{type:"mulligan",cards:[]});await act(p.b,second,{type:"mulligan",cards:[]});await act(p.a,second,{type:"surrender"});
    const repeat=await admin.request("POST",uri+"/observe",{...body,requestId:crypto.randomUUID(),matchId:second});expect(repeat.status,JSON.stringify(repeat.body)).toBe(409);expect(repeat.body.error.code).toBe("fixture_repeated_roster");
    expect((await admin.request("GET",uri)).body.reconciliation).toMatchObject({ok:true,entries:4});
  });
});
