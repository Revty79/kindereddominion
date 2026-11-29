import {test,expect,type Page,type BrowserContext,type Browser} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import {readConfig} from "../../config";
import {database,target} from "../../db";
import {applyMigrations} from "../../migrations";
import {seedRepository} from "../../catalog";
import {createApi} from "../../app";
import {grant} from "../../inventory";
import type {Actor} from "../../auth";
import {currentOwnerContent} from "../../../src/content/current";
import {validateRecord,replayAt} from "../../../src/replay/record";
import {releaseServices} from "./release-services";
import {register,login,chooseStarter,nav,playerApi,acceptedPresentation} from "./player-helpers";

const enabled=process.env.KINDRED_SOCIAL_ACCEPT==="yes",config=readConfig(),pool=database(config),services=releaseServices(config.apiPort,Number(new URL(config.origin).port)),
  run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),pack=currentOwnerContent(),directory=`.local/v17fh/screenshots/${config.database}`;
if(enabled&&(config.environment!=="integration"||config.port===5432||config.apiPort===3001||new URL(config.origin).port==="5173"||!config.privateMultiplayer||config.registration!=="local"||config.localTestingAcquisition))throw Error("Social acceptance requires registered disposable PostgreSQL, dedicated ports and explicitly enabled private capabilities.");
let admin:Actor,serial=0;const browserErrors:string[]=[];
type Person={context:BrowserContext;page:Page;username:string;name:string;id:string;deck:any};
const plan:string[]=[];for(const card of pack.cards.filter(c=>c.kindred==="Nature"&&c.type==="standard"&&c.rank===1))for(let copy=0;copy<Math.min(2,card.maxCopies??2)&&plan.length<15;copy++)plan.push(card.id);
if(plan.length!==15)throw Error("Founding content no longer supplies the declared fifteen owned rank-one fixture slots.");
test.use({baseURL:config.origin,viewport:{width:1440,height:1000}});
test.beforeAll(async()=>{
  if(!enabled)return;await fs.mkdir(directory,{recursive:true});await fs.mkdir(".local/v1.4",{recursive:true});await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);
  const setup=await createApi(config,pool),remoteAddress="127.94.62.11",session=await setup.inject({method:"GET",url:"/api/session",remoteAddress}),cookie=String(session.headers["set-cookie"]).split(";")[0],
    created=await setup.inject({method:"POST",url:"/api/accounts",remoteAddress,headers:{cookie,origin:config.origin,"x-csrf-token":session.json().csrf},payload:{username:"social_setup_"+run,email:"social_setup_"+run+"@example.test",password,displayName:"Disposable social fixture authority"}});expect(created.statusCode).toBe(201);
  await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[created.json().player.id]);admin={...created.json().player,role:"administrator"};await setup.close();await services.start();
  await fs.writeFile(`.local/v17fh/credentials-${config.database}-${run}.json`,JSON.stringify({disposable:true,database:config.database,run,password,accounts:[]},null,2));
});
test.afterAll(async()=>{await services.stop();await pool.end();});
test.beforeEach(()=>{test.skip(!enabled,"Explicit isolated compiled social/lifecycle acceptance only.");browserErrors.length=0;});
test.afterEach(()=>{if(enabled)expect(browserErrors).toEqual([]);});
async function person(browser:Browser,label:string,touch=false):Promise<Person>{
  const context=await browser.newContext({baseURL:config.origin,viewport:touch?{width:390,height:844}:{width:1440,height:1000},hasTouch:touch,isMobile:touch}),page=await context.newPage(),username=`soc_${label.slice(0,6)}_${run}_${serial++}`,name=label+" private player";
  page.on("pageerror",e=>browserErrors.push(e.message));await register(page,username,password,name);await chooseStarter(page,"Nature");const profile=(await playerApi(page,"/profile")).body.player,collection=(await playerApi(page,"/collection")).body,counts=new Map<string,number>(),owned=new Map<string,number>();
  for(const row of collection.inventory)owned.set(row.card_id,(owned.get(row.card_id)??0)+row.quantity);for(const id of plan)counts.set(id,(counts.get(id)??0)+1);
  const changes=[...counts].flatMap(([id,count])=>{const quantity=count-(owned.get(id)??0),card=pack.cards.find(c=>c.id===id)!;return quantity>0?[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity}]:[];});
  // Audited disposable setup only; no hand, RNG, printed card or state editing.
  if(changes.length)await grant(pool,profile.id,crypto.randomUUID(),"Declared private social rank-one browser fixture",changes,admin);
  const saved=await playerApi(page,"/decks","POST",{name:"Private social owned formation",cards:plan,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(saved.status,JSON.stringify(saved.body)).toBe(201);
  const credentialPath=`.local/v17fh/credentials-${config.database}-${run}.json`,credentials=JSON.parse(await fs.readFile(credentialPath,"utf8"));credentials.accounts.push({id:profile.id,username,name});await fs.writeFile(credentialPath,JSON.stringify(credentials,null,2));
  await nav(page,"Private play");await expect(page.getByRole("heading",{name:"Private multiplayer",exact:true})).toBeVisible();return {context,page,username,name,id:profile.id,deck:saved.body};
}
const social=(p:Person)=>p.page.getByRole("region",{name:"Private social play",exact:true});
const queue=(p:Person)=>p.page.getByRole("region",{name:"Private Classic matchmaking",exact:true});
async function socialMutation(p:Person,name:string,suffix:string,touch=false){
  const response=p.page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname.endsWith(suffix)),button=social(p).getByRole("button",{name,exact:true});
  if(touch)await button.tap();else await button.click();const saved=await response;expect(saved.status(),await saved.text()).toBe(200);
  await expect(social(p).getByRole("button",{name:"Refresh friends and requests",exact:true})).toBeEnabled();return saved.json();
}
async function value(p:Person,id:string){const r=await playerApi(p.page,`/multiplayer/matches/${id}`);expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function synced(people:Person[],revision:number){for(const p of people){await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-authoritative-revision",String(revision));await p.page.locator(".resolution-controls").waitFor({state:"hidden"});}}
async function buttonAction(p:Person,id:string,name:string){const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");await p.page.getByRole("button",{name,exact:true}).click();const r=await response;expect(r.status(),await r.text()).toBe(200);const v=await r.json();if(v.status!=="mulligan")await acceptedPresentation(p.page,v);return v;}
async function openQueuePair(a:Person,b:Person,mode:"casual"|"timed"="casual"){
  for(const p of [a,b]){await queue(p).getByLabel("Private queue timing",{exact:true}).selectOption(mode);await queue(p).getByLabel("Private queue deck",{exact:true}).selectOption(p.deck.id);}
  await queue(a).getByRole("button",{name:"Join private Classic queue",exact:true}).click();await expect(queue(a).getByRole("button",{name:"Cancel private queue entry",exact:true})).toBeVisible();
  await queue(b).getByRole("button",{name:"Join private Classic queue",exact:true}).click();for(const p of [a,b]){await expect(queue(p).getByRole("button",{name:"Open matched private game",exact:true}).first()).toBeVisible();const join=queue(p).getByRole("button",{name:"Join private Classic queue",exact:true});if(mode==="timed"){await expect(join).toBeDisabled();await expect(queue(p)).toContainText("An active timed match reserves your timed queue entry. Casual games remain available.");}else await expect(join).toBeEnabled();}
  const entries=(await playerApi(a.page,"/multiplayer/queue")).body.entries,id=entries[0].matchId;expect(typeof id).toBe("string");
  await a.page.screenshot({path:directory+"/queue-matched.png",fullPage:true});for(const p of [a,b]){const latest=(await playerApi(p.page,"/multiplayer/queue")).body.entries[0];expect(latest.matchId).toBe(id);await queue(p).locator(`[data-queue-entry-id="${latest.id}"]`).getByRole("button",{name:"Open matched private game",exact:true}).click();await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-network-match",id);}
  return id as string;
}
async function opening(a:Person,b:Person,id:string){let v=await buttonAction(a,id,"Keep hand");await expect(a.page.getByText("Your opening choice is saved. Waiting for the other participant.",{exact:true})).toBeVisible();await expect(a.page.getByRole("button",{name:"Keep hand",exact:true})).toBeDisabled();await synced([b],v.revision);v=await buttonAction(b,id,"Keep hand");await synced([a,b],v.revision);return v;}
async function timing(p:Person){await p.page.getByRole("button",{name:"Details & log",exact:true}).click();const t=p.page.getByRole("region",{name:"Private match timing",exact:true});await expect(t).toBeVisible();return t;}
async function forfeit(p:Person,acknowledged=true){const t=await timing(p);await t.getByRole("button",{name:"Review private forfeit",exact:true}).click();const response=acknowledged?p.page.waitForResponse(r=>r.url().includes("/api/multiplayer/matches/")&&r.url().endsWith("/actions")&&r.request().method()==="POST"):null;await t.getByRole("button",{name:"Confirm private forfeit",exact:true}).click();if(response){const saved=await response;expect(saved.status(),await saved.text()).toBe(200);}}
async function snapshot(id:string){return (await pool.query("SELECT revision,status,result,record,state,md5(record::text) replay,md5(state::text) state_hash FROM kd.match WHERE id=$1",[id])).rows[0];}
async function noRewards(id:string){expect((await pool.query("SELECT (SELECT count(*)::int FROM kd.network_result WHERE match_id=$1) results,(SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[id])).rows[0]).toEqual({results:1,rewards:0,completions:0});}
async function close(...people:Person[]){for(const p of people)await p.context.close();}

test("friends: reviews requests, accepts and removes friends, challenges, blocks and changes privacy through compiled desktop and touch interfaces",async({browser})=>{
  test.setTimeout(240000);const a=await person(browser,"friend_host"),b=await person(browser,"friend_guest",true);try{
    await social(a).getByLabel("Social player username",{exact:true}).fill(b.username);await social(a).getByRole("button",{name:"Review player profile",exact:true}).click();await socialMutation(a,"Send friend request","/social/requests");
    await social(b).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();await socialMutation(b,"Decline friend request","/respond",true);
    await social(a).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();await expect(social(a)).toContainText("declined");await socialMutation(a,"Send friend request","/social/requests");
    await social(b).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();await socialMutation(b,"Accept friend request","/respond",true);await social(a).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();
    await socialMutation(a,"Remove "+b.name,"/remove");await social(b).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();await expect(social(b)).toContainText("No accepted friends.");
    await socialMutation(a,"Request friendship by username","/social/requests");await social(b).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();await socialMutation(b,"Accept friend request","/respond",true);await social(a).getByRole("button",{name:"Refresh friends and requests",exact:true}).click();
    await socialMutation(a,"Challenge "+b.name,"/invitations");await expect(a.page.getByRole("region",{name:"Private lobby",exact:true})).toBeVisible();
    await socialMutation(b,"Block "+a.name,"/blocks/"+a.id,true);await b.page.getByRole("button",{name:"Refresh invitations and lobbies",exact:true}).click();await expect(b.page.locator(".network-invitation")).toContainText("cancelled");
    await social(b).getByText("Private profile and invitation preferences",{exact:true}).click();await social(b).getByLabel("Private profile visibility",{exact:true}).selectOption("private");await social(b).getByLabel("Private direct invitation policy",{exact:true}).selectOption("none");await socialMutation(b,"Save private preferences","/social/preferences",true);
    await b.page.reload();await expect(social(b)).toBeVisible();await social(b).getByText("Private profile and invitation preferences",{exact:true}).click();await expect(social(b).getByLabel("Private profile visibility",{exact:true})).toHaveValue("private");
    expect((await playerApi(a.page,"/social/profiles/"+b.username)).status).toBe(404);const notices=(await playerApi(b.page,"/notifications")).body;expect(notices.notifications.some((n:any)=>n.network&&n.kind==="friend-request")).toBe(true);
    await b.page.screenshot({path:directory+"/friends-touch.png",fullPage:true});expect(await b.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await b.page.getByRole("button",{name:"Main menu",exact:true}).click();await b.page.getByRole("navigation",{name:"Main navigation"}).getByRole("button",{name:/^Notifications/}).click();await expect(b.page.getByRole("heading",{name:"Notifications",exact:true})).toBeVisible();await b.page.getByRole("button",{name:"Mark all read",exact:true}).click();await expect(b.page.getByText("0 unread",{exact:true})).toBeVisible();await b.page.screenshot({path:directory+"/social-notifications.png",fullPage:true});
  }finally{await close(a,b);}
});

test("queue: creates and completes a real private Classic match with two owned compatible decks and consistent results",async({browser})=>{
  test.setTimeout(240000);const a=await person(browser,"queue_host"),b=await person(browser,"queue_guest",true);try{
    await queue(a).getByLabel("Private queue deck",{exact:true}).selectOption(a.deck.id);await queue(a).getByRole("button",{name:"Join private Classic queue",exact:true}).click();await expect(queue(a).getByRole("button",{name:"Cancel private queue entry",exact:true})).toBeVisible();
    await queue(a).getByRole("button",{name:"Cancel private queue entry",exact:true}).click();await expect(queue(a).getByRole("button",{name:"Join private Classic queue",exact:true})).toBeEnabled();await expect(queue(a).locator(".network-social-list")).toContainText("cancelled");
    const id=await openQueuePair(a,b);let v=await opening(a,b,id);let placements=0;
    for(let n=0;n<2;n++){const p=v.active===0?a:b,current=await value(p,id),move=current.legalActions[0];expect(move).toBeTruthy();
      const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");const hand=p.page.locator(`[data-hand-instance="${move.card}"]`);if(p===b)await hand.tap();else await hand.click();
      const tile=p.page.locator(`[data-placement-row="${move.row}"][data-placement-col="${move.col}"] .player-tile-action`);if(p===b)await tile.tap();else await tile.click();const accepted=await response;expect(accepted.status()).toBe(200);v=await accepted.json();await acceptedPresentation(p.page,v);await synced([a,b],v.revision);placements++;
    }
    const active=v.active===0?a:b;await active.page.getByRole("button",{name:"Details & log",exact:true}).click();await active.page.getByText("Concede this match",{exact:true}).click();await buttonAction(active,id,"Confirm surrender");
    const saved=await snapshot(id);await synced([a,b],saved.revision);const av=await value(a,id),bv=await value(b,id);expect(av.result).toEqual(bv.result);expect(av.result.reason).toBe("surrender");expect(placements).toBe(2);validateRecord(saved.record);expect(replayAt(saved.record,saved.record.actions.length).state.result).toEqual(saved.state.result);await noRewards(id);
    await fs.writeFile(`.local/v17fh/queue-browser-${config.database}.json`,JSON.stringify({matchId:id,placements:2,compiled:true,touchSeatOne:true,engineComplete:true,consistentResult:true,noRewards:true},null,2));
  }finally{await close(a,b);}
});

test("forfeit: recovers a dropped accepted external termination after service restart and reload without rewriting its partial engine record",async({browser})=>{
  test.setTimeout(240000);const a=await person(browser,"forfeit_host"),b=await person(browser,"forfeit_guest",true);let captured:any,dropped=false;try{
    const id=await openQueuePair(a,b),before=await snapshot(id);await b.page.route("**/api/multiplayer/matches/*/actions",async route=>{
      const body=route.request().postDataJSON();if(body.action.type==="forfeit"&&!dropped){captured=body;const committed=await route.fetch();expect(committed.status()).toBe(200);dropped=true;await route.abort("connectionreset");}else await route.continue();
    });
    await forfeit(b,false);await expect(b.page.getByRole("status",{name:"Private match connection",exact:true})).toContainText("A saved command needs confirmation");expect(dropped).toBe(true);const ended=await snapshot(id);expect(ended.result.reason).toBe("forfeit");expect(ended.replay).toBe(before.replay);expect(ended.state_hash).toBe(before.state_hash);
    await services.restart();await b.page.reload();await expect(b.page.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();
    const response=b.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");await b.page.getByRole("button",{name:"Resume saved command",exact:true}).click();const ack=await response;expect(ack.request().postDataJSON()).toEqual(captured);expect((await ack.json()).ack.replayed).toBe(true);
    await expect(b.page.getByRole("button",{name:"Resume saved command",exact:true})).toHaveCount(0);const recovered=await snapshot(id);expect(recovered.replay).toBe(ended.replay);expect(recovered.state_hash).toBe(ended.state_hash);expect(recovered.revision).toBe(ended.revision);await noRewards(id);validateRecord(recovered.record);
    await b.page.screenshot({path:directory+"/forfeit-recovered-touch.png"});
  }finally{await close(a,b);}
});

test("outage: pauses persisted private deadlines during a real service interruption and resumes both authenticated accounts",async({browser})=>{
  test.setTimeout(240000);const a=await person(browser,"outage_host"),b=await person(browser,"outage_guest",true);try{
    const id=await openQueuePair(a,b,"timed"),before=await snapshot(id),v=await value(a,id);await timing(a);await a.page.screenshot({path:directory+"/private-timing.png"});
    await services.stop();await new Promise(resolve=>setTimeout(resolve,12000));await services.start();
    await a.page.reload();await b.page.reload();for(const p of [a,b])await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-network-match",id);
    const resumed=await value(a,id),after=await snapshot(id);expect(resumed.status).toBe("mulligan");expect(after.replay).toBe(before.replay);expect(after.state_hash).toBe(before.state_hash);expect(Date.parse(resumed.lifecycle.openingDeadline)-Date.parse(v.lifecycle.openingDeadline)).toBeGreaterThan(10000);
    expect((await pool.query("SELECT count(*)::int n FROM kd.network_clock_pause WHERE milliseconds>10000")).rows[0].n).toBeGreaterThan(0);await opening(a,b,id);await forfeit(a);await expect(a.page.getByRole("region",{name:"Match result",exact:true})).toBeVisible();await noRewards(id);
    await a.page.screenshot({path:directory+"/outage-restored.png"});
  }finally{await close(a,b);}
});

test("reconnect: resumes inside the captured grace window and executes actual server turn deadlines with explicit policy events",async({browser})=>{
  test.setTimeout(240000);const a=await person(browser,"clock_host"),b=await person(browser,"clock_guest",true);try{
    expect(config.privateLifecycle.turnSeconds).toBeLessThanOrEqual(10);const id=await openQueuePair(a,b,"timed");await opening(a,b,id);
    const before=await value(a,id);await a.context.setOffline(true);await expect(a.page.getByRole("status",{name:"Private match connection",exact:true})).toContainText("offline");await new Promise(resolve=>setTimeout(resolve,2500));await a.context.setOffline(false);
    await expect(a.page.getByRole("status",{name:"Private match connection",exact:true})).toHaveCount(0);expect((await value(a,id)).participantId).toBe(before.participantId);
    await expect.poll(async()=>Number((await pool.query("SELECT count(*)::int n FROM kd.network_event WHERE match_id=$1 AND type='turn-timeout'",[id])).rows[0].n),{timeout:20000}).toBeGreaterThan(0);
    const row=await snapshot(id);expect(row.result?.reason).not.toBe("forfeit");validateRecord(row.record);const events=(await pool.query("SELECT actor,public FROM kd.network_event WHERE match_id=$1 AND type='turn-timeout'",[id])).rows;expect(events.every(e=>e.actor.kind==="policy"&&e.public.action==="pass")).toBe(true);
    await synced([a,b],row.revision);if(row.status!=="finished")await forfeit(a);await expect(a.page.getByRole("region",{name:"Match result",exact:true})).toBeVisible();await noRewards(id);await a.page.screenshot({path:directory+"/server-turn-timeout.png"});
  }finally{await close(a,b);}
});

test("abandonment: completes a real server-timed absence without a winner and restores both clients to the same saved result",async({browser})=>{
  test.setTimeout(240000);const a=await person(browser,"absent_host"),b=await person(browser,"absent_guest",true);try{
    expect(config.privateLifecycle.abandonSeconds).toBeLessThanOrEqual(30);const id=await openQueuePair(a,b,"timed"),before=await snapshot(id);
    await a.context.setOffline(true);await b.context.setOffline(true);
    await expect.poll(async()=>(await snapshot(id)).status,{timeout:(config.privateLifecycle.abandonSeconds+10)*1000}).toBe("finished");
    const ended=await snapshot(id);expect(ended.result).toMatchObject({reason:"abandoned",winner:null,engineRecordComplete:false});expect(ended.replay).toBe(before.replay);expect(ended.state_hash).toBe(before.state_hash);validateRecord(ended.record);await noRewards(id);
    await a.context.setOffline(false);await b.context.setOffline(false);for(const p of [a,b])await expect(p.page.getByRole("region",{name:"Match result",exact:true})).toContainText("ended without a winner");
    expect((await value(a,id)).result).toEqual((await value(b,id)).result);await a.page.screenshot({path:directory+"/private-abandonment.png"});
  }finally{await close(a,b);}
});

test("casual: preserves untimed opening and turns through actual offline absences and service restart, then resumes both browser accounts",async({browser})=>{
  test.setTimeout(240000);expect(config.privateLifecycle.turnSeconds).toBeLessThanOrEqual(8);expect(config.privateLifecycle.openingSeconds).toBeLessThanOrEqual(8);expect(config.privateLifecycle.reconnectSeconds).toBeLessThanOrEqual(8);expect(config.privateLifecycle.abandonSeconds).toBeLessThanOrEqual(15);
  const a=await person(browser,"casual_host"),b=await person(browser,"casual_guest",true);try{
    for(const p of [a,b]){await expect(queue(p).getByLabel("Private queue timing",{exact:true})).toHaveValue("casual");await expect(p.page.getByLabel("Private lobby timing",{exact:true})).toHaveValue("casual");}
    const id=await openQueuePair(a,b),initial=await snapshot(id);const details=await timing(a);await expect(details).toContainText("no time limits or timeouts");await a.page.screenshot({path:directory+"/casual-no-deadlines.png"});await a.page.getByRole("button",{name:"Close battle panel",exact:true}).click();
    const noAutomaticChange=async(before:any)=>{const after=await snapshot(id);expect(after.status).toBe(before.status);expect(after.revision).toBe(before.revision);expect(after.replay).toBe(before.replay);expect(after.state_hash).toBe(before.state_hash);expect(after.result).toBeNull();const life=(await pool.query("SELECT policy,opening_deadline,turn_deadline,abandon_deadline FROM kd.network_lifecycle WHERE match_id=$1",[id])).rows[0];expect(life.policy.id).toBe("private-classic-untimed-v1");expect(life.opening_deadline).toBeNull();expect(life.turn_deadline).toBeNull();expect(life.abandon_deadline).toBeNull();expect((await pool.query("SELECT count(*)::int n FROM kd.network_presence WHERE match_id=$1 AND reconnect_deadline IS NOT NULL",[id])).rows[0].n).toBe(0);expect((await pool.query("SELECT count(*)::int n FROM kd.network_event WHERE match_id=$1 AND actor->>'kind'='policy' AND type<>'initialized'",[id])).rows[0].n).toBe(0);};
    await a.context.setOffline(true);await b.context.setOffline(true);await new Promise(resolve=>setTimeout(resolve,18000));await noAutomaticChange(initial);
    await services.restart();await noAutomaticChange(initial);await a.context.setOffline(false);await b.context.setOffline(false);await a.page.reload();await b.page.reload();await synced([a,b],initial.revision);await opening(a,b,id);
    const playing=await snapshot(id);await a.context.setOffline(true);await b.context.setOffline(true);await new Promise(resolve=>setTimeout(resolve,18000));await noAutomaticChange(playing);
    await a.context.setOffline(false);await b.context.setOffline(false);await synced([a,b],playing.revision);await expect(a.page.getByRole("status",{name:"Private match connection",exact:true})).toHaveCount(0);await forfeit(a);await expect(a.page.getByRole("region",{name:"Match result",exact:true})).toBeVisible();await noRewards(id);expect((await value(a,id)).result).toEqual((await value(b,id)).result);
    await fs.writeFile(`.local/v17fh/casual-browser-${config.database}.json`,JSON.stringify({matchId:id,compiled:true,defaultCasual:true,openingAbsenceMs:18000,turnAbsenceMs:18000,actualServiceRestart:true,noAutomaticActions:true,noDeadlines:true,explicitPlayerFinish:true,noRewards:true},null,2));
  }finally{await close(a,b);}
});

test("casual-saved: logs in again, keeps two untimed games open and resumes the selected saved game without changing either accepted deck",async({browser})=>{
  test.setTimeout(240000);const file=process.env.KINDRED_EXISTING_CASUAL_CREDENTIALS;if(!file)throw Error("This resume journey requires the private credentials of the successful disposable casual browser journey.");
  const credentials=JSON.parse(await fs.readFile(file,"utf8"));expect(credentials.disposable).toBe(true);expect(credentials.database).toBe(config.database);expect(credentials.accounts).toHaveLength(2);const people:Person[]=[];
  try{
    for(const account of credentials.accounts){const context=await browser.newContext({baseURL:config.origin,viewport:{width:1440,height:1000}}),page=await context.newPage();page.on("pageerror",e=>browserErrors.push(e.message));await login(page,account.username,credentials.password);const profile=(await playerApi(page,"/profile")).body.player;expect(profile.id).toBe(account.id);const decks=(await playerApi(page,"/decks")).body.decks,deck=decks.find((d:any)=>d.name==="Private social owned formation");expect(deck).toBeTruthy();await nav(page,"Private play");people.push({context,page,username:account.username,name:account.name,id:account.id,deck});}
    const [a,b]=people,first=await openQueuePair(a,b),before=await snapshot(first),frozen=(await pool.query("SELECT id,md5(accepted_snapshot::text) checksum FROM kd.match_participant WHERE match_id=$1 ORDER BY id",[first])).rows;
    for(const p of people)await p.page.getByRole("button",{name:"Return to main menu",exact:true}).click();const second=await openQueuePair(a,b);expect(second).not.toBe(first);
    for(const p of people){await p.page.getByRole("button",{name:"Return to main menu",exact:true}).click();await expect(p.page.locator(`[data-match-id="${first}"]`)).toContainText("Resume casual private match");await expect(p.page.locator(`[data-match-id="${second}"]`)).toContainText("Resume casual private match");await p.page.locator(`[data-match-id="${first}"]`).click();await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-network-match",first);}
    const after=await snapshot(first);expect(after.revision).toBe(before.revision);expect(after.replay).toBe(before.replay);expect(after.state_hash).toBe(before.state_hash);expect((await pool.query("SELECT id,md5(accepted_snapshot::text) checksum FROM kd.match_participant WHERE match_id=$1 ORDER BY id",[first])).rows).toEqual(frozen);
    expect((await snapshot(second)).status).toBe("mulligan");await fs.writeFile(`.local/v17fh/casual-saved-browser-${config.database}.json`,JSON.stringify({matchIds:[first,second],compiled:true,ordinaryLogin:true,twoSavedUntimedGames:true,bothResumeSelected:true,acceptedDecksUnchanged:true,noAutomaticResults:true},null,2));
  }finally{await close(...people);}
});
