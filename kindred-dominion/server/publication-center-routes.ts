import {z} from "zod";
import type {FastifyInstance} from "fastify";
import type {DB} from "./db";
import {transaction} from "./db";
import type {Authentication} from "./auth";
import type {BackendConfig} from "./config";
import {approvedAssetRegistry} from "./content-assets";
import {publicationDraft} from "./runtime-publication";
import {selectedConfiguration,configurationValidator,createConfigurationDraft} from "./configuration";
import {releaseDomains,releaseConsequences} from "./release-plan";
import {createRelease,getRelease,previewRelease,approveRelease,activateRelease,cancelRelease,retirementOptions,prepareRetirement} from "./publication-center";
import {runPublicationLaboratory} from "./release-laboratory";
import {activeContent} from "./catalog";
import {rateLimit} from "./security";
import {reject,ApiError} from "./errors";

const uuid=z.string().uuid(),hash=z.string().regex(/^[a-f0-9]{64}$/),reason=z.string().trim().min(10).max(160);
const reference=z.object({domain:z.enum(releaseDomains),id:uuid,revision:z.number().int().positive()}).strict();
const input=z.object({title:z.string().trim().min(1).max(120),mode:z.enum(["official","private-testing"]),contentId:uuid.nullable(),configurations:z.array(reference).max(4),prerequisiteEconomy:z.object({id:uuid,revision:z.number().int().positive()}).strict().nullable(),includeShopPrerequisite:z.boolean(),laboratory:z.array(uuid).max(100),availableAt:z.iso.datetime({offset:true}).nullable()}).strict();
export function publicationCenterRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  const actor=async(req:any)=>{const a=await auth.actor(req,["developer","administrator"]);if(req.method!=="GET")await rateLimit(pool,"release-work:"+a.id,30,60);return a;};
  const administrator=async(req:any)=>{const a=await auth.actor(req,["administrator"]);if(req.method!=="GET")await rateLimit(pool,"release-admin:"+a.id,30,60);return a;};
  app.get("/api/developer/publication-center",async req=>{
    const a=await actor(req),current=await activeContent(pool),workspace=(await pool.query("SELECT workspace FROM kd.studio_workspace WHERE player_id=$1",[a.id])).rows[0]?.workspace;
    const configurations=[];
    for(const domain of releaseDomains){const active=await selectedConfiguration(pool,domain);configurations.push({domain,activeId:active?.id??null,drafts:(await pool.query("SELECT id,revision,document->>'label' AS label,created_by,updated_at FROM kd.configuration_draft WHERE domain=$1 AND published_version IS NULL AND ($2 OR created_by=$3) ORDER BY updated_at DESC LIMIT 50",[domain,a.role==="administrator",a.id])).rows});}
    return {environment:config.environment,role:a.role,serverNow:(await pool.query("SELECT now() AS value")).rows[0].value,activeContent:current.id,
      configurations,contentDrafts:(await pool.query("SELECT d.id,d.payload->'pack'->>'id' AS version,d.payload->'pack'->>'name' AS name,d.payload_digest,d.created_at FROM kd.content_publication_draft d WHERE ($1 OR d.owner_id=$2) AND NOT EXISTS(SELECT 1 FROM kd.content_publication p WHERE p.draft_id=d.id) ORDER BY d.created_at DESC LIMIT 50",[a.role==="administrator",a.id])).rows,
      scenarios:[...(workspace?.scenarios??[]).map((s:any)=>({id:s.id,name:s.name,hasAction:!!s.laboratory?.intendedAction})),...(workspace?.multiplayerScenarios??[]).map((s:any)=>({id:s.id,name:s.name,hasAction:!!s.intended,family:s.format}))],
      releases:(await pool.query("SELECT r.id,r.title,r.digest,r.environment,r.created_at,s.status,s.run_at,s.failure_message,EXISTS(SELECT 1 FROM kd.content_release_event e WHERE e.release_id=r.id AND e.operation='acquisition-retired') AS retired FROM kd.content_release r JOIN kd.content_release_state s ON s.release_id=r.id WHERE ($1 OR r.owner_id=$2) ORDER BY r.created_at DESC LIMIT 100",[a.role==="administrator",a.id])).rows,
      artwork:(await approvedAssetRegistry(config,pool)).assets.map(asset=>({...asset,previewUrl:`/api/developer/content-artwork/${asset.id}/${asset.revision}/runtime`})),
      productionEnabled:false,futureDestinations:["Tournament rewards","Physical redemption"]};
  });
  app.get<{Params:{id:string}}>("/api/developer/publication-center/content/:id",async req=>{
    const a=await actor(req),d=await publicationDraft(pool,uuid.parse(req.params.id),a),known=(await approvedAssetRegistry(config,pool)).assets;
    return {id:d.id,digest:d.payload_digest,cardIds:d.payload.cardIds,rulesets:d.payload.pack.rulesets.filter((r:any)=>(d.payload.ruleIds??[]).includes(r.id)),metadata:Object.fromEntries(d.payload.cardIds.map((id:string)=>[id,d.payload.pack.metadata[id]])),collections:d.payload.pack.collections,cards:d.payload.pack.cards.filter((c:any)=>d.payload.cardIds.includes(c.id)),assets:d.payload.pack.assets.map((asset:any)=>({...asset,previewUrl:d.payload.assets.some((n:any)=>n.id===asset.id&&n.revision===asset.revision)?`/api/developer/content-publications/${d.id}/artwork/${asset.id}/${asset.revision}/runtime`:known.some(k=>k.id===asset.id&&k.revision===asset.revision)?`/api/developer/content-artwork/${asset.id}/${asset.revision}/runtime`:null})),laboratory:(await pool.query("SELECT id,scenario_id,report,created_at FROM kd.content_release_lab WHERE draft_id=$1 ORDER BY created_at DESC LIMIT 100",[d.id])).rows.map((r:any)=>{const {scenarioJSON:_,...report}=r.report;return {...r,report};})};
  });
  app.post("/api/developer/publication-center/laboratory",async req=>{
    const a=await actor(req),b=z.object({draftId:uuid,scenarioId:z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/),shopDraft:z.object({id:uuid,revision:z.number().int().positive()}).strict().optional()}).strict().parse(req.body);
    try{return await transaction(pool,c=>runPublicationLaboratory(c,b.draftId,b.scenarioId,a,b.shopDraft));}catch(e){if(e instanceof ApiError)throw e;reject(400,"laboratory_invalid","The saved scenario or intended regression action is invalid for this exact candidate.");}
  });
  app.post("/api/developer/publication-center/releases",async req=>{const a=await actor(req);return createRelease(pool,config,a,input.parse(req.body));});
  app.post("/api/developer/publication-center/import-plan",{bodyLimit:2*1024*1024},async req=>{
    const a=await actor(req),b=z.object({format:z.literal("kindred-release-configuration-plan"),schema:z.literal(1),sourceEnvironment:z.enum(["dev","integration","test","prod"]),contentDraft:z.object({id:uuid,digest:hash,baseVersion:z.string().max(100)}).strict().nullable(),configurations:z.array(z.object({domain:z.enum(releaseDomains),document:z.unknown()}).strict()).max(4),prerequisiteEconomy:z.unknown().nullable(),prerequisiteShop:z.unknown().nullable(),notice:z.string().max(2000)}).strict().parse(req.body);
    if(config.environment==="prod")reject(403,"production_publication_disabled","Production promotion requires separate authorization.");
    if(new Set(b.configurations.map(c=>c.domain)).size!==b.configurations.length)reject(400,"release_domain","A configuration plan may contain one final draft per domain.");
    if(a.role!=="administrator"&&(b.prerequisiteEconomy||b.configurations.some(c=>c.domain==="economy")))reject(403,"administrator_required","An administrator must import economy and reward policy drafts.");
    if(b.prerequisiteShop)configurationValidator("shop").parse(b.prerequisiteShop);
    return transaction(pool,async c=>{
      const configurations=[];for(const item of b.configurations){
        if(item.domain==="limited"){
          const document=configurationValidator("limited").parse(item.document),ids=document.editions.filter((e:any)=>e.status!=="draft").map((e:any)=>e.id);
          const existing=new Set((await c.query("SELECT id FROM kd.limited_edition WHERE id=ANY($1::text[])",[ids])).rows.map(r=>r.id));
          if(ids.some((id:string)=>!existing.has(id)))reject(409,"edition_history_required","This plan contains published edition identities whose lifetime supply and serial history are absent here. Restore their verified database history first. Promote artwork/content independently; commission a genuinely new local edition under a new reviewed identity. Content promotion cannot recreate issued supply.");
        }
        const d=await createConfigurationDraft(c,item.domain,item.document,a.id,config);configurations.push({domain:item.domain,id:d.id,revision:d.revision});
      }
      const prerequisiteEconomy=b.prerequisiteEconomy?await createConfigurationDraft(c,"economy",b.prerequisiteEconomy,a.id,config):null;
      return {configurations,prerequisiteEconomy:prerequisiteEconomy?{id:prerequisiteEconomy.id,revision:prerequisiteEconomy.revision}:null,includeShopPrerequisite:!!b.prerequisiteShop,sourceEnvironment:b.sourceEnvironment,published:false,approvalsImported:false,assetsGranted:false,notice:"Only fresh private drafts were created. Import the associated portable content package separately, choose the local content draft, review target dependencies and record a new administrator approval. No schedules or issuance histories were imported."};
    });
  });
  app.get<{Params:{id:string}}>("/api/developer/publication-center/releases/:id",async req=>{
    const a=await actor(req),r=await getRelease(pool,uuid.parse(req.params.id),a),shop=r.payload.configurations.find((s:any)=>s.domain==="shop"),before=shop?.expectedActiveId?(await pool.query("SELECT document FROM kd.configuration_version WHERE id=$1",[shop.expectedActiveId])).rows[0]?.document:null;
    let contentReview:any=null;
    if(r.payload.content){const d=await publicationDraft(pool,r.payload.content.id,a),base=(await pool.query("SELECT pack FROM kd.content_version WHERE id=$1",[r.base_content])).rows[0].pack,keys=new Set(d.payload.assetKeys);contentReview={pack:d.payload.pack,rulesets:d.payload.pack.rulesets.filter((rule:any)=>(d.payload.ruleIds??[]).includes(rule.id)),cards:d.payload.cardIds.map((id:string)=>({before:base.cards.find((c:any)=>c.id===id)??null,after:d.payload.pack.cards.find((c:any)=>c.id===id),metadata:d.payload.pack.metadata[id]})),assets:d.payload.pack.assets.filter((asset:any)=>keys.has(asset.id+"@"+asset.revision)).map((asset:any)=>({...asset,previewUrl:d.payload.assets.some((n:any)=>n.id===asset.id&&n.revision===asset.revision)?`/api/developer/content-publications/${d.id}/artwork/${asset.id}/${asset.revision}/runtime`:`/api/developer/content-artwork/${asset.id}/${asset.revision}/runtime`}))};}
    return {...r,contentReview,blockedEnvironment:r.environment!==config.environment||r.target_database!==config.database,consequences:releaseConsequences(r.payload,before),approvals:(await pool.query("SELECT id,actor_id,digest,reason,created_at FROM kd.content_release_approval WHERE release_id=$1 ORDER BY created_at DESC",[r.id])).rows,events:(await pool.query("SELECT actor_id,operation,details,created_at FROM kd.content_release_event WHERE release_id=$1 ORDER BY id DESC LIMIT 100",[r.id])).rows};
  });
  app.post<{Params:{id:string}}>("/api/developer/publication-center/releases/:id/preview",async req=>{const a=await actor(req);z.object({}).strict().parse(req.body??{});return previewRelease(pool,config,uuid.parse(req.params.id),a);});
  app.post<{Params:{id:string}}>("/api/admin/publication-center/releases/:id/approve",async req=>{
    const a=await administrator(req),b=z.object({digest:hash,reason,requestId:uuid,environment:z.enum(["dev","integration","test"]),definitionsApproved:z.literal(true),artworkApproved:z.literal(true),commercialPoliciesApproved:z.literal(true),prerequisitesApproved:z.literal(true)}).strict().parse(req.body);
    if(b.environment!==config.environment)reject(403,"release_environment","Review this release for the current environment.");return approveRelease(pool,config,uuid.parse(req.params.id),a,b);
  });
  app.post<{Params:{id:string}}>("/api/admin/publication-center/releases/:id/activate",async req=>{const a=await administrator(req),b=z.object({approvalId:uuid,digest:hash}).strict().parse(req.body);return activateRelease(pool,config,uuid.parse(req.params.id),a,b.approvalId,false,b.digest);});
  app.post<{Params:{id:string}}>("/api/developer/publication-center/releases/:id/cancel",async req=>{const a=await actor(req),b=z.object({reason}).strict().parse(req.body);return cancelRelease(pool,config,uuid.parse(req.params.id),a,b.reason);});
  app.get<{Params:{id:string}}>("/api/admin/publication-center/releases/:id/retirement",async req=>{const a=await administrator(req),value=await retirementOptions(pool,uuid.parse(req.params.id),a);return {products:value.products,notice:value.notice};});
  app.post<{Params:{id:string}}>("/api/admin/publication-center/releases/:id/retirement",async req=>{const a=await administrator(req),b=z.object({productIds:z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,79}$/)).min(1).max(500),availableAt:z.iso.datetime({offset:true}).nullable()}).strict().parse(req.body);return prepareRetirement(pool,config,uuid.parse(req.params.id),a,b.productIds,b.availableAt);});
}
