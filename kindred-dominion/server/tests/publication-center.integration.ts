import {beforeAll,afterAll,describe,it,expect} from "vitest";
import crypto from "node:crypto";
import sharp from "sharp";
import {readConfig} from "../config";
import {database} from "../db";
import {applyMigrations} from "../migrations";
import {seedRepository,publishContent,activeContent} from "../catalog";
import {createApi} from "../app";
import {selectedConfiguration,configurationValidator} from "../configuration";
import {sweepReleases,createRelease,approveRelease,activateRelease} from "../publication-center";
import {verifyContentStorage} from "../content-assets";
import {DEFAULT_SHOP} from "../shop-rules";
import {DEFAULT_ECONOMY} from "../economy-rules";
import {DEFAULT_LIMITED} from "../limited-rules";
import {createProductDraft,createCollectionDraft} from "../../src/shop/draft-tools";
import {initialWorkspace} from "../../src/content/baseline";
import {duplicateCard,saveCard} from "../../src/content/operations";
import {emptyScenario,addInstance} from "../../src/sandbox/scenario";
import {laboratoryMetadata,regressionResult} from "../../src/sandbox/laboratory";
import {libraryOf} from "../../src/content/validation";
import {legalPlays} from "../../src/engine/game";
import {gameplayFingerprint} from "../../src/engine/identity";
import {DEFAULT_CONFIG} from "../../src/engine/config";

const config={...readConfig(),economyEnabled:true};if(config.environment!=="integration")throw Error("Owned disposable publication center targets only");
const pool=database(config),run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(25).toString("base64url"),number="N7"+parseInt(run,16),cardId=number.toLowerCase(),productId="center-product-"+run;
let app:Awaited<ReturnType<typeof createApi>>,admin:Client,scheduler:Client,developer:Client,foreign:Client,player:Client,original:any,base:any,workspace:any,content:any,lab:any,release:any,approval:any,matchBefore:any,matchStoredBefore:any,shopDocument:any;
class Client{
 cookie="";csrf="";id="";ip=`127.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}`;
 async request(method:string,url:string,body?:any,headers:Record<string,string>={}){const r=await app.inject({method:method as any,url,remoteAddress:this.ip,headers:{origin:config.origin,cookie:this.cookie,"x-csrf-token":this.csrf,...headers},...(body===undefined?{}:{payload:body})});const cookie=r.headers["set-cookie"];if(cookie)this.cookie=(Array.isArray(cookie)?cookie[0]:cookie).split(";")[0];const value=String(r.headers["content-type"]).includes("json")?r.json():null;if(value?.csrf)this.csrf=value.csrf;if(value?.player)this.id=value.player.id;return {status:r.statusCode,body:value,bytes:r.rawPayload};}
 async register(label:string,role="player"){await this.request("GET","/api/session");const username="center_"+run+"_"+label;expect((await this.request("POST","/api/accounts",{username,email:username+"@example.test",displayName:"Isolated release fixture",password})).status).toBe(201);if(role!=="player")await pool.query("UPDATE kd.player SET role=$2 WHERE id=$1",[this.id,role]);return this;}
}
async function ok(result:Promise<any>,status=200){const r=await result;expect(r.status,JSON.stringify(r.body)).toBe(status);return r.body;}
async function configuration(domain:string,document:any,who=developer){return ok(who.request("POST",`/api/${domain==="economy"?"admin":"developer"}/configuration/${domain}/drafts`,{document}));}
async function publishConfiguration(domain:string,document:any){const d=await configuration(domain,document,admin),active=await selectedConfiguration(pool,domain);return ok(admin.request("POST",`/api/admin/configuration/${domain}/drafts/${d.id}/publish`,{revision:d.revision,expectedActiveId:active?.id??null,reason:"Explicit disposable coordinator fixture configuration"}));}
async function prepareContent(ids=[cardId],includeApprovedArtwork=false){return ok(developer.request("POST","/api/developer/content-publications/workspace",{revision:workspace.revision,version:"center-content-"+crypto.randomUUID(),name:"Temporary coordinated content",cardIds:ids,includeApprovedArtwork}));}
async function saveWorkspace(next:any){workspace=(await ok(developer.request("PUT","/api/developer/workspace",{revision:workspace?.revision??-1,workspace:next}))).workspace;}
function releaseInput(refs:any[],selected=content?.id??null,laboratory=lab?[lab.id]:[],availableAt:string|null=null){return {title:"Disposable coordinated release",mode:"official",contentId:selected,configurations:refs,prerequisiteEconomy:null,includeShopPrerequisite:false,laboratory,availableAt};}
async function prepare(refs:any[],selected=content?.id??null,laboratory=lab?[lab.id]:[],availableAt:string|null=null,who=developer){return ok(who.request("POST","/api/developer/publication-center/releases",releaseInput(refs,selected,laboratory,availableAt)));}
function approvalBody(r:any){return {digest:r.digest,requestId:crypto.randomUUID(),environment:config.environment,reason:"Explicit isolated content, artwork, prices and prerequisite review",definitionsApproved:true,artworkApproved:true,commercialPoliciesApproved:true,prerequisitesApproved:true};}
async function review(r:any,who=admin){return ok(who.request("POST",`/api/admin/publication-center/releases/${r.id}/approve`,approvalBody(r)));}
async function activate(r:any,a:any,who=admin){return who.request("POST",`/api/admin/publication-center/releases/${r.id}/activate`,{approvalId:a.approvalId,digest:r.digest});}
async function currentShop(){return structuredClone((await selectedConfiguration(pool,"shop"))!.document);}
async function waitUntil(at:string){await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(at)-Date.now()+60)));}
async function schedule(label:string){const doc=await currentShop();doc.label=label+" "+run;const d=await configuration("shop",doc,scheduler),at=new Date(Date.now()+1800).toISOString(),r=await prepare([{domain:"shop",id:d.id,revision:d.revision}],null,[],at,scheduler),a=await review(r,scheduler);expect((await activate(r,a,scheduler)).body.status).toBe("scheduled");return {r,a,at};}

