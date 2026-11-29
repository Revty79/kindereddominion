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
import {register,chooseStarter,nav,playerApi} from "./player-helpers";

const enabled=process.env.KINDRED_GENERALIZED_ACCEPT==="yes",config=readConfig(),pool=database(config),services=releaseServices(config.apiPort,Number(new URL(config.origin).port)),
  run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),pack=currentOwnerContent(),directory=`.local/v17ik/browser/${config.database}/${run}`;
if(enabled&&(config.environment!=="integration"||config.port===5432||config.apiPort===3001||new URL(config.origin).port==="5173"||!config.privateMultiplayer||config.localTestingAcquisition||config.registration!=="local"))throw Error("Generalized browser acceptance requires a registered disposable target, explicit local test registration and dedicated compiled-service ports.");
const plan=[...Array<string>(3).fill("n001"),...["n002","n003","n004","n008","n009","n010"].flatMap(id=>[id,id])];
let admin:Actor,serial=0;const errors:string[]=[];
let setupWindowWaitMs=0;
type Person={page:Page;context:BrowserContext;username:string;accountId:string;participantId:string;deck:any;touch:boolean};
test.use({baseURL:config.origin,viewport:{width:1440,height:1000},trace:"retain-on-failure"});
test.beforeAll(async()=>{
  if(!enabled)return;await fs.mkdir(directory,{recursive:true});await fs.mkdir(".local/v1.4",{recursive:true});await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);
  const setup=await createApi(config,pool),remoteAddress="127.93.61.17",session=await setup.inject({method:"GET",url:"/api/session",remoteAddress}),cookie=String(session.headers["set-cookie"]).split(";")[0],
    created=await setup.inject({method:"POST",url:"/api/accounts",remoteAddress,headers:{cookie,origin:config.origin,"x-csrf-token":session.json().csrf},payload:{username:"gen_setup_"+run,email:"gen_setup_"+run+"@example.test",password,displayName:"Disposable generalized fixture authority"}});expect(created.statusCode).toBe(201);
  await pool.query("UPDATE kd.player SET role='administrator' WHERE id=$1",[created.json().player.id]);admin={...created.json().player,role:"administrator"};await setup.close();await services.start();
  await fs.writeFile(`${directory}/credentials.private.json`,JSON.stringify({disposable:true,database:config.database,run,password,accounts:[]},null,2));
});
test.afterAll(async()=>{await services.stop();await pool.end();});
test.beforeEach(()=>{test.skip(!enabled,"Explicit isolated compiled generalized acceptance only.");errors.length=0;});
test.afterEach(()=>{if(enabled)expect(errors).toEqual([]);});
async function person(browser:Browser,label:string,touch=false):Promise<Person>{
  const context=await browser.newContext({baseURL:config.origin,viewport:touch?{width:390,height:844}:{width:1440,height:1000},hasTouch:touch,isMobile:touch}),page=await context.newPage(),username=`gen_${run}_${serial++}`;
  page.on("pageerror",e=>errors.push(e.message));await register(page,username,password,label+" private participant");await chooseStarter(page,"Nature");const profile=(await playerApi(page,"/profile")).body.player,collection=(await playerApi(page,"/collection")).body,owned=new Map<string,number>(),counts=new Map<string,number>();
  for(const row of collection.inventory)owned.set(row.card_id,(owned.get(row.card_id)??0)+row.quantity);for(const id of plan)counts.set(id,(counts.get(id)??0)+1);
  const changes=[...counts].flatMap(([id,n])=>{const quantity=n-(owned.get(id)??0),card=pack.cards.find(c=>c.id===id)!;return quantity>0?[{editionId:`${card.collectible!.gameplayId}:${card.collectible!.edition}`,quantity}]:[];});
  // Audited disposable setup only. No hidden hand, random plan, game state or printed card is edited.
  if(changes.length)await grant(pool,profile.id,crypto.randomUUID(),"Declared isolated generalized basic-influence owned browser fixture",changes,admin);
  const saved=await playerApi(page,"/decks","POST",{name:"Owned generalized basic formation",cards:plan,config:{mode:"standard",scoring:"classic",collection:"Nature"},formatId:null});expect(saved.status,JSON.stringify(saved.body)).toBe(201);
  const file=`${directory}/credentials.private.json`,credentials=JSON.parse(await fs.readFile(file,"utf8"));credentials.accounts.push({id:profile.id,username});await fs.writeFile(file,JSON.stringify(credentials,null,2));
  await nav(page,"Private play");await expect(page.getByRole("heading",{name:"Private multiplayer",exact:true})).toBeVisible();return {page,context,username,accountId:profile.id,participantId:"",deck:saved.body,touch};
}
async function saved(p:Person,id:string){const r=await playerApi(p.page,`/multiplayer/matches/${id}`);expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body;}
async function separateFixtureRateWindow(){
  const row=(await pool.query("SELECT greatest(0,extract(epoch FROM window_at+interval '60 seconds'-clock_timestamp())*1000)::float8 remaining FROM kd.rate_bucket WHERE key=$1",["api:"+keyed("127.0.0.1",config)])).rows[0];
  const remaining=Math.ceil(row?.remaining??0);expect(remaining).toBeLessThanOrEqual(60000);
  // Bulk fixture registration is distinct from gameplay load. Respect the real
  // shared-IP window; never clear/backdate buckets or change server limits.
  if(remaining>0){setupWindowWaitMs+=remaining+50;await new Promise(resolve=>setTimeout(resolve,remaining+50));}
}
async function synced(people:Person[],revision:number){for(const p of people)await expect(p.page.locator("[data-network-match]")).toHaveAttribute("data-authoritative-revision",String(revision));}
async function buttonAction(p:Person,id:string,name:string){const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");await p.page.getByRole("button",{name,exact:true}).click();const r=await response;expect(r.status(),await r.text()).toBe(200);return r.json();}
async function place(p:Person,id:string,action:any){
  const card=p.page.locator(`[data-own-instance="${action.card}"] .generalized-hand-face`),tile=p.page.locator(`.generalized-tile[data-row="${action.row}"][data-col="${action.col}"] .generalized-tile-face`);
  await card.scrollIntoViewIfNeeded();if(p.touch)await card.tap();else await card.click();await expect(tile).toBeEnabled();
  const response=p.page.waitForResponse(r=>r.url().endsWith(`/api/multiplayer/matches/${id}/actions`)&&r.request().method()==="POST");
  try{await tile.scrollIntoViewIfNeeded();if(p.touch)await tile.tap();else await tile.click();const r=await response;expect(r.status(),await r.text()).toBe(200);return r.json();}
  catch(error){await p.page.screenshot({path:`${directory}/failed-placement.png`,fullPage:true}).catch(()=>undefined);await fs.writeFile(`${directory}/failed-placement.json`,JSON.stringify({action,participantId:p.participantId,touch:p.touch,revision:await p.page.locator("[data-network-match]").getAttribute("data-authoritative-revision"),selected:await card.getAttribute("aria-pressed"),tileDisabled:await tile.isDisabled(),dialogs:await p.page.getByRole("dialog").allTextContents(),alerts:await p.page.getByRole("alert").allTextContents(),connection:await p.page.locator(".network-recovery").allTextContents()},null,2));throw error;}
}
async function match(people:Person[],rows:number,cols:number,teams:number,computers=0){
  const host=people[0],p=host.page;await p.getByLabel("Provisional participant count",{exact:true}).fill(String(people.length+computers));await p.getByLabel("Provisional battlefield rows",{exact:true}).fill(String(rows));await p.getByLabel("Provisional battlefield columns",{exact:true}).fill(String(cols));await p.getByLabel("Provisional team count",{exact:true}).fill(String(teams));await p.getByLabel("Provisional territory policy",{exact:true}).selectOption(teams?"shared":"individual");await p.getByRole("button",{name:"Suggest perimeter positions",exact:true}).click();
  for(let seat=people.length;seat<people.length+computers;seat++)await p.getByLabel(`Slot ${seat+1} controller`,{exact:true}).selectOption("computer");
  await expect(p.getByRole("button",{name:"Create provisional private lobby",exact:true})).toBeEnabled();await p.getByRole("button",{name:"Create provisional private lobby",exact:true}).click();const lobby=p.getByRole("region",{name:"Private lobby",exact:true});await expect(lobby).toBeVisible();const lobbyId=(await lobby.getAttribute("data-lobby-id"))!;
  for(const guest of people.slice(1)){
    await p.getByRole("button",{name:"Refresh this lobby",exact:true}).click();await p.getByLabel("Invite player username",{exact:true}).fill(guest.username);await p.getByRole("button",{name:"Send private invitation",exact:true}).click();await guest.page.getByRole("button",{name:"Refresh invitations and lobbies",exact:true}).click();await guest.page.getByRole("button",{name:"Accept private invitation",exact:true}).click();await expect(guest.page.getByRole("region",{name:"Private lobby",exact:true})).toBeVisible();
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
async function interruptedCommand(people:Person[],id:string,current:any){
  const actor=people.find(p=>p.participantId===current.activeParticipantId)!;let original:any,committed:any,accepted!:()=>void;
  const didCommit=new Promise<void>(resolve=>{accepted=resolve;}),pattern=`**/api/multiplayer/matches/${id}/actions`,drop=async(route:any)=>{original=route.request().postDataJSON();const response=await route.fetch();expect(response.status()).toBe(200);committed=await response.json();accepted();await route.abort("failed");};
  await actor.page.route(pattern,drop);await actor.page.getByRole("button",{name:"Pass turn",exact:true}).click();await didCommit;await expect(actor.page.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();await actor.page.unroute(pattern,drop);
  const key=`kindred:network-command:v1:${actor.accountId}:${id}`,raw=await actor.page.evaluate(key=>localStorage.getItem(key),key);expect(JSON.parse(raw!)).toMatchObject({schema:2,family:"generalized-private-v1",command:original});
  await synced(people,committed.revision);const other=people.find(p=>p.participantId===committed.activeParticipantId)!,v=await saved(other,id);expect(v.legalActions.length).toBeGreaterThan(0);const progressed=await place(other,id,publicMove(v));await synced(people,progressed.revision);
  await services.restart();await actor.page.reload();await expect(actor.page.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();expect(await actor.page.evaluate(key=>localStorage.getItem(key),key)).toBe(raw);
  const extra=await actor.context.newPage();try{
    await extra.goto(`/#multiplayer?match=${id}`);await expect(extra.getByRole("button",{name:"Resume saved command",exact:true})).toBeVisible();
    const before=(await pool.query("SELECT revision,md5(state::text) state,md5(record::text) record FROM kd.match WHERE id=$1",[id])).rows[0],result=await buttonAction(actor,id,"Resume saved command");expect(result.ack).toMatchObject({requestId:original.requestId,acceptedRevision:committed.revision,replayed:true});expect(result.revision).toBe(progressed.revision);
    await expect(extra.getByRole("button",{name:"Resume saved command",exact:true})).toHaveCount(0);expect((await pool.query("SELECT revision,md5(state::text) state,md5(record::text) record FROM kd.match WHERE id=$1",[id])).rows[0]).toEqual(before);expect((await pool.query("SELECT count(*)::int n FROM kd.match_request WHERE match_id=$1 AND request_id=$2",[id,original.requestId])).rows[0].n).toBe(1);
    await actor.page.screenshot({path:`${directory}/recovered-command.png`,fullPage:true});return result;
  }finally{await extra.close();}
}
function publicMove(v:any){
  const me=v.participants.find((p:any)=>p.id===v.participantId),ownTeam=me.teamId;
  const score=(a:any)=>{const own=v.ownHand.find((c:any)=>c.id===a.card),card=pack.cards.find(c=>c.id===own.definitionId)!;return card.influence.reduce((sum,i)=>{const d=transformedOffset(i.x,i.y,me.orientation),target=v.board.find((c:any)=>c.row===a.row+d.y&&c.col===a.col+d.x);return sum+(!target||target.blocked||target.creature?0:target.holder===null?1:target.holder.kind==="team"?target.holder.id!==ownTeam?10:0:target.holder.id!==me.id&&v.participants.find((p:any)=>p.id===target.holder.id)?.teamId!==ownTeam?10:0);},0);};
  return [...v.legalActions].sort((a,b)=>score(b)-score(a))[0];
}
for(const [label,count,rows,cols,teams] of [["shared-four",4,3,5,2],["expanded-four",4,5,7,2],["independent-six",6,5,9,0],["registration-ten",10,10,10,0]] as const)test(`${label}: creates, plays and completes a private browser match`,async({browser})=>{
  test.setTimeout(600000);const people:Person[]=[];let allyPlacement=false,capture=false,plays=0;
  try{
    for(let n=0;n<count;n++){if(n>0&&n%4===0)await separateFixtureRateWindow();people.push(await person(browser,`${label} ${n+1}`,n===2));}const {id}=await match(people,rows,cols,teams);
    let v:any;for(const p of people){v=await buttonAction(p,id,"Keep opening hand");await synced(people,v.revision);}
    const opening=(await pool.query("SELECT state FROM kd.match WHERE id=$1",[id])).rows[0].state;
    if(count===10)expect(opening.initialization.seats.map((s:any)=>s.participantId)).toEqual(people.map(p=>p.participantId));
    for(let turn=0;turn<(teams?count*6:count)&&v.status!=="finished";turn++){
      const p=people.find(p=>p.participantId===v.activeParticipantId)!;v=await saved(p,id);let action=publicMove(v);
      if(teams&&p===people[2]&&!allyPlacement){const allied=v.legalActions.find((a:any)=>v.board.some((c:any)=>c.row===a.row&&c.col===a.col&&c.openedBy===people[0].participantId));if(allied){action=allied;allyPlacement=true;}}
      v=action?await place(p,id,action):await buttonAction(p,id,"Pass turn");if(action)plays++;capture||=v.events.some((e:any)=>e.type==="influence"&&e.data.before.holder!=="neutral"&&e.data.before.holder!==e.data.after.holder);await synced(people,v.revision);
      if(teams&&allyPlacement&&capture&&turn>=count-1)break;
    }
    expect(plays).toBeGreaterThanOrEqual(count);if(teams){expect(allyPlacement).toBe(true);expect(capture).toBe(true);}
    if(label==="shared-four"){v=await interruptedCommand(people,id,v);plays++;await synced(people,v.revision);}
    await people[0].page.screenshot({path:`${directory}/live-desktop.png`,fullPage:true});await people[2].page.screenshot({path:`${directory}/live-touch.png`,fullPage:true});expect(await people[2].page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for(let n=0;n<count&&v.status!=="finished";n++){const p=people.find(p=>p.participantId===v.activeParticipantId)!;v=await buttonAction(p,id,"Pass turn");await synced(people,v.revision);}
    const row=await verify(people,id);let activeMatchId:string|null=null;
    if(label==="shared-four"&&process.env.KINDRED_GENERALIZED_SAVED_ACCEPT==="yes"){
      await separateFixtureRateWindow();for(const p of people)await p.page.getByRole("button",{name:"Save and return to private lobbies",exact:true}).click();const next=await match(people,rows,cols,teams);activeMatchId=next.id;
      const first=await buttonAction(people[0],next.id,"Keep opening hand");await synced(people,first.revision);expect(first.status).toBe("mulligan");await fs.writeFile(`${directory}/saved-active.json`,JSON.stringify({matchId:next.id,revision:first.revision,participantIds:people.map(p=>p.participantId),casual:true,noAutomaticDeadlines:true},null,2));
    }
    await fs.writeFile(`${directory}/result.json`,JSON.stringify({journey:label,compiled:true,browserAccounts:count,rows,cols,teams,finished:true,matchId:id,activeMatchId,actualPlacements:plays,teammateOpenedPlacement:allyPlacement,opposingTerritoryCapture:capture,interruptedCommandRecovery:label==="shared-four",setupWindowWaitMs,serverRateLimitsUnchanged:true,privateResultOnce:true,deterministicReplay:true,retainedIndividualOwners:Object.values(row.state.cards).every((c:any)=>c.owner===c.originalParticipantId),privacyChecked:true,noRewards:true,noHostedChanges:true},null,2));
  }finally{for(const p of people)await p.context.close();}
});
test("human-ai: configures owned computer decks in the browser and finishes through the running authoritative worker",async({browser})=>{
  test.setTimeout(300000);const host=await person(browser,"Human and computer");try{
    const {id}=await match([host],3,5,2,3);let v=await buttonAction(host,id,"Keep opening hand"),steps=0,restarted=false;
    while(v.status!=="finished"&&steps++<100){
      if(v.status==="playing"&&v.activeParticipantId===host.participantId){
        v=v.legalActions.length?await place(host,id,publicMove(v)):await buttonAction(host,id,"Pass turn");
        if(!restarted){
          await services.stop();const stopped=(await pool.query("SELECT state,revision FROM kd.match WHERE id=$1",[id])).rows[0];expect(stopped.state.phase).toBe("playing");expect(stopped.state.active).not.toBe(host.participantId);
          const key=`kindred:network-command:v1:${host.accountId}:${id}`;await expect.poll(()=>host.page.evaluate(key=>localStorage.getItem(key),key)).toBeNull();await services.start();await host.page.reload();await expect(host.page.locator("[data-network-match]")).toHaveAttribute("data-network-match",id);v=await saved(host,id);expect(v.revision).toBeGreaterThanOrEqual(stopped.revision);restarted=true;
        }
      }
      else{await expect.poll(async()=>Number(await host.page.locator("[data-network-match]").getAttribute("data-authoritative-revision")),{timeout:10000}).toBeGreaterThan(v.revision);v=await saved(host,id);}
    }
    const row=await verify([host],id);expect(row.record.actions.some((a:any)=>a.actor!==host.participantId&&a.action.type==="play")).toBe(true);expect(restarted).toBe(true);await host.page.screenshot({path:`${directory}/human-ai-result.png`,fullPage:true});await fs.writeFile(`${directory}/result.json`,JSON.stringify({journey:"human-ai",compiled:true,browserAccounts:1,computerParticipants:3,actualWorker:true,workerRestartWithPendingComputer:true,humanReadinessRenewed:true,finished:true,matchId:id,deterministicReplay:true,noRewards:true},null,2));
  }finally{await host.context.close();}
});

test("protected-observation: renders real shared-team play and full public replay for an independent touch spectator",async({browser})=>{
  test.setTimeout(300000);const host=await person(browser,"Observed human"),viewer=await person(browser,"Touch spectator",true);
  try{
    const {id}=await match([host],3,5,2,3);await host.page.goto("/#multiplayer");await host.page.reload();
    await host.page.locator(".network-history article").filter({has:host.page.locator(`[data-match-id="${id}"]`)}).getByRole("button",{name:"Spectators, replay and safety",exact:true}).click();
    const tools=host.page.getByRole("region",{name:"Private match permissions"});await tools.getByRole("button",{name:"Allow invited spectators",exact:true}).click();await expect(tools).toContainText("All human participants currently allow invited spectators.");
    await tools.getByLabel("Spectator username",{exact:true}).fill(viewer.username);const invitation=host.page.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith(`/api/multiplayer/matches/${id}/observers`));await tools.getByRole("button",{name:"Invite public-only spectator",exact:true}).click();expect((await invitation).status()).toBe(200);
    await viewer.page.getByRole("button",{name:"Refresh spectator invitations",exact:true}).tap();await viewer.page.getByRole("button",{name:"Watch invited match",exact:true}).tap();await expect(viewer.page.locator("[data-generalized-family]")).toBeVisible();await expect(viewer.page.getByRole("heading",{name:"Concealed hands",exact:true})).toBeVisible();await expect(viewer.page.locator("[data-own-instance]")).toHaveCount(0);await expect(viewer.page.getByRole("button",{name:"Review surrender",exact:true})).toHaveCount(0);await expect(viewer.page.locator("body")).toHaveJSProperty("scrollWidth",390);
    await viewer.page.screenshot({path:`${directory}/touch-public-team-observation.png`,fullPage:true});
    await host.page.goto(`/#multiplayer?match=${id}`);await host.page.reload();await expect(host.page.locator("[data-network-match]")).toHaveAttribute("data-network-match",id);let v=await buttonAction(host,id,"Keep opening hand"),steps=0;
    while(v.status!=="finished"&&steps++<100){if(v.status==="playing"&&v.activeParticipantId===host.participantId)v=v.legalActions.length?await place(host,id,publicMove(v)):await buttonAction(host,id,"Pass turn");else{await expect.poll(async()=>Number(await host.page.locator("[data-network-match]").getAttribute("data-authoritative-revision")),{timeout:10000}).toBeGreaterThan(v.revision);v=await saved(host,id);}}
    const row=await verify([host],id);expect(row.state.initialization.model.participants).toHaveLength(4);await expect(viewer.page.getByRole("status").filter({hasText:/wins|Draw/})).toBeVisible();
    await viewer.page.getByRole("button",{name:"Watch full replay",exact:true}).tap();await expect(viewer.page.getByRole("region",{name:"Replay navigation"})).toContainText("Action 0 /");await viewer.page.getByRole("button",{name:"Final recorded position",exact:true}).tap();await expect(viewer.page.getByRole("status").filter({hasText:/wins|Draw/})).toBeVisible();
    const observed=await playerApi(viewer.page,`/multiplayer/matches/${id}/replay?index=${row.record.actions.length}`);expect(observed.status).toBe(200);expect(observed.body.view).toMatchObject({participantId:null,ownHand:[],legalActions:[],status:"finished"});for(const p of Object.values(row.state.participants) as any[])for(const hidden of [...p.hand,...p.draw])expect(JSON.stringify(observed.body)).not.toContain(JSON.stringify(hidden));
    expect((await playerApi(viewer.page,`/multiplayer/matches/${id}/replay?perspective=${host.participantId}`)).status).toBe(400);
    await host.page.goto("/#multiplayer");await host.page.reload();await host.page.locator(".network-history article").filter({has:host.page.locator(`[data-match-id="${id}"]`)}).getByRole("button",{name:"Spectators, replay and safety",exact:true}).click();await host.page.getByRole("button",{name:"Withdraw my spectator consent",exact:true}).click();
    await viewer.page.getByRole("button",{name:"Watch saved live position",exact:true}).tap();await expect(viewer.page.getByRole("alert")).toContainText("unavailable");await expect(viewer.page.locator("[data-generalized-family]")).toHaveCount(0);
    await fs.writeFile(`${directory}/protected-observation-result.json`,JSON.stringify({compiled:true,matchId:id,browserAccounts:2,computerParticipants:3,sharedTerritory:true,actualWorker:true,finished:true,publicProjection:true,ownHandAbsent:true,fullReplay:true,consentWithdrawal:true,touchWidth:390,noRewards:true},null,2));
  }finally{await host.context.close();await viewer.context.close();}
});
