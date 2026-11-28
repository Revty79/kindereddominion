import {test,expect,type Page} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import {readConfig} from "../../config";
import {database,target} from "../../db";
import {applyMigrations} from "../../migrations";
import {seedRepository,publishContent} from "../../catalog";
import {collectibleRegistry} from "../../../src/content/owner";
import {currentOwnerContent} from "../../../src/content/current";
import {DEFAULT_CONFIG} from "../../../src/engine/config";
import {releaseServices} from "./release-services";
import {register,login,chooseStarter,nav,playerApi,acceptedPresentation} from "./player-helpers";
import {reviewedFixtureRevisions} from "../content-fixtures";
import {validateRecord} from "../../../src/replay/record";

const enabled=process.env.KINDRED_RULESET_DECK_ACCEPT==="yes",config=readConfig(),pool=database(config),services=releaseServices(config.apiPort,Number(new URL(config.origin).port));
if(enabled&&(config.environment!=="integration"||config.port===5432||config.apiPort===3001||new URL(config.origin).port==="5173"||config.registration!=="local"||config.localTestingAcquisition))throw Error("Ruleset deck acceptance requires a registered disposable target and dedicated compiled-service ports.");
const run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url"),username="bc_browser_"+run;
const pack=structuredClone(currentOwnerContent());pack.id="bc-browser-"+run;pack.name="Disposable browser deck ruleset";pack.createdAt=new Date().toISOString();
pack.rulesets.push({id:"bc-range",name:"Private 20–40 card laboratory formation",description:"Provisional private construction only",revision:1,completion:"twoPasses",config:structuredClone(DEFAULT_CONFIG),
  construction:{schema:1,size:{kind:"range",minimum:20,maximum:40},openingHand:7,maxCopies:2,cardLimits:{},kindreds:["Nature"],collections:[],excludeCards:[],mixed:false,execution:"generalized-private"}});
const ref={contentVersion:pack.id,id:"bc-range",revision:1};
const classicRef={contentVersion:pack.id,id:"bc-opening-seven",revision:1};
pack.rulesets.push({id:classicRef.id,name:"Private Classic 25 / seven-card opening",description:"Disposable server integration fixture; no progression",revision:1,completion:"twoPasses",config:{...structuredClone(DEFAULT_CONFIG),deckSize:25,openingHand:7},construction:{schema:1,size:{kind:"exact",count:25},openingHand:7,maxCopies:2,cardLimits:{},kindreds:["Nature"],collections:[],excludeCards:[],mixed:false,execution:"classic-compatible"}});
pack.decks.push({id:"bc-opening-opponent",name:"Disposable 25-card opponent",subtitle:"Private acceptance fixture",strategy:"",cards:Array.from({length:25},(_,i)=>"n"+String(i+1).padStart(3,"0")),collection:"Nature"});
let copyId:string,sourceId:string;
test.use({baseURL:config.origin,viewport:{width:1440,height:1000}});
test.beforeAll(async()=>{if(!enabled)return;await fs.mkdir(".local/v1.4",{recursive:true});await fs.mkdir(".local/v17bc/screenshots",{recursive:true});await target(pool,config);await applyMigrations(pool,config);await seedRepository(pool);Object.assign(pack,await reviewedFixtureRevisions(pool,pack));await publishContent(pool,pack,"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");await services.start();});
test.afterAll(async()=>{await services.stop();if(enabled)await publishContent(pool,currentOwnerContent(),"official",true,process.cwd(),collectibleRegistry(),"explicit-repository");await pool.end();});
const saved=(page:Page)=>expect(page.locator('.deck-save-state[data-save-state="saved"]')).toBeVisible();
const row=(page:Page,id:string)=>page.locator(`.player-deck-grid>[data-deck-id="${id}"]`);
async function saveDuringConcurrentRefresh(page:Page,id:string){
  // Hold two genuine authoritative list reads. Releasing the superseded one must
  // not finish the save while the newest focus refresh still awaits its response.
  let committed=false,hold=true;
  const pending:{release:()=>void;done:Promise<void>}[]=[];
  const observed=(response:any)=>{if(response.request().method()==="PUT"&&response.url().endsWith(`/api/decks/${id}`)&&response.ok())committed=true;};
  page.on("response",observed);
  const handler=async(route:any)=>{
    if(route.request().method()!=="GET"||!committed||!hold){await route.continue();return;}
    const response=await route.fetch();if(!hold){await route.fulfill({response});return;}let release!:()=>void,done!:()=>void;
    const wait=new Promise<void>(resolve=>{release=resolve;}),complete=new Promise<void>(resolve=>{done=resolve;});pending.push({release,done:complete});
    try{await wait;await route.fulfill({response});}finally{done();}
  };
  await page.route("**/api/decks",handler);
  try{
    await page.getByRole("button",{name:"Save deck",exact:true}).click();
    await expect.poll(()=>pending.length,{timeout:15000}).toBeGreaterThanOrEqual(1);
    await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await expect.poll(()=>pending.length,{timeout:15000}).toBeGreaterThanOrEqual(2);
    pending[0].release();await pending[0].done;
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(page.getByLabel("Deck name",{exact:true})).toBeVisible();await expect(page.getByRole("button",{name:"Save deck",exact:true})).toBeDisabled();
  }finally{
    hold=false;for(const request of pending)request.release();await Promise.all(pending.map(p=>p.done));await page.unroute("**/api/decks",handler);page.off("response",observed);
  }
}

