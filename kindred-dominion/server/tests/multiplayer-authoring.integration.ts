import {beforeAll,afterAll,describe,it,expect} from "vitest";
import crypto from "node:crypto";
import {readConfig} from "../config";
import {database} from "../db";
import {applyMigrations} from "../migrations";
import {seedRepository,activeContent,publishContent} from "../catalog";
import {createApi} from "../app";
import {initialWorkspace} from "../../src/content/baseline";
import {publishRuleset} from "../../src/content/rulesets";
import {privateAuthoredRuleset} from "../../tests/helpers/multiplayer-ruleset";
import {makeMultiplayerScenario,MultiplayerLaboratorySession,multiplayerRegression,laboratoryParticipant} from "../../src/sandbox/multiplayer-laboratory";
import {executionLegalPlays} from "../../src/multiplayer/engine-v1";
import {gameplayFingerprint} from "../../src/engine/identity";
import {grant} from "../inventory";
import {profile} from "../auth";
import {validateStoredMatchReplay} from "../replay-integrity";
import {verifyContentStorage} from "../content-assets";
import {transaction} from "../db";

const config={...readConfig(),privateMultiplayer:true,economyEnabled:true};if(config.environment!=="integration")throw Error("Registered disposable multiplayer authoring target required.");
const pool=database(config),run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),rid="authored-private-"+run,version="authored-content-"+run,
  cards=["n001","n002","n003","n004","n008","n009","n010"];
