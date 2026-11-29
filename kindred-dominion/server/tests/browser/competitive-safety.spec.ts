import {test,expect,type Page,type BrowserContext} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import {readConfig} from "../../config";
import {database,target} from "../../db";
import {applyMigrations} from "../../migrations";
import {seedRepository} from "../../catalog";
import {createApi} from "../../app";
import {grant} from "../../inventory";
import {keyed} from "../../security";
import type {Actor} from "../../auth";
import {currentOwnerContent} from "../../../src/content/current";
import {validateRecord,replayAt} from "../../../src/replay/record";
import {releaseServices} from "./release-services";
import {register,login,chooseStarter,nav,playerApi,acceptedPresentation} from "./player-helpers";

const enabled=process.env.KINDRED_MO_ACCEPT==="yes",config=readConfig(),pool=database(config),services=releaseServices(config.apiPort,Number(new URL(config.origin).port));
if(enabled&&(config.environment!=="integration"||config.port===5432||config.apiPort===3001||new URL(config.origin).port==="5173"||!config.privateMultiplayer||config.registration!=="local"))throw Error("Private networking acceptance requires an explicit registered disposable target and dedicated compiled-service ports.");
const run=crypto.randomBytes(5).toString("hex"),pack=currentOwnerContent();
let password=crypto.randomBytes(26).toString("base64url"),recovery:any=null;
let admin:Actor,accountSerial=0;
type Person={context:BrowserContext;page:Page;username:string;deck:any;seat:number};
const plan:string[]=[];
for(const card of pack.cards.filter(c=>c.kindred==="Nature"&&c.type==="standard"&&c.rank===1))for(let copy=0;copy<Math.min(2,card.maxCopies??2)&&plan.length<15;copy++)plan.push(card.id);
if(plan.length!==15)throw Error("The actual founding definitions did not provide fifteen legal rank-one fixture slots.");

test.use({baseURL:config.origin,viewport:{width:1440,height:1000}});
test.beforeAll(async()=>{
  if(!enabled)return;await fs.mkdir(".local/v1.4",{recursive:true});await fs.mkdir(".local/v17mo/screenshots",{recursive:true});await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);
  const recovered=process.env.KINDRED_MO_REUSE_FIXTURE;
  if(recovered){if(!recovered.replaceAll("\\","/").startsWith(".local/v17mo/browser/"))throw Error("Only an explicit ignored MO disposable fixture may be reused.");recovery=JSON.parse(await fs.readFile(recovered,"utf8"));if(recovery.disposable!==true||recovery.database!==config.database||recovery.accounts.length!==3)throw Error("Reusable fixture database/account guard failed.");password=recovery.password;const stored=(await pool.query("SELECT * FROM kd.player WHERE username=$1 AND role='administrator' AND status='active'",[recovery.admin])).rows[0];if(!stored)throw Error("Reusable fixture administrator is unavailable.");admin={id:stored.id,username:stored.username,displayName:stored.display_name,email:stored.email,role:stored.role,startingKindred:stored.starting_kindred,defaultDeckId:stored.default_deck_id,createdAt:stored.created_at};}
  else {const setup=await createApi(config,pool),remoteAddress="127.91.62.13",session=await setup.inject({method:"GET",url:"/api/session",remoteAddress}),cookie=String(session.headers["set-cookie"]).split(";")[0];
  const created=await setup.inject({method:"POST",url:"/api/accounts",remoteAddress,headers:{cookie,origin:config.origin,"x-csrf-token":session.json().csrf},payload:{username:"mo_setup_"+run,email:"mo_setup_"+run+"@example.test",password,displayName:"Disposable ownership fixture authority"}});expect(created.statusCode).toBe(201);
  await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[created.json().player.id]);admin={...created.json().player,role:"administrator"};await setup.close();}
  await fs.mkdir(`.local/v17mo/browser/${config.database}/${run}`,{recursive:true});await fs.writeFile(`.local/v17mo/browser/${config.database}/${run}/credentials.private.json`,JSON.stringify({disposable:true,database:config.database,password,admin:admin.username,accounts:[]},null,2));await services.start();
});
test.afterAll(async()=>{await services.stop();await pool.end();});
// Separate bulk fixture setup from gameplay without resetting or weakening limits.
test.beforeEach(async()=>{if(!enabled)return;const row=(await pool.query("SELECT greatest(0,extract(epoch FROM window_at+interval '60 seconds'-clock_timestamp())*1000)::float8 remaining FROM kd.rate_bucket WHERE key=$1",["api:"+keyed("127.0.0.1",config)])).rows[0],ms=Math.ceil(row?.remaining??0);expect(ms).toBeLessThanOrEqual(60000);if(ms>0)await new Promise(resolve=>setTimeout(resolve,ms+50));});


