import {beforeAll,afterAll,describe,it,expect} from "vitest";
import crypto from "node:crypto";
import {readConfig} from "../config";
import {database} from "../db";
import {applyMigrations} from "../migrations";
import {seedRepository,publishContent} from "../catalog";
import {createApi} from "../app";
import {currentOwnerContent} from "../../src/content/current";
import {collectibleRegistry} from "../../src/content/owner";
import {DEFAULT_CONFIG} from "../../src/engine/config";
import type {ContentPack} from "../../src/content/types";
import type {DeckConstruction} from "../../src/content/deck-construction";
import {documentOf} from "../deck-schema";
import {validateRecord} from "../../src/replay/record";
import {reviewedFixtureRevisions} from "./content-fixtures";

const config=readConfig();if(config.environment!=="integration")throw Error("Ruleset tests require a registered disposable PostgreSQL target.");
const pool=database(config),run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url");
let app:Awaited<ReturnType<typeof createApi>>,admin:Client,serial=0;
class Client{
  cookie="";csrf="";player:any;ip=`127.78.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}`;
  async request(method:string,path:string,payload?:unknown){const r=await app.inject({method:method as any,url:"/api"+path,remoteAddress:this.ip,headers:{origin:config.origin,cookie:this.cookie,"x-csrf-token":this.csrf},...(payload===undefined?{}:{payload:payload as any})});const cookie=r.headers["set-cookie"];if(cookie)this.cookie=(Array.isArray(cookie)?cookie[0]:cookie).split(";")[0];const body=r.json();if(body.csrf)this.csrf=body.csrf;if(body.player)this.player=body.player;return {status:r.statusCode,body};}
  async register(starter=true){await this.request("GET","/session");const username=`bc_${run}_${serial++}`;expect((await this.request("POST","/accounts",{username,email:username+"@example.test",password,displayName:"Private ruleset test"})).status).toBe(201);if(starter)expect((await this.request("POST","/starting-collection",{kindred:"Nature",idempotencyKey:crypto.randomUUID()})).status).toBe(200);return this;}
}
const nature=(n:number)=>Array.from({length:n},(_,i)=>"n"+String(i%30+1).padStart(3,"0"));
const policy=(count=25,execution:DeckConstruction["execution"]="generalized-private"):DeckConstruction=>({schema:1,size:{kind:"exact",count},openingHand:Math.min(7,Math.floor(count/2)),maxCopies:2,cardLimits:{},kindreds:[],collections:[],excludeCards:[],mixed:true,execution});
async function published(construction=policy(),options:{mode?:"standard"|"free";channel?:"official"|"development"}={}){
  const pack=await reviewedFixtureRevisions(pool,currentOwnerContent()),id=`bc-pack-${run}-${serial++}`,ruleId="bc-rule";
  pack.id=id;pack.name="Disposable ruleset fixture";pack.createdAt=new Date().toISOString();
  const base={...structuredClone(DEFAULT_CONFIG),mode:options.mode??"standard",deckSize:construction.execution==="classic-compatible"?(construction.size.kind==="exact"?construction.size.count:construction.size.maximum):15,openingHand:construction.execution==="classic-compatible"?construction.openingHand:5};
  pack.rulesets.push({id:ruleId,name:"Private construction fixture",description:"Not an approved competitive format",revision:1,config:base,completion:"twoPasses",construction});
  if(construction.execution==="classic-compatible")pack.decks.push({id:"bc-opponent",name:"Disposable larger computer deck",subtitle:"",strategy:"",cards:nature(base.deckSize),collection:"Nature"});
  await publishContent(pool,pack,options.channel??"official",options.channel!=="development",process.cwd(),collectibleRegistry(),"explicit-repository");
  return {pack,ref:{contentVersion:id,id:ruleId,revision:1}};
}
const doc=(ref:any,cards=nature(25),mode="standard")=>({name:"Private ruleset formation",cards,config:{scoring:"classic",mode,collection:"mixed"},formatId:null,testingAccess:false,rulesetRef:ref});
async function grant(c:Client,id:string,quantity:number){const card=currentOwnerContent().cards.find(x=>x.id===id)!;const r=await admin.request("POST","/admin/inventory",{playerId:c.player.id,idempotencyKey:crypto.randomUUID(),source:"Declared disposable ruleset ownership fixture",changes:[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity}]});expect(r.status,JSON.stringify(r.body)).toBe(200);}
beforeAll(async()=>{await applyMigrations(pool,config);await seedRepository(pool);app=await createApi(config,pool);admin=await new Client().register(false);await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[admin.player.id]);});
afterAll(async()=>{await publishContent(pool,currentOwnerContent(),"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");await app?.close();await pool.end();});