let app:Awaited<ReturnType<typeof createApi>>,admin:Client,developer:Client,foreign:Client,players:Client[]=[],original:any,base:any,workspace:any,rule:any,scenario:any,draft:any,lab:any,release:any,approval:any,zip:Buffer,finishedId:string,activeId:string,beforeRetirement:any;
class Client{
  id="";cookie="";csrf="";ip=`127.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}.${crypto.randomInt(1,250)}`;
  async request(method:string,url:string,body?:any,extra:Record<string,string>={}){const r=await app.inject({method:method as any,url,remoteAddress:this.ip,headers:{origin:config.origin,cookie:this.cookie,"x-csrf-token":this.csrf,...extra},...(body===undefined?{}:{payload:body})}),set=r.headers["set-cookie"];
    if(set)this.cookie=(Array.isArray(set)?set[0]:set).split(";")[0];const value=String(r.headers["content-type"]).includes("json")?r.json():null;if(value?.csrf)this.csrf=value.csrf;if(value?.player)this.id=value.player.id;return {status:r.statusCode,body:value,bytes:r.rawPayload};}
  async register(name:string,role="player"){await this.request("GET","/api/session");const username="author_"+run+"_"+name;expect((await this.request("POST","/api/accounts",{username,email:username+"@example.test",displayName:"Private authoring fixture",password})).status).toBe(201);if(role!=="player")await pool.query("UPDATE kd.player SET role=$2 WHERE id=$1",[this.id,role]);return this;}
}
async function ok(p:Promise<any>,status=200){const r=await p;expect(r.status,JSON.stringify(r.body)).toBe(status);return r.body;}
const ref=()=>({contentVersion:version,id:rid,revision:1});
const releaseBody=(contentId:string,evidence:string[]=[])=>({title:"Isolated authored multiplayer format",mode:"official",contentId,configurations:[],prerequisiteEconomy:null,includeShopPrerequisite:false,laboratory:evidence,availableAt:null});
const approveBody=(r:any)=>({digest:r.digest,requestId:crypto.randomUUID(),environment:config.environment,reason:"Explicit isolated ruleset, construction, laboratory and policy review",definitionsApproved:true,artworkApproved:true,commercialPoliciesApproved:true,prerequisitesApproved:true});
async function save(next:any){workspace=(await ok(developer.request("PUT","/api/developer/workspace",{revision:workspace?.revision??-1,workspace:next}))).workspace;}
async function prepare(contentVersion=version){return ok(developer.request("POST","/api/developer/content-publications/workspace",{revision:workspace.revision,version:contentVersion,name:"Private authored format revision",cardIds:[],ruleIds:[rid],includeApprovedArtwork:false}));}
async function inspectMatch(id:string){return (await pool.query("SELECT m.id,m.revision,m.status,md5(m.state::text) state,md5(m.record::text) replay,jsonb_agg(jsonb_build_object('id',p.id,'deck',md5(p.accepted_snapshot::text)) ORDER BY p.id) decks FROM kd.match m JOIN kd.match_participant p ON p.match_id=m.id WHERE m.id=$1 GROUP BY m.id",[id])).rows[0];}
async function createReadyMatch(decks:any[]){
  let lobby=await ok(players[0].request("POST","/api/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref(),timing:"casual"}));
  for(let i=1;i<4;i++){lobby=await ok(players[0].request("POST",`/api/multiplayer/lobbies/${lobby.id}/invitations`,{requestId:crypto.randomUUID(),revision:lobby.revision,username:"author_"+run+"_p"+i}));const invitations=await ok(players[i].request("GET","/api/multiplayer/invitations")),inv=invitations.invitations.find((v:any)=>v.lobbyId===lobby.id&&v.status==="pending");await ok(players[i].request("POST",`/api/multiplayer/invitations/${inv.id}/respond`,{requestId:crypto.randomUUID(),accept:true}));lobby=await ok(players[0].request("GET",`/api/multiplayer/lobbies/${lobby.id}`));}
  for(let i=0;i<4;i++){const own=await ok(players[i].request("GET",`/api/multiplayer/lobbies/${lobby.id}`));await ok(players[i].request("POST",`/api/multiplayer/lobbies/${lobby.id}/ready`,{requestId:crypto.randomUUID(),revision:own.revision,ready:true,deckId:decks[i].id,deckRevision:decks[i].revision}));}
  lobby=await ok(players[0].request("GET",`/api/multiplayer/lobbies/${lobby.id}`));lobby=await ok(players[0].request("POST",`/api/multiplayer/lobbies/${lobby.id}/start`,{requestId:crypto.randomUUID(),revision:lobby.revision}));return lobby.matchId as string;
}
beforeAll(async()=>{
  await applyMigrations(pool,config);await seedRepository(pool);original=await activeContent(pool);base=structuredClone(original);base.id="authoring-base-"+run;
  const latest=(await pool.query("SELECT DISTINCT ON(card_id) card_id,definition_revision,definition FROM kd.card_revision ORDER BY card_id,definition_revision DESC")).rows;
  for(const c of base.cards){const prior=latest.find(v=>v.card_id===c.id);if(prior&&c.collectible)c.collectible.definitionRevision=Math.max(c.collectible.definitionRevision,prior.definition_revision+(gameplayFingerprint(c)===gameplayFingerprint(prior.definition)?0:1));}
  await publishContent(pool,base,"official",true,process.cwd(),undefined,"explicit-repository");app=await createApi(config,pool);admin=await new Client().register("admin","administrator");developer=await new Client().register("developer","developer");foreign=await new Client().register("foreign","developer");for(let i=0;i<4;i++)players.push(await new Client().register("p"+i));
  let w=initialWorkspace();w.working={...structuredClone(base),id:"working",kind:"draft"};rule=privateAuthoredRuleset();rule.id=rid;rule.config.collection="mixed";rule.construction.size={kind:"exact",count:7};rule.construction.openingHand=2;w.working.rulesets.push(rule);w=publishRuleset(w,rule);
  scenario=await makeMultiplayerScenario(w.working,rule,Array.from({length:4},()=>[...cards]),{classification:"production-representative",authoringRevision:w.rulesetVersions!.at(-1),shuffle:false});const session=await MultiplayerLaboratorySession.create(scenario);for(let i=0;i<4;i++)await session.execute(laboratoryParticipant(i),{type:"mulligan",cards:[]});scenario=session.capture();scenario.intended={actor:session.state.active,action:executionLegalPlays(session.state)[0]};const expected=await multiplayerRegression(scenario);scenario.expected={stateSignature:expected.stateSignature,minimumPlacements:1};w.multiplayerScenarios=[scenario];await save(w);
});
afterAll(async()=>{if(original)await publishContent(pool,original,"official",true,process.cwd(),undefined,"explicit-repository");await app?.close();await pool.end();});

describe.sequential("existing Studio publication services carry an executable private ruleset",()=>{
  it("persists a verified private scenario and rejects corrupt copies without replacing the workspace",async()=>{
    expect((await ok(developer.request("GET","/api/developer/workspace"))).workspace.multiplayerScenarios[0].id).toBe(scenario.id);
    const corrupt=structuredClone(workspace);corrupt.multiplayerScenarios[0].contentChecksum="0".repeat(64);const before=workspace.revision;expect((await developer.request("PUT","/api/developer/workspace",{revision:before,workspace:corrupt})).status).toBe(400);
    expect((await ok(developer.request("GET","/api/developer/workspace"))).revision).toBe(before);expect((await players[0].request("GET","/api/developer/workspace")).status).toBe(403);
  });
  it("prepares explicitly selected rules without registering identities or activating the catalog",async()=>{
    const before=(await pool.query("SELECT count(*)::int n FROM kd.card_identity")).rows[0].n;draft=await prepare();expect((await activeContent(pool)).id).toBe(base.id);
    const detail=await ok(developer.request("GET","/api/developer/content-publications/"+draft.id));expect(detail.payload.ruleIds).toEqual([rid]);expect(detail.rulesets[0].multiplayerEngine).toBe("1.7.0-private.1");expect(detail.rulesets[0].construction.size.count).toBe(7);
    expect((await pool.query("SELECT count(*)::int n FROM kd.card_identity")).rows[0].n).toBe(before);expect((await foreign.request("GET","/api/developer/content-publications/"+draft.id)).status).toBe(404);
  });
  it("exports and imports a ruleset-only portable candidate without accounts or imported approvals",async()=>{
    const exported=await developer.request("GET",`/api/developer/content-publications/${draft.id}/export`);expect(exported.status).toBe(200);zip=exported.bytes;
    const imported=await ok(foreign.request("POST","/api/developer/content-publications/package",zip,{"content-type":"application/zip"})),detail=await ok(foreign.request("GET","/api/developer/content-publications/"+imported.id));
    expect(detail.payload.ruleIds).toEqual([rid]);expect(detail.approvals).toEqual([]);expect(detail.publication).toBeNull();expect(detail.payload.pack.rulesets.some((r:any)=>r.id===rid)).toBe(true);
    expect(JSON.stringify(detail.payload.pack)).not.toContain(developer.id);expect((await activeContent(pool)).id).toBe(base.id);
  });
  it("requires coordinated administrator review and exact representative placement evidence",async()=>{
    const direct={digest:draft.digest,baseVersion:draft.baseVersion,environment:config.environment,reason:"Explicit isolated attempted standalone review",definitionsApproved:true,artworkApproved:true};expect((await admin.request("POST",`/api/admin/content-publications/${draft.id}/approve`,{...direct,coordinated:true})).status).toBe(400);expect((await admin.request("POST",`/api/admin/content-publications/${draft.id}/approve`,direct)).body.error.code).toBe("ruleset_coordinated_review");expect((await developer.request("POST",`/api/admin/content-publications/${draft.id}/approve`,direct)).status).toBe(403);
    release=await ok(developer.request("POST","/api/developer/publication-center/releases",releaseBody(draft.id)));const preview=await ok(developer.request("POST",`/api/developer/publication-center/releases/${release.id}/preview`,{}));expect(preview.valid).toBe(false);expect(preview.issues.some((i:any)=>i.code==="laboratory_ruleset_coverage")).toBe(true);expect((await activeContent(pool)).id).toBe(base.id);
  });
  it("executes and pins the actual candidate with no economic, ownership or match mutations",async()=>{
    const counts=async()=>(await pool.query("SELECT (SELECT count(*)::int FROM kd.inventory) inventory,(SELECT count(*)::int FROM kd.currency_entry) wallet,(SELECT count(*)::int FROM kd.match) matches")).rows[0],before=await counts();
    expect((await foreign.request("POST","/api/developer/publication-center/laboratory",{draftId:draft.id,scenarioId:scenario.id})).status).toBe(404);lab=await ok(developer.request("POST","/api/developer/publication-center/laboratory",{draftId:draft.id,scenarioId:scenario.id}));expect(lab.report.passed).toBe(true);expect(lab.report.coveredRules).toEqual([rid]);expect(lab.report.classification).toBe("production-representative");expect(lab.report.rewardsGranted).toBe(false);expect(await counts()).toEqual(before);
  });
  it("publishes the immutable format through the same approved coordinated release",async()=>{
    release=await ok(developer.request("POST","/api/developer/publication-center/releases",releaseBody(draft.id,[lab.id])));expect((await ok(developer.request("POST",`/api/developer/publication-center/releases/${release.id}/preview`,{}))).valid).toBe(true);
    expect((await developer.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,approveBody(release))).status).toBe(403);approval=await ok(admin.request("POST",`/api/admin/publication-center/releases/${release.id}/approve`,approveBody(release)));
    expect((await ok(admin.request("POST",`/api/admin/publication-center/releases/${release.id}/activate`,{approvalId:approval.approvalId,digest:release.digest}))).status).toBe("published");expect((await activeContent(pool)).id).toBe(version);
    await seedRepository(pool);expect((await activeContent(pool)).id).toBe(version);
    const published=(await ok(players[0].request("GET","/api/multiplayer/rulesets"))).rulesets.find((r:any)=>r.ref.id===rid);expect(published.supported).toBe(true);expect(published.multiplayer.participantCount).toBe(4);expect(published.construction.size.count).toBe(7);
  });
  it("denies client overrides and never interprets the format as Classic matchmaking",async()=>{
    const changed=structuredClone(rule.multiplayer);changed.policy.turnOrder.reverse();const bad=await players[0].request("POST","/api/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref(),privateExecution:changed});expect(bad.body.error.code).toBe("published_ruleset_override");
    const size=await players[0].request("POST","/api/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref(),participantCount:2});expect(size.body.error.code).toBe("private_configuration_mismatch");
    const {privateRuleset}=await import("../multiplayer-rules");await expect(privateRuleset(pool,ref())).rejects.toMatchObject({code:"unsupported_ruleset"});
  });
  it("starts and completes a real owned seven-card match, freezing the published format and all decks",async()=>{
    const actor=profile((await pool.query("SELECT * FROM kd.player WHERE id=$1",[admin.id])).rows[0]),decks=[];
    for(const p of players){await ok(p.request("POST","/api/starting-collection",{kindred:"Nature",idempotencyKey:crypto.randomUUID()}));await grant(pool,p.id,crypto.randomUUID(),"Declared isolated authored-format owned-card fixture",cards.map(id=>({editionId:`${id}:${base.cards.find((c:any)=>c.id===id).collectible.edition}`,quantity:1})),actor);
      decks.push(await ok(p.request("POST","/api/decks",{name:"Authored seven-card private formation",cards,config:{scoring:"classic",mode:"standard",collection:"Nature"},rulesetRef:ref(),formatId:null}),201));}
    finishedId=await createReadyMatch(decks);let views=await Promise.all(players.map(p=>ok(p.request("GET","/api/multiplayer/matches/"+finishedId))));
    for(let i=0;i<4;i++)await ok(players[i].request("POST",`/api/multiplayer/matches/${finishedId}/actions`,{schema:1,requestId:crypto.randomUUID(),participantId:views[i].participantId,expectedRevision:i,action:{type:"mulligan",cards:[]}}));
    for(let step=0;step<100;step++){views=await Promise.all(players.map(p=>ok(p.request("GET","/api/multiplayer/matches/"+finishedId))));if(views[0].status==="finished")break;const i=views.findIndex(v=>v.participantId===v.activeParticipantId),v=views[i];await ok(players[i].request("POST",`/api/multiplayer/matches/${finishedId}/actions`,{schema:1,requestId:crypto.randomUUID(),participantId:v.participantId,expectedRevision:v.revision,action:v.legalActions[0]??{type:"pass"}}));}
    expect(views.every(v=>v.status==="finished")).toBe(true);expect(views.every(v=>v.configuration.openingHand===2&&v.configuration.deckSize===7)).toBe(true);expect(views.every(v=>v.ruleset.contentVersion===version)).toBe(true);
    await validateStoredMatchReplay(pool,(await pool.query("SELECT id,record FROM kd.match WHERE id=$1",[finishedId])).rows[0]);expect((await pool.query("SELECT count(*)::int n FROM kd.network_result WHERE match_id=$1",[finishedId])).rows[0].n).toBe(1);expect((await pool.query("SELECT count(*)::int n FROM kd.match_completion WHERE match_id=$1",[finishedId])).rows[0].n).toBe(0);
    activeId=await createReadyMatch(decks);beforeRetirement=await inspectMatch(activeId);
  });
  it("rejects rewriting a published ruleset revision and retires future starts through a reviewed revision",async()=>{
    const create={requestId:crypto.randomUUID(),rulesetRef:ref(),timing:"casual"},open=await ok(players[0].request("POST","/api/multiplayer/lobbies",create));
    await ok(players[0].request("POST",`/api/multiplayer/lobbies/${open.id}/invitations`,{requestId:crypto.randomUUID(),revision:open.revision,username:"author_"+run+"_p1"}));
    const pending=(await ok(players[1].request("GET","/api/multiplayer/invitations"))).invitations.find((i:any)=>i.lobbyId===open.id&&i.status==="pending");expect(pending).toBeTruthy();
    let next=structuredClone(workspace);next.working.rulesets.find((r:any)=>r.id===rid).name="An unauthorized same-revision correction";await save(next);expect((await developer.request("POST","/api/developer/content-publications/workspace",{revision:workspace.revision,version:"illegal-rule-rewrite-"+run,name:"Rejected correction",cardIds:[],ruleIds:[rid],includeApprovedArtwork:false})).body.error.code).toBe("ruleset_revision_required");
    next=structuredClone(workspace);const r=next.working.rulesets.find((r:any)=>r.id===rid);r.name=rule.name;r.revision=2;r.availability="retired";await save(next);const retired=await prepare("retired-format-"+run),retirement=await ok(developer.request("POST","/api/developer/publication-center/releases",releaseBody(retired.id))),a=await ok(admin.request("POST",`/api/admin/publication-center/releases/${retirement.id}/approve`,approveBody(retirement)));await ok(admin.request("POST",`/api/admin/publication-center/releases/${retirement.id}/activate`,{approvalId:a.approvalId,digest:retirement.digest}));
    const replayed=await ok(players[0].request("POST","/api/multiplayer/lobbies",create));expect(replayed.id).toBe(open.id);expect(replayed.replayed).toBe(true);expect(replayed.futureStartsEnabled).toBe(false);
    const retiredLobby=await ok(players[0].request("GET",`/api/multiplayer/lobbies/${open.id}`));expect((await players[0].request("POST",`/api/multiplayer/lobbies/${open.id}/invitations`,{requestId:crypto.randomUUID(),revision:retiredLobby.revision,username:"author_"+run+"_p2"})).body.error.code).toBe("ruleset_retired");
    expect((await players[1].request("POST",`/api/multiplayer/invitations/${pending.id}/respond`,{requestId:crypto.randomUUID(),accept:true})).body.error.code).toBe("ruleset_retired");
    await ok(players[1].request("POST",`/api/multiplayer/invitations/${pending.id}/respond`,{requestId:crypto.randomUUID(),accept:false}));
    expect((await players[0].request("POST","/api/multiplayer/lobbies",{requestId:crypto.randomUUID(),rulesetRef:ref()})).body.error.code).toBe("ruleset_retired");expect(await inspectMatch(activeId)).toEqual(beforeRetirement);expect((await ok(players[0].request("GET","/api/multiplayer/matches/"+activeId))).status).toBe("mulligan");expect((await ok(players[0].request("GET","/api/multiplayer/matches/"+finishedId))).status).toBe("finished");
  });
  it("revalidates actual stored Laboratory evidence and detects corrupt report outcomes on restoration",async()=>{
    await verifyContentStorage(pool);
    await transaction(pool,async c=>{await c.query("SAVEPOINT laboratory_fault");try{await c.query("ALTER TABLE kd.content_release_lab DISABLE TRIGGER USER");await c.query("UPDATE kd.content_release_lab SET report=jsonb_set(report,'{placements}','999') WHERE id=$1",[lab.id]);await expect(verifyContentStorage(c)).rejects.toThrow(/laboratory receipt differs/);}finally{await c.query("ROLLBACK TO SAVEPOINT laboratory_fault");await c.query("RELEASE SAVEPOINT laboratory_fault");}});
    await verifyContentStorage(pool);
  });
});