beforeAll(async()=>{
 await applyMigrations(pool,config);await seedRepository(pool);original=await activeContent(pool);base=structuredClone(original);base.id="center-test-base-"+run;
 const latest=(await pool.query("SELECT DISTINCT ON(card_id) card_id,definition_revision,definition FROM kd.card_revision ORDER BY card_id,definition_revision DESC")).rows;
 for(const card of base.cards){const prior=latest.find(r=>r.card_id===card.id);if(prior&&card.collectible)card.collectible.definitionRevision=Math.max(card.collectible.definitionRevision,prior.definition_revision+(gameplayFingerprint(prior.definition)===gameplayFingerprint(card)?0:1));}
 await publishContent(pool,base,"official",true,process.cwd(),undefined,"explicit-repository");app=await createApi(config,pool);
 admin=await new Client().register("admin","administrator");scheduler=await new Client().register("scheduler","administrator");developer=await new Client().register("developer","developer");foreign=await new Client().register("foreign","developer");player=await new Client().register("player");
 await publishConfiguration("economy",DEFAULT_ECONOMY);await publishConfiguration("shop",DEFAULT_SHOP);await publishConfiguration("limited",DEFAULT_LIMITED);
 await ok(player.request("POST","/api/starting-collection",{kindred:"Nature",idempotencyKey:crypto.randomUUID()}));const deck=(await ok(player.request("GET","/api/decks"))).decks[0];matchBefore=await ok(player.request("POST","/api/matches",{deckId:deck.id}));matchStoredBefore=(await pool.query("SELECT version_id,record,state FROM kd.match WHERE id=$1",[matchBefore.id])).rows[0];
 const next=initialWorkspace();next.working={...structuredClone(base),id:"working",kind:"draft"};const {card,metadata}=duplicateCard(next.working,"n003",cardId);
 card.name="Temporary Coordinator Sentinel";card.collectible={number,gameplayId:cardId,setId:"center-fixture",expansionId:"center-fixture",edition:"standard",definitionRevision:1,artworkId:"center-art-"+run};
 const source=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#${run.slice(0,6)}"/><path d="M150 40L260 200L150 360L40 200Z" fill="#acb783"/></svg>`)).png().toBuffer(),optimized=await sharp(source).webp({quality:80}).toBuffer();
 Object.assign(metadata,{status:"approved",notes:"",artwork:"data:image/webp;base64,"+optimized.toString("base64"),sourceArtwork:"data:image/png;base64,"+source.toString("base64"),artworkApproval:"production",artworkId:card.collectible.artworkId,artworkRef:undefined});next.working=saveCard(next.working,card,metadata,null);
 const scenario=emptyScenario(next.working,DEFAULT_CONFIG,"Coordinator exact candidate regression");scenario.state=addInstance(scenario.state,cardId,0,"hand");scenario.laboratory={...laboratoryMetadata(next.working,scenario.state.seed),intendedAction:legalPlays(scenario.state,libraryOf(next.working)).find(a=>scenario.state.cards[a.card].definitionId===cardId)!};
 const expected=regressionResult(scenario);scenario.laboratory.expected={stateSignature:expected.stateSignature,totals:expected.totals,phase:expected.phase};next.scenarios.push(scenario);await saveWorkspace(next);content=await prepareContent();
 shopDocument=createCollectionDraft(DEFAULT_SHOP,"center-collection-"+run);Object.assign(shopDocument.collections.at(-1),{status:"published",acquisition:"free",cards:[cardId]});shopDocument=createProductDraft(shopDocument,productId,"first-copy-set");shopDocument.rarities[cardId]="common";Object.assign(shopDocument.products.at(-1),{name:"Temporary acquisition product",status:"published",enabled:true,currency:"gold",price:1,pool:{cards:[cardId],collections:[],exclude:[],kindreds:[],rarities:[]}});
});
afterAll(async()=>{try{if(admin){await pool.query("UPDATE kd.player SET role='administrator',status='active' WHERE id=ANY($1::uuid[])",[[admin.id,scheduler.id]]);await publishContent(pool,original,"official",true,process.cwd(),undefined,"explicit-repository");await publishConfiguration("limited",DEFAULT_LIMITED);await publishConfiguration("shop",DEFAULT_SHOP);await publishConfiguration("economy",DEFAULT_ECONOMY);}}finally{await app?.close();await pool.end();}});
describe.sequential("coordinated releases on actual PostgreSQL 18",()=>{
 it("protects the center and isolates another developer's release drafts",async()=>{
  expect((await player.request("GET","/api/developer/publication-center")).status).toBe(403);expect((await app.inject({url:"/api/developer/publication-center"})).statusCode).toBe(401);
  const d=await configuration("shop",shopDocument),r=await prepare([{domain:"shop",id:d.id,revision:d.revision}],content.id,[]);
  expect((await foreign.request("GET","/api/developer/publication-center/releases/"+r.id)).status).toBe(404);
  expect((await foreign.request("POST","/api/developer/publication-center/releases",releaseInput([{domain:"shop",id:d.id,revision:d.revision}],null,[]))).status).toBe(404);
  expect((await ok(foreign.request("GET","/api/developer/publication-center"))).releases.some((row:any)=>row.id===r.id)).toBe(false);
 });
 it("requires real candidate laboratory evidence before approval and leaves previews uncommitted",async()=>{
  const d=await configuration("shop",shopDocument),r=await prepare([{domain:"shop",id:d.id,revision:d.revision}],content.id,[]),preview=await ok(developer.request("POST",`/api/developer/publication-center/releases/${r.id}/preview`,{}));
  expect(preview.valid).toBe(false);expect(preview.issues[0].code).toBe("laboratory_coverage");
  expect((await admin.request("POST",`/api/admin/publication-center/releases/${r.id}/approve`,approvalBody(r))).status).toBe(400);
  expect((await pool.query("SELECT id FROM kd.card_identity WHERE id=$1",[cardId])).rowCount).toBe(0);expect((await activeContent(pool)).id).toBe(base.id);
 });
 it("runs the exact saved scenario on the server without rewards or player-stat changes",async()=>{
  const before=(await player.request("GET","/api/progression")).body;
  expect((await foreign.request("POST","/api/developer/publication-center/laboratory",{draftId:content.id,scenarioId:workspace.scenarios.at(-1).id})).status).toBe(404);
  lab=await ok(developer.request("POST","/api/developer/publication-center/laboratory",{draftId:content.id,scenarioId:workspace.scenarios.at(-1).id}));expect(lab.report).toMatchObject({passed:true,covered:[cardId],competitive:false,rewardsGranted:false});
  expect((await player.request("GET","/api/progression")).body).toEqual(before);
 });
 it("previews products against the exact private card and artwork candidate without publishing or leaking it",async()=>{
  const d=(await ok(developer.request("GET","/api/developer/content-publications/"+content.id))),ref=d.payload.pack.metadata[cardId].artworkRef,document=createProductDraft(shopDocument,"private-preview-"+run,"gold-booster"),product=document.products.at(-1);product.artwork=ref;
  const body={document,productId:product.id,seed:42,samples:3};expect((await developer.request("POST","/api/developer/shop/preview",body)).status).toBe(400);
  const preview=await ok(developer.request("POST","/api/developer/shop/preview",{...body,contentId:content.id}));expect(preview).toMatchObject({simulationOnly:true,assetsGranted:false,samples:3});expect(preview.first).toHaveLength(5);
  const analysis=await ok(admin.request("POST","/api/admin/shop/analysis",{...body,contentId:content.id}));expect(analysis).toMatchObject({valid:true,simulationOnly:true,assetsGranted:false,publicationPerformed:false});
  expect((await foreign.request("POST","/api/developer/shop/preview",{...body,contentId:content.id})).status).toBe(404);expect((await player.request("POST","/api/developer/shop/preview",{...body,contentId:content.id})).status).toBe(403);
  expect((await pool.query("SELECT id FROM kd.card_identity WHERE id=$1",[cardId])).rowCount).toBe(0);expect((await pool.query("SELECT id FROM kd.asset_revision WHERE id=$1 AND revision=$2",[ref.id,ref.revision])).rowCount).toBe(0);expect((await activeContent(pool)).id).toBe(base.id);
 });
 it("previews content and acquisition together without reserving numbers, artwork, products or stock",async()=>{
  const d=await configuration("shop",shopDocument);release=await prepare([{domain:"shop",id:d.id,revision:d.revision}]);
  const preview=await ok(developer.request("POST",`/api/developer/publication-center/releases/${release.id}/preview`,{}));expect(preview.valid,JSON.stringify(preview)).toBe(true);expect(preview.consequences.products.map((p:any)=>p.id)).toContain(productId);
  expect((await pool.query("SELECT id FROM kd.card_identity WHERE id=$1",[cardId])).rowCount).toBe(0);expect((await pool.query("SELECT id FROM kd.shop_identity WHERE id=$1",[productId])).rowCount).toBe(0);expect((await activeContent(pool)).id).toBe(base.id);
 });
 it("binds explicit administrator approval to exact terms and preserves idempotency",async()=>{
  const b=approvalBody(release);expect((await developer.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,b)).status).toBe(403);
  expect((await admin.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,{...b,commercialPoliciesApproved:false})).status).toBe(400);
  expect((await admin.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,{...b,environment:"test"})).status).toBe(403);
  approval=await ok(admin.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,b));expect((await ok(admin.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,b))).replayed).toBe(true);
  expect((await admin.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,{...b,reason:"Different operation terms"})).status).toBe(409);
  await expect(pool.query("UPDATE kd.content_release SET title='rewritten' WHERE id=$1",[release.id])).rejects.toThrow();
 });
 it("atomically publishes the card, optimized artwork, acquisition collection and product",async()=>{
  expect((await player.request("POST",`/api/admin/publication-center/releases/${release.id}/activate`,{approvalId:approval.approvalId,digest:release.digest})).status).toBe(403);
  const result=await ok(activate(release,approval));expect(result.status).toBe("published");expect((await activeContent(pool)).cards.some(c=>c.id===cardId)).toBe(true);expect((await selectedConfiguration(pool,"shop"))!.document.products.some((p:any)=>p.id===productId)).toBe(true);
  expect((await pool.query("SELECT i.quantity FROM kd.inventory i JOIN kd.edition e ON e.id=i.edition_id WHERE e.card_id=$1",[cardId])).rowCount).toBe(0);
  const originalMatch=(await pool.query("SELECT version_id,record,state FROM kd.match WHERE id=$1",[matchBefore.id])).rows[0];expect(originalMatch.version_id).toBe(base.id);expect(originalMatch).toEqual(matchStoredBefore);expect(originalMatch.record.library[cardId]).toBeUndefined();
 });
 it("settles overlapping publish retries once without duplicated identities or grants",async()=>{
  const results=await Promise.all(Array.from({length:5},()=>activate(release,approval)));expect(results.every(r=>r.status===200&&r.body.replayed)).toBe(true);
  expect((await pool.query("SELECT id FROM kd.content_release_event WHERE release_id=$1 AND operation='published'",[release.id])).rowCount).toBe(1);expect((await pool.query("SELECT id FROM kd.card_identity WHERE id=$1",[cardId])).rowCount).toBe(1);
  expect((await activate(release,{approvalId:crypto.randomUUID()})).status).toBe(409);
 });
 it("acquires the released card and uses existing eligible deck services",async()=>{
  await ok(admin.request("POST","/api/admin/economy/grants",{playerId:player.id,currency:"gold",amount:10,origin:"administrator",reason:"Explicit disposable release acquisition fixture",idempotencyKey:crypto.randomUUID()}));
  const q=await ok(player.request("POST","/api/shop/quotes",{productId})),p=await ok(player.request("POST","/api/shop/purchases",{quoteId:q.id,idempotencyKey:crypto.randomUUID()}));expect(p.cards.some((c:any)=>c.cardId===cardId)).toBe(true);
  const deck=(await ok(player.request("GET","/api/decks"))).decks[0];await ok(player.request("PUT","/api/decks/"+deck.id,{name:deck.name,cards:[cardId,...deck.cards.slice(1)],config:{mode:deck.config.mode,scoring:deck.config.scoring,collection:deck.config.collection},formatId:"unlimited",revision:deck.revision}));
  expect((await ok(player.request("GET","/api/decks"))).decks.find((d:any)=>d.id===deck.id).legal).toBe(true);
 });
 it("recovers approved scheduling across API restart and concurrent workers",async()=>{
  const {r,at}=await schedule("Restart-safe scheduled availability");await app.close();app=await createApi(config,pool);await waitUntil(at);
  const results=await Promise.all([sweepReleases(pool,config),sweepReleases(pool,config)]);expect(results.reduce((n,r)=>n+r.published,0)).toBe(1);
  expect((await ok(scheduler.request("GET","/api/developer/publication-center/releases/"+r.id))).status).toBe("published");expect((await pool.query("SELECT id FROM kd.content_release_event WHERE release_id=$1 AND operation='published'",[r.id])).rowCount).toBe(1);
 });
 it("cancels approved availability before activation without changing player assets",async()=>{
  const before=(await player.request("GET","/api/collection")).body.inventory,{r,at}=await schedule("Cancelled future availability");
  expect((await developer.request("POST",`/api/developer/publication-center/releases/${r.id}/cancel`,{reason:"Unauthorized cancellation probe"})).status).toBe(404);
  await ok(scheduler.request("POST",`/api/developer/publication-center/releases/${r.id}/cancel`,{reason:"Explicit isolated availability cancellation"}));await waitUntil(at);expect((await sweepReleases(pool,config)).published).toBe(0);
  expect((await player.request("GET","/api/collection")).body.inventory).toEqual(before);
 });
 it("revalidates scheduled dependencies and reports a safe failed release",async()=>{
  const {r,at}=await schedule("Stale future configuration"),doc=await currentShop();doc.label="Independent intervening publication "+run;const next=await publishConfiguration("shop",doc);await waitUntil(at);
  expect((await sweepReleases(pool,config)).failed).toBe(1);const detail=await ok(scheduler.request("GET","/api/developer/publication-center/releases/"+r.id));expect(detail).toMatchObject({status:"failed",failure_code:"stale_configuration"});expect((await selectedConfiguration(pool,"shop"))!.id).toBe(next.id);
 });
 it("honors administrator restrictions at scheduled settlement",async()=>{
  const {r,at}=await schedule("Restricted approver availability");await pool.query("UPDATE kd.player SET role='player' WHERE id=$1",[scheduler.id]);await waitUntil(at);expect((await sweepReleases(pool,config)).failed).toBe(1);await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[scheduler.id]);expect((await ok(scheduler.request("GET","/api/developer/publication-center/releases/"+r.id))).failure_code).toBe("release_approver_restricted");
 });
 it("never activates copied schedules in a different database and blocks production",async()=>{
  const doc=await currentShop(),d=await configuration("shop",doc,scheduler),at=new Date(Date.now()+1000).toISOString(),foreignConfig={...config,database:"kd_test_archived_source"};
  const input:any=releaseInput([{domain:"shop",id:d.id,revision:d.revision}],null,[],at),who={id:scheduler.id,role:"administrator"};
  const r=await createRelease(pool,foreignConfig,who,input),a=await approveRelease(pool,foreignConfig,r.id,who,{digest:r.digest,reason:"Explicit foreign copied schedule fixture",requestId:crypto.randomUUID()});await activateRelease(pool,foreignConfig,r.id,who,a.approvalId);await waitUntil(at);
  expect((await sweepReleases(pool,config)).published).toBe(0);const detail=await ok(scheduler.request("GET","/api/developer/publication-center/releases/"+r.id));expect(detail.status).toBe("scheduled");expect(detail.blockedEnvironment).toBe(true);
  await expect(createRelease(pool,{...config,environment:"prod"},who,input)).rejects.toThrow(/Production/);
 });
 it("verifies immutable release, approval, configuration and laboratory references",async()=>{expect((await verifyContentStorage(pool)).releases).toBeGreaterThanOrEqual(6);});
 it("imports promotion plans only as new private drafts without copying approvals or player assets",async()=>{
  const selected=(await selectedConfiguration(pool,"shop"))!,before=(await player.request("GET","/api/collection")).body.inventory;
  const plan={format:"kindred-release-configuration-plan",schema:1,sourceEnvironment:"test",contentDraft:null,configurations:[{domain:"shop",document:selected.document}],prerequisiteEconomy:null,prerequisiteShop:null,notice:"Isolated explicitly reviewed promotion fixture"};
  const imported=await ok(developer.request("POST","/api/developer/publication-center/import-plan",plan));expect(imported).toMatchObject({published:false,approvalsImported:false,assetsGranted:false});expect(imported.configurations).toHaveLength(1);
  expect((await selectedConfiguration(pool,"shop"))!.id).toBe(selected.id);expect((await player.request("GET","/api/collection")).body.inventory).toEqual(before);
  expect((await developer.request("POST","/api/developer/publication-center/import-plan",{...plan,configurations:[{domain:"economy",document:DEFAULT_ECONOMY}]})).status).toBe(403);
  expect((await developer.request("POST","/api/developer/publication-center/import-plan",{...plan,playerAccounts:[]})).status).toBe(400);
 });
 it("keeps an explicitly private testing plan unavailable for official approval",async()=>{
  const d=await configuration("shop",await currentShop(),scheduler),body=releaseInput([{domain:"shop",id:d.id,revision:d.revision}],null,[]),r=await ok(scheduler.request("POST","/api/developer/publication-center/releases",{...body,mode:"private-testing"}));
  expect((await scheduler.request("POST",`/api/admin/publication-center/releases/${r.id}/approve`,approvalBody(r))).status).toBe(409);
 });
 it("rolls interrupted publication back after content staging and retries the same approval safely",async()=>{
  const next=structuredClone(workspace),source=await sharp({create:{width:128,height:128,channels:3,background:"#2255aa"}}).png().toBuffer(),image=await sharp(source).webp().toBuffer();
  // The fixture uses a stable shared artwork identity when rerun in this same DB.
  const artId="center-interruption-art",known=(await pool.query("SELECT manifest FROM kd.asset_revision WHERE id=$1",[artId])).rows[0];
  next.working.artworkDrafts=[{id:artId,purpose:"booster",approval:"production",sourceArtwork:"data:image/png;base64,"+source.toString("base64"),artwork:"data:image/webp;base64,"+image.toString("base64")}];await saveWorkspace(next);
  const contentDraft=await prepareContent([],true),doc=await currentShop();doc.label="Interrupted release fixture "+run;const d=await configuration("shop",doc,scheduler),r=await prepare([{domain:"shop",id:d.id,revision:d.revision}],contentDraft.id,[],null,scheduler),a=await review(r,scheduler),beforeContent=(await activeContent(pool)).id,beforeShop=(await selectedConfiguration(pool,"shop"))!.id;
  const hooks=configurationValidator("shop").hooks!,originalHook=hooks.published;
  try{hooks.published=async(...args)=>{await originalHook?.(...args);throw Error("Injected isolated publication interruption");};expect((await activate(r,a,scheduler)).status).toBe(500);}
  finally{hooks.published=originalHook;}
  expect((await activeContent(pool)).id).toBe(beforeContent);expect((await selectedConfiguration(pool,"shop"))!.id).toBe(beforeShop);expect((await pool.query("SELECT id FROM kd.content_version WHERE id=$1",[contentDraft.version])).rowCount).toBe(0);
  expect((await pool.query("SELECT manifest FROM kd.asset_revision WHERE id=$1",[artId])).rowCount).toBe(known?1:0);
  expect((await ok(activate(r,a,scheduler))).status).toBe("published");expect((await pool.query("SELECT id FROM kd.content_release_event WHERE release_id=$1 AND operation='published'",[r.id])).rowCount).toBe(1);
 });
 it("retires a released non-founding offer while preserving ownership and eligible saved decks",async()=>{
  const choices=await ok(admin.request("GET",`/api/admin/publication-center/releases/${release.id}/retirement`));expect(choices.products.some((p:any)=>p.id===productId)).toBe(true);
  const before=(await player.request("GET","/api/collection")).body.inventory,r=await ok(admin.request("POST",`/api/admin/publication-center/releases/${release.id}/retirement`,{productIds:[productId],availableAt:null})),a=await review(r);
  await ok(activate(r,a));expect((await player.request("POST","/api/shop/quotes",{productId})).status).toBe(404);expect((await player.request("GET","/api/collection")).body.inventory).toEqual(before);expect((await ok(player.request("GET","/api/decks"))).decks[0].legal).toBe(true);
  expect((await pool.query("SELECT id FROM kd.content_release_event WHERE release_id=$1 AND operation='acquisition-retired'",[release.id])).rowCount).toBe(1);
 });
 it("keeps an acquired treatment equipped after retiring its future sale",async()=>{
  const product="center-treatment-"+run;let doc=createProductDraft(await currentShop(),product,"border");const cosmetic=doc.cosmetics.at(-1);Object.assign(cosmetic,{name:"Temporary edge treatment",status:"published",enabled:true,treatment:"edge"});Object.assign(doc.products.at(-1),{name:"Temporary treatment product",status:"published",enabled:true,currency:"gold",price:1});
  const d=await configuration("shop",doc,scheduler),r=await prepare([{domain:"shop",id:d.id,revision:d.revision}],null,[],null,scheduler),a=await review(r,scheduler);await ok(activate(r,a,scheduler));
  const q=await ok(player.request("POST","/api/shop/quotes",{productId:product}));await ok(player.request("POST","/api/shop/purchases",{quoteId:q.id,idempotencyKey:crypto.randomUUID()}));const owned=await ok(player.request("GET","/api/cosmetics"));await ok(player.request("PUT","/api/preferences/cosmetics",{revision:owned.loadout.revision,preferences:{...owned.loadout.preferences,treatment:cosmetic.id}}));
  const retirement=await ok(scheduler.request("POST",`/api/admin/publication-center/releases/${r.id}/retirement`,{productIds:[product],availableAt:null})),b=await review(retirement,scheduler);await ok(activate(retirement,b,scheduler));
  expect((await player.request("GET","/api/collection")).body.personalCosmetics.treatment.cosmeticId).toBe(cosmetic.id);expect((await player.request("POST","/api/shop/quotes",{productId:product})).status).toBe(404);expect((await verifyContentStorage(pool)).releases).toBeGreaterThan(6);
 });
 it("rejects edition promotion without existing lifetime history and rolls back all imported drafts",async()=>{
  const limited=structuredClone(DEFAULT_LIMITED);limited.editions.push({id:"absent-history-"+run,name:"Published source promise",description:"No target issuance history",type:"gameplay_card",maxSupply:2,serialized:true,contents:[{kind:"card",id:"n003",quantity:1}],testOnly:false,exclusiveGameplay:false,allowedFormats:[],tradeable:false,cosmeticTrading:false,methods:["shop"],allocations:[],status:"published",enabled:true});
  const before=(await pool.query("SELECT count(*)::int n FROM kd.configuration_draft")).rows[0];
  const result=await scheduler.request("POST","/api/developer/publication-center/import-plan",{format:"kindred-release-configuration-plan",schema:1,sourceEnvironment:"test",contentDraft:null,configurations:[{domain:"shop",document:await currentShop()},{domain:"limited",document:limited}],prerequisiteEconomy:null,prerequisiteShop:null,notice:"Independent environment promotion fixture"});
  expect(result.status,JSON.stringify(result.body)).toBe(409);expect(result.body.error.code).toBe("edition_history_required");expect((await pool.query("SELECT count(*)::int n FROM kd.configuration_draft")).rows[0]).toEqual(before);expect((await pool.query("SELECT id FROM kd.limited_edition WHERE id=$1",[limited.editions[0].id])).rowCount).toBe(0);
 });
 it("coordinates prerequisite Shop, immutable edition and final SKU without partial exposure or stock regeneration",async()=>{
  const product="center-serialized-"+run,editionId="center-edition-"+run;let shop=createProductDraft(await currentShop(),product,"border");
  const cosmetic=shop.cosmetics.at(-1);Object.assign(cosmetic,{name:"Temporary serialized edge",status:"published",enabled:true,treatment:"edge"});Object.assign(shop.products.at(-1),{name:"Temporary serialized offer",status:"published",enabled:true,currency:"gold",price:1,limitedEdition:editionId});
  const limited=structuredClone((await selectedConfiguration(pool,"limited"))?.document??DEFAULT_LIMITED);limited.editions.push({id:editionId,name:"Temporary serialized treatment",description:"Authorized isolated supply fixture",type:"treatment",maxSupply:3,serialized:true,contents:[{kind:"cosmetic",id:cosmetic.id,quantity:1}],testOnly:false,exclusiveGameplay:false,allowedFormats:[],tradeable:false,cosmeticTrading:false,methods:["shop","promotion"],allocations:[{id:"reserved-promotion",method:"promotion",quantity:1}],status:"published",enabled:true});
  const s=await configuration("shop",shop,scheduler),l=await configuration("limited",limited,scheduler),input=releaseInput([{domain:"shop",id:s.id,revision:s.revision},{domain:"limited",id:l.id,revision:l.revision}],null,[]);
  const r=await ok(scheduler.request("POST","/api/developer/publication-center/releases",{...input,includeShopPrerequisite:true})),preview=await ok(scheduler.request("POST",`/api/developer/publication-center/releases/${r.id}/preview`,{}));expect(preview.valid,JSON.stringify(preview)).toBe(true);expect(preview.result.configurations.map((c:any)=>[c.domain,c.prerequisite])).toEqual([["shop",true],["limited",false],["shop",false]]);
  expect((await pool.query("SELECT id FROM kd.limited_edition WHERE id=$1",[editionId])).rowCount).toBe(0);const a=await review(r,scheduler);await ok(activate(r,a,scheduler));
  const initial=(await pool.query("SELECT max_supply,issued,shop_version FROM kd.limited_edition WHERE id=$1",[editionId])).rows[0];expect(Number(initial.max_supply)).toBe(3);expect(Number(initial.issued)).toBe(0);
  const q=await ok(player.request("POST","/api/shop/quotes",{productId:product}));await ok(player.request("POST","/api/shop/purchases",{quoteId:q.id,idempotencyKey:crypto.randomUUID()}));
  const issued=(await pool.query("SELECT max_supply,issued,shop_version FROM kd.limited_edition WHERE id=$1",[editionId])).rows[0];expect(Number(issued.issued)).toBe(1);
  const again=await configuration("limited",limited,scheduler),promotion=await prepare([{domain:"limited",id:again.id,revision:again.revision}],null,[],null,scheduler),b=await review(promotion,scheduler);await ok(activate(promotion,b,scheduler));
  expect((await pool.query("SELECT max_supply,issued,shop_version FROM kd.limited_edition WHERE id=$1",[editionId])).rows[0]).toEqual(issued);expect((await pool.query("SELECT serial,ordinal FROM kd.limited_instance WHERE edition_id=$1",[editionId])).rows).toEqual([{serial:"1",ordinal:"1"}]);
  const imported=await ok(scheduler.request("POST","/api/developer/publication-center/import-plan",{format:"kindred-release-configuration-plan",schema:1,sourceEnvironment:"test",contentDraft:null,configurations:[{domain:"limited",document:limited}],prerequisiteEconomy:null,prerequisiteShop:null,notice:"Promote definitions against preserved target history"}));
  const promoted=await prepare(imported.configurations,null,[],null,scheduler),localApproval=await review(promoted,scheduler);await ok(activate(promoted,localApproval,scheduler));expect((await pool.query("SELECT max_supply,issued,shop_version FROM kd.limited_edition WHERE id=$1",[editionId])).rows[0]).toEqual(issued);expect((await pool.query("SELECT serial,ordinal FROM kd.limited_instance WHERE edition_id=$1",[editionId])).rows).toEqual([{serial:"1",ordinal:"1"}]);

 });
});
