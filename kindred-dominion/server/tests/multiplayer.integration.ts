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
  async register(starter=true){await this.request("GET","/session");this.username=`net_${run}_${serial++}`;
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
async function immutableBusiness(strict=false){
  const excluded=strict?["session","rate_bucket"]:["match","match_action","match_request","match_recent_presentation","network_result","network_public_appearance","network_lifecycle","network_event","session","rate_bucket"],rows=(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='kd' ORDER BY tablename")).rows,result:Record<string,string>={};
  for(const {tablename:name} of rows){if(excluded.includes(name))continue;if(!/^[a-z_]+$/.test(name))throw Error("Unexpected application table name");result[name]=(await pool.query(`SELECT md5(coalesce(string_agg(h,',' ORDER BY h),'')) AS h FROM (SELECT md5(to_jsonb(t)::text) h FROM kd.${name} t) q`)).rows[0].h;}return result;
}
beforeAll(async()=>{await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);await publishContent(pool,currentOwnerContent(),"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");app=await createApi(config,pool);admin=await new Client().register(false);await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[admin.player.id]);await publish("shop",DEFAULT_SHOP);await publish("economy",DEFAULT_ECONOMY);await publish("starters",{...structuredClone(DEFAULT_STARTERS),recipeVersion:"private-network-inactive-"+run});});
afterAll(async()=>{await app?.close();await pool.end();});

