import {test,expect,type Page,type BrowserContext} from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {readConfig} from "../../config";
import {database,target} from "../../db";
import {releaseServices} from "./release-services";
import {register,playerApi,nav} from "./player-helpers";
import {readPackage} from "../../../scripts/asset-package.mjs";
import {importPackage} from "../../../scripts/import-content.mjs";

const enabled=process.env.KINDRED_RUNTIME_PUBLICATION_ACCEPT==="yes",config=readConfig();
if(enabled&&(config.environment!=="integration"||config.apiPort!==3140||config.origin!=="http://127.0.0.1:5311"||config.commerceMode!=="disabled"))throw Error("Registered isolated runtime publication acceptance only");
const pool=database(config),services=releaseServices(3140,5311),run=crypto.randomBytes(5).toString("hex"),password=crypto.randomBytes(26).toString("base64url");
const directory=".local/v1.6j1/browser",version="browser-runtime-"+run,artId="browser-art-"+run,number="N8"+parseInt(run,16),cardId=number.toLowerCase();
const contexts:BrowserContext[]=[],errors:string[]=[];
let developer:Page,administrator:Page,player:Page,source:string,draft:any,asset:any,packageFile:string,original:any;
const section=(page:Page,name:string)=>page.getByRole("navigation",{name:"Developer Studio sections"}).getByRole("button",{name,exact:true}).click();
async function openStudio(page:Page){
  await page.goto(config.origin+"/api/control/");
  await page.getByRole("navigation",{name:"Control navigation"}).getByRole("button",{name:"Developer Studio",exact:true}).click();
  const initialize=page.getByRole("button",{name:"Initialize private Studio from bundled content",exact:true});
  await expect(initialize.or(page.getByRole("button",{name:"Open saved private Studio",exact:true}))).toBeVisible();
  if(await initialize.count())await initialize.click();
  await page.getByRole("button",{name:"Open saved private Studio",exact:true}).click();
}
test.use({baseURL:config.origin,viewport:{width:1440,height:1000}});
test.describe.serial("compiled direct runtime content publication",()=>{
  test.beforeAll(async({browser})=>{
    if(!enabled)return;
    await target(pool,config);await fs.mkdir(directory,{recursive:true});await services.start();
    original=(await pool.query("SELECT version_id FROM kd.content_selection WHERE singleton=true")).rows[0];
    for(const role of ["developer","administrator","player"]){
      const context=await browser.newContext({baseURL:config.origin});contexts.push(context);
      const page=await context.newPage();page.on("pageerror",e=>errors.push(e.message));
      await register(page,"runtime_"+role+"_"+run,password);
      if(role!=="player"){const id=(await playerApi(page,"/profile")).body.player.id;await pool.query("UPDATE kd.player SET role=$2 WHERE id=$1",[id,role]);await page.reload();}
      if(role==="developer")developer=page;else if(role==="administrator")administrator=page;else player=page;
    }
    await openStudio(developer);
  });
  test.afterAll(async()=>{
    if(enabled){if(original)await pool.query("UPDATE kd.content_selection SET version_id=$1 WHERE singleton=true",[original.version_id]);for(const context of contexts)await context.close();await services.stop();}
    await pool.end();
  });
  test("authors and privately prepares a reviewed card and original master using existing Studio editors",async()=>{
    test.skip(!enabled);
    await section(developer,"Card Library");await developer.getByRole("button",{name:"Create card",exact:true}).click();
    await developer.getByLabel("Stable card identifier",{exact:true}).fill(cardId);
    await developer.getByLabel("Card name",{exact:true}).fill("Runtime Publication Sentinel");
    await developer.getByLabel("Permanent collectible number").fill(number);
    await developer.getByLabel("Collectible setId",{exact:true}).fill("isolated-runtime-expansion");
    await developer.getByLabel("Collectible expansionId",{exact:true}).fill("isolated-runtime-expansion");
    await developer.getByLabel("Development status",{exact:true}).selectOption("approved");
    source=path.resolve(directory,"temporary-source-"+run+".png");
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#${run.slice(0,6)}"/><circle cx="150" cy="170" r="85" fill="#8fa96b"/><path d="M40 360L150 220L260 360Z" fill="#cfb88a"/></svg>`)).png().toFile(source);
    await developer.getByLabel("Local artwork (optional, PNG/JPEG/WebP/SVG, up to 10 MB)",{exact:true}).setInputFiles(source);
    await expect(developer.getByRole("status").filter({hasText:"Source artwork preserved locally"})).toBeVisible();
    await developer.getByLabel("Stable artwork identifier",{exact:true}).fill(artId);
    await developer.getByLabel("Artwork approval",{exact:true}).selectOption("production");
    await developer.getByRole("button",{name:"Save card",exact:true}).first().click();
    await expect(developer.getByRole("status").filter({hasText:"Card saved to the working draft"})).toBeVisible();
    await section(developer,"Publication Center");
    const publishing=developer.getByRole("region",{name:"Direct runtime publication",exact:true});
    await expect(publishing).toBeVisible();
    await publishing.getByLabel("Runtime content revision",{exact:true}).fill(version);
    await publishing.getByLabel("Find cards to publish",{exact:true}).fill(number);
    await publishing.getByRole("checkbox",{name:new RegExp(number+" Runtime Publication Sentinel")}).check();
    await publishing.getByRole("button",{name:"Prepare saved workspace publication",exact:true}).click();
    await expect(publishing.getByRole("status")).toContainText("Private immutable publication draft prepared");
    draft=(await playerApi(developer,"/developer/content-publications")).body.drafts.find((d:any)=>d.version===version);
    const detail=(await playerApi(developer,"/developer/content-publications/"+draft.id)).body;asset=detail.assets[0];
    await publishing.locator("img").evaluateAll(images=>Promise.all(images.map(i=>(i as HTMLImageElement).decode())));
    expect((await playerApi(player,"/catalog")).body.content.cards.some((c:any)=>c.id===cardId)).toBe(false);
    expect((await playerApi(player,"/developer/content-publications/"+draft.id)).status).toBe(403);
    expect((await player.request.get("/"+asset.path)).status()).toBe(404);
    await developer.screenshot({path:directory+"/private-review.png",fullPage:true});
  });
  test("requires a separate administrator review and publishes without restarting or rebuilding",async()=>{
    test.skip(!enabled);await openStudio(administrator);await section(administrator,"Publication Center");await administrator.getByLabel("Show advanced content-only publication",{exact:true}).check();
    const publishing=administrator.getByRole("region",{name:"Direct runtime publication",exact:true});
    await publishing.getByRole("button",{name:"Inspect "+version,exact:true}).click();
    const publish=publishing.getByRole("button",{name:"Publish approved runtime revision",exact:true});await expect(publish).toBeDisabled();
    await publishing.getByLabel("Content approval reason",{exact:true}).fill("Explicit isolated browser acceptance review of source, card and permanent identity");
    await publishing.getByRole("checkbox",{name:"I reviewed these exact executable definitions, permanent identities, artwork and original masters for this environment.",exact:true}).check();
    await publishing.getByRole("button",{name:"Approve exact runtime revision",exact:true}).click();
    await expect(publishing.getByRole("status")).toContainText("Approval recorded");
    expect((await playerApi(player,"/catalog")).body.content.cards.some((c:any)=>c.id===cardId)).toBe(false);
    await publish.click();await expect(publishing.getByRole("status")).toContainText("Published "+version+" to integration");
    expect((await playerApi(player,"/catalog")).body.content.cards.some((c:any)=>c.id===cardId)).toBe(true);
    await administrator.screenshot({path:directory+"/published-history.png",fullPage:true});
  });
  test("shows published art to a player with empty browser storage and keeps masters private",async()=>{
    test.skip(!enabled);await nav(player,"Card Catalog");
    await player.getByLabel("Search cards",{exact:true}).fill(number);
    const card=player.locator(`.player-catalog-card[data-card-id="${cardId}"]`);await expect(card).toBeVisible();
    const image=card.locator(".collectible-art img").first();await expect(image).toBeVisible();
    await image.evaluate(i=>(i as HTMLImageElement).decode());
    expect(await image.getAttribute("src")).toContain(asset.path);
    expect((await player.request.get(`/api/developer/content-artwork/${asset.id}/${asset.revision}/source`)).status()).toBe(403);
    await player.screenshot({path:directory+"/player-catalog.png",fullPage:true});
    const response=await player.request.get("/"+asset.path);expect(response.status()).toBe(200);expect(response.headers()["cache-control"]).toContain("immutable");
  });
  test("exports originals and imports the same portable publication into a disposable repository",async()=>{
    test.skip(!enabled);
    const publishing=administrator.getByRole("region",{name:"Direct runtime publication",exact:true});
    const event=administrator.waitForEvent("download");
    await publishing.getByRole("button",{name:"Export portable revision with originals",exact:true}).click();
    packageFile=path.resolve(directory,version+".zip");await(await event).saveAs(packageFile);
    const bundle=await readPackage(packageFile),entry=bundle.manifest.assets.find((a:any)=>a.id===artId);
    expect(Buffer.from(bundle.files[entry.source.path])).toEqual(await fs.readFile(source));
    const root=path.resolve(directory,"repository-"+run);
    await fs.mkdir(path.join(root,"public/assets"),{recursive:true});
    const registered={...Object.fromEntries(Object.entries(entry).reverse()),source:Object.fromEntries(Object.entries(entry.source).reverse())};
    await fs.writeFile(path.join(root,"public/assets/manifest.json"),JSON.stringify({format:"kindred-dominion-asset-registry",schema:1,assets:[registered]}));
    await importPackage(packageFile,{root,validateOnly:true});await importPackage(packageFile,{root});
    expect(await fs.readFile(path.join(root,entry.source.path))).toEqual(await fs.readFile(source));
    expect(JSON.parse(await fs.readFile(path.join(root,"src/content/published",version+".json"),"utf8")).cards.some((c:any)=>c.id===cardId)).toBe(true);
  });
  test("retains official content after compiled service restart and supports touch review",async({browser})=>{
    test.skip(!enabled);await services.restart();await player.reload();await nav(player,"Card Catalog");
    await player.getByLabel("Search cards",{exact:true}).fill(number);await expect(player.locator(`.player-catalog-card[data-card-id="${cardId}"]`)).toBeVisible();
    expect((await player.request.get("/"+asset.path)).status()).toBe(200);
    const context=await browser.newContext({baseURL:config.origin,storageState:await administrator.context().storageState(),viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:"reduce"});
    try{const mobile=await context.newPage();await openStudio(mobile);await section(mobile,"Publication Center");await mobile.getByLabel("Show advanced content-only publication",{exact:true}).check();await mobile.getByRole("button",{name:"Inspect "+version,exact:true}).tap();await expect(mobile.getByRole("region",{name:"Runtime publication review",exact:true})).toBeVisible();expect(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await mobile.screenshot({path:directory+"/touch-history.png",fullPage:true});}finally{await context.close();}
    expect(errors).toEqual([]);
  });
  test("renders published references inside the protected Studio subpath",async()=>{
    test.skip(!enabled);
    // An isolated fixture replaces only this developer's private working copy
    // with the published catalog, so its images are references rather than local
    // data URLs. It does not alter the authoritative catalog or player data.
    const saved=(await playerApi(developer,"/developer/workspace")).body.workspace;
    saved.working=structuredClone((await playerApi(developer,"/catalog")).body.content);
    saved.working.id="working";saved.working.kind="draft";
    expect((await playerApi(developer,"/developer/workspace","PUT",{revision:saved.revision,workspace:saved})).status).toBe(200);
    await openStudio(developer);await section(developer,"Card Library");
    await developer.getByLabel("Search name or identifier",{exact:true}).fill(number);
    await developer.getByRole("button",{name:"Edit Runtime Publication Sentinel",exact:true}).click();
    const image=developer.locator(".collectible-art img:visible").first();
    await expect(image).toBeVisible();await image.evaluate(i=>(i as HTMLImageElement).decode());
    expect(await image.getAttribute("src")).toBe("/"+asset.path);
    expect(errors).toEqual([]);
    await developer.screenshot({path:directory+"/protected-runtime-card.png",fullPage:true});
  });
});
