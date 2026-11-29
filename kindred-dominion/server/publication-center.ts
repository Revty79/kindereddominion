import crypto from "node:crypto";
import type {PoolClient} from "pg";
import type {BackendConfig} from "./config";
import {transaction,type DB} from "./db";
import {activeContent} from "./catalog";
import {publicationDraft,publishDraftContent,approvePublicationTransaction,publishApprovedTransaction} from "./runtime-publication";
import {configurationValidator,selectedConfiguration,publishConfigurationDraft,publishConfigurationDocument,createConfigurationDraft,type Domain} from "./configuration";
import {economyDigest} from "./economy-hash";
import {digest} from "./security";
import {ApiError,reject} from "./errors";
import {requireLaboratory} from "./release-laboratory";
import {requirePublicationRulesetDependencies} from "./publication-rulesets";
import {releaseSteps,releaseConsequences,type ConfigurationSnapshot,type ReleaseDomain,type ReleasePayload} from "./release-plan";

type Actor={id:string;role:string};
type Reference={domain:ReleaseDomain;id:string;revision:number};
export type ReleaseInput={title:string;mode:"official"|"private-testing";contentId:string|null;configurations:Reference[];prerequisiteEconomy:{id:string;revision:number}|null;includeShopPrerequisite:boolean;laboratory:string[];availableAt:string|null;retirementOf?:string|null};
const lock=(c:PoolClient)=>c.query("SELECT pg_advisory_xact_lock(134529431)");
function enabled(config:BackendConfig){if(config.environment==="prod")reject(403,"production_publication_disabled","Production release publication requires separate authorization.");}
async function event(c:PoolClient,id:string,actorId:string|null,operation:string,details:unknown){await c.query("INSERT INTO kd.content_release_event(release_id,actor_id,operation,details) VALUES($1,$2,$3,$4)",[id,actorId,operation,details]);}
export async function getRelease(c:any,id:string,actor:Actor,forUpdate=false){
  const row=(await c.query("SELECT r.*,s.status,s.approval_id,s.run_at,s.result,s.failure_code,s.failure_message,s.updated_at FROM kd.content_release r JOIN kd.content_release_state s ON s.release_id=r.id WHERE r.id=$1"+(forUpdate?" FOR UPDATE OF s":""),[id])).rows[0];
  if(!row||actor.role!=="administrator"&&row.owner_id!==actor.id)reject(404,"release_missing","This private release was not found.");return row;
}
async function configurationSnapshot(c:PoolClient,ref:Reference,actor:Actor):Promise<ConfigurationSnapshot>{
  const row=(await c.query("SELECT * FROM kd.configuration_draft WHERE id=$1 AND domain=$2 FOR SHARE",[ref.id,ref.domain])).rows[0];
  if(!row||actor.role!=="administrator"&&row.created_by!==actor.id)reject(404,"configuration_missing","Select your own saved configuration draft.");
  if(row.revision!==ref.revision||row.published_version)reject(409,"stale_configuration","Select a current unpublished draft; previously published versions remain in history.");
  const document=configurationValidator(ref.domain).parse(row.document),active=await selectedConfiguration(c,ref.domain);
  return {...ref,document,digest:economyDigest(document),expectedActiveId:active?.id??null};
}
export async function createRelease(pool:DB,config:BackendConfig,actor:Actor,input:ReleaseInput){return transaction(pool,c=>createReleaseTransaction(c,config,actor,input));}
export async function createReleaseTransaction(c:PoolClient,config:BackendConfig,actor:Actor,input:ReleaseInput){
 enabled(config);
    await lock(c);const base=await activeContent(c);
    if(new Set(input.configurations.map(r=>r.domain)).size!==input.configurations.length)reject(400,"release_domain","Select one final draft for each configuration domain.");
    if(!input.contentId&&!input.configurations.length)reject(400,"release_empty","Select content or a saved configuration to release.");
    let content:ReleasePayload["content"]=null;
    if(input.contentId){const d=await publicationDraft(c,input.contentId,actor);if(d.base_version!==base.id)reject(409,"stale_publication","Prepare the content draft against the current catalog first.");content={id:d.id,digest:d.payload_digest,baseVersion:d.base_version};}
    const configurations:ConfigurationSnapshot[]=[];
    for(const ref of input.configurations)configurations.push(await configurationSnapshot(c,ref,actor));
    const prerequisiteEconomy=input.prerequisiteEconomy?await configurationSnapshot(c,{...input.prerequisiteEconomy,domain:"economy"},actor):null;
    if(prerequisiteEconomy&&configurations.some(s=>s.id===prerequisiteEconomy.id))reject(400,"prerequisite_duplicate","Choose a separate reviewed currency-only prerequisite draft.");
    let prerequisiteShop:any=null;
    if(input.includeShopPrerequisite){
      const final=configurations.find(r=>r.domain==="shop"),limited=configurations.find(r=>r.domain==="limited");
      if(!final||!limited)reject(400,"shop_prerequisite","A Shop prerequisite requires both final Shop and Limited drafts.");
      const existing=new Set((await c.query("SELECT id FROM kd.limited_edition")).rows.map(r=>r.id));
      prerequisiteShop=structuredClone(final.document);
      for(const product of prerequisiteShop.products)if(product.limitedEdition&&!existing.has(product.limitedEdition)){product.enabled=false;product.status="draft";}
    }
    if(input.availableAt&&(await c.query("SELECT $1::timestamptz<=now() AS passed",[input.availableAt])).rows[0].passed)reject(400,"schedule_past","Choose a future availability time or immediate publication.");
    if(input.retirementOf){if(actor.role!=="administrator")reject(403,"administrator_required","An administrator must review acquisition retirement.");await getRelease(c,input.retirementOf,actor);}
    const payload:ReleasePayload={mode:input.mode,content,configurations,prerequisiteEconomy,prerequisiteShop,laboratory:input.laboratory,availableAt:input.availableAt,retirementOf:input.retirementOf??null};
    const id=crypto.randomUUID(),checksum=digest(payload);
    await c.query("INSERT INTO kd.content_release(id,owner_id,title,payload,digest,environment,target_database,base_content) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id,actor.id,input.title,payload,checksum,config.environment,config.database,base.id]);
    await c.query("INSERT INTO kd.content_release_state(release_id) VALUES($1)",[id]);
    await event(c,id,actor.id,"prepared",{digest:checksum,base:base.id,configurations:configurations.map(s=>({domain:s.domain,id:s.id,revision:s.revision})),availableAt:input.availableAt});
    return {id,digest:checksum,status:"draft"};
}

async function assertCurrent(c:PoolClient,release:any,config:BackendConfig){
  enabled(config);
  if(release.environment!==config.environment||release.target_database!==config.database)reject(403,"release_environment","Copied release schedules cannot activate in another environment or database. Prepare a locally reviewed promotion instead.");
  if(digest(release.payload)!==release.digest)reject(409,"release_integrity","The immutable release failed checksum verification.");
  if((await activeContent(c)).id!==release.base_content)reject(409,"stale_publication","The active catalog changed. Prepare and review a fresh release.");
  const payload=release.payload as ReleasePayload,all=[...payload.configurations,...(payload.prerequisiteEconomy?[payload.prerequisiteEconomy]:[])];
  for(const selected of all){
    const active=await selectedConfiguration(c,selected.domain);
    if((active?.id??null)!==selected.expectedActiveId)reject(409,"stale_configuration","A release dependency changed. Prepare and review a fresh release.");
    const row=(await c.query("SELECT revision,document,published_version FROM kd.configuration_draft WHERE id=$1 AND domain=$2 FOR SHARE",[selected.id,selected.domain])).rows[0];
    if(!row||row.revision!==selected.revision||row.published_version||economyDigest(row.document)!==selected.digest)reject(409,"stale_configuration","A selected draft changed or was published independently. Review a fresh release.");
  }
  if(payload.content){const d=await publicationDraft(c,payload.content.id,{id:"",role:"administrator"});if(d.payload_digest!==payload.content.digest||d.base_version!==release.base_content)reject(409,"stale_publication","The selected content revision no longer matches this release.");}
}
async function runPlan(c:PoolClient,release:any,config:BackendConfig,actorId:string,contentApproval:string|null,preview:boolean){
  await assertCurrent(c,release,config);
  const payload=release.payload as ReleasePayload;
  const laboratory=await requireLaboratory(c,payload.content,payload.laboratory,payload.configurations.find(r=>r.domain==="shop")?.document);
  let content:any=null;
  if(payload.content){
    if(preview){const d=await publicationDraft(c,payload.content.id,{id:actorId,role:"administrator"},true);content=await publishDraftContent(c,d,config);}
    else{if(!contentApproval)reject(409,"approval_required","The exact content revision needs its recorded administrator approval.");content=await publishApprovedTransaction(c,config,payload.content.id,actorId,{approvalId:contentApproval,digest:payload.content.digest,baseVersion:release.base_content,environment:config.environment,coordinated:true});}
  }
  const configurations=[];
  for(const step of releaseSteps(payload)){
    const expected=(await selectedConfiguration(c,step.domain))?.id??null,reason=("Reviewed release "+release.title+(step.prerequisite?" / prerequisite":"")).slice(0,160);
    const result=step.source?await publishConfigurationDraft(c,step.domain,step.source.id,{revision:step.source.revision,expectedActiveId:expected,reason},actorId,config):await publishConfigurationDocument(c,step.domain,step.document,expected,actorId,reason,config);
    configurations.push({domain:step.domain,version:result.id,prerequisite:step.prerequisite});
  }
  if(payload.content){const draft=await publicationDraft(c,payload.content.id,{id:actorId,role:"administrator"});await requirePublicationRulesetDependencies(c,draft.payload.pack,draft.payload.ruleIds??[]);}
  return {content,configurations,laboratory:laboratory.map(r=>r.id)};
}
async function previewTransaction(c:PoolClient,release:any,config:BackendConfig,actorId:string){
  await c.query("SAVEPOINT release_preview");
  try{return await runPlan(c,release,config,actorId,null,true);}
  finally{await c.query("ROLLBACK TO SAVEPOINT release_preview");await c.query("RELEASE SAVEPOINT release_preview");}
}
export async function previewRelease(pool:DB,config:BackendConfig,id:string,actor:Actor){
  return transaction(pool,async c=>{await lock(c);const release=await getRelease(c,id,actor),shop=await selectedConfiguration(c,"shop");
    try{const result=await previewTransaction(c,release,config,actor.id);return {valid:true,issues:[],result,consequences:releaseConsequences(release.payload,shop?.document),digest:release.digest};}
    catch(e){if(e instanceof ApiError)return {valid:false,issues:[{code:e.code,message:e.message}],consequences:releaseConsequences(release.payload,shop?.document),digest:release.digest};throw e;}
  });
}
export async function approveRelease(pool:DB,config:BackendConfig,id:string,actor:Actor,body:{digest:string;reason:string;requestId:string}){
  enabled(config);return transaction(pool,async c=>{
    await lock(c);const release=await getRelease(c,id,actor,true);
    if(actor.role!=="administrator")reject(403,"administrator_required","Only an administrator can approve an official release.");
    const prior=(await c.query("SELECT id,digest,reason FROM kd.content_release_approval WHERE release_id=$1 AND request_id=$2",[id,body.requestId])).rows[0];
    if(prior){if(prior.digest!==body.digest||prior.reason!==body.reason)reject(409,"release_replay_terms","This approval operation was already used for different terms.");return {approvalId:prior.id,replayed:true};}
    if(!["draft","approved"].includes(release.status)||release.payload.mode!=="official")reject(409,"release_status","Only an official draft can receive release approval.");
    if(release.digest!==body.digest)reject(409,"release_integrity","Review the exact immutable release checksum.");
    await previewTransaction(c,release,config,actor.id);
    let contentApproval:string|null=null;
    if(release.payload.content){const selected=release.payload.content;contentApproval=(await approvePublicationTransaction(c,config,selected.id,actor.id,{digest:selected.digest,baseVersion:selected.baseVersion,environment:config.environment,reason:body.reason,coordinated:true})).approvalId;}
    const approvalId=crypto.randomUUID();await c.query("INSERT INTO kd.content_release_approval(id,release_id,actor_id,request_id,digest,reason,content_approval) VALUES($1,$2,$3,$4,$5,$6,$7)",[approvalId,id,actor.id,body.requestId,body.digest,body.reason,contentApproval]);
    await c.query("UPDATE kd.content_release_state SET status='approved',approval_id=$2,updated_at=now() WHERE release_id=$1",[id,approvalId]);
    await event(c,id,actor.id,"approved",{approvalId,digest:body.digest,reason:body.reason});return {approvalId,replayed:false};
  });
}
export async function activateRelease(pool:DB,config:BackendConfig,id:string,actor:Actor|null,approvalId?:string,scheduled=false,expectedDigest?:string){
  enabled(config);return transaction(pool,async c=>{
    await lock(c);const release=await getRelease(c,id,actor??{id:"",role:"administrator"},true);
    if(actor&&actor.role!=="administrator")reject(403,"administrator_required","Only an administrator can activate an approved release.");
    if(expectedDigest&&expectedDigest!==release.digest||approvalId&&approvalId!==release.approval_id)reject(409,"release_replay_terms","Activate the exact immutable release and current approval.");
    if(release.status==="published")return {...release.result,replayed:true};
    if(!["approved","scheduled"].includes(release.status)||approvalId&&approvalId!==release.approval_id)reject(409,"release_approval_required","Activate the exact approved release.");
    const approval=(await c.query("SELECT a.*,p.role,p.status AS account_status FROM kd.content_release_approval a JOIN kd.player p ON p.id=a.actor_id WHERE a.id=$1 AND a.release_id=$2 FOR SHARE OF p",[release.approval_id,id])).rows[0];
    if(!approval||approval.digest!==release.digest||approval.role!=="administrator"||approval.account_status!=="active")reject(403,"release_approver_restricted","The approving administrator is no longer eligible. Prepare a fresh reviewed release.");
    await assertCurrent(c,release,config);
    const at=release.payload.availableAt;
    if(at&&(await c.query("SELECT $1::timestamptz>now() AS future",[at])).rows[0].future){
      if(scheduled)reject(409,"release_not_due","This approved release is not due yet.");
      await c.query("UPDATE kd.content_release_state SET status='scheduled',run_at=$2,updated_at=now() WHERE release_id=$1",[id,at]);
      if(release.status!=="scheduled")await event(c,id,actor?.id??approval.actor_id,"scheduled",{approvalId:approval.id,availableAt:at});
      return {id,status:"scheduled",availableAt:at,replayed:release.status==="scheduled"};
    }
    const result={id,status:"published",...await runPlan(c,release,config,approval.actor_id,approval.content_approval,false)};
    await c.query("UPDATE kd.content_release_state SET status='published',result=$2,failure_code=NULL,failure_message=NULL,updated_at=now() WHERE release_id=$1",[id,result]);
    await event(c,id,actor?.id??approval.actor_id,"published",{approvalId:approval.id,result});
    if(release.payload.retirementOf)await event(c,release.payload.retirementOf,actor?.id??approval.actor_id,"acquisition-retired",{retirementRelease:id});
    return {...result,replayed:false};
  });
}
export async function cancelRelease(pool:DB,config:BackendConfig,id:string,actor:Actor,reason:string){
  enabled(config);return transaction(pool,async c=>{await lock(c);const release=await getRelease(c,id,actor,true);if(actor.role!=="administrator"&&release.status!=="draft")reject(403,"administrator_required","An administrator must cancel approved availability.");if(release.status==="cancelled")return {id,status:"cancelled",replayed:true};if(!["draft","approved","scheduled"].includes(release.status))reject(409,"release_committed","Committed releases cannot be undone. Review a separate acquisition retirement or correction.");await c.query("UPDATE kd.content_release_state SET status='cancelled',updated_at=now() WHERE release_id=$1",[id]);await event(c,id,actor.id,"cancelled",{reason});return {id,status:"cancelled",replayed:false};});
}
export async function retirementOptions(c:any,id:string,actor:Actor){
  if(actor.role!=="administrator")reject(403,"administrator_required","An administrator must review future acquisition retirement.");
  const source=await getRelease(c,id,actor);
  if(source.status!=="published")reject(409,"release_not_published","Retirement is a separate correction to a previously published release.");
  const current=await selectedConfiguration(c,"shop");if(!current)reject(400,"shop_required","Publish the Shop before reviewing acquisition availability.");
  const selected=source.payload.configurations.find((s:any)=>s.domain==="shop"),before=selected?.expectedActiveId?(await c.query("SELECT document FROM kd.configuration_version WHERE id=$1",[selected.expectedActiveId])).rows[0]?.document:null;
  const changed=new Set(releaseConsequences(source.payload,before).products.map((p:any)=>p.id)),assetKeys=new Set<string>();
  if(source.payload.content){const d=await publicationDraft(c,source.payload.content.id,actor);for(const key of d.payload.assetKeys)assetKeys.add(key);}
  const uses=(ref:any)=>ref&&assetKeys.has(ref.id+"@"+ref.revision);
  const cosmetics=new Set(current.document.cosmetics.filter((c:any)=>uses(c.asset)).map((c:any)=>c.id));
  const products=current.document.products.filter((p:any)=>changed.has(p.id)||uses(p.artwork)||p.cosmetics.some((id:string)=>cosmetics.has(id))).map((p:any)=>({id:p.id,name:p.name,enabled:p.enabled,status:p.status,type:p.type,artwork:p.artwork??null,cosmetics:p.cosmetics}));
  return {source,current,products,notice:"Disabling these offers stops their future Shop acquisition. Existing ownership, equipped artwork, edition stock and promised reward channels remain intact. Review other grants separately; immutable artwork and history are retained."};
}
export async function prepareRetirement(pool:DB,config:BackendConfig,id:string,actor:Actor,productIds:string[],availableAt:string|null){
  enabled(config);return transaction(pool,async c=>{
    await lock(c);const options=await retirementOptions(c,id,actor),allowed=new Set(options.products.map((p:any)=>p.id));
    if(!productIds.length||productIds.some(p=>!allowed.has(p)))reject(400,"retirement_selection","Choose the displayed offers associated with this release or its artwork.");
    const document=structuredClone(options.current.document);
    for(const p of document.products)if(productIds.includes(p.id)){p.enabled=false;p.status="archived";}
    const draft=await createConfigurationDraft(c,"shop",document,actor.id,config);
    return createReleaseTransaction(c,config,actor,{title:("Retire offers: "+options.source.title).slice(0,120),mode:"official",contentId:null,configurations:[{domain:"shop",id:draft.id,revision:draft.revision}],prerequisiteEconomy:null,includeShopPrerequisite:false,laboratory:[],availableAt,retirementOf:id});
  });
}
export async function sweepReleases(pool:DB,config:BackendConfig,limit=10){
  if(config.environment==="prod")return {published:0,failed:0};
  const due=(await pool.query("SELECT r.id FROM kd.content_release r JOIN kd.content_release_state s ON s.release_id=r.id WHERE s.status='scheduled' AND s.run_at<=now() AND r.environment=$1 AND r.target_database=current_database() ORDER BY s.run_at,r.id LIMIT $2",[config.environment,Math.min(limit,10)])).rows;
  let published=0,failed=0;
  for(const {id} of due)try{const result=await activateRelease(pool,config,id,null,undefined,true);if(!result.replayed)published++;}
  catch(e){
    const code=e instanceof ApiError?e.code:"release_activation_failed",message=e instanceof ApiError?e.message:"The release could not activate. Review its dependencies before preparing a new approved release.";
    await transaction(pool,async c=>{await lock(c);const changed=await c.query("UPDATE kd.content_release_state SET status='failed',failure_code=$2,failure_message=$3,updated_at=now() WHERE release_id=$1 AND status='scheduled' RETURNING release_id",[id,code,message]);if(changed.rowCount){await event(c,id,null,"activation-failed",{code,message});failed++;}});
  }
  return {published,failed};
}
export function startReleaseMaintenance(pool:DB,config:BackendConfig,intervalMs=5000){
  let stopped=false,running:Promise<unknown>|null=null;
  const tick=()=>{if(stopped||running||config.environment==="prod")return;running=sweepReleases(pool,config).catch(()=>console.error(JSON.stringify({event:"release-maintenance-deferred"}))).finally(()=>{running=null;});};
  tick();const timer=setInterval(tick,intervalMs);timer.unref();return async()=>{stopped=true;clearInterval(timer);await running;};
}
