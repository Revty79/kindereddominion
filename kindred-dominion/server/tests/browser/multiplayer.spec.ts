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

const enabled=process.env.KINDRED_NETWORK_ACCEPT==="yes",config=readConfig(),pool=database(config),services=releaseServices(config.apiPort,Number(new URL(config.origin).port));
if(enabled&&(config.environment!=="integration"||config.port===5432||config.apiPort===3001||new URL(config.origin).port==="5173"||!config.privateMultiplayer||config.registration!=="local"))throw Error("Private networking acceptance requires an explicit registered disposable target and dedicated compiled-service ports.");
const run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),pack=currentOwnerContent();
let admin:Actor,accountSerial=0;
type Person={context:BrowserContext;page:Page;username:string;deck:any;seat:number};
const plan:string[]=[];
for(const card of pack.cards.filter(c=>c.kindred==="Nature"&&c.type==="standard"&&c.rank===1))for(let copy=0;copy<Math.min(2,card.maxCopies??2)&&plan.length<15;copy++)plan.push(card.id);
if(plan.length!==15)throw Error("The actual founding definitions did not provide fifteen legal rank-one fixture slots.");

test.use({baseURL:config.origin,viewport:{width:1440,height:1000}});
test.beforeAll(async()=>{
  if(!enabled)return;await fs.mkdir(".local/v1.4",{recursive:true});await fs.mkdir(".local/v17de/screenshots",{recursive:true});await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);
  const setup=await createApi(config,pool),remoteAddress="127.91.62.13",session=await setup.inject({method:"GET",url:"/api/session",remoteAddress}),cookie=String(session.headers["set-cookie"]).split(";")[0];
  const created=await setup.inject({method:"POST",url:"/api/accounts",remoteAddress,headers:{cookie,origin:config.origin,"x-csrf-token":session.json().csrf},payload:{username:"net_setup_"+run,email:"net_setup_"+run+"@example.test",password,displayName:"Disposable ownership fixture authority"}});expect(created.statusCode).toBe(201);
  await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[created.json().player.id]);admin={...created.json().player,role:"administrator"};await setup.close();await services.start();
});
test.afterAll(async()=>{await services.stop();await pool.end();});
// Separate bulk fixture setup from gameplay without resetting or weakening limits.
test.beforeEach(async()=>{if(!enabled)return;const row=(await pool.query("SELECT greatest(0,extract(epoch FROM window_at+interval '60 seconds'-clock_timestamp())*1000)::float8 remaining FROM kd.rate_bucket WHERE key=$1",["api:"+keyed("127.0.0.1",config)])).rows[0],ms=Math.ceil(row?.remaining??0);expect(ms).toBeLessThanOrEqual(60000);if(ms>0)await new Promise(resolve=>setTimeout(resolve,ms+50));});