async function person(browser:any,label:string,mobile=false):Promise<Person>{
  const context=await browser.newContext({baseURL:config.origin,viewport:mobile?{width:390,height:844}:{width:1440,height:1000},hasTouch:mobile,isMobile:mobile}),page=await context.newPage(),username=recovery?recovery.accounts[accountSerial++].username:`mo_${label.slice(0,7)}_${run}_${accountSerial++}`;
  if(recovery)await login(page,username,password);else{await register(page,username,password,label+" private participant");await chooseStarter(page,"Nature");}
  const collection=(await playerApi(page,"/collection")).body,actor=(await playerApi(page,"/profile")).body.player,quantities=new Map<string,number>();
  for(const row of collection.inventory)quantities.set(row.card_id,(quantities.get(row.card_id)??0)+row.quantity);
  const counts=new Map<string,number>();for(const id of plan)counts.set(id,(counts.get(id)??0)+1);
  const changes=[...counts].flatMap(([id,count])=>{const quantity=count-(quantities.get(id)??0),card=pack.cards.find(c=>c.id===id)!;return quantity>0?[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity}]:[];});
  // Declared disposable setup uses the existing audited grant service. Neither
  // hands, RNG, game state nor printed definitions are edited to obtain a draw.
  if(changes.length)await grant(pool,actor.id,crypto.randomUUID(),"Declared private multiplayer rank-one opening fixture",changes,admin);
  const saved=await playerApi(page,"/decks","POST",{name:"Private owned rank-one formation",cards:plan,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(saved.status,JSON.stringify(saved.body)).toBe(201);
  const file=`.local/v17mo/browser/${config.database}/${run}/credentials.private.json`,credentials=JSON.parse(await fs.readFile(file,"utf8"));credentials.accounts.push({username,accountId:actor.id});await fs.writeFile(file,JSON.stringify(credentials,null,2));
  await nav(page,"Private play");await expect(page.getByRole("heading",{name:"Private multiplayer",exact:true})).toBeVisible();return {context,page,username,deck:saved.body,seat:-1};
}
async function readyMatch(host:Person,guest:Person){
  await host.page.getByRole("button",{name:"Create private lobby",exact:true}).click();const h=host.page.getByRole("region",{name:"Private lobby",exact:true});await expect(h).toBeVisible();const lobbyId=(await h.getAttribute("data-lobby-id"))!;
  const invited=host.page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(`/api/multiplayer/lobbies/${lobbyId}/invitations`));
  await host.page.getByLabel("Invite player username",{exact:true}).fill(guest.username);await host.page.getByRole("button",{name:"Send private invitation",exact:true}).click();expect((await invited).status()).toBe(200);
  await guest.page.getByRole("button",{name:"Refresh invitations and lobbies",exact:true}).click();await guest.page.getByRole("button",{name:"Accept private invitation",exact:true}).click();await expect(guest.page.getByRole("region",{name:"Private lobby",exact:true})).toBeVisible();
  await host.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await expect(h.locator(".network-roster li")).toHaveCount(2);
  for(const participant of [host,guest]){await participant.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await participant.page.getByLabel("Private lobby deck",{exact:true}).selectOption(participant.deck.id);await participant.page.getByRole("button",{name:"Ready with selected deck",exact:true}).click();await expect(participant.page.getByRole("region",{name:"Private lobby",exact:true}).locator(".network-roster li").filter({hasText:"You"})).toContainText("Ready");}
  await host.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await expect(host.page.getByRole("button",{name:"Start private match",exact:true})).toBeEnabled();
  await host.page.screenshot({path:".local/v17mo/screenshots/ready-lobby.png",fullPage:true});await host.page.getByRole("button",{name:"Start private match",exact:true}).click();await expect(host.page.locator("[data-network-match]")).toBeVisible();const id=(await host.page.locator("[data-network-match]").getAttribute("data-network-match"))!;
  await guest.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await guest.page.getByRole("button",{name:"Open private match",exact:true}).click();await expect(guest.page.locator("[data-network-match]")).toBeVisible();
  host.seat=Number(await host.page.locator("[data-network-match]").getAttribute("data-viewer-seat"));guest.seat=Number(await guest.page.locator("[data-network-match]").getAttribute("data-viewer-seat"));expect([host.seat,guest.seat]).toEqual([0,1]);
  await expect(host.page.locator(".player-hand-card")).toHaveCount(5);await expect(guest.page.locator(".player-hand-card")).toHaveCount(5);
  return {id,lobbyId};
}
async function synced(people:Person[],revision:number){for(const p of people){await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-authoritative-revision",String(revision));await p.page.locator(".resolution-controls").waitFor({state:"hidden"});}}
async function buttonAction(p:Person,id:string,name:string){const [r]=await Promise.all([p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST"),p.page.getByRole("button",{name,exact:true}).click()]);expect(r.status(),await r.text()).toBe(200);return r.json();}
async function opening(host:Person,guest:Person,id:string){
  let view=await buttonAction(host,id,"Keep hand");await expect(host.page.getByText("Your opening choice is saved. Waiting for the other participant.",{exact:true})).toBeVisible();await expect(host.page.getByRole("button",{name:"Keep hand",exact:true})).toBeDisabled();await synced([guest],view.revision);
  view=await buttonAction(guest,id,"Keep hand");await acceptedPresentation(guest.page,view);await synced([host,guest],view.revision);return view;
}
async function move(p:Person,id:string,view:any){
  const action=view.legalActions[0];if(!action)return buttonAction(p,id,"Pass turn");
  const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST"),hand=p.page.locator(`[data-hand-instance="${action.card}"]`),coordinate=`${String.fromCharCode(65+action.row)}${action.col+1}`,tile=p.page.locator(`.player-battle-tile[data-coordinate="${coordinate}"] .player-tile-action`);
  await Promise.all([response,(async()=>{await hand.click();await tile.click();})()]);
  const r=await response;expect(r.status(),await r.text()).toBe(200);const result=await r.json();await acceptedPresentation(p.page,result);return result;
}

async function privateHome(p:Person){await p.page.goto("/#multiplayer");await p.page.reload();await expect(p.page.getByRole("heading",{name:"Private multiplayer",exact:true})).toBeVisible();}
async function permissions(p:Person,id:string){await privateHome(p);const entry=p.page.locator(".network-history article").filter({has:p.page.locator(`[data-match-id="${id}"]`)});await entry.getByRole("button",{name:"Spectators, replay and safety",exact:true}).click();return p.page.getByRole("region",{name:"Private match permissions",exact:true});}
async function mutation(page:Page,suffix:string,button:string){const response=page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(suffix));await page.getByRole("button",{name:button,exact:true}).click();const r=await response;expect(r.status()).toBe(200);return r.json();}

test.describe.serial("Compiled private observation, verified result and safety acceptance",()=>{
  test("uses independent players, a touch spectator and an administrator through consent, replay, reporting and isolated fixture review",async({browser})=>{
    test.skip(!enabled);test.setTimeout(360000);const host=await person(browser,"host"),guest=await person(browser,"guest"),viewer=await person(browser,"viewer",true),people=[host,guest,viewer],errors:string[]=[];
    const adminContext=await browser.newContext({baseURL:config.origin,viewport:{width:1440,height:1000}}),adminPage=await adminContext.newPage();for(const p of [...people.map(p=>p.page),adminPage])p.on("pageerror",e=>errors.push(e.message));
    try{
      const {id}=await readyMatch(host,guest);await opening(host,guest,id);const view=(await playerApi(host.page,`/multiplayer/matches/${id}`)).body;const actor=view.active===host.seat?host:guest,actorView=(await playerApi(actor.page,`/multiplayer/matches/${id}`)).body;const after=await move(actor,id,actorView);await synced([host,guest],after.revision);
      let tool=await permissions(host,id);await mutation(host.page,`/api/multiplayer/matches/${id}/observer-consent`,"Allow invited spectators");await expect(tool).toContainText("Spectator access is currently disabled.");
      await permissions(guest,id);await mutation(guest.page,`/api/multiplayer/matches/${id}/observer-consent`,"Allow invited spectators");
      await host.page.getByRole("button",{name:"Refresh spectator permissions",exact:true}).click();await expect(tool).toContainText("All human participants currently allow invited spectators.");
      await tool.getByLabel("Spectator username",{exact:true}).fill(viewer.username);await mutation(host.page,`/api/multiplayer/matches/${id}/observers`,"Invite public-only spectator");
      await viewer.page.getByRole("button",{name:"Refresh spectator invitations",exact:true}).click();await viewer.page.locator(`[data-observation-match="${id}"]`).getByRole("button",{name:"Watch invited match",exact:true}).tap();await expect(viewer.page.getByRole("region",{name:"Read-only Classic battlefield",exact:true})).toBeVisible();
      await expect(viewer.page.getByText("Your recorded hand",{exact:true})).toHaveCount(0);await expect(viewer.page.getByRole("button",{name:"Pass turn",exact:true})).toHaveCount(0);await expect(viewer.page.locator("body")).toHaveJSProperty("scrollWidth",390);
      const publicView=(await playerApi(viewer.page,`/multiplayer/matches/${id}/observe`)).body,stored=(await pool.query("SELECT state FROM kd.match WHERE id=$1",[id])).rows[0].state;
      expect(publicView).toMatchObject({hand:[],legalActions:[],participantId:null,observationRole:"spectator"});for(const cell of publicView.board.filter((c:any)=>c.creature))await expect(viewer.page.getByText("Recorded power "+cell.creature.power,{exact:true}).first()).toBeVisible();for(const p of stored.players)for(const hidden of [...p.hand,...p.draw])expect(JSON.stringify(publicView)).not.toContain(JSON.stringify(hidden));
      expect((await playerApi(viewer.page,`/multiplayer/matches/${id}/actions`,"POST",{schema:1,participantId:after.participantId,requestId:crypto.randomUUID(),expectedRevision:after.revision,action:{type:"surrender"}})).status).toBe(404);
      await viewer.page.screenshot({path:".local/v17mo/screenshots/touch-observer.png",fullPage:true});
      const conceding=after.active===host.seat?host:guest;await conceding.page.goto(`/#multiplayer?match=${id}`);await conceding.page.reload();await expect(conceding.page.locator("[data-network-match]")).toBeVisible();
      await conceding.page.getByRole("button",{name:"Details & log",exact:true}).click();await conceding.page.getByText("Concede this match",{exact:true}).click();const surrendered=await mutation(conceding.page,`/api/multiplayer/matches/${id}/actions`,"Confirm surrender");await acceptedPresentation(conceding.page,surrendered);await expect(conceding.page.getByText("BATTLE CONCLUDED",{exact:true})).toBeVisible();tool=await permissions(host,id);
      const result=await playerApi(host.page,`/multiplayer/matches/${id}/verified-result`);expect(result.status).toBe(200);expect(result.body.contract).toMatchObject({source:"engine",engineRecordComplete:true,effects:{ratings:false,rewards:false}});
      await viewer.page.getByRole("button",{name:"Watch full replay",exact:true}).tap();await expect(viewer.page.getByRole("region",{name:"Replay navigation",exact:true})).toContainText("Action 0 /");await viewer.page.getByRole("button",{name:"Final recorded position",exact:true}).click();await expect(viewer.page.getByRole("region",{name:"Read-only Classic battlefield",exact:true})).toContainText("finished");await viewer.page.getByRole("button",{name:"Previous recorded action",exact:true}).click();await expect(viewer.page.getByRole("region",{name:"Replay navigation",exact:true})).toContainText("play");
      await viewer.page.screenshot({path:".local/v17mo/screenshots/protected-replay.png",fullPage:true});
      await host.page.getByRole("button",{name:"Revoke spectator invitation",exact:true}).click();await viewer.page.getByRole("button",{name:"Watch saved live position",exact:true}).click();await expect(viewer.page.getByRole("alert")).toContainText("unavailable");await expect(viewer.page.getByRole("region",{name:"Read-only Classic battlefield",exact:true})).toHaveCount(0);
      const report=tool.locator("article").filter({has:host.page.getByRole("heading",{name:"Report guest private participant",exact:true})});await report.getByText("Report this player",{exact:true}).click();await report.getByLabel("Report category",{exact:true}).selectOption("other");await report.getByLabel("Report explanation",{exact:true}).fill("Isolated browser acceptance report; this is not an allegation against a real owner.");const reportResponse=await mutation(host.page,"/api/safety/reports","Submit private report");await expect(report).toContainText("Report recorded privately.");
      await login(adminPage,admin.username,password);await adminPage.getByRole("link",{name:"Administration",exact:true}).click();await adminPage.getByRole("button",{name:"Player safety and competition",exact:true}).click();await adminPage.getByRole("button",{name:`Review restricted report ${reportResponse.id}`,exact:true}).click();
      await adminPage.getByLabel("Review state",{exact:true}).selectOption("dismissed");await adminPage.getByLabel("Private review note",{exact:true}).fill("Dismissed isolated acceptance fixture; no real player finding.");await mutation(adminPage,`/api/admin/safety/reports/${reportResponse.id}/reviews`,"Append private review");
      await adminPage.getByLabel("Private review note",{exact:true}).fill("Retain isolated evidence for recovery validation without deleting records.");await adminPage.getByLabel("Retention policy key",{exact:true}).fill("dev-acceptance-hold-v1");await mutation(adminPage,`/api/admin/safety/reports/${reportResponse.id}/retention`,"Append retention decision");
      await adminPage.getByText("Create an explicit fixture policy",{exact:true}).click();const definition={schema:1,classification:"isolated-development",adapter:"pairwise-provisional-v1",ruleset:result.body.contract.ruleset,competition:"individual",seasonKey:"browser-dev-only-"+run,initialRating:1200,kFactor:24,scale:400,rankPolicy:"declared-winner-then-score-v1",engineCompleteOnly:true,humanOnly:true,actualRatings:false};
      await adminPage.getByLabel("Fixture policy JSON",{exact:true}).fill(JSON.stringify(definition));await adminPage.getByLabel("Fixture administration reason",{exact:true}).fill("Explicit isolated acceptance fixture; all competitive policy decisions remain unapproved.");const policy=await mutation(adminPage,"/api/admin/fixture-ratings","Create isolated fixture policy");
      await adminPage.getByLabel("Verified private match identifier",{exact:true}).fill(id);await mutation(adminPage,`/api/admin/fixture-ratings/${policy.id}/observe`,"Observe verified fixture result");await expect(adminPage.getByRole("article",{name:"Fixture reconciliation",exact:true})).toContainText("Reconciliation: consistent");
      const fixture=(await playerApi(adminPage,`/admin/fixture-ratings/${policy.id}`)).body,observation=fixture.history.find((h:any)=>h.kind==="observation");
      await adminPage.getByText("Append an explicit fixture correction",{exact:true}).click();await adminPage.getByLabel("Referenced fixture settlement",{exact:true}).fill(observation.id);await adminPage.getByLabel("Correction entries JSON",{exact:true}).fill(JSON.stringify(fixture.heads.map((h:any)=>({subject:h.subject,delta:h.rating>1200?-2:2}))));
      await mutation(adminPage,`/api/admin/fixture-ratings/${policy.id}/corrections`,"Append isolated fixture correction");await expect(adminPage.getByRole("article",{name:"Fixture reconciliation",exact:true})).toContainText("Reconciliation: consistent");expect((await playerApi(adminPage,`/admin/fixture-ratings/${policy.id}`)).body.history).toHaveLength(2);
      await adminPage.screenshot({path:".local/v17mo/screenshots/moderation-fixture.png",fullPage:true});
      expect((await playerApi(viewer.page,"/admin/safety/reports")).status).toBe(403);expect((await playerApi(host.page,`/admin/fixture-ratings/${policy.id}`)).status).toBe(403);
      const before=(await pool.query("SELECT revision,record,state FROM kd.match WHERE id=$1",[id])).rows[0];await services.restart();const own=await playerApi(host.page,`/multiplayer/matches/${id}/replay?index=0`);expect(own.status).toBe(200);expect(own.body.view.hand).toHaveLength(5);expect((await pool.query("SELECT revision,record,state FROM kd.match WHERE id=$1",[id])).rows[0]).toEqual(before);
      expect((await pool.query("SELECT (SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[id])).rows[0]).toEqual({rewards:0,completions:0});
      await fs.writeFile(`.local/v17mo/browser/${config.database}/${run}/result.json`,JSON.stringify({schema:1,compiled:true,database:config.database,matchId:id,reportId:reportResponse.id,fixturePolicyId:policy.id,accounts:people.map(p=>p.username),independentAccounts:4,touchWidth:390,unanimousConsent:true,publicOnly:true,revocation:true,completeReplay:true,administratorReview:true,fixtureOnly:true,restartRead:true,legitimateEffects:false,errors},null,2));expect(errors).toEqual([]);
    }finally{for(const p of people)await p.context.close();await adminContext.close();}
  });
});