describe.sequential("immutable ruleset-bound player decks",()=>{
  it("saves owned 25-card and range decks, copies a source without changing it, and retains working revisions",async()=>{
    const c=await new Client().register(),original=(await c.request("GET","/decks")).body.decks[0],before=(await c.request("GET","/collection")).body.inventory;
    const {ref}=await published(),copy=await c.request("POST",`/decks/${original.id}/duplicate`,{revision:original.revision,rulesetRef:ref});expect(copy.status,JSON.stringify(copy.body)).toBe(200);expect(copy.body).toMatchObject({draft:true,rulesetRef:ref,cards:original.cards});
    expect((await c.request("GET",`/decks/${original.id}`)).body).toEqual(documentOfOriginal(original));
    const ready=await c.request("PUT",`/decks/${copy.body.id}`,{...doc(ref),revision:copy.body.revision,draft:false});expect(ready.status,JSON.stringify(ready.body)).toBe(200);expect(ready.body.cards).toHaveLength(25);
    const rows=(await c.request("GET","/decks")).body.decks,target=rows.find((d:any)=>d.id===copy.body.id);expect(target).toMatchObject({constructionLegal:true,legal:false,rulesetRef:ref});expect(target.legality.join(" ")).toContain("not enabled");
    const work={...documentOf(ready.body),cards:nature(26)};expect((await c.request("PUT",`/decks/${copy.body.id}/workspace`,{revision:0,baseRevision:ready.body.revision,document:work})).status).toBe(200);
    expect((await c.request("GET",`/decks/${copy.body.id}`)).body.cards).toHaveLength(25);expect((await c.request("GET",`/decks/${copy.body.id}/workspace`)).body.document.cards).toHaveLength(26);
    expect((await c.request("GET","/collection")).body.inventory).toEqual(before);
    const range=await published({...policy(),size:{kind:"range",minimum:20,maximum:40}}),rangeDeck=await c.request("POST","/decks",doc(range.ref,nature(30)));expect(rangeDeck.status,JSON.stringify(rangeDeck.body)).toBe(201);expect(rangeDeck.body.config).toMatchObject({deckSize:30,openingHand:7});
  });
  it("validates actual owned quantities, identity restrictions, pure decks and malformed references at submission",async()=>{
    const c=await new Client().register(),{ref}=await published({...policy(),kindreds:["Nature"],excludeCards:["n025"],mixed:false});
    const denied=await c.request("POST","/decks",doc(ref));expect(denied.status).toBe(400);expect(denied.body.error.message).toContain("excluded");
    const unknown=await c.request("POST","/decks",doc({...ref,revision:2}));expect(unknown.status).toBe(400);
    const hidden=await published(policy(),{channel:"development"});expect((await c.request("POST","/decks",doc(hidden.ref))).status).toBe(400);expect((await c.request("GET",`/deck-rulesets/${hidden.ref.contentVersion}`)).status).toBe(404);
    const allowed=await published();await grant(c,"n001",-1);const missing=await c.request("POST","/decks",doc(allowed.ref));expect(missing.status).toBe(400);expect(missing.body.error.message).toContain("owned 0");
    expect((await c.request("POST","/decks",{...doc(allowed.ref),config:{scoring:"domination",mode:"standard",collection:"mixed"}})).status).toBe(400);
    expect((await c.request("POST","/decks",{...doc(allowed.ref),ownership:999})).status).toBe(400);
  });
  it("rechecks ownership at match start and rejects private execution without changing the saved deck",async()=>{
    const c=await new Client().register(),privateRule=await published(),privateDeck=await c.request("POST","/decks",doc(privateRule.ref));expect(privateDeck.status).toBe(201);
    for(const path of ["/matches",`/decks/${privateDeck.body.id}/default`])expect((await c.request("POST",path,path==="/matches"?{deckId:privateDeck.body.id}:{})).status).toBe(400);
    const playable=await published(policy(25,"classic-compatible")),d=await c.request("POST","/decks",doc(playable.ref));expect(d.status).toBe(201);await grant(c,"n001",-1);
    const denied=await c.request("POST","/matches",{deckId:d.body.id});expect(denied.status).toBe(400);expect(denied.body.error.message).toContain("owned 0");expect((await c.request("GET",`/decks/${d.body.id}`)).body.cards).toHaveLength(25);
  });
  it("freezes accepted variable-size content/config/decks and records a valid Classic replay without legitimate rewards",async()=>{
    const c=await new Client().register(),{pack,ref}=await published(policy(25,"classic-compatible")),deck=await c.request("POST","/decks",doc(ref));expect(deck.status).toBe(201);
    const match=await c.request("POST","/matches",{deckId:deck.body.id,opponentDeckId:"bc-opponent"});expect(match.status,JSON.stringify(match.body)).toBe(200);expect(match.body.testingAccess).toBe(true);expect(match.body.configuration).toMatchObject({deckSize:25,openingHand:7});
    expect(match.body.hand).toHaveLength(7);
    const forged=await c.request("POST",`/matches/${match.body.id}/actions`,{revision:match.body.revision,requestId:crypto.randomUUID(),action:{type:"mulligan",cards:["not-an-owned-hand-instance"]}});expect(forged.status).toBe(400);expect(forged.body.error.code).toBe("illegal_action");
    const oversized=await c.request("POST",`/matches/${match.body.id}/actions`,{revision:match.body.revision,requestId:crypto.randomUUID(),action:{type:"mulligan",cards:Array(config.deckCapacity+1).fill("bounded-payload")}});expect(oversized.status).toBe(400);expect(oversized.body.error.code).toBe("invalid_input");
    // A storage-budget change must not invalidate an accepted match's pinned hand.
    await app.close();app=await createApi({...config,deckCapacity:1},pool);
    try{
      const exchanged=await c.request("POST",`/matches/${match.body.id}/actions`,{revision:match.body.revision,requestId:crypto.randomUUID(),action:{type:"mulligan",cards:match.body.hand.map((card:any)=>card.id)}});expect(exchanged.status,JSON.stringify(exchanged.body)).toBe(200);expect(exchanged.body.status).toBe("playing");
    }finally{await app.close();app=await createApi(config,pool);}
    const stored=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[match.body.id])).rows[0];expect(stored.version_id).toBe(pack.id);expect(stored.record.rulesetRef).toEqual(ref);validateRecord(stored.record);
    expect(stored.record.actions.some((entry:any)=>entry.action.type==="mulligan"&&entry.action.player===0&&entry.action.cards.length===7)).toBe(true);
    const snapshot=JSON.stringify({config:stored.config,decks:stored.decks,record:stored.record});
    await published(policy(20));expect((await c.request("GET",`/deck-rulesets/${pack.id}`)).body.content.id).toBe(pack.id);
    const edit=await c.request("PUT",`/decks/${deck.body.id}`,{...documentOf(deck.body),name:"Renamed after snapshot",revision:deck.body.revision});expect(edit.status,JSON.stringify(edit.body)).toBe(200);
    const after=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[match.body.id])).rows[0];expect(JSON.stringify({config:after.config,decks:after.decks,record:after.record})).toBe(snapshot);
    expect(Number((await pool.query("SELECT count(*) AS n FROM kd.match_reward WHERE match_id=$1 AND status='granted'",[match.body.id])).rows[0].n)).toBe(0);
    const choices=(await c.request("GET","/deck-builder")).body.rulesets;expect(choices.some((r:any)=>r.ref.contentVersion===pack.id)).toBe(true);
  });
  it("stores 120 owned cards past the legacy slot constraint and preserves every card during incompatible copies",async()=>{
    const c=await new Client().register();const changes=nature(30).map(id=>{const card=currentOwnerContent().cards.find(x=>x.id===id)!;return {editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity:8};});expect((await admin.request("POST","/admin/inventory",{playerId:c.player.id,idempotencyKey:crypto.randomUUID(),source:"Declared bounded storage-capacity ownership fixture",changes})).status).toBe(200);
    const {ref}=await published({...policy(120),size:{kind:"range",minimum:120,maximum:config.deckCapacity},openingHand:20,maxCopies:12},{mode:"free"}),input=doc(ref,nature(120),"free"),result=await c.request("POST","/decks",input);expect(result.status,JSON.stringify(result.body)).toBe(201);expect(result.body.cards).toEqual(input.cards);
    const slots=(await pool.query("SELECT min(slot) AS low,max(slot) AS high,count(*)::int AS n FROM kd.deck_card WHERE deck_id=$1",[result.body.id])).rows[0];expect(slots).toMatchObject({low:0,high:119,n:120});
    const copied=await c.request("POST",`/decks/${result.body.id}/duplicate`,{revision:result.body.revision,rulesetRef:null});expect(copied.status,JSON.stringify(copied.body)).toBe(200);expect(copied.body.cards).toEqual(input.cards);expect(copied.body.draft).toBe(true);
    expect((await c.request("GET",`/decks/${result.body.id}`)).body.cards).toEqual(input.cards);
    const boundary=await c.request("POST","/decks",{...input,name:"Declared storage boundary",cards:nature(config.deckCapacity)});expect(boundary.status,JSON.stringify(boundary.body)).toBe(201);expect(boundary.body.cards).toHaveLength(config.deckCapacity);
    expect((await c.request("POST","/decks",{...input,cards:nature(config.deckCapacity+1),draft:true})).status).toBe(400);
  });
  it("denies cross-account copy/workspace access and persists bindings across an API restart",async()=>{
    const c=await new Client().register(),other=await new Client().register(),{ref}=await published(),d=await c.request("POST","/decks",doc(ref));expect(d.status).toBe(201);
    expect((await other.request("POST",`/decks/${d.body.id}/duplicate`,{rulesetRef:ref})).status).toBe(404);expect((await other.request("GET",`/decks/${d.body.id}/workspace`)).status).toBe(404);
    const before=(await c.request("GET",`/decks/${d.body.id}`)).body;await app.close();app=await createApi(config,pool);expect((await c.request("GET",`/decks/${d.body.id}`)).body).toEqual(before);
    expect((await c.request("GET","/deck-builder")).body.deckCapacity).toBe(config.deckCapacity);
  });
});
// /decks adds presentation-only legality; the single-deck API is the persisted document.
function documentOfOriginal(deck:any){const {workspace,legal,legality,constructionLegal,construction,...persisted}=deck;return persisted;}
