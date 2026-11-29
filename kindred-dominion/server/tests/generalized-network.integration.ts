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
import {privateExecutionTemplate} from "../../tests/helpers/private-execution-template";
import {validateStoredMatchReplay} from "../replay-integrity";
import {advancePrivateComputer} from "../generalized-ai";
import {choosePrivateBasicAi} from "../../src/multiplayer/observation-v1";

const base=readConfig();if(base.environment!=="integration")throw Error("Generalized network integration requires a registered disposable target.");
const config={...base,privateMultiplayer:true},pool=database(config),run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),ref={contentVersion:currentOwnerContent().id,id:"classic",revision:1};
const basic=[...Array<string>(3).fill("n001"),...["n002","n003","n004","n008","n009","n010"].flatMap(id=>[id,id])];
let app:Awaited<ReturnType<typeof createApi>>,admin:Client,serial=0;
class Client{
  cookie="";csrf="";player:any;username="";deck:any;ip=`127.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}`;
  async request(method:string,path:string,payload?:unknown,headers:Record<string,string>={}){
    const r=await app.inject({method:method as any,url:"/api"+path,remoteAddress:this.ip,headers:{origin:config.origin,cookie:this.cookie,"x-csrf-token":this.csrf,...headers},...(payload===undefined?{}:{payload:payload as any})});
    const cookie=r.headers["set-cookie"];if(cookie)this.cookie=(Array.isArray(cookie)?cookie[0]:cookie).split(";")[0];
    const body=r.headers["content-type"]?.includes("json")?r.json():null;if(body?.csrf)this.csrf=body.csrf;if(body?.player)this.player=body.player;return {status:r.statusCode,body};
  }
  async register(withDeck=true){await this.request("GET","/session");this.username=`gen_${run}_${serial++}`;
    const created=await this.request("POST","/accounts",{username:this.username,email:this.username+"@example.test",password,displayName:"Disposable generalized participant "+serial});expect(created.status,JSON.stringify(created.body)).toBe(201);
    if(withDeck){
      const start=await this.request("POST","/starting-collection",{kindred:"Nature",idempotencyKey:crypto.randomUUID()});expect(start.status,JSON.stringify(start.body)).toBe(200);
      const changes=[...new Set(basic)].map(id=>{const card=currentOwnerContent().cards.find(c=>c.id===id)!;return {editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity:basic.filter(c=>c===id).length};});
      const grant=await admin.request("POST","/admin/inventory",{playerId:this.player.id,idempotencyKey:crypto.randomUUID(),source:"Isolated provisional generalized mechanics owned-deck fixture",changes});expect(grant.status,JSON.stringify(grant.body)).toBe(200);
      const deck=await this.request("POST","/decks",{name:"Owned basic private formation",cards:basic,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(deck.status,JSON.stringify(deck.body)).toBe(201);this.deck=deck.body;
    }return this;
  }
}
async function publish(domain:string,document:unknown){const active=await selectedConfiguration(pool,domain as any),draft=await admin.request("POST",`/admin/configuration/${domain}/drafts`,{document});expect(draft.status,JSON.stringify(draft.body)).toBe(200);const r=await admin.request("POST",`/admin/configuration/${domain}/drafts/${draft.body.id}/publish`,{revision:1,expectedActiveId:active?.id??null,reason:"Declared isolated generalized networking fixture"});expect(r.status,JSON.stringify(r.body)).toBe(200);}
async function create(host:Client,t=privateExecutionTemplate()){
  const r=await host.request("POST","/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref,participantCount:t.participantCount,teams:t.policy.territory==="shared-team-v1"?"shared":"independent",assignment:t.assignment.kind,timing:"casual",privateExecution:t});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;
}
async function view(c:Client,id:string){const r=await c.request("GET",`/multiplayer/matches/${id}`);expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function command(c:Client,id:string,action:unknown){const v=await view(c,id),b={schema:1,participantId:v.participantId,requestId:crypto.randomUUID(),expectedRevision:v.revision,action},r=await c.request("POST",`/multiplayer/matches/${id}/actions`,b);expect(r.status,JSON.stringify(r.body)).toBe(200);return {v:r.body,b};}
async function ready(c:Client,l:any){const r=await c.request("POST",`/multiplayer/lobbies/${l.id}/ready`,{requestId:crypto.randomUUID(),revision:l.revision,ready:true,deckId:c.deck.id,deckRevision:c.deck.revision});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function claim(host:Client,c:Client,l:any){const invite=await host.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:c.username});expect(invite.status,JSON.stringify(invite.body)).toBe(200);const response=await c.request("POST",`/multiplayer/invitations/${invite.body.invitationId}/respond`,{requestId:crypto.randomUUID(),accept:true});expect(response.status,JSON.stringify(response.body)).toBe(200);return response.body.lobby;}
async function group(count:number,rows:number,cols:number,teams:number){
  const clients=[];for(let n=0;n<count;n++)clients.push(await new Client().register());let l=await create(clients[0],privateExecutionTemplate(count,rows,cols,teams));
  for(const c of clients.slice(1))l=await claim(clients[0],c,l);for(const c of clients)l=await ready(c,l);
  const start=await clients[0].request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision});expect(start.status,JSON.stringify(start.body)).toBe(200);
  return {clients,l:start.body,id:start.body.matchId};
}
beforeAll(async()=>{await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);await publishContent(pool,currentOwnerContent(),"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");app=await createApi(config,pool);admin=await new Client().register(false);await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[admin.player.id]);await publish("shop",DEFAULT_SHOP);await publish("economy",DEFAULT_ECONOMY);await publish("starters",{...structuredClone(DEFAULT_STARTERS),recipeVersion:"private-generalized-"+run});});
afterAll(async()=>{await app?.close();await pool.end();});

