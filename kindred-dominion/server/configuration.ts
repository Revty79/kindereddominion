import crypto from "node:crypto";
import {z} from "zod";
import type {FastifyInstance} from "fastify";
import type {Authentication} from "./auth";
import type {BackendConfig} from "./config";
import {transaction,type DB} from "./db";
import type {Client} from "./economy-assets";
import {DEFAULT_ECONOMY,economySchema} from "./economy-rules";
import {economyDigest} from "./economy-hash";
import {reject} from "./errors";
import {rateLimit} from "./security";

export const domains=["economy","shop","trading","commerce","starters","limited"] as const;
export type Domain=typeof domains[number];
export type PublicationHooks={activated?:(c:Client,document:any,id:string,config:BackendConfig,context:unknown)=>Promise<void>;rewardEntitlements?:boolean;validate?:(c:Client,document:any,config:BackendConfig)=>Promise<unknown>;published?:(c:Client,document:any,id:string,config:BackendConfig,context:unknown)=>Promise<void>};
const validators=new Map<Domain,{parse:(v:unknown)=>any;defaults:unknown;hooks?:PublicationHooks}>([["economy",{parse:v=>economySchema.parse(v),defaults:DEFAULT_ECONOMY}]]);
export function registerConfiguration(domain:Domain,parse:(v:unknown)=>any,defaults:unknown,hooks?:PublicationHooks){validators.set(domain,{parse,defaults,hooks});}
export const economyPermitted=(config:BackendConfig)=>config.environment!=="prod"&&config.economyEnabled;
export function requireEconomy(config:BackendConfig){if(!economyPermitted(config))reject(403,"economy_disabled","Economy operations are disabled by this server's environment configuration.");}
export async function selectedConfiguration(db:DB|Client,domain:Domain){const row=(await db.query("SELECT v.*,s.activated_at FROM kd.configuration_selection s JOIN kd.configuration_version v ON v.id=s.version_id AND v.domain=s.domain WHERE s.domain=$1",[domain])).rows[0]??null;if(row&&economyDigest(row.document)!==row.digest)reject(503,"configuration_integrity","Published configuration integrity verification failed.");return row;}
export function configurationValidator(domain:Domain){const value=validators.get(domain);if(!value)reject(404,"configuration_unavailable","This configuration service is not implemented yet.");return value;}
// Shared by real publication and rollback-only administrative previews.
export async function validateConfiguration(c:Client,domain:Domain,document:any,config:BackendConfig){
    if(domain==="economy"){
      const bundles=[...[...document.accountLevels,...document.masteryLevels,...document.objectives.filter((o:any)=>o.enabled)].map((x:any)=>x.reward),...Object.values(document.bundles)] as any[];
      if(bundles.some((b:any)=>b.entitlements.length)&&!configurationValidator(domain).hooks?.rewardEntitlements)reject(400,"reward_type_inactive","Booster/cosmetic/title reward activation requires its verified ownership service.");
      const published=(await c.query("SELECT c.id,c.kindred FROM kd.card_identity c JOIN kd.card_revision r ON r.card_id=c.id JOIN kd.content_selection s ON s.version_id=r.version_id WHERE NOT c.retired")).rows;
      const masteryTargets=[...document.objectives.filter((o:any)=>o.enabled&&o.reward.mastery).map((o:any)=>o.kindred),...document.promotions.filter((p:any)=>p.enabled&&document.bundles[p.bundleId].mastery).map((p:any)=>p.kindred)];
      if(masteryTargets.some((kindred:string)=>!published.some((card:any)=>card.kindred===kindred)))reject(400,"mastery_kindred_unavailable","Mastery rewards require an explicitly published Kindred.");
      if(bundles.some((b:any)=>b.cards.some((card:any)=>card.cardId&&!published.some((p:any)=>p.id===card.cardId))))reject(400,"reward_card_unavailable","Rewards must reference published permanent card identities.");
      if(bundles.some((b:any)=>b.cards.some((card:any)=>card.kindred&&!published.some((p:any)=>p.kindred===card.kindred))))reject(400,"reward_kindred_unavailable","Rewards must use a currently published Kindred.");
    }
    return configurationValidator(domain).hooks?.validate?.(c,document,config);

}
// All publication entry points share this order, including coordinated releases.
// Player transactions do not take this administrative publication lock.
async function configurationLock(c:Client,domain:Domain){
  await c.query("SELECT pg_advisory_xact_lock(134529431)");
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["kindred-configuration:"+domain]);
}
export async function publishConfigurationDocument(c:Client,domain:Domain,raw:unknown,expectedActiveId:string|null,actorId:string,reason:string,config:BackendConfig){
  requireEconomy(config);await configurationLock(c,domain);
  const current=await selectedConfiguration(c,domain);
  if((current?.id??null)!==expectedActiveId)reject(409,"stale_publication","The active configuration changed. Review it before publication.");
  const validator=configurationValidator(domain),document=validator.parse(raw);
  const context=await validateConfiguration(c,domain,document,config),version=crypto.randomUUID();
  await c.query("INSERT INTO kd.configuration_version(id,domain,document,digest,created_by,reason) VALUES($1,$2,$3,$4,$5,$6)",[version,domain,document,economyDigest(document),actorId,reason]);
  await validator.hooks?.published?.(c,document,version,config,context);
  await validator.hooks?.activated?.(c,document,version,config,context);
  await c.query("INSERT INTO kd.configuration_selection(domain,version_id) VALUES($1,$2) ON CONFLICT(domain) DO UPDATE SET version_id=EXCLUDED.version_id,activated_at=now()",[domain,version]);
  await c.query("INSERT INTO kd.configuration_publication(domain,version_id,previous_id,actor_id,reason,operation) VALUES($1,$2,$3,$4,$5,'publish')",[domain,version,current?.id??null,actorId,reason]);
  await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'configuration-publish',$2,$3)",[actorId,version,{domain,previous:current?.id??null,reason}]);
  return {id:version,replayed:false};
}
export async function publishConfigurationDraft(c:Client,domain:Domain,id:string,body:{revision:number;expectedActiveId:string|null;reason:string},actorId:string,config:BackendConfig){
  requireEconomy(config);await configurationLock(c,domain);
  const draft=(await c.query("SELECT * FROM kd.configuration_draft WHERE id=$1 AND domain=$2 FOR UPDATE",[id,domain])).rows[0];
  if(!draft||draft.revision!==body.revision)reject(409,"stale_configuration","Draft changed. Reload before publishing.");
  if(draft.published_version)return {id:draft.published_version,replayed:true};
  const result=await publishConfigurationDocument(c,domain,draft.document,body.expectedActiveId,actorId,body.reason,config);
  await c.query("UPDATE kd.configuration_draft SET published_version=$2 WHERE id=$1",[id,result.id]);
  return result;
}
export async function createConfigurationDraft(c:Client,domain:Domain,raw:unknown,actorId:string,config:BackendConfig){
  requireEconomy(config);const document=configurationValidator(domain).parse(raw),id=crypto.randomUUID();
  await c.query("INSERT INTO kd.configuration_draft(id,domain,document,created_by) VALUES($1,$2,$3,$4)",[id,domain,document,actorId]);
  await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'configuration-draft-create',$2,$3)",[actorId,id,{domain,...(domain==="starters"?{ownerApproval:document.hostedApproval}: {})}]);
  return {id,revision:1,document};
}
export function configurationRoutes(app:FastifyInstance,pool:DB,config:BackendConfig,auth:Authentication){
  for(const scope of ["admin","developer"] as const){
  const privateDrafts=scope==="developer";
  const administrator=async(req:any)=>{const actor=await auth.actor(req,privateDrafts?["administrator","developer"]:["administrator"]);if(req.method!=="GET")await rateLimit(pool,"admin-write:"+actor.id,60,60);return actor;};
  const getDomain=(req:any)=>{const domain=z.enum(domains).parse(req.params.domain);if(privateDrafts&&!(req.method==="GET"?["shop","limited","commerce","economy"]:["shop","limited","commerce"]).includes(domain))reject(403,"authoring_domain","This service is outside commercial Studio authoring.");return domain;};
  const validator=configurationValidator;
  app.get<{Params:{domain:string}}>(`/api/${scope}/configuration/:domain`,async req=>{const actor=await administrator(req);const domain=getDomain(req),current=await selectedConfiguration(pool,domain);return {domain,enabled:economyPermitted(config),active:current,proposal:validator(domain).defaults,drafts:(await pool.query("SELECT * FROM kd.configuration_draft WHERE domain=$1 AND ($2::uuid IS NULL OR created_by=$2) ORDER BY updated_at DESC LIMIT 50",[domain,privateDrafts?actor.id:null])).rows,history:(await pool.query("SELECT v.id,v.digest,v.reason,v.created_at,p.username AS created_by FROM kd.configuration_version v LEFT JOIN kd.player p ON p.id=v.created_by WHERE v.domain=$1 ORDER BY v.created_at DESC,v.id LIMIT 100",[domain])).rows};});
  app.get<{Params:{domain:string;id:string}}>(`/api/${scope}/configuration/:domain/versions/:id`,async req=>{await administrator(req);const domain=getDomain(req),id=z.string().uuid().parse(req.params.id),row=(await pool.query("SELECT v.*,p.username AS author FROM kd.configuration_version v LEFT JOIN kd.player p ON p.id=v.created_by WHERE v.id=$1 AND v.domain=$2",[id,domain])).rows[0];if(!row)reject(404,"version_missing","Published configuration was not found.");if(economyDigest(row.document)!==row.digest)reject(503,"configuration_integrity","Historical configuration integrity verification failed.");return row;});
  app.post<{Params:{domain:string}}>(`/api/${scope}/configuration/:domain/drafts`,async req=>{const actor=await administrator(req),domain=getDomain(req),body=z.object({document:z.unknown()}).strict().parse(req.body);return transaction(pool,c=>createConfigurationDraft(c,domain,body.document,actor.id,config));});
  app.put<{Params:{domain:string;id:string}}>(`/api/${scope}/configuration/:domain/drafts/:id`,async req=>{const actor=await administrator(req);requireEconomy(config);const domain=getDomain(req),id=z.string().uuid().parse(req.params.id),body=z.object({document:z.unknown(),revision:z.number().int().positive()}).strict().parse(req.body),document=validator(domain).parse(body.document);return transaction(pool,async c=>{const result=await c.query("UPDATE kd.configuration_draft SET document=$4,revision=revision+1,published_version=NULL,updated_at=now() WHERE id=$1 AND domain=$2 AND revision=$3 AND ($5::uuid IS NULL OR created_by=$5) RETURNING revision",[id,domain,body.revision,document,privateDrafts?actor.id:null]);if(!result.rowCount)reject(409,"stale_configuration","Draft changed or was removed. Reload it before saving.");await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'configuration-draft-update',$2,$3)",[actor.id,id,{domain,revision:result.rows[0].revision,...(domain==="starters"?{ownerApproval:document.hostedApproval}: {})}]);return {id,document,revision:result.rows[0].revision};});});
  }
  const administrator=async(req:any)=>{const actor=await auth.actor(req,["administrator"]);if(req.method!=="GET")await rateLimit(pool,"admin-write:"+actor.id,60,60);return actor;};
  const getDomain=(req:any)=>z.enum(domains).parse(req.params.domain);
  const validator=configurationValidator;
  const publishInput=z.object({revision:z.number().int().positive(),expectedActiveId:z.string().uuid().nullable(),reason:z.string().trim().min(5).max(160)}).strict();
  app.post<{Params:{domain:string;id:string}}>("/api/admin/configuration/:domain/drafts/:id/publish",async req=>{const actor=await administrator(req),domain=getDomain(req),id=z.string().uuid().parse(req.params.id),body=publishInput.parse(req.body);return transaction(pool,c=>publishConfigurationDraft(c,domain,id,body,actor.id,config));});
  app.post<{Params:{domain:string}}>("/api/admin/configuration/:domain/rollback",async req=>{const actor=await administrator(req);requireEconomy(config);const domain=getDomain(req),body=z.object({versionId:z.string().uuid(),expectedActiveId:z.string().uuid(),reason:z.string().trim().min(5).max(160)}).strict().parse(req.body);return transaction(pool,async c=>{await configurationLock(c,domain);const current=await selectedConfiguration(c,domain),version=(await c.query("SELECT * FROM kd.configuration_version WHERE id=$1 AND domain=$2",[body.versionId,domain])).rows[0];if(!version)reject(404,"version_missing","Published configuration was not found.");if(current?.id!==body.expectedActiveId)reject(409,"stale_publication","Active configuration changed.");if(economyDigest(version.document)!==version.digest)reject(503,"configuration_integrity","Historical configuration integrity verification failed.");validator(domain).parse(version.document);const context=await validator(domain).hooks?.validate?.(c,version.document,config);await validator(domain).hooks?.activated?.(c,version.document,version.id,config,context);await c.query("UPDATE kd.configuration_selection SET version_id=$2,activated_at=now() WHERE domain=$1",[domain,version.id]);await c.query("INSERT INTO kd.configuration_publication(domain,version_id,previous_id,actor_id,reason,operation) VALUES($1,$2,$3,$4,$5,'rollback')",[domain,version.id,current.id,actor.id,body.reason]);await c.query("INSERT INTO kd.audit_event(actor_id,operation,target_id,details) VALUES($1,'configuration-rollback',$2,$3)",[actor.id,version.id,{domain,previous:current.id,reason:body.reason}]);return {id:version.id};});});
}
