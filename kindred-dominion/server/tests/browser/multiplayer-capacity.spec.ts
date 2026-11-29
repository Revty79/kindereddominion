import fsSync from "node:fs";
import os from "node:os";
import {performance} from "node:perf_hooks";
import {CapacityTraffic,CapacityResources,distribution,installBrowserCounters,browserSample} from "./capacity-evidence";
import {test,expect,type Page,type BrowserContext,type Browser} from "@playwright/test";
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
import {validateStoredMatchReplay} from "../../replay-integrity";
import {transformedOffset} from "../../../src/multiplayer/configuration";
import {releaseServices} from "./release-services";
import {register,chooseStarter,nav,playerApi,acceptedPresentation} from "./player-helpers";

const enabled=process.env.KINDRED_CAPACITY_ACCEPT==="yes",config=readConfig(),pool=database(config),services=releaseServices(config.apiPort,Number(new URL(config.origin).port),"dist-player",{logDirectory:`.local/v17pq/service-logs/${config.database}`}),
  run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),pack=currentOwnerContent(),directory=`.local/v17pq/browser/${config.database}/${run}`;
if(enabled&&(config.environment!=="integration"||config.port===5432||config.apiPort===3001||new URL(config.origin).port==="5173"||!config.privateMultiplayer||config.localTestingAcquisition||config.registration!=="local"))throw Error("Generalized browser acceptance requires a registered disposable target, explicit local test registration and dedicated compiled-service ports.");
const generalizedPlan=[...Array<string>(3).fill("n001"),...["n002","n003","n004","n008","n009","n010"].flatMap(id=>[id,id])];
const traffic=new CapacityTraffic(),resources=new CapacityResources(pool,()=>services.ownedPids);
const classicCase=["classic-two","dense-classic","simultaneous-classic"].includes(process.env.KINDRED_CAPACITY_CASE??"");
const classicPlan:string[]=[];for(const card of pack.cards.filter(c=>c.kindred==="Nature"&&c.type==="standard"&&c.rank===1))for(let copy=0;copy<Math.min(2,card.maxCopies??2)&&classicPlan.length<15;copy++)classicPlan.push(card.id);
const plan=classicCase?classicPlan:generalizedPlan;
let admin:Actor,serial=0;const errors:string[]=[];
let setupWindowWaitMs=0;
type Person={page:Page;context:BrowserContext;username:string;accountId:string;participantId:string;deck:any;touch:boolean;seat:number};
test.use({baseURL:config.origin,viewport:{width:1440,height:1000},trace:"off"});
test.beforeAll(async()=>{
  if(!enabled)return;await fs.mkdir(directory,{recursive:true});await fs.mkdir(".local/v1.4",{recursive:true});await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);
  const setup=await createApi(config,pool),remoteAddress="127.93.61.17",session=await setup.inject({method:"GET",url:"/api/session",remoteAddress}),cookie=String(session.headers["set-cookie"]).split(";")[0],
    created=await setup.inject({method:"POST",url:"/api/accounts",remoteAddress,headers:{cookie,origin:config.origin,"x-csrf-token":session.json().csrf},payload:{username:"gen_setup_"+run,email:"gen_setup_"+run+"@example.test",password,displayName:"Disposable generalized fixture authority"}});expect(created.statusCode).toBe(201);
  await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[created.json().player.id]);admin={...created.json().player,role:"administrator"};await setup.close();await services.start();await resources.startSampling();
  await fs.writeFile(`${directory}/credentials.private.json`,JSON.stringify({disposable:true,database:config.database,run,password,accounts:[]},null,2));
});
test.afterAll(async()=>{await resources.stop();await services.stop();await pool.end();});
test.beforeEach(()=>{test.skip(!enabled,"Explicit isolated compiled generalized acceptance only.");errors.length=0;});
test.afterEach(()=>{if(enabled)expect(errors).toEqual([]);});
async function person(browser:Browser,label:string,touch=false):Promise<Person>{
  const context=await browser.newContext({baseURL:config.origin,viewport:touch?{width:390,height:844}:{width:1440,height:1000},hasTouch:touch,isMobile:touch}),page=await context.newPage(),username=`gen_${run}_${serial++}`;
  traffic.attach(page,label);await installBrowserCounters(page);page.on("pageerror",e=>errors.push(e.message));await register(page,username,password,label+" private participant");await chooseStarter(page,"Nature");const profile=(await playerApi(page,"/profile")).body.player,collection=(await playerApi(page,"/collection")).body,owned=new Map<string,number>(),counts=new Map<string,number>();
  for(const row of collection.inventory)owned.set(row.card_id,(owned.get(row.card_id)??0)+row.quantity);for(const id of plan)counts.set(id,(counts.get(id)??0)+1);
  const changes=[...counts].flatMap(([id,n])=>{const quantity=n-(owned.get(id)??0),card=pack.cards.find(c=>c.id===id)!;return quantity>0?[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity}]:[];});
  // Audited disposable setup only. No hidden hand, random plan, game state or printed card is edited.
  if(changes.length)await grant(pool,profile.id,crypto.randomUUID(),"Declared isolated generalized basic-influence owned browser fixture",changes,admin);
  const saved=await playerApi(page,"/decks","POST",{name:"Owned generalized basic formation",cards:plan,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(saved.status,JSON.stringify(saved.body)).toBe(201);
  const file=`${directory}/credentials.private.json`,credentials=JSON.parse(await fs.readFile(file,"utf8"));credentials.accounts.push({id:profile.id,username});await fs.writeFile(file,JSON.stringify(credentials,null,2));
  await nav(page,"Private play");await expect(page.getByRole("heading",{name:"Private multiplayer",exact:true})).toBeVisible();return {page,context,username,accountId:profile.id,participantId:"",deck:saved.body,touch,seat:-1};
}
async function saved(p:Person,id:string){await traffic.settle();const value=traffic.own(p.page);expect(value.id).toBe(id);expect(value.participantId).toBe(p.participantId||value.participantId);return value;}

async function separateFixtureRateWindow(){
  const row=(await pool.query("SELECT greatest(0,extract(epoch FROM window_at+interval '60 seconds'-clock_timestamp())*1000)::float8 remaining FROM kd.rate_bucket WHERE key=$1",["api:"+keyed("127.0.0.1",config)])).rows[0];
  const remaining=Math.ceil(row?.remaining??0);expect(remaining).toBeLessThanOrEqual(60000);
  // Bulk fixture registration is distinct from gameplay load. Respect the real
  // shared-IP window; never clear/backdate buckets or change server limits.
  if(remaining>0){setupWindowWaitMs+=remaining+50;await new Promise(resolve=>setTimeout(resolve,remaining+50));}
}
async function synced(people:Person[],revision:number){for(const p of people){await expect.poll(async()=>Number(await p.page.locator("[data-network-match]").getAttribute("data-authoritative-revision"))).toBeGreaterThanOrEqual(revision);if(classicCase)await p.page.locator(".resolution-controls").waitFor({state:"hidden"});}}
async function buttonAction(p:Person,id:string,name:string){const [r]=await Promise.all([p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST"),p.page.getByRole("button",{name,exact:true}).click()]);expect(r.status(),await r.text()).toBe(200);return r.json();}
async function place(p:Person,id:string,action:any){
  const card=p.page.locator(`[data-own-instance="${action.card}"] .generalized-hand-face`),tile=p.page.locator(`.generalized-tile[data-row="${action.row}"][data-col="${action.col}"] .generalized-tile-face`);
  await card.scrollIntoViewIfNeeded();if(p.touch)await card.tap();else await card.click();await expect(tile).toBeEnabled();
  const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");
  try{await tile.scrollIntoViewIfNeeded();if(p.touch)await tile.tap();else await tile.click();const r=await response;expect(r.status(),await r.text()).toBe(200);return r.json();}
  catch(error){await p.page.screenshot({path:`${directory}/failed-placement.png`,fullPage:true}).catch(()=>undefined);await fs.writeFile(`${directory}/failed-placement.json`,JSON.stringify({action:{type:action.type,row:action.row,col:action.col},participantId:p.participantId,touch:p.touch,revision:await p.page.locator("[data-network-match]").getAttribute("data-authoritative-revision"),selected:await card.getAttribute("aria-pressed"),tileDisabled:await tile.isDisabled(),dialogs:await p.page.getByRole("dialog").allTextContents(),alerts:await p.page.getByRole("alert").allTextContents(),connection:await p.page.locator(".network-recovery").allTextContents()},null,2));throw error;}
}
async function match(people:Person[],rows:number,cols:number,teams:number,computers=0){
  const host=people[0],p=host.page;await p.getByLabel("Provisional participant count",{exact:true}).fill(String(people.length+computers));await p.getByLabel("Provisional battlefield rows",{exact:true}).fill(String(rows));await p.getByLabel("Provisional battlefield columns",{exact:true}).fill(String(cols));await p.getByLabel("Provisional team count",{exact:true}).fill(String(teams));await p.getByLabel("Provisional territory policy",{exact:true}).selectOption(teams?"shared":"individual");await p.getByRole("button",{name:"Suggest perimeter positions",exact:true}).click();
  for(let seat=people.length;seat<people.length+computers;seat++)await p.getByLabel(`Slot ${seat+1} controller`,{exact:true}).selectOption("computer");
  await expect(p.getByRole("button",{name:"Create provisional private lobby",exact:true})).toBeEnabled();await p.getByRole("button",{name:"Create provisional private lobby",exact:true}).click();const lobby=p.getByRole("region",{name:"Private lobby",exact:true});await expect(lobby).toBeVisible();const lobbyId=(await lobby.getAttribute("data-lobby-id"))!;
  for(const guest of people.slice(1)){
    await p.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await p.getByLabel("Invite player username",{exact:true}).fill(guest.username);const invited=p.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(`/api/multiplayer/lobbies/${lobbyId}/invitations`));await p.getByRole("button",{name:"Send private invitation",exact:true}).click();expect((await invited).status()).toBe(200);await guest.page.getByRole("button",{name:"Refresh invitations and lobbies",exact:true}).click();await guest.page.getByRole("button",{name:"Accept private invitation",exact:true}).click();await expect(guest.page.getByRole("region",{name:"Private lobby",exact:true})).toBeVisible();
  }
  if(computers){await p.getByLabel("Private lobby deck",{exact:true}).selectOption(host.deck.id);for(let seat=people.length;seat<people.length+computers;seat++)await p.getByRole("button",{name:`Configure computer slot ${seat+1} from selected owned deck`,exact:true}).click();}
  for(const person of people){await person.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await person.page.getByLabel("Private lobby deck",{exact:true}).selectOption(person.deck.id);await person.page.getByRole("button",{name:"Ready with selected deck",exact:true}).click();await expect(person.page.getByRole("region",{name:"Private lobby",exact:true}).locator(".network-roster li").filter({hasText:"You"})).toContainText("Ready");}
  if(computers){await p.getByRole("button",{name:`Configure computer slot ${people.length+1} from selected owned deck`,exact:true}).click();await expect(lobby.locator(".network-roster li").filter({hasText:"You"})).toContainText("Not ready");await expect(p.getByRole("button",{name:"Start private match",exact:true})).toBeDisabled();await p.getByRole("button",{name:"Ready with selected deck",exact:true}).click();await expect(lobby.locator(".network-roster li").filter({hasText:"You"})).toContainText("Ready");}
  await p.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await expect(p.getByRole("button",{name:"Start private match",exact:true})).toBeEnabled();await p.screenshot({path:`${directory}/reviewed-lobby.png`,fullPage:true});if(people.length>=6)await separateFixtureRateWindow();await p.getByRole("button",{name:"Start private match",exact:true}).click();await expect(p.locator("[data-generalized-family]")).toBeVisible();const id=(await p.locator("[data-network-match]").getAttribute("data-network-match"))!;
  for(const guest of people.slice(1)){await guest.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await guest.page.getByRole("button",{name:"Open private match",exact:true}).click();await expect(guest.page.locator("[data-generalized-family]")).toBeVisible();}
  for(const person of people){person.participantId=(await person.page.locator("[data-network-match]").getAttribute("data-participant-id"))!;await expect(person.page.locator("[data-own-instance]")).toHaveCount(5);}
  return {id,lobbyId};
}
async function verify(people:Person[],id:string){
  const row=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[id])).rows[0];expect(await validateStoredMatchReplay(pool,row)).toMatchObject({family:"generalized-private-v1",engineComplete:true});expect(row.status).toBe("finished");
  for(const p of people){const v=await saved(p,id);expect(v.result).toEqual(row.state.result);for(const q of Object.values(row.state.participants) as any[])if(q.id!==p.participantId)for(const hidden of [...q.hand,...q.draw])expect(JSON.stringify(v)).not.toContain(hidden);expect(v).not.toHaveProperty("record");expect(v).not.toHaveProperty("deals");}
  expect((await pool.query("SELECT (SELECT count(*)::int FROM kd.network_result WHERE match_id=$1) results,(SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[id])).rows[0]).toEqual({results:1,rewards:0,completions:0});
  return row;
}
function publicMove(v:any){
  const me=v.participants.find((p:any)=>p.id===v.participantId),ownTeam=me.teamId;
  const score=(a:any)=>{const own=v.ownHand.find((c:any)=>c.id===a.card),card=pack.cards.find(c=>c.id===own.definitionId)!;return card.influence.reduce((sum,i)=>{const d=transformedOffset(i.x,i.y,me.orientation),target=v.board.find((c:any)=>c.row===a.row+d.y&&c.col===a.col+d.x);return sum+(!target||target.blocked||target.creature?0:target.holder===null?1:target.holder.kind==="team"?target.holder.id!==ownTeam?10:0:target.holder.id!==me.id&&v.participants.find((p:any)=>p.id===target.holder.id)?.teamId!==ownTeam?10:0);},0);};
  return [...v.legalActions].sort((a,b)=>score(b)-score(a))[0];
}

function activePerson(people:Person[],view:any){return classicCase?people.find(p=>p.seat===view.active):people.find(p=>p.participantId===view.activeParticipantId);}
async function classicMatch(people:Person[]){
  const host=people[0],guest=people[1];await host.page.getByRole("button",{name:"Create private lobby",exact:true}).click();const region=host.page.getByRole("region",{name:"Private lobby",exact:true}),lobbyId=(await region.getAttribute("data-lobby-id"))!;
  await host.page.getByLabel("Invite player username",{exact:true}).fill(guest.username);const invitation=host.page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(`/api/multiplayer/lobbies/${lobbyId}/invitations`));await host.page.getByRole("button",{name:"Send private invitation",exact:true}).click();expect((await invitation).status()).toBe(200);
  await guest.page.getByRole("button",{name:"Refresh invitations and lobbies",exact:true}).click();await guest.page.getByRole("button",{name:"Accept private invitation",exact:true}).click();await expect(guest.page.getByRole("region",{name:"Private lobby",exact:true})).toBeVisible();
  for(const p of people){await p.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await p.page.getByLabel("Private lobby deck",{exact:true}).selectOption(p.deck.id);await p.page.getByRole("button",{name:"Ready with selected deck",exact:true}).click();await expect(p.page.locator(".network-roster li").filter({hasText:"You"})).toContainText("Ready");}
  await host.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await expect(host.page.getByRole("button",{name:"Start private match",exact:true})).toBeEnabled();await host.page.getByRole("button",{name:"Start private match",exact:true}).click();await expect(host.page.locator("[data-network-match]")).toBeVisible();const id=(await host.page.locator("[data-network-match]").getAttribute("data-network-match"))!;
  await guest.page.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await guest.page.getByRole("button",{name:"Open private match",exact:true}).click();for(const p of people){await expect(p.page.locator("[data-network-match]")).toBeVisible();p.participantId=(await p.page.locator("[data-network-match]").getAttribute("data-participant-id"))!;p.seat=Number(await p.page.locator("[data-network-match]").getAttribute("data-viewer-seat"));}return {id,lobbyId};
}
async function classicPlace(p:Person,id:string,action:any){
  const pending=p.page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)),hand=p.page.locator(`[data-hand-instance="${action.card}"]`),tile=p.page.locator(`.player-battle-tile[data-coordinate="${String.fromCharCode(65+action.row)}${action.col+1}"] .player-tile-action`);
  const [response]=await Promise.all([pending,(async()=>{if(p.touch){await hand.tap();await tile.tap();}else{await hand.click();await tile.click();}})()]);expect(response.status()).toBe(200);return response.json();
}
async function verifyCapacity(people:Person[],id:string){
  const row=(await pool.query("SELECT * FROM kd.match WHERE id=$1",[id])).rows[0];expect(row.status).toBe("finished");await validateStoredMatchReplay(pool,row);
  for(const p of people){const view=await saved(p,id);expect(view.result).toEqual(classicCase?{...row.result,source:"engine",engineRecordComplete:true,winnerParticipantId:row.result.winner===null?null:people.find(p=>p.seat===row.result.winner)?.participantId}:row.result);
    const hidden=classicCase?row.state.players.filter((_:any,i:number)=>i!==p.seat):Object.values(row.state.participants).filter((q:any)=>q.id!==p.participantId);for(const q of hidden as any[])for(const card of [...q.hand,...q.draw])expect(JSON.stringify(view)).not.toContain(JSON.stringify(card));
  }
  expect((await pool.query("SELECT (SELECT count(*)::int FROM kd.network_result WHERE match_id=$1) results,(SELECT count(*)::int FROM kd.match_reward WHERE match_id=$1) rewards,(SELECT count(*)::int FROM kd.match_completion WHERE match_id=$1) completions",[id])).rows[0]).toEqual({results:1,rewards:0,completions:0});return row;
}

async function simultaneous(people:Person[]){
  const pairs=[people.slice(0,2),people.slice(2)],matches:{id:string;lobbyId:string;people:Person[];value:any}[]=[];for(const pair of pairs)matches.push({...await classicMatch(pair),people:pair,value:null as any});await separateFixtureRateWindow();await resources.begin("gameplay");traffic.begin("gameplay");const started=performance.now(),synchronization:number[]=[];
  async function act(m:typeof matches[number],opening=false,pass=false){const p=opening?m.people[m.value?1:0]:activePerson(m.people,m.value)!,at=performance.now();m.value=opening?await buttonAction(p,m.id,"Keep hand"):pass||!(await saved(p,m.id)).legalActions.length?await buttonAction(p,m.id,"Pass turn"):await classicPlace(p,m.id,(await saved(p,m.id)).legalActions[0]);await synced(m.people,m.value.revision);if(m.value.status!=="mulligan")await acceptedPresentation(p.page,m.value);synchronization.push(performance.now()-at);}
  await Promise.all(matches.map(m=>act(m,true)));await Promise.all(matches.map(m=>act(m,true)));for(let n=0;n<2;n++)await Promise.all(matches.map(m=>act(m)));
  const before=await Promise.all(matches.map(async m=>(await pool.query("SELECT revision,record,state FROM kd.match WHERE id=$1",[m.id])).rows[0]));
  traffic.begin("reconnect-outage");await resources.begin("reconnect-outage");await Promise.all(people.map(p=>p.context.setOffline(true)));await services.restart();const reconnectStart=performance.now();await Promise.all(people.map(p=>p.context.setOffline(false)));await Promise.all(people.map(p=>p.page.reload()));for(const [index,m]of matches.entries())await synced(m.people,before[index].revision);const reconnectMilliseconds=performance.now()-reconnectStart;
  for(const [index,m]of matches.entries()){expect((await pool.query("SELECT revision,record,state FROM kd.match WHERE id=$1",[m.id])).rows[0]).toEqual(before[index]);for(const p of m.people){const v=await saved(p,m.id);expect(v.lifecycle.policy.id).toBe("private-classic-untimed-v1");expect(v.lifecycle.turnDeadline).toBeNull();expect(v.lifecycle.abandonDeadline).toBeNull();}}
  traffic.begin("gameplay-resumed");await resources.begin("gameplay-resumed");for(let n=0;n<2;n++)await Promise.all(matches.map(m=>act(m,false,true)));
  const verified=[];for(const m of matches){const row=await verifyCapacity(m.people,m.id),start=performance.now();await validateStoredMatchReplay(pool,row);verified.push({matchId:m.id,commands:row.record.actions.length,replayVerificationMilliseconds:performance.now()-start});}
  traffic.begin("inspection");await resources.begin("inspection");const browsers=[];for(const p of people)browsers.push(await browserSample(p.page));traffic.finish();for(const p of people)await p.context.close();people.length=0;await traffic.settle();await resources.stop();const network=traffic.report();
  expect(network.routes.filter(r=>r.route.startsWith("gameplay")).every(r=>!r.bodyFailures&&Object.keys(r.statuses).every(s=>Number(s)<400))).toBe(true);
  const result={schema:1,label:"simultaneous-classic",sourceCommit:process.env.KINDRED_CAPACITY_SOURCE??"working-candidate",classification:"two-actual-concurrent-authenticated-Classic-matches",browserAccounts:4,simultaneousMatches:2,participantsPerMatch:2,finished:true,gameplayAndRecoveryMilliseconds:performance.now()-started,reconnectMilliseconds,allClientSynchronizationMilliseconds:distribution(synchronization),verified,network,resources:resources.report(),browsers,noLegitimateEffects:true,capacityClaim:"recorded-fixture-only"};fsSync.writeFileSync(`${directory}/capacity-result.json`,JSON.stringify(result,null,2));console.log(JSON.stringify({label:result.label,finished:true,reconnectMilliseconds,commands:verified.map(v=>v.commands)}));
}
const cases={"classic-two":[2,3,5,0,0],"dense-classic":[2,3,5,0,0],"simultaneous-classic":[4,3,5,0,0],"shared-four":[4,3,5,2,0],"expanded-four":[4,5,7,2,0],"independent-six":[6,5,9,0,0],"registration-ten":[10,10,10,0,0],"exploratory-ai-twenty":[1,15,15,0,19]} as const;
const label=(process.env.KINDRED_CAPACITY_CASE??"shared-four") as keyof typeof cases;
if(!Object.hasOwn(cases,label))throw Error("Unknown isolated capacity cohort.");

test(`capacity ${label}: complete authenticated play with private aggregate instrumentation`,async({browser})=>{
  test.setTimeout(900000);const [count,rows,cols,teams,computers]=cases[label],people:Person[]=[],synchronization:number[]=[],renders:any[]=[];let record:any,started=0,plays=0,peakCreatures=0;
  try{
    for(let n=0;n<count;n++){if(n>0&&n%4===0)await separateFixtureRateWindow();people.push(await person(browser,`actor-${n}`,n===2||classicCase&&n===1));}
    if(label==="simultaneous-classic"){await simultaneous(people);return;}
    const {id}=classicCase?await classicMatch(people):await match(people,rows,cols,teams,computers);await separateFixtureRateWindow();await resources.begin("gameplay");traffic.begin("gameplay");started=performance.now();
    for(const p of people)await p.page.evaluate(()=>{const state=(globalThis as any).__kindredCapacity;if(state){state.longTasks=0;state.longTaskMilliseconds=0;state.maxLongTaskMilliseconds=0;}});
    let value:any;for(const p of people){const at=performance.now();value=await buttonAction(p,id,classicCase?"Keep hand":"Keep opening hand");await synced(people,value.revision);synchronization.push(performance.now()-at);}
    let actions=0;
    while(value.status!=="finished"&&actions++<(computers?1000:classicCase?100:count*4)){
      const actor=activePerson(people,value);
      if(value.status!=="playing"||!actor){await expect.poll(async()=>Number(await people[0].page.locator("[data-network-match]").getAttribute("data-authoritative-revision")),{timeout:15000}).toBeGreaterThan(value.revision);value=await saved(people[0],id);continue;}
      value=await saved(actor,id);const action=actions<=(computers?500:classicCase?100:count*2)?classicCase?value.legalActions[0]:publicMove(value):null,at=performance.now();
      value=action?await (classicCase?classicPlace(actor,id,action):place(actor,id,action)):await buttonAction(actor,id,"Pass turn");if(action)plays++;await synced(people,value.revision);synchronization.push(performance.now()-at);peakCreatures=Math.max(peakCreatures,value.board.filter((c:any)=>c.creature).length);
    }
    // Sequential human fixtures finish through an actual complete pass cycle.
    for(let n=0;n<count&&value.status!=="finished";n++){const actor=activePerson(people,value)!;const at=performance.now();value=await buttonAction(actor,id,"Pass turn");await synced(people,value.revision);synchronization.push(performance.now()-at);}
    record=await verifyCapacity(people,id);expect(record.status).toBe("finished");expect(plays).toBeGreaterThan(0);const gameplayMilliseconds=performance.now()-started;traffic.begin("inspection");await resources.begin("inspection");
    for(const p of people)renders.push({actor:"actor-"+people.indexOf(p),...await browserSample(p.page)});
    const size=(await pool.query("SELECT pg_column_size(record) record_bytes,pg_column_size(state) state_bytes,json_array_length(record->'actions') actions FROM kd.match WHERE id=$1",[id])).rows[0];
    const replayStarted=performance.now();await validateStoredMatchReplay(pool,record);const replayVerificationMilliseconds=performance.now()-replayStarted;
    if(count>=4)expect(await people[2].page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(await people[0].page.locator(classicCase?".player-battle-tile":"[data-generalized-family]").count()).toBeGreaterThan(0);traffic.finish();for(const p of people)await p.context.close();people.length=0;await traffic.settle();await resources.stop();
    const network=traffic.report(),measured=network.routes.filter(r=>r.route.startsWith("gameplay "));
    expect(measured.every(r=>r.bodyFailures===0&&Object.keys(r.statuses).every(s=>Number(s)<400))).toBe(true);
    const metric={schema:1,label,sourceCommit:process.env.KINDRED_CAPACITY_SOURCE??"working-candidate",classification:computers?"exploratory-one-human-computers":"actual-authenticated-browser-match",browserAccounts:count,computerParticipants:computers,participants:count+computers,battlefield:{rows,cols},teams,deckSize:15,openingHand:5,setupWindowWaitMs,gameplayMilliseconds,humanInterfacePlacements:plays,actualPlacements:record.record.actions.filter((step:any)=>step.action.type==="play").length,observedPeakCreaturesAfterHumanCommands:peakCreatures,finished:true,commands:record.record.actions.length,authoritativeResponseMilliseconds:distribution(network.commands.filter(c=>c.phase==="gameplay"&&!c.replayed).map(c=>c.responseMilliseconds)),allClientSynchronizationMilliseconds:distribution(synchronization),replayVerificationMilliseconds,storage:size,network,resources:resources.report(),browsers:renders,noLegitimateEffects:true,capacityClaim:"recorded-fixture-only"};
    fsSync.writeFileSync(`${directory}/capacity-result.json`,JSON.stringify(metric,null,2));console.log(JSON.stringify({label,finished:true,participants:count+computers,browserAccounts:count,computerParticipants:computers,commands:metric.commands,authorityP95:metric.authoritativeResponseMilliseconds.p95,syncP95:metric.allClientSynchronizationMilliseconds.p95}));
  }finally{traffic.finish();for(const p of people)await p.context.close();}
});