test.describe.serial("Compiled ruleset-aware player Deck Builder",()=>{
  test("copies a real saved deck, builds 25 owned cards through UI and preserves its source, quantities and private execution boundary",async({page})=>{
    test.skip(!enabled);test.setTimeout(180000);const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
    await register(page,username,password);await chooseStarter(page,"Nature");
    const source=(await playerApi(page,"/decks")).body.decks[0],original=(await playerApi(page,`/decks/${source.id}`)).body,inventory=(await playerApi(page,"/collection")).body.inventory;
    sourceId=source.id;
    await nav(page,"Deck Builder");await row(page,source.id).getByRole("button",{name:`Edit ${source.name}`,exact:true}).click();await saved(page);
    await page.getByLabel("Deck ruleset",{exact:true}).selectOption(JSON.stringify(ref));await saved(page);
    await expect(page.locator(".deck-card-counter")).toHaveText("15/20–40 cards selected");await expect(page.getByRole("region",{name:"Deck composition analysis"})).toContainText("requires 20–40");
    await expect(page.getByRole("button",{name:"Save deck",exact:true})).toBeDisabled();
    await page.getByRole("button",{name:"Save as separate ruleset copy",exact:true}).click();await expect(page.getByLabel("Deck name",{exact:true})).toHaveValue(source.name+" copy");await saved(page);
    const fresh=(await playerApi(page,"/decks")).body.decks.find((d:any)=>d.name===source.name+" copy");copyId=fresh.id;expect(fresh.rulesetRef).toEqual(ref);
    const additions=pack.cards.filter(c=>c.kindred==="Nature"&&!source.cards.includes(c.id)).slice(0,10);
    for(const card of additions){await page.getByRole("searchbox",{name:"Search cards",exact:true}).fill(card.collectible!.number);await page.getByRole("button",{name:`Add ${card.collectible!.number} to deck`,exact:true}).click();}
    await saved(page);await expect(page.locator(".deck-card-counter")).toHaveText("25/20–40 cards selected");await expect(page.getByRole("region",{name:"Deck composition analysis"})).toContainText("Opening hand 7");
    await page.getByLabel("Ownership",{exact:true}).selectOption("all");await page.getByRole("searchbox",{name:"Search cards",exact:true}).fill("M001");
    await expect(page.getByRole("button",{name:"Add M001 to deck",exact:true})).toBeDisabled();await expect(page.locator('.deck-card-grid>[data-card-id="m001"]')).toContainText("No unselected owned copies");
    await saveDuringConcurrentRefresh(page,copyId);await expect(row(page,copyId)).toContainText("25 / 20–40 cards");
    await expect(row(page,copyId).getByRole("button",{name:"Select for battle",exact:true})).toBeDisabled();await expect(row(page,copyId)).toContainText("not enabled");
    expect((await playerApi(page,`/decks/${source.id}`)).body).toEqual(original);expect((await playerApi(page,"/collection")).body.inventory).toEqual(inventory);
    expect((await playerApi(page,"/matches","POST",{deckId:copyId})).status).toBe(400);
    await row(page,copyId).getByRole("button",{name:`Edit ${source.name} copy`,exact:true}).click();await saved(page);await services.restart();await page.reload();await saved(page);await expect(page.locator(".deck-card-counter")).toHaveText("25/20–40 cards selected");await expect(page.getByLabel("Deck ruleset",{exact:true}).locator("option:checked")).toContainText("Private 20–40 card laboratory formation");
    await page.screenshot({path:".local/v17bc/screenshots/ruleset-deck-desktop.png",fullPage:true});expect(errors).toEqual([]);
  });
  test("retains more-than-fifteen-card offline work, ruleset identity and touch usability",async({browser})=>{
    test.skip(!enabled);test.setTimeout(180000);const context=await browser.newContext({baseURL:config.origin,viewport:{width:390,height:844},hasTouch:true,isMobile:true}),page=await context.newPage();
    await login(page,username,password);await nav(page,"Deck Builder");const deck=(await playerApi(page,`/decks/${copyId}`)).body;
    await row(page,copyId).getByRole("button",{name:`Edit ${deck.name}`,exact:true}).tap();await saved(page);
    await context.setOffline(true);await page.getByLabel("Deck name",{exact:true}).fill("Recovered larger ruleset deck");
    const card=pack.cards.find(c=>c.id===deck.cards[0])!;await page.getByRole("button",{name:`Remove ${card.name}`,exact:true}).tap();await expect(page.locator('.deck-save-state[data-save-state="offline"]')).toBeVisible();
    await context.setOffline(false);await saved(page);await page.reload();await saved(page);
    await expect(page.getByLabel("Deck name",{exact:true})).toHaveValue("Recovered larger ruleset deck");await expect(page.locator(".deck-card-counter")).toHaveText("24/20–40 cards selected");
    await expect(page.getByLabel("Deck ruleset",{exact:true}).locator("option:checked")).toContainText("Private 20–40 card laboratory formation");expect((await playerApi(page,`/decks/${copyId}/workspace`)).body.document.rulesetRef).toEqual(ref);expect((await playerApi(page,`/decks/${copyId}`)).body.cards).toHaveLength(25);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await page.screenshot({path:".local/v17bc/screenshots/ruleset-deck-mobile.png",fullPage:true});
    await page.getByRole("button",{name:"Save draft",exact:true}).tap();await expect(row(page,copyId)).toContainText("Recovered larger ruleset deck");
    await fs.writeFile(".local/v17bc/browser-result.json",JSON.stringify({compiled:true,cards:25,range:[20,40],openingHand:7,copyPreserved:true,sourcePreserved:true,inventoryPreserved:true,unsupportedExecutionRejected:true,apiRestart:true,offline24Cards:true,touch390:true,hostedTouched:false},null,2));await context.close();
  });
  test("exchanges all seven cards through the real compiled battle controls under the pinned ruleset",async({page})=>{
    test.skip(!enabled);await login(page,username,password);const source=(await playerApi(page,`/decks/${sourceId}`)).body,inventory=(await playerApi(page,"/collection")).body.inventory;
    await nav(page,"Deck Builder");await row(page,sourceId).getByRole("button",{name:`Edit ${source.name}`,exact:true}).click();await saved(page);
    await page.getByLabel("Deck ruleset",{exact:true}).selectOption(JSON.stringify(classicRef));await saved(page);await page.getByRole("button",{name:"Save as separate ruleset copy",exact:true}).click();await saved(page);
    await page.getByLabel("Deck name",{exact:true}).fill("Private seven-card opening formation");
    for(const card of pack.cards.filter(c=>c.kindred==="Nature"&&!source.cards.includes(c.id)).slice(0,10)){await page.getByRole("searchbox",{name:"Search cards",exact:true}).fill(card.collectible!.number);await page.getByRole("button",{name:`Add ${card.collectible!.number} to deck`,exact:true}).click();}
    await saved(page);await page.getByRole("button",{name:"Save deck",exact:true}).click();
    const ready=(await playerApi(page,"/decks")).body.decks.find((d:any)=>d.name==="Private seven-card opening formation");expect(ready.rulesetRef).toEqual(classicRef);expect(ready.cards).toHaveLength(25);
    await row(page,ready.id).getByRole("button",{name:"Select for battle",exact:true}).click();await expect(row(page,ready.id)).toContainText("Selected for battle");await nav(page,"Play");await expect(page.getByLabel("Battle deck",{exact:true})).toHaveValue(ready.id);await page.getByLabel("Opponent",{exact:true}).selectOption("bc-opening-opponent");
    await page.getByRole("button",{name:"Begin match",exact:true}).click();await expect(page.getByRole("button",{name:"Keep hand",exact:true})).toBeVisible();const hand=page.locator("[data-hand-instance]");await expect(hand).toHaveCount(7);
    for(let i=0;i<7;i++)await hand.nth(i).click();await page.screenshot({path:".local/v17bc/screenshots/seven-card-exchange.png",fullPage:true});
    const response=page.waitForResponse(r=>r.request().method()==="POST"&&/\/api\/matches\/[^/]+\/actions$/.test(new URL(r.url()).pathname));await page.getByRole("button",{name:"Exchange 7 selected cards",exact:true}).click();const result=await response;expect(result.status()).toBe(200);const view=await result.json();await acceptedPresentation(page,view);
    const stored=(await pool.query("SELECT record,testing_access FROM kd.match WHERE id=$1",[view.id])).rows[0];validateRecord(stored.record);expect(stored.testing_access).toBe(true);expect(stored.record.rulesetRef).toEqual(classicRef);expect(stored.record.actions.some((e:any)=>e.action.type==="mulligan"&&e.action.player===0&&e.action.cards.length===7)).toBe(true);
    expect((await playerApi(page,`/decks/${sourceId}`)).body).toEqual(source);expect((await playerApi(page,"/collection")).body.inventory).toEqual(inventory);
    await fs.writeFile(".local/v17bc/browser-opening-result.json",JSON.stringify({compiled:true,cards:25,openingHand:7,exchanged:7,actualServerRecord:true,replayVerified:true,sourcePreserved:true,inventoryPreserved:true,noLegitimateRewards:true,hostedTouched:false},null,2));
  });
});