describe.sequential("Private authoritative Classic multiplayer",()=>{
  it("negotiates only the pinned response pack while preserving command receipts, membership and legacy clients",async()=>{
    const p=await pair(),input=command(p.va,{type:"mulligan",cards:[]}),path=`/multiplayer/matches/${p.id}/actions`,headers={"x-kindred-content-version":p.va.contentVersion};
    const compact=await p.a.request("POST",path,input,headers);expect(compact.status).toBe(200);expect(compact.body.content).toBeUndefined();expect(compact.body.contentVersion).toBe(p.va.contentVersion);expect(compact.body.ack.replayed).toBe(false);
    const before=(await pool.query("SELECT revision,record FROM kd.match WHERE id=$1",[p.id])).rows[0];
    for(const hint of [headers,{}, {"x-kindred-content-version":"unknown-immutable-version"}]){
      const retry=await p.a.request("POST",path,input,hint);expect(retry.status).toBe(200);expect(retry.body.ack).toEqual({...compact.body.ack,replayed:true});expect(retry.body.contentVersion).toBe(p.va.contentVersion);
      if(hint["x-kindred-content-version"]===p.va.contentVersion)expect(retry.body.content).toBeUndefined();else expect(retry.body.content).toEqual(p.va.content);
      expect((await pool.query("SELECT revision,record FROM kd.match WHERE id=$1",[p.id])).rows[0]).toEqual(before);
    }
    expect((await p.b.request("POST",path,input,headers)).status).toBe(403);expect((await new Client().register(false).then(c=>c.request("POST",path,input,headers))).status).toBe(404);
    expect((await pool.query("SELECT count(*)::int n FROM kd.match_request WHERE match_id=$1",[p.id])).rows[0].n).toBe(1);
  });
  it("keeps activation disabled by default and rejects unsupported rosters, teams, assignment and private rules",async()=>{
    const c=await new Client().register();await app.close();app=await createApi({...config,privateMultiplayer:false},pool);
    expect((await c.request("GET","/multiplayer/capabilities")).body).toMatchObject({enabled:false,public:false});expect((await c.request("GET","/multiplayer/lobbies")).status).toBe(404);await app.close();app=await createApi(config,pool);
    for(const change of [{participantCount:4},{teams:"shared"},{assignment:"player-selected"},{rulesetRef:{...ref,contentVersion:"unpublished-private-content"}},{rulesetRef:{...ref,revision:2}},{seed:3}])expect((await c.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref,...change})).status).toBe(400);
    const rules=await c.request("GET","/multiplayer/rulesets");expect(rules.status,JSON.stringify(rules.body)).toBe(200);expect(rules.body.rulesets.some((r:any)=>r.ref.id==="classic"&&r.supported)).toBe(true);
  });
  it("persists invitations, authenticates recipients and deduplicates creation and seat claims",async()=>{
    const a=await new Client().register(),b=await new Client().register(),outside=await new Client().register(false),key=crypto.randomUUID(),input={requestId:key,rulesetRef:ref};
    let l=(await a.request("POST","/multiplayer/lobbies",input)).body;expect((await a.request("POST","/multiplayer/lobbies",input)).body).toMatchObject({id:l.id,replayed:true});expect((await a.request("POST","/multiplayer/lobbies",{...input,participantCount:2,assignment:"registration-order",teams:"independent"})).status).toBe(200);
    expect((await outside.request("GET",`/multiplayer/lobbies/${l.id}`)).status).toBe(404);expect((await b.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:outside.username})).status).toBe(404);
    l=await invite(a,b,l);const response={requestId:crypto.randomUUID(),accept:true};expect((await outside.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,response)).status).toBe(404);
    const accepted=await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,response);expect(accepted.status,JSON.stringify(accepted.body)).toBe(200);expect(accepted.body.lobby.participants).toHaveLength(2);
    expect((await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,response)).body).toMatchObject({replayed:true,status:"accepted"});
    expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE lobby_id=$1",[l.id])).rows[0].n).toBe(2);
    expect((await a.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:accepted.body.lobby.revision})).status).toBe(400);
    expect((await a.request("POST",`/multiplayer/lobbies/${l.id}/cancel`,{requestId:crypto.randomUUID(),revision:l.revision})).status).toBe(409);
  });
  it("enforces blocks, expiration, cancellation and closed invitation recovery without late entry",async()=>{
    const a=await new Client().register(),b=await new Client().register();let l=await lobby(a);
    await pool.query("INSERT INTO kd.trading_block(blocker_id,blocked_id) VALUES($1,$2)",[b.player.id,a.player.id]);expect((await a.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:b.username})).status).toBe(400);await pool.query("DELETE FROM kd.trading_block WHERE blocker_id=$1 AND blocked_id=$2",[b.player.id,a.player.id]);
    l=await invite(a,b,l);await pool.query("UPDATE kd.match_invitation SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[l.invitationId]);const input={requestId:crypto.randomUUID(),accept:true};expect((await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,input)).status).toBe(410);expect((await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,input)).status).toBe(410);
    expect((await pool.query("SELECT status FROM kd.match_invitation WHERE id=$1",[l.invitationId])).rows[0].status).toBe("expired");
    l=await invite(a,b,l);const cancel={requestId:crypto.randomUUID(),revision:l.revision};expect((await a.request("POST",`/multiplayer/lobbies/${l.id}/cancel`,cancel)).body.status).toBe("cancelled");expect((await a.request("POST",`/multiplayer/lobbies/${l.id}/cancel`,cancel)).body.replayed).toBe(true);expect((await b.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,{requestId:crypto.randomUUID(),accept:true})).status).toBe(409);
  });
  it("projects each participant's hand and denies legacy owner, diagnostic, replay and foreign-account bypasses",async()=>{
    const p=await pair(),outside=await new Client().register(false),stored=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[p.id])).rows[0];
    for(const [view,seat] of [[p.va,0],[p.vb,1]] as const){expect(view.viewer).toBe(seat);expect(view.hand.map((c:any)=>c.id)).toEqual(stored.state.players[seat].hand);for(const field of ["state","record","seed","rng","decks"])expect(view).not.toHaveProperty(field);
      for(const hidden of [...stored.state.players[1-seat].hand,...stored.state.players[1-seat].draw])expect(JSON.stringify(view)).not.toContain(JSON.stringify(hidden));expect(view.participantPresentations[1-seat].cosmetics).toEqual({});}
    for(const c of [p.a,p.b,outside])for(const suffix of ["","/replay","/recent-presentation"])expect((await c.request("GET",`/matches/${p.id}${suffix}`)).status).toBe(404);
    await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[p.a.player.id]);expect((await p.a.request("GET",`/developer/matches/${p.id}/diagnostics`)).status).toBe(404);
    expect((await outside.request("GET",`/multiplayer/matches/${p.id}?afterRevision=0`)).status).toBe(404);expect((await p.b.request("GET",`/multiplayer/matches/${p.id}`,undefined,{origin:"https://foreign.example"})).status).toBe(403);
    expect((await p.a.request("GET","/matches")).body.matches.some((m:any)=>m.id===p.id)).toBe(false);
    const unknown=new Client();await unknown.request("GET","/session");expect((await unknown.request("GET",`/multiplayer/matches/${p.id}`)).status).toBe(401);
  });
  it("serializes commands, validates explicit actors and recovers exact retries after service restart",async()=>{
    const p=await pair(),ba=command(p.va,{type:"mulligan",cards:[]}),bb=command(p.vb,{type:"mulligan",cards:[]});
    expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,{...ba,participantId:p.vb.participantId})).status).toBe(403);
    expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,{...ba,requestId:crypto.randomUUID(),action:{type:"mulligan",cards:[p.vb.hand[0].id]}})).status).toBe(400);
    expect((await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,{...ba,requestId:crypto.randomUUID(),action:{type:"pass",player:1}})).status).toBe(400);
    const raced=await Promise.all([p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,ba),p.b.request("POST",`/multiplayer/matches/${p.id}/actions`,bb)]);expect(raced.map(r=>r.status).sort()).toEqual([200,409]);
    const winner=raced[0].status===200?p.a:p.b,body=raced[0].status===200?ba:bb,loser=winner===p.a?p.b:p.a;
    await act(loser,p.id,{type:"mulligan",cards:[]});await app.close();app=await createApi(config,pool);
    const before=(await pool.query("SELECT md5(state::text) h,revision FROM kd.match WHERE id=$1",[p.id])).rows[0];const retry=await winner.request("POST",`/multiplayer/matches/${p.id}/actions`,body);expect(retry.status,JSON.stringify(retry.body)).toBe(200);expect(retry.body.ack).toMatchObject({replayed:true,acceptedRevision:1});
    expect((await pool.query("SELECT md5(state::text) h,revision FROM kd.match WHERE id=$1",[p.id])).rows[0]).toEqual(before);
    expect((await winner.request("POST",`/multiplayer/matches/${p.id}/actions`,{...body,action:{type:"pass"}})).status).toBe(409);
    expect((await loser.request("POST",`/multiplayer/matches/${p.id}/actions`,{...body,participantId:loser===p.a?p.va.participantId:p.vb.participantId})).status).toBe(409);
    expect((await pool.query("SELECT count(*)::int n FROM kd.match_action WHERE match_id=$1",[p.id])).rows[0].n).toBe(2);
    expect((await p.a.request("POST",`/multiplayer/lobbies/${p.lobby.id}/ready`,{requestId:crypto.randomUUID(),revision:p.lobby.revision,ready:false})).status).toBe(409);
  });
  it("completes a genuine two-account Classic match once, verifies replay and preserves every unrelated business relation",async()=>{
    const p=await pair();await playing(p);const before=await immutableBusiness();let plays=0;
    for(let i=0;i<5;i++){const va=(await p.a.request("GET",`/multiplayer/matches/${p.id}`)).body,c=va.active===0?p.a:p.b,view=(await c.request("GET",`/multiplayer/matches/${p.id}`)).body;if(view.status==="finished")break;if(view.legalActions.length){await act(c,p.id,view.legalActions[0]);plays++;}else await act(c,p.id,{type:"pass"});}
    expect(plays).toBeGreaterThan(0);let final:any,last:any,lastClient:Client=p.a;
    for(let i=0;i<3;i++){const va=(await p.a.request("GET",`/multiplayer/matches/${p.id}`)).body;if(va.status==="finished"){final=va;break;}lastClient=va.active===0?p.a:p.b;const v=(await lastClient.request("GET",`/multiplayer/matches/${p.id}`)).body;last=command(v,{type:"pass"});const r=await lastClient.request("POST",`/multiplayer/matches/${p.id}/actions`,last);expect(r.status,JSON.stringify(r.body)).toBe(200);final=r.body;}
    expect(final.status).toBe("finished");const retry=await lastClient.request("POST",`/multiplayer/matches/${p.id}/actions`,last);expect(retry.body.ack.replayed).toBe(true);
    const stored=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[p.id])).rows[0];validateRecord(stored.record);expect(replayAt(stored.record,stored.record.actions.length).state.result).toEqual(stored.state.result);
    const other=(await p.b.request("GET",`/multiplayer/matches/${p.id}`)).body;expect(other.result).toEqual(final.result);expect(other.score).toEqual(final.score);
    expect((await pool.query("SELECT count(*)::int n FROM kd.network_result WHERE match_id=$1",[p.id])).rows[0].n).toBe(1);
    const lifecycle=(await pool.query("SELECT status,turn_revision,result FROM kd.network_lifecycle WHERE match_id=$1",[p.id])).rows[0];
    expect(lifecycle).toMatchObject({status:"finished",turn_revision:final.revision,result:{...stored.state.result,source:"engine",engineRecordComplete:true}});
    expect((await pool.query("SELECT type FROM kd.network_event WHERE match_id=$1 ORDER BY revision,created_at,id",[p.id])).rows.map(r=>r.type)).toEqual(["initialized","engine-completed"]);
    expect((await pool.query("SELECT count(*)::int n FROM kd.match_reward WHERE match_id=$1",[p.id])).rows[0].n).toBe(0);expect((await pool.query("SELECT count(*)::int n FROM kd.match_completion WHERE match_id=$1",[p.id])).rows[0].n).toBe(0);const preserved=await immutableBusiness();expect(preserved,"Changed relations: "+Object.keys(before).filter(name=>before[name]!==preserved[name]).join(", ")).toEqual(before);
    await expect(pool.query("UPDATE kd.match_participant SET seat=seat+1 WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"P0001"});await expect(pool.query("DELETE FROM kd.network_result WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"P0001"});
  });
  it("freezes accepted decks and checks stale ready revisions and owned quantities again at start",async()=>{
    const p=await pair(),snapshot=(await pool.query("SELECT decks,config,record FROM kd.match WHERE id=$1",[p.id])).rows[0],deck=(await p.a.request("GET","/decks")).body.decks[0];
    const changed=await p.a.request("PUT",`/decks/${deck.id}`,{...documentOf(deck),name:"Edited after private match acceptance",revision:deck.revision});expect(changed.status,JSON.stringify(changed.body)).toBe(200);expect((await pool.query("SELECT decks,config,record FROM kd.match WHERE id=$1",[p.id])).rows[0]).toEqual(snapshot);
    const c=await new Client().register(),d=await new Client().register();let l=await invite(c,d,await lobby(c));l=(await d.request("POST",`/multiplayer/invitations/${l.invitationId}/respond`,{requestId:crypto.randomUUID(),accept:true})).body.lobby;
    for(const client of [c,d]){const owned=(await client.request("GET","/decks")).body.decks[0];l=(await client.request("POST",`/multiplayer/lobbies/${l.id}/ready`,{requestId:crypto.randomUUID(),revision:l.revision,ready:true,deckId:owned.id,deckRevision:owned.revision})).body;}
    const old=(await d.request("GET","/decks")).body.decks[0],edit=await d.request("PUT",`/decks/${old.id}`,{...documentOf(old),name:"Changed after readiness",revision:old.revision});expect(edit.status).toBe(200);
    const stale=await c.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision});expect(stale.status).toBe(409);expect(stale.body.error.code).toBe("stale_deck");
    l=(await d.request("POST",`/multiplayer/lobbies/${l.id}/ready`,{requestId:crypto.randomUUID(),revision:l.revision,ready:true,deckId:old.id,deckRevision:edit.body.revision})).body;
    const card=currentOwnerContent().cards.find(c=>c.id==="n001")!,withdraw=await admin.request("POST","/admin/inventory",{playerId:d.player.id,idempotencyKey:crypto.randomUUID(),source:"Declared ownership loss before private match start",changes:[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity:-1}]});expect(withdraw.status,JSON.stringify(withdraw.body)).toBe(200);
    const start=await c.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision});expect(start.status).toBe(400);expect(start.body.error.code).toBe("illegal_deck");expect(start.body.error.message).not.toContain(card.name);expect(start.body.error.message).not.toContain(card.collectible!.gameplayId.toUpperCase());expect(start.body.error.message).not.toContain("owned 0");expect((await c.request("GET",`/multiplayer/lobbies/${l.id}`)).body.status).toBe("open");
  });
  it("denies expired sessions even on unchanged projections and enforces account-scoped write rates",async()=>{
    const p=await pair();await pool.query("UPDATE kd.session SET expires_at=clock_timestamp()-interval '1 second' WHERE player_id=$1",[p.b.player.id]);expect((await p.b.request("GET",`/multiplayer/matches/${p.id}?afterRevision=0`)).status).toBe(401);expect((await p.a.request("GET",`/multiplayer/matches/${p.id}?afterRevision=0`)).body.unchanged).toBe(true);
    const c=await new Client().register(false);for(let i=0;i<60;i++)expect((await c.request("POST","/multiplayer/lobbies",{})).status).toBe(400);expect((await c.request("POST","/multiplayer/lobbies",{})).status).toBe(429);
  });
  it("starts concurrently exactly once for both repeated and conflicting operation identifiers",async()=>{
    for(const sameKey of [true,false]){
      const p=await readyLobby(),input={requestId:crypto.randomUUID(),revision:p.lobby.revision};
      expect((await p.b.request("POST",`/multiplayer/lobbies/${p.lobby.id}/start`,input)).status).toBe(403);
      const results=await Promise.all([p.a.request("POST",`/multiplayer/lobbies/${p.lobby.id}/start`,input),p.a.request("POST",`/multiplayer/lobbies/${p.lobby.id}/start`,sameKey?input:{...input,requestId:crypto.randomUUID()})]);
      expect(results.map(r=>r.status).sort()).toEqual(sameKey?[200,200]:[200,409]);const committed=results.find(r=>r.status===200)!.body;
      if(sameKey)expect(results[0].body.matchId).toBe(results[1].body.matchId);
      expect((await pool.query("SELECT count(*)::int n FROM kd.network_match WHERE lobby_id=$1",[p.lobby.id])).rows[0].n).toBe(1);expect((await pool.query("SELECT count(*)::int n FROM kd.match_participant WHERE match_id=$1",[committed.matchId])).rows[0].n).toBe(2);
    }
  });
  it("uses both actors for read-only previews, small resyncs and public Last Move without hand or diagnostic leakage",async()=>{
    const p=await pair(true);await playing(p);
    for(const [client,seat]of [[p.a,0],[p.b,1]]as const){
      const view=(await client.request("GET",`/multiplayer/matches/${p.id}`)).body;expect(view.active).toBe(seat);expect(view.legalActions.length).toBeGreaterThan(0);const action=view.legalActions[0],before=await immutableBusiness(true),state=(await pool.query("SELECT state FROM kd.match WHERE id=$1",[p.id])).rows[0].state;
      const options=await client.request("POST",`/multiplayer/matches/${p.id}/placement-options`,{revision:view.revision,card:action.card});expect(options.status,JSON.stringify(options.body)).toBe(200);expect(options.body.destinations.some((d:any)=>d.row===action.row&&d.col===action.col&&d.legal)).toBe(true);
      const preview=await client.request("POST",`/multiplayer/matches/${p.id}/preview`,{revision:view.revision,action});expect(preview.status,JSON.stringify(preview.body)).toBe(200);expect(preview.body).toMatchObject({schema:1,matchId:p.id,revision:view.revision});
      for(const hidden of [...state.players[1-seat].hand,...state.players[1-seat].draw])expect(JSON.stringify({options:options.body,preview:preview.body})).not.toContain(JSON.stringify(hidden));
      expect((await client.request("POST",`/multiplayer/matches/${p.id}/placement-options`,{revision:view.revision,card:state.players[1-seat].hand[0]})).status).toBe(400);expect(await immutableBusiness(true)).toEqual(before);
      const moved=await act(client,p.id,action),peer=seat===0?p.b:p.a,delta=await peer.request("GET",`/multiplayer/matches/${p.id}?afterRevision=${view.revision}`);expect(delta.status).toBe(200);expect(delta.body.content).toBeUndefined();expect(delta.body.revision).toBe(moved.revision);expect(delta.body.resolution).toMatchObject({fromRevision:view.revision,toRevision:moved.revision});
      const history=await peer.request("GET",`/multiplayer/matches/${p.id}/recent-presentation?revision=${moved.revision}`);expect(history.status).toBe(200);expect(history.body.moves.length).toBeGreaterThan(0);expect((await peer.request("POST",`/multiplayer/matches/${p.id}/preview`,{revision:view.revision,action})).status).toBe(409);
    }
    const current=(await p.a.request("GET",`/multiplayer/matches/${p.id}`)).body,before=(await pool.query("SELECT revision,md5(state::text) h FROM kd.match WHERE id=$1",[p.id])).rows[0],large=await p.a.request("POST",`/multiplayer/matches/${p.id}/actions`,{...command(current,{type:"pass"}),unsupported:"x".repeat(256*1024)});expect(large.status).toBe(413);expect((await pool.query("SELECT revision,md5(state::text) h FROM kd.match WHERE id=$1",[p.id])).rows[0]).toEqual(before);
  });
  it("discloses only observed public artwork, retains original match asset access after reviewed corrections and denies outsiders",async()=>{
    const fixtures=cosmeticFixtures(path.resolve(".local/v17de/appearance-fixture-"+run));await app.close();app=await createApi({...config,root:fixtures.root},pool);
    try{
      await publish("shop",fixtures.shop);const original=fixtures.shop.cosmetics.find(c=>c.id==="fixture-nature-art-n001")!.asset!,replacement=fixtures.shop.cosmetics.find(c=>c.id==="fixture-fox-b")!.asset!;
      const p=await pair(true,async a=>{
        const active=(await currentEconomy(pool,config))!;await transaction(pool,c=>moveCurrency(c,a.player.id,"network-cosmetic-fixture:"+crypto.randomUUID(),{aether:5000},{type:"integration-fixture",reason:"Declared isolated public appearance visibility fixture",origin:"administrator",actorId:admin.player.id,configVersion:active.id},active.rules));
        const quote=await a.request("POST","/shop/quotes",{productId:"fixture-kindred-artwork"});expect(quote.status,JSON.stringify(quote.body)).toBe(200);const bought=await a.request("POST","/shop/purchases",{quoteId:quote.body.id,idempotencyKey:crypto.randomUUID()});expect(bought.status,JSON.stringify(bought.body)).toBe(200);
        for(const card of currentOwnerContent().cards.filter(c=>c.kindred==="Nature"))expect((await a.request("POST",`/cosmetics/equipment/${card.id}`,{cosmeticId:"fixture-nature-art-"+card.id})).status).toBe(200);
      });
      expect(Object.keys(p.va.participantPresentations[0].cosmetics)).toHaveLength(30);expect(p.vb.participantPresentations[0].cosmetics).toEqual({});
      const assetPath=`/appearances/${original.id}/${original.revision}`;expect((await p.a.request("GET",assetPath)).status).toBe(200);expect((await p.b.request("GET",assetPath)).status).toBe(404);
      await playing(p);const current=(await p.a.request("GET",`/multiplayer/matches/${p.id}`)).body,action=current.legalActions[0],shown=current.hand.find((c:any)=>c.id===action.card).definitionId;await act(p.a,p.id,action);
      const peer=(await p.b.request("GET",`/multiplayer/matches/${p.id}`)).body;expect(Object.keys(peer.participantPresentations[0].cosmetics)).toEqual([shown]);expect((await p.b.request("GET",assetPath)).status).toBe(200);
      const outsider=await new Client().register(false);expect((await outsider.request("GET",assetPath)).status).toBe(404);
      const corrected=structuredClone(fixtures.shop);for(const cosmetic of corrected.cosmetics)if(cosmetic.id.startsWith("fixture-nature-art-")){cosmetic.asset=replacement;cosmetic.enabled=false;cosmetic.status="archived";}const product=corrected.products.find(p=>p.id==="fixture-kindred-artwork")!;product.enabled=false;product.status="archived";await publish("shop",corrected);
      const after=(await p.b.request("GET",`/multiplayer/matches/${p.id}`)).body;expect(after.participantPresentations[0].cosmetics[shown]).toBe(peer.participantPresentations[0].cosmetics[shown]);expect((await p.a.request("GET",assetPath)).status).toBe(200);expect((await p.b.request("GET",assetPath)).status).toBe(200);expect((await outsider.request("GET",assetPath)).status).toBe(404);
      expect((await pool.query("SELECT min(first_revision)::int first FROM kd.network_public_appearance WHERE match_id=$1 AND kind='alternate_art'",[p.id])).rows[0].first).toBeGreaterThan(0);await expect(pool.query("DELETE FROM kd.network_public_appearance WHERE match_id=$1",[p.id])).rejects.toMatchObject({code:"P0001"});
    }finally{await publish("shop",DEFAULT_SHOP);await app.close();app=await createApi(config,pool);}
  });
});
