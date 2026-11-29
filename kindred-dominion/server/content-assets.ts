import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type {OfficialAsset} from "../src/assets/types";
import type {BackendConfig} from "./config";
import {reject} from "./errors";
import {digest} from "./security";
import {identifyImage,sanitizeSVG} from "../src/assets/artwork";
import {validatePack} from "../src/content/validation";
import {verifyReleaseStorage} from "./release-integrity";
import {verifyMultiplayerWorkspace} from "./multiplayer-studio-validation";
import {validateWorkspace} from "../src/content/transfer";
export type ContentDatabase={query:(sql:string,args?:any[])=>Promise<any>};
export const byteDigest=(bytes:Uint8Array)=>crypto.createHash("sha256").update(bytes).digest("hex");
const initialized=new WeakSet<object>();
export async function hasContentStorage(c:ContentDatabase){if(initialized.has(c))return true;const exists=!!(await c.query("SELECT to_regclass('kd.asset_revision') AS relation")).rows[0].relation;if(exists)initialized.add(c);return exists;}
export async function repositoryAssets(config:Pick<BackendConfig,"root"|"controlDirectory">){
 for(const candidate of[{manifest:path.join(config.root,"public/assets/manifest.json"),root:path.join(config.root,"public")},{manifest:path.join(config.controlDirectory,"assets/manifest.json"),root:config.controlDirectory}])try{const value=JSON.parse(await fs.readFile(candidate.manifest,"utf8"));if(value.format==="kindred-dominion-asset-registry"&&value.schema===1&&Array.isArray(value.assets))return {...candidate,assets:value.assets as OfficialAsset[]};}catch{/* Try the protected repository package. */}
 reject(503,"artwork_registry_unavailable","The approved artwork registry is unavailable.");
}
export async function registerRepositoryAssets(c:ContentDatabase,root:string){
 if(!await hasContentStorage(c))return;
 await c.query("SELECT pg_advisory_xact_lock(134529431)");
 const registry=await repositoryAssets({root,controlDirectory:path.join(root,"dist-control")});
 const values=registry.assets;
 const conflict=(await c.query("SELECT 1 FROM kd.asset_revision a JOIN jsonb_array_elements($1::jsonb) i ON a.id=i->>'id' AND a.revision=i->>'revision' WHERE a.manifest<>i LIMIT 1",[JSON.stringify(values)])).rowCount;
 if(conflict)reject(409,"immutable_asset","Repository synchronization conflicts with an immutable artwork revision.");
 await c.query("INSERT INTO kd.asset_revision(id,revision,manifest,origin) SELECT i->>'id',i->>'revision',i,'repository' FROM jsonb_array_elements($1::jsonb) i ON CONFLICT(id,revision) DO NOTHING",[JSON.stringify(values)]);
}
export async function approvedAssetRegistry(config:BackendConfig,c?:ContentDatabase){
 const repo=await repositoryAssets(config);if(!c||!await hasContentStorage(c))return repo;
 const entries=(await c.query("SELECT manifest FROM kd.asset_revision")).rows.map((r:any)=>r.manifest as OfficialAsset),all=new Map<string,OfficialAsset>(entries.map((a:OfficialAsset)=>[a.id+"@"+a.revision,a] as const));
 for(const a of repo.assets){const previous=all.get(a.id+"@"+a.revision);if(previous&&digest(previous)!==digest(a))reject(409,"immutable_asset","Packaged artwork conflicts with a preserved revision.");all.set(a.id+"@"+a.revision,a);}return {...repo,assets:[...all.values()]};
}
export async function checkedAsset(config:BackendConfig,reference:{id:string;revision:string},testing:boolean,c?:ContentDatabase,source=false){
 const stored=c&&await hasContentStorage(c)?(await c.query(`SELECT manifest,origin,${source?"source":"production"} AS bytes FROM kd.asset_revision WHERE id=$1 AND revision=$2`,[reference.id,reference.revision])).rows[0]:null;
 const registry=stored?.origin==="runtime"?null:await repositoryAssets(config),asset:OfficialAsset|undefined=stored?.manifest??registry!.assets.find(a=>a.id===reference.id&&a.revision===reference.revision);
 if(!asset||!testing&&asset.approval!=="production")reject(400,"artwork_not_approved","Choose an immutable approved artwork revision.");
 const relative=source?asset.source.path:asset.path,mime=source?asset.source.mime:asset.mime,hash=source?asset.source.sha256:asset.sha256,size=source?asset.source.bytes:asset.bytes;
 if(!/^(?:assets|artwork-source)\/[a-z0-9/_-]+\.(webp|png|jpe?g|svg)$/.test(relative)||!["image/webp","image/png","image/jpeg","image/svg+xml"].includes(mime))reject(400,"artwork_format_unavailable","Artwork must use validated portable image paths and formats.");
 let bytes:Buffer;
 if(stored?.origin==="runtime")bytes=stored.bytes;
 else try{const base=await fs.realpath(path.join(source?config.root:registry!.root,source?"artwork-source":"assets")),file=await fs.realpath(path.join(base,relative.slice(relative.indexOf("/")+1)));if(!file.startsWith(base+path.sep))throw Error();bytes=await fs.readFile(file);}catch{reject(400,"artwork_file_missing","The referenced artwork or original master is missing from this package.");}
 if(bytes.length!==size||byteDigest(bytes)!==hash)reject(400,"artwork_integrity","Artwork failed its immutable checksum validation.");
 try{if(identifyImage(bytes)!==mime)throw Error();if(mime==="image/svg+xml")sanitizeSVG(bytes.toString("utf8"));}catch{reject(400,"artwork_format_unavailable","Artwork is corrupt, incorrectly typed or contains unsafe SVG.");}
 return {asset,bytes,mime};
}
export async function verifyContentStorage(c:ContentDatabase){
 if(!await hasContentStorage(c))return {assets:0,drafts:0,publications:0};
 // PostgreSQL hashes large binary values in place; restoration checks never load
 // the entire artwork collection (including private masters) into the Node heap.
 const assets=(await c.query("SELECT count(*)::int AS count,count(*) FILTER(WHERE (manifest->>'sha256'=encode(sha256(production),'hex') AND manifest->'source'->>'sha256'=encode(sha256(source),'hex') AND (manifest->>'bytes')::bigint=octet_length(production) AND (manifest->'source'->>'bytes')::bigint=octet_length(source)) IS NOT TRUE)::int AS invalid FROM kd.asset_revision WHERE origin='runtime'")).rows[0];
 if(assets.invalid)throw Error("Restored runtime artwork integrity failed");
 const drafts=(await c.query("SELECT id FROM kd.content_publication_draft ORDER BY id")).rows;
 for(const {id} of drafts){const d=(await c.query("SELECT payload,payload_digest,artwork_digest=encode(sha256(artwork),'hex') AS binary_valid FROM kd.content_publication_draft WHERE id=$1",[id])).rows[0];if(digest(d.payload)!==d.payload_digest||!d.binary_valid)throw Error("Restored publication draft integrity failed");}
 const publications=(await c.query("SELECT p.version_id,p.digest,v.digest AS content_digest,a.digest AS approved_digest,d.payload_digest,a.draft_id AS approved_draft,p.draft_id,a.base_version AS approved_base,d.base_version,p.environment,d.source_environment FROM kd.content_publication p JOIN kd.content_version v ON v.id=p.version_id JOIN kd.content_approval a ON a.id=p.approval_id JOIN kd.content_publication_draft d ON d.id=p.draft_id")).rows;
 for(const p of publications){if(p.digest!==p.content_digest||p.approved_digest!==p.payload_digest||p.approved_draft!==p.draft_id||p.approved_base!==p.base_version||p.environment!==p.source_environment)throw Error("Restored publication approval integrity failed");const pack=(await c.query("SELECT pack FROM kd.content_version WHERE id=$1",[p.version_id])).rows[0].pack;if(digest(pack)!==p.digest||validatePack(pack).some(i=>i.severity==="error"))throw Error("Restored runtime definitions are corrupt or incompatible with the candidate engine");}
 let multiplayerScenarios=0;
 for(const row of (await c.query("SELECT workspace FROM kd.studio_workspace WHERE workspace::jsonb ?| array['multiplayerScenarios','multiplayerReports']")).rows){validateWorkspace(row.workspace);multiplayerScenarios+=(await verifyMultiplayerWorkspace(row.workspace)).multiplayerScenarios;}
 return {assets:assets.count,drafts:drafts.length,publications:publications.length,...await verifyReleaseStorage(c),...(multiplayerScenarios?{multiplayerScenarios}:{})};
}