async function person(browser:any,label:string,mobile=false):Promise<Person>{
  const context=await browser.newContext({baseURL:config.origin,viewport:mobile?{width:390,height:844}:{width:1440,height:1000},hasTouch:mobile,isMobile:mobile}),page=await context.newPage(),username=`net_${label.slice(0,7)}_${run}_${accountSerial++}`;
  await register(page,username,password,label+" private participant");await chooseStarter(page,"Nature");
  const collection=(await playerApi(page,"/collection")).body,actor=(await playerApi(page,"/profile")).body.player,quantities=new Map<string,number>();
  for(const row of collection.inventory)quantities.set(row.card_id,(quantities.get(row.card_id)??0)+row.quantity);
  const counts=new Map<string,number>();for(const id of plan)counts.set(id,(counts.get(id)??0)+1);
  const changes=[...counts].flatMap(([id,count])=>{const quantity=count-(quantities.get(id)??0),card=pack.cards.find(c=>c.id===id)!;return quantity>0?[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity}]:[];});
  // Declared disposable setup uses the existing audited grant service. Neither
  // hands, RNG, game state nor printed definitions are edited to obtain a draw.
  if(changes.length)await grant(pool,actor.id,crypto.randomUUID(),"Declared private multiplayer rank-one opening fixture",changes,admin);
  const saved=await playerApi(page,"/decks","POST",{name:"Private owned rank-one formation",cards:plan,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(saved.status,JSON.stringify(saved.body)).toBe(201);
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
  await host.page.screenshot({path:".local/v17de/screenshots/ready-lobby.png",fullPage:true});await host.page.getByRole("button",{name:"Start private match",exact:true}).click();await expect(host.page.locator("[data-network-match]")).toBeVisible();const id=(await host.page.locator("[data-network-match]").getAttribute("data-network-match"))!;
  await guest.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await guest.page.getByRole("button",{name:"Open private match",exact:true}).click();await expect(guest.page.locator("[data-network-match]")).toBeVisible();
  host.seat=Number(await host.page.locator("[data-network-match]").getAttribute("data-viewer-seat"));guest.seat=Number(await guest.page.locator("[data-network-match]").getAttribute("data-viewer-seat"));expect([host.seat,guest.seat]).toEqual([0,1]);
  await expect(host.page.locator(".player-hand-card")).toHaveCount(5);await expect(guest.page.locator(".player-hand-card")).toHaveCount(5);
  return {id,lobbyId};
}
async function synced(people:Person[],revision:number){for(const p of people){await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-authoritative-revision",String(revision));await p.page.locator(".resolution-controls").waitFor({state:"hidden"});}}
async function buttonAction(p:Person,id:string,name:string){const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");await p.page.getByRole("button",{name,exact:true}).click();const r=await response;expect(r.status(),await r.text()).toBe(200);return r.json();}
async function opening(host:Person,guest:Person,id:string){
  let view=await buttonAction(host,id,"Keep hand");await expect(host.page.getByText("Your opening choice is saved. Waiting for the other participant.",{exact:true})).toBeVisible();await expect(host.page.getByRole("button",{name:"Keep hand",exact:true})).toBeDisabled();await synced([guest],view.revision);
  view=await buttonAction(guest,id,"Keep hand");await acceptedPresentation(guest.page,view);await synced([host,guest],view.revision);return view;
}
async function move(p:Person,id:string,view:any){
  const action=view.legalActions[0];if(!action)return buttonAction(p,id,"Pass turn");
  const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST"),hand=p.page.locator(`[data-hand-instance="${action.card}"]`),coordinate=`${String.fromCharCode(65+action.row)}${action.col+1}`,tile=p.page.locator(`.player-battle-tile[data-coordinate="${coordinate}"] .player-tile-action`);
  if(p.seat===1){await hand.tap();await tile.tap();}else{await hand.click();await tile.click();}
  const r=await response;expect(r.status(),await r.text()).toBe(200);const result=await r.json();await acceptedPresentation(p.page,result);return result;
}

test.describe.serial("Compiled authenticated private Classic",()=>{
  test("creates a lobby and completes one authoritative match between independent desktop and touch accounts",async({browser})=>{
    test.skip(!enabled);test.setTimeout(240000);const host=await person(browser,"host"),guest=await person(browser,"guest",true),people=[host,guest],errors:string[]=[];for(const p of people)p.page.on("pageerror",e=>errors.push(e.message));
    try{
      const {id}=await readyMatch(host,guest);let view=await opening(host,guest,id);const placements=[0,0];
      for(let turn=0;turn<6&&view.status!=="finished";turn++){
        const p=people.find(p=>p.seat===view.active)!;await synced(people,view.revision);const current=(await playerApi(p.page,`/multiplayer/matches/${id}`)).body;const playable=current.legalActions.length>0;view=await move(p,id,current);if(playable)placements[p.seat]++;await synced(people,view.revision);
      }
      expect(placements[0]).toBeGreaterThan(0);expect(placements[1]).toBeGreaterThan(0);
      await host.page.screenshot({path:".local/v17de/screenshots/desktop-live-match.png",fullPage:true});await guest.page.screenshot({path:".local/v17de/screenshots/touch-live-match.png",fullPage:true});
      for(let i=0;i<3&&view.status!=="finished";i++){const p=people.find(p=>p.seat===view.active)!;view=await buttonAction(p,id,"Pass turn");await acceptedPresentation(p.page,view);await synced(people,view.revision);}
      expect(view.status).toBe("finished");for(const p of people)await expect(p.page.getByRole("region",{name:"Match result",exact:true})).toBeVisible();
      const a=(await playerApi(host.page,`/multiplayer/matches/${id}`)).body,b=(await playerApi(guest.page,`/multiplayer/matches/${id}`)).body;expect(a.result).toEqual(b.result);expect(a.score).toEqual(b.score);
      const stored=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[id])).rows[0];validateRecord(stored.record);expect(replayAt(stored.record,stored.record.actions.length).state.result).toEqual(stored.state.result);expect(stored.testing_access).toBe(true);
      expect((await pool.query("SELECT count(*)::int n FROM kd.network_result WHERE match_id=$1",[id])).rows[0].n).toBe(1);expect((await pool.query("SELECT count(*)::int n FROM kd.match_reward WHERE match_id=$1",[id])).rows[0].n).toBe(0);
      for(const [p,seat]of [[host,0],[guest,1]]as const){const projection=seat===0?a:b;for(const hidden of [...stored.state.players[1-seat].hand,...stored.state.players[1-seat].draw])expect(JSON.stringify(projection)).not.toContain(JSON.stringify(hidden));expect((await playerApi(p.page,`/matches/${id}/replay`)).status).toBe(404);}
      expect(await guest.page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);expect(errors).toEqual([]);
      await fs.writeFile(".local/v17de/browser-result.json",JSON.stringify({compiled:true,independentAuthenticatedAccounts:2,desktopAndTouch390:true,actualPlacements:placements,finished:true,consistentScoreAndResult:true,deterministicServerReplay:true,duplicateResultPrevented:true,noLegitimateRewards:true,legacyBypassDenied:true,hiddenHandsFiltered:true,hostedTouched:false},null,2));
    }finally{for(const p of people)await p.context.close();}
  });
  test("recovers an accepted command after a dropped response, other-player progress, restart and refresh without repeating its turn",async({browser})=>{
    test.skip(!enabled);test.setTimeout(240000);const host=await person(browser,"recovery_host"),guest=await person(browser,"recovery_guest",true),people=[host,guest];let extra:Page|undefined;
    try{
      const {id}=await readyMatch(host,guest),start=await opening(host,guest,id),actor=people.find(p=>p.seat===start.active)!,other=people.find(p=>p!==actor)!;
      let original:any,committedView:any,committed!:()=>void;const didCommit=new Promise<void>(resolve=>{committed=resolve;}),pattern=`**/api/multiplayer/matches/${id}/actions`;
      const drop=async(route:any)=>{original=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(200);committedView=await response.json();committed();await route.abort("failed");};
      await actor.page.route(pattern,drop);await actor.page.getByRole("button",{name:"Pass turn",exact:true}).click();await didCommit;
      await expect(actor.page.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();await actor.page.unroute(pattern,drop);
      const key=await actor.page.evaluate(id=>Object.keys(localStorage).find(k=>k.startsWith("kindred:network-command:v1:")&&k.endsWith(":"+id)),id);expect(key).toBeTruthy();
      const raw=await actor.page.evaluate(key=>localStorage.getItem(key!),key);expect(JSON.parse(raw!).command).toEqual(original);
      await synced([other],committedView.revision);const otherView=(await playerApi(other.page,`/multiplayer/matches/${id}`)).body;expect(otherView.active).toBe(other.seat);expect(otherView.legalActions.length).toBeGreaterThan(0);
      const progressed=await move(other,id,otherView);await synced(people,progressed.revision);expect(progressed.active).toBe(actor.seat);
      await expect(actor.page.getByRole("button",{name:"Pass turn",exact:true})).toBeDisabled();expect(await actor.page.evaluate(key=>localStorage.getItem(key!),key)).toBe(raw);
      await services.restart();await actor.page.reload();await expect(actor.page.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();expect(await actor.page.evaluate(key=>localStorage.getItem(key!),key)).toBe(raw);
      extra=await actor.context.newPage();await extra.goto(`/#multiplayer?match=${id}`);await expect(extra.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();await expect(extra.getByRole("button",{name:"Pass turn",exact:true})).toBeDisabled();
      const before=(await pool.query("SELECT revision,md5(state::text) AS state,md5(record::text) AS record FROM kd.match WHERE id=$1",[id])).rows[0],reply=actor.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");
      await actor.page.getByRole("button",{name:"Resume saved command",exact:true}).click();const response=await reply;expect(response.status()).toBe(200);expect(response.request().postDataJSON()).toEqual(original);const recovered=await response.json();expect(recovered.ack).toMatchObject({requestId:original.requestId,replayed:true,acceptedRevision:committedView.revision});expect(recovered.revision).toBe(progressed.revision);
      await expect(actor.page.getByRole("button",{name:"Resume saved command",exact:true})).toHaveCount(0);await expect(extra.getByRole("button",{name:"Resume saved command",exact:true})).toHaveCount(0);await expect(extra.getByRole("button",{name:"Pass turn",exact:true})).toBeEnabled();
      expect((await pool.query("SELECT revision,md5(state::text) AS state,md5(record::text) AS record FROM kd.match WHERE id=$1",[id])).rows[0]).toEqual(before);expect((await pool.query("SELECT count(*)::int n FROM kd.match_request WHERE match_id=$1 AND request_id=$2",[id,original.requestId])).rows[0].n).toBe(1);
      await fs.writeFile(".local/v17de/browser-recovery-result.json",JSON.stringify({compiled:true,droppedAfterActualCommit:true,otherParticipantAdvanced:true,originalCommandRetained:true,apiRestart:true,browserRefresh:true,sameAccountSecondTabPaused:true,originalRequestIdAndRevisionRetried:true,exactAcknowledgement:true,authoritativeStateAndReplayUnchanged:true,duplicateTurnPrevented:true,hostedTouched:false},null,2));
      await actor.page.screenshot({path:".local/v17de/screenshots/recovered-command.png",fullPage:true});
    }finally{await extra?.close();for(const p of people)await p.context.close();}
  });
  test("pauses before dispatch when storage fails or the browser is offline and safely resumes the same account after session expiration",async({browser})=>{
    test.skip(!enabled);test.setTimeout(240000);const host=await person(browser,"guard_host"),guest=await person(browser,"guard_guest",true),people=[host,guest];
    try{
      const {id}=await readyMatch(host,guest);let posted=0;host.page.on("request",r=>{if(r.method()==="POST"&&r.url().endsWith(`/api/multiplayer/matches/${id}/actions`))posted++;});
      await host.page.evaluate(()=>{const original=Storage.prototype.setItem;(window as any).__networkOriginalSetItem=original;Storage.prototype.setItem=function(key:string,value:string){if(key.startsWith("kindred:network-command:v1:"))throw new DOMException("Declared device storage failure","QuotaExceededError");return original.call(this,key,value);};});
      const before=(await pool.query("SELECT revision,md5(state::text) state,md5(record::text) record FROM kd.match WHERE id=$1",[id])).rows[0];await host.page.getByRole("button",{name:"Keep hand",exact:true}).click();await expect(host.page.getByRole("alert").filter({hasText:"Declared device storage failure"})).toBeVisible();
      expect(posted).toBe(0);expect((await pool.query("SELECT revision,md5(state::text) state,md5(record::text) record FROM kd.match WHERE id=$1",[id])).rows[0]).toEqual(before);
      await host.page.evaluate(()=>{Storage.prototype.setItem=(window as any).__networkOriginalSetItem;});await host.page.getByRole("button",{name:"Refresh saved battle",exact:true}).click();
      let view=await buttonAction(host,id,"Keep hand");await synced([guest],view.revision);await guest.context.setOffline(true);await expect(guest.page.getByRole("status",{name:"Private match connection",exact:true})).toContainText("offline");await expect(guest.page.getByRole("button",{name:"Keep hand",exact:true})).toBeDisabled();
      const offlineBefore=(await pool.query("SELECT revision,md5(state::text) state FROM kd.match WHERE id=$1",[id])).rows[0];await guest.context.setOffline(false);await expect(guest.page.getByRole("button",{name:"Keep hand",exact:true})).toBeEnabled();expect((await pool.query("SELECT revision,md5(state::text) state FROM kd.match WHERE id=$1",[id])).rows[0]).toEqual(offlineBefore);
      view=await buttonAction(guest,id,"Keep hand");await acceptedPresentation(guest.page,view);await synced(people,view.revision);
      const guestAccount=(await playerApi(guest.page,"/profile")).body.player,participant=(await playerApi(guest.page,`/multiplayer/matches/${id}`)).body.participantId,stable=(await pool.query("SELECT revision,md5(state::text) state,md5(record::text) record FROM kd.match WHERE id=$1",[id])).rows[0];
      await pool.query("UPDATE kd.session SET expires_at=clock_timestamp()-interval '1 second' WHERE player_id=$1",[guestAccount.id]);await expect(guest.page.getByRole("status",{name:"Private match connection",exact:true})).toContainText("Log in");await expect(guest.page.getByRole("button",{name:"Pass turn",exact:true})).toBeDisabled();
      expect((await playerApi(guest.page,`/multiplayer/matches/${id}?afterRevision=${view.revision}`)).status).toBe(401);
      await guest.page.getByRole("button",{name:"Return to private lobbies",exact:true}).click();await guest.page.getByRole("button",{name:"Main menu",exact:true}).click();await expect(guest.page.getByRole("button",{name:"Log in",exact:true})).toBeVisible();
      await login(guest.page,guest.username,password);await nav(guest.page,"Private play");const saved=guest.page.locator(`button[data-match-id="${id}"]`),resumed=guest.page.locator(`[data-network-match="${id}"]`);await expect.poll(async()=>await saved.isVisible()||await resumed.isVisible()).toBe(true);if(await saved.isVisible())await saved.click();await expect(resumed).toBeVisible();await expect(guest.page.locator("[data-network-match]")).toHaveAttribute("data-participant-id",participant);await expect(guest.page.locator("[data-network-match]")).toHaveAttribute("data-authoritative-revision",String(view.revision));
      expect((await pool.query("SELECT revision,md5(state::text) state,md5(record::text) record FROM kd.match WHERE id=$1",[id])).rows[0]).toEqual(stable);
      await fs.writeFile(".local/v17de/browser-guards-result.json",JSON.stringify({compiled:true,storageFailurePreventedDispatch:true,knownOfflinePausedControls:true,onlineResyncWithoutMutation:true,expiredSessionDenied:true,sameAccountReauthenticated:true,sameParticipantAndMatchRestored:true,stateAndReplayUnchanged:true,hostedTouched:false},null,2));
    }finally{for(const p of people)await p.context.close();}
  });
});