it("retains generalized authority and recovery with an exact immutable response-pack hint",async()=>{
  const p=await group(2,3,5,0),a=p.clients[0],v=await view(a,p.id),input={schema:1,participantId:v.participantId,requestId:crypto.randomUUID(),expectedRevision:v.revision,action:{type:"mulligan",cards:[]}},path=`/multiplayer/matches/${p.id}/actions`;
  const result=await a.request("POST",path,input,{"x-kindred-content-version":v.contentVersion});expect(result.status).toBe(200);expect(result.body.content).toBeUndefined();expect(result.body.contentVersion).toBe(v.contentVersion);
  const retry=await a.request("POST",path,input);expect(retry.status).toBe(200);expect(retry.body.ack).toEqual({...result.body.ack,replayed:true});expect(retry.body.content).toEqual(v.content);
  expect((await p.clients[1].request("POST",path,input,{"x-kindred-content-version":v.contentVersion})).status).toBe(403);
  expect((await pool.query("SELECT count(*)::int n FROM kd.match_request WHERE match_id=$1",[p.id])).rows[0].n).toBe(1);
});

describe.sequential("Authenticated generalized execution in PostgreSQL; browser acceptance remains separate",()=>{
  it("closes filled human invitations and renews human approval after a computer deck changes",async()=>{
    const host=await new Client().register(),guest=await new Client().register(),outside=await new Client().register(false),t=privateExecutionTemplate(4,3,5,2);t.controllers=["human","human","computer","computer"];let l=await create(host,t);
    async function invite(username:string){const r=await host.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username});expect(r.status,JSON.stringify(r.body)).toBe(200);l=r.body;return r.body.invitationId;}
    const old=await invite(outside.username),accepted=await invite(guest.username),joined=await guest.request("POST",`/multiplayer/invitations/${accepted}/respond`,{requestId:crypto.randomUUID(),accept:true});expect(joined.status,JSON.stringify(joined.body)).toBe(200);l=joined.body.lobby;
    expect((await pool.query("SELECT status FROM kd.match_invitation WHERE id=$1",[old])).rows[0].status).toBe("cancelled");expect((await outside.request("POST",`/multiplayer/invitations/${old}/respond`,{requestId:crypto.randomUUID(),accept:true})).status).toBe(409);
    expect((await host.request("POST",`/multiplayer/lobbies/${l.id}/invitations`,{requestId:crypto.randomUUID(),revision:l.revision,username:outside.username})).body.error.code).toBe("no_human_slot");
    l=await ready(host,l);l=await ready(guest,l);
    for(const seat of [2,3]){const r=await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat,deckId:host.deck.id,deckRevision:host.deck.revision});expect(r.status,JSON.stringify(r.body)).toBe(200);l=r.body;expect(l.participants.filter((p:any)=>p.controller==="human").every((p:any)=>!p.ready)).toBe(true);}
    l=await ready(host,l);l=await ready(guest,l);const changed=await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat:2,deckId:host.deck.id,deckRevision:host.deck.revision});expect(changed.status,JSON.stringify(changed.body)).toBe(200);l=changed.body;
    expect(l.participants.filter((p:any)=>p.controller==="human").every((p:any)=>!p.ready)).toBe(true);expect((await host.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision})).body.error.code).toBe("roster_not_ready");
    l=await ready(host,l);l=await ready(guest,l);const started=await host.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision});expect(started.status,JSON.stringify(started.body)).toBe(200);
    expect((await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:started.body.revision,seat:2,deckId:host.deck.id,deckRevision:host.deck.revision})).status).toBe(409);
  });
  it("rejects malformed private geometry, unowned AI sources, unsupported cards and foreign controller setup without creating an execution",async()=>{
    const host=await new Client().register(),other=await new Client().register(),t=privateExecutionTemplate(2,3,5,0),body={requestId:crypto.randomUUID(),rulesetRef:ref,participantCount:2,teams:"independent",assignment:"registration-order",timing:"casual",privateExecution:t};
    const count=async()=>(await pool.query("SELECT count(*)::int n FROM kd.match WHERE player_id=$1",[host.player.id])).rows[0].n,before=await count();
    for(const template of [{...t,controllers:["computer","human"]},{...t,topology:{...t.topology,seats:[t.topology.seats[0],t.topology.seats[0]]}},{...t,policy:{...t.policy,timing:"deadline-v1"}},{...t,runCommand:"forbidden"}])expect((await host.request("POST","/multiplayer/lobbies",{...body,requestId:crypto.randomUUID(),privateExecution:template})).status).toBe(400);
    const ai=privateExecutionTemplate(2,3,5,0);ai.controllers[1]="computer";let l=await create(host,ai);
    expect((await other.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat:1,deckId:other.deck.id,deckRevision:other.deck.revision})).status).toBe(404);
    expect((await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat:1,deckId:other.deck.id,deckRevision:other.deck.revision})).status).toBe(404);
    expect((await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat:0,deckId:host.deck.id,deckRevision:host.deck.revision})).status).toBe(400);
    const original=(await host.request("GET","/decks")).body.decks.find((d:any)=>d.id!==host.deck.id);expect(original).toBeTruthy();
    const invalid=await host.request("POST",`/multiplayer/lobbies/${l.id}/ready`,{requestId:crypto.randomUUID(),revision:l.revision,ready:true,deckId:original.id,deckRevision:original.revision});expect(invalid.status).toBe(400);expect(invalid.body.error.code).toBe("unsupported_private_cards");
    expect(await count()).toBe(before);expect((await host.request("GET",`/multiplayer/lobbies/${l.id}`)).body.status).toBe("open");
  });
  it("revalidates the AI source's actual owned quantities at start and keeps a failed roster recoverable",async()=>{
    const host=await new Client().register(),t=privateExecutionTemplate(2,3,5,0);t.controllers[1]="computer";let l=await create(host,t);
    const computer=await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat:1,deckId:host.deck.id,deckRevision:host.deck.revision});expect(computer.status,JSON.stringify(computer.body)).toBe(200);l=await ready(host,computer.body);
    const card=currentOwnerContent().cards.find(c=>c.id==="n001")!,removed=await admin.request("POST","/admin/inventory",{playerId:host.player.id,idempotencyKey:crypto.randomUUID(),source:"Declared isolated loss of source ownership before virtual computer acceptance",changes:[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity:-2}]});expect(removed.status,JSON.stringify(removed.body)).toBe(200);
    const start=await host.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision});expect(start.status).toBe(400);expect(start.body.error.code).toBe("participant_deck_not_ready");
    expect((await host.request("GET",`/multiplayer/lobbies/${l.id}`)).body).toMatchObject({status:"open",matchId:null});expect((await pool.query("SELECT match_id,accepted_snapshot FROM kd.match_participant WHERE lobby_id=$1",[l.id])).rows.every(p=>p.match_id===null&&p.accepted_snapshot===null)).toBe(true);
  });
  it("checks real persisted roster, content and receipt relations and rejects separately injected corrupted archive reads",async()=>{
    const g=await group(2,3,5,0);await command(g.clients[0],g.id,{type:"mulligan",cards:[]});const row=(await pool.query("SELECT id,record FROM kd.match WHERE id=$1",[g.id])).rows[0];
    expect(await validateStoredMatchReplay(pool,row)).toMatchObject({family:"generalized-private-v1",engineComplete:false});
    for(const fault of ["accepted-deck","command-receipt","initialization","content","premature-result"]){
      // Read faults exercise imported/archive corruption; actual immutable rows
      // and triggers are never disabled or edited to fabricate acceptance.
      const corrupted={query:async(sql:string,params:any[])=>{const result=await pool.query(sql,params);let rows=structuredClone(result.rows);
        if(fault==="accepted-deck"&&sql.startsWith("SELECT * FROM kd.match_participant"))rows[0].accepted_snapshot.cards.pop();
        if(fault==="command-receipt"&&sql.startsWith("SELECT * FROM kd.match_request"))rows[0].fingerprint="0".repeat(64);
        if(fault==="initialization"&&sql.startsWith("SELECT m.*,n.engine_family"))rows[0].network_initialization.templateChecksum="0".repeat(64);
        if(fault==="content"&&sql.startsWith("SELECT pack,channel"))rows[0].pack.cards[0].name="Corrupted archive definition";
        if(fault==="premature-result"&&sql.startsWith("SELECT * FROM kd.network_result"))rows=[{schema_version:1,eligibility:"private-testing",result:{}}];
        return {...result,rows};}};
      await expect(validateStoredMatchReplay(corrupted as any,row),fault).rejects.toThrow();
    }
    expect(await validateStoredMatchReplay(pool,row)).toMatchObject({engineComplete:false});
  });
  it.each([[4,3,5,2],[4,5,7,2],[6,5,9,0],[10,10,10,0]])("executes %i participants on %ix%i with %i teams through real account commands to one private result",async(count,rows,cols,teams)=>{
    const g=await group(count,rows,cols,teams),byId=new Map<string,Client>();for(const c of g.clients){const v=await view(c,g.id);byId.set(v.participantId,c);expect(v.family).toBe("generalized-private-v1");expect(v.participants).toHaveLength(count);expect(v.board).toHaveLength(rows*cols);expect(v.lifecycle).toBeNull();await command(c,g.id,{type:"mulligan",cards:[]});}
    for(let n=0;n<count;n++){const v=await view(g.clients[0],g.id),c=byId.get(v.activeParticipantId)!,own=await view(c,g.id);expect(own.legalActions.length).toBeGreaterThan(0);await command(c,g.id,own.legalActions[0]);}
    let final:any,last:any,lastClient:Client|undefined;for(let n=0;n<count;n++){const v=await view(g.clients[0],g.id);lastClient=byId.get(v.activeParticipantId)!;const accepted=await command(lastClient,g.id,{type:"pass"});final=accepted.v;last=accepted.b;}
    expect(final.status).toBe("finished");expect(final.result.eligibility).toBe("private-development");for(const c of g.clients)expect((await view(c,g.id)).result).toEqual(final.result);
    const contract=await g.clients[0].request("GET",`/multiplayer/matches/${g.id}/verified-result`);expect(contract.status,JSON.stringify(contract.body)).toBe(200);
    expect(contract.body.contract).toMatchObject({source:"engine",engineRecordComplete:true,engine:{family:"generalized-private-v1"},winner:final.result.winner});expect(contract.body.contract.participants).toHaveLength(count);expect(contract.body.contract.teams).toHaveLength(teams);
    for(const c of g.clients){const permissions=(await c.request("GET",`/multiplayer/matches/${g.id}/observers`)).body;
      expect((await c.request("POST",`/multiplayer/matches/${g.id}/observer-consent`,{requestId:crypto.randomUUID(),revision:permissions.ownConsent.revision,allowed:true})).status).toBe(200);}
    const invitation=await g.clients[0].request("POST",`/multiplayer/matches/${g.id}/observers`,{requestId:crypto.randomUUID(),username:admin.username,minutes:60});expect(invitation.status,JSON.stringify(invitation.body)).toBe(200);
    const publicView=await admin.request("GET",`/multiplayer/matches/${g.id}/observe`);expect(publicView.status,JSON.stringify(publicView.body)).toBe(200);expect(publicView.body).toMatchObject({participantId:null,ownHand:[],legalActions:[],observationRole:"spectator"});
    const stored=(await pool.query("SELECT state,record FROM kd.match WHERE id=$1",[g.id])).rows[0];
    for(const index of [0,Math.floor(stored.record.actions.length/2),stored.record.actions.length]){
      const replay=await admin.request("GET",`/multiplayer/matches/${g.id}/replay?index=${index}`);expect(replay.status,JSON.stringify(replay.body)).toBe(200);expect(replay.body.view.ownHand).toEqual([]);
      for(const field of ["state","record","seed","deals","decks"])expect(replay.body.view).not.toHaveProperty(field);
    }
    for(const p of Object.values(stored.state.participants) as any[])for(const id of [...p.hand,...p.draw])expect(JSON.stringify(publicView.body)).not.toContain(JSON.stringify(id));
    const policy=await admin.request("POST","/admin/fixture-ratings",{requestId:crypto.randomUUID(),reason:"Declared isolated generalized result adapter fixture; no legitimate ratings.",definition:{schema:1,classification:"isolated-development",adapter:"pairwise-provisional-v1",ruleset:ref,competition:teams?"team":"individual",seasonKey:`isolated-${run}-${count}-${rows}-${cols}`,initialRating:1200,kFactor:24,scale:400,rankPolicy:"declared-winner-then-score-v1",engineCompleteOnly:true,humanOnly:true,actualRatings:false}});expect(policy.status,JSON.stringify(policy.body)).toBe(200);
    const observed=await admin.request("POST",`/admin/fixture-ratings/${policy.body.id}/observe`,{requestId:crypto.randomUUID(),matchId:g.id,reason:"Observe actual complete authenticated generalized test result only."});expect(observed.status,JSON.stringify(observed.body)).toBe(200);
    const rating=await admin.request("GET",`/admin/fixture-ratings/${policy.body.id}`);expect(rating.status,JSON.stringify(rating.body)).toBe(200);expect(rating.body.reconciliation).toMatchObject({ok:true,subjects:teams||count,actualRatings:false});
    const duplicate=await lastClient!.request("POST",`/multiplayer/matches/${g.id}/actions`,last);expect(duplicate.body.ack).toMatchObject({replayed:true,acceptedRevision:final.revision});
    const row=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[g.id])).rows[0];expect(row.seed).toBeNull();expect(row.starting_player).toBeNull();expect(row.revision).toBe(count*3);expect(await validateStoredMatchReplay(pool,row)).toMatchObject({family:"generalized-private-v1",engineComplete:true});
    expect((await pool.query("SELECT count(*)::int n FROM kd.network_result WHERE match_id=$1",[g.id])).rows[0].n).toBe(1);expect((await pool.query("SELECT count(*)::int n FROM kd.match_reward WHERE match_id=$1",[g.id])).rows[0].n).toBe(0);expect((await pool.query("SELECT count(*)::int n FROM kd.match_completion WHERE match_id=$1",[g.id])).rows[0].n).toBe(0);
    for(const card of Object.values(row.state.cards) as any[])expect(card.owner).toBe(card.originalParticipantId);
  });
  it("isolates allied hands, raw records, private setup and foreign actors; rejects stale races and survives API restart",async()=>{
    const g=await group(4,3,5,2),outsider=await new Client().register(false),a=g.clients[0],b=g.clients[1],va=await view(a,g.id),vb=await view(b,g.id),row=(await pool.query("SELECT state FROM kd.match WHERE id=$1",[g.id])).rows[0];
    for(const c of g.clients){const v=await view(c,g.id),body=JSON.stringify(v);for(const field of ["state","record","deals","initialization","seed","decks"])expect(v).not.toHaveProperty(field);
      for(const p of Object.values(row.state.participants) as any[])if(p.id!==v.participantId)for(const hidden of [...p.hand,...p.draw])expect(body).not.toContain(hidden);
      for(const c2 of g.clients)expect(body).not.toContain(c2.player.id);
    }
    expect((await outsider.request("GET",`/multiplayer/matches/${g.id}`)).status).toBe(404);expect((await a.request("GET",`/matches/${g.id}/replay`)).status).toBe(404);
    const input={schema:1,participantId:va.participantId,requestId:crypto.randomUUID(),expectedRevision:0,action:{type:"mulligan",cards:[]}};
    expect((await a.request("POST",`/multiplayer/matches/${g.id}/actions`,{...input,participantId:vb.participantId})).status).toBe(403);
    expect((await a.request("POST",`/multiplayer/matches/${g.id}/actions`,{...input,action:{type:"mulligan",cards:[vb.ownHand[0].id]}})).status).toBe(400);
    const candidates=[{client:a,body:input},{client:b,body:{...input,participantId:vb.participantId,requestId:crypto.randomUUID()}}],raced=await Promise.all(candidates.map(candidate=>candidate.client.request("POST",`/multiplayer/matches/${g.id}/actions`,candidate.body)));expect(raced.map(r=>r.status).sort()).toEqual([200,409]);
    const index=raced.findIndex(r=>r.status===200),winner=candidates[index],accepted=raced[index].body;
    await app.close();app=await createApi(config,pool);const before=(await pool.query("SELECT state,revision FROM kd.match WHERE id=$1",[g.id])).rows[0],retry=await winner.client.request("POST",`/multiplayer/matches/${g.id}/actions`,{...winner.body,action:{cards:[],type:"mulligan"}});
    expect(retry.body.ack).toMatchObject({replayed:true,acceptedRevision:1});expect((await pool.query("SELECT state,revision FROM kd.match WHERE id=$1",[g.id])).rows[0]).toEqual(before);expect(accepted.revision).toBe(1);
    const immutable=(await pool.query("SELECT accepted_snapshot FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[g.id])).rows;await expect(pool.query("UPDATE kd.match_participant SET team_id=NULL WHERE match_id=$1",[g.id])).rejects.toMatchObject({code:"P0001"});expect((await pool.query("SELECT accepted_snapshot FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[g.id])).rows).toEqual(immutable);
    expect((await a.request("POST",`/multiplayer/matches/${g.id}/preview`,{revision:accepted.revision,action:{type:"play"}})).body.error.code).toBe("preview_unavailable");
  });
  it("executes persisted computer seats from filtered observations with an independent human and no source ownership grants",async()=>{
    const host=await new Client().register(),t=privateExecutionTemplate(4,3,5,2);t.controllers=["human","computer","computer","computer"];let l=await create(host,t);
    for(let seat=1;seat<4;seat++){const r=await host.request("POST",`/multiplayer/lobbies/${l.id}/computer`,{requestId:crypto.randomUUID(),revision:l.revision,seat,deckId:host.deck.id,deckRevision:host.deck.revision});expect(r.status,JSON.stringify(r.body)).toBe(200);l=r.body;}
    l=await ready(host,l);const started=await host.request("POST",`/multiplayer/lobbies/${l.id}/start`,{requestId:crypto.randomUUID(),revision:l.revision});expect(started.status,JSON.stringify(started.body)).toBe(200);const id=started.body.matchId;
    const ownership=(await pool.query("SELECT md5(string_agg(row_to_json(i)::text,'' ORDER BY edition_id)) hash FROM kd.inventory i WHERE player_id=$1",[host.player.id])).rows[0];
    await app.close();app=await createApi(config,pool);let steps=0,v=await view(host,id);
    while(v.status!=="finished"&&steps++<500){const action=choosePrivateBasicAi(v);if(action)await command(host,id,action);else await advancePrivateComputer(pool,id);v=await view(host,id);}
    expect(v.status).toBe("finished");expect(v.result.eligibility).toBe("private-development");const row=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[id])).rows[0];expect(await validateStoredMatchReplay(pool,row)).toMatchObject({family:"generalized-private-v1",engineComplete:true});
    expect((await pool.query("SELECT md5(string_agg(row_to_json(i)::text,'' ORDER BY edition_id)) hash FROM kd.inventory i WHERE player_id=$1",[host.player.id])).rows[0]).toEqual(ownership);
    const pcs=(await pool.query("SELECT player_id,presentation,accepted_snapshot FROM kd.match_participant WHERE match_id=$1 AND controller='computer'",[id])).rows;expect(pcs).toHaveLength(3);for(const p of pcs){expect(p.player_id).toBeNull();expect(p.presentation).toEqual({});expect(p.accepted_snapshot.cards).toEqual(basic);}
  });
});
