import {fromDataURL,decodeImage,sha256} from "./artwork";
import type {OfficialAsset} from "./types";
export const artworkPurposes=["creature","alternate-art","booster","collection","card-back","battlefield","treatment","aether","future-effect"] as const;
export type ArtworkDraft={id:string;purpose:typeof artworkPurposes[number];artwork:string;sourceArtwork:string;approval:"experimental"|"testing"|"production"};
export function validateArtworkDrafts(value:unknown):string[]{
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>1000)return ["Artwork library must contain at most 1000 drafts."];
 const ids=new Set<string>(),errors:string[]=[];
 for(const d of value){if(!d||typeof d!=="object"||!/^[a-z][a-z0-9-]{0,79}$/.test(d.id)||ids.has(d.id)||!artworkPurposes.includes(d.purpose)||!["experimental","testing","production"].includes(d.approval)){errors.push("Artwork draft identity, purpose or approval is invalid or duplicated.");continue;}ids.add(d.id);try{if(fromDataURL(d.artwork).mime!=="image/webp")throw Error();fromDataURL(d.sourceArtwork);}catch{errors.push("Artwork draft requires valid optimized WebP and preserved source bytes.");}if(d.purpose==="future-effect"&&d.approval!=="experimental")errors.push("Future effects remain experimental until rendering support exists.");}
 return errors;
}
export async function materializeArtwork(d:ArtworkDraft){
 const errors=validateArtworkDrafts([d]);if(errors.length||d.approval==="experimental")throw Error(errors.join(" ")||"Approve this artwork revision before exporting.");
 const production=fromDataURL(d.artwork),source=fromDataURL(d.sourceArtwork),image=await decodeImage(production.bytes,production.mime),master=await decodeImage(source.bytes,source.mime);
 const hash=await sha256(production.bytes),sourceHash=await sha256(source.bytes),category:OfficialAsset["category"]=d.purpose==="creature"||d.purpose==="alternate-art"?"cards":d.purpose==="card-back"?"card-backs":d.purpose==="battlefield"?"battlefields":"branding",ext={"image/webp":"webp","image/png":"png","image/jpeg":"jpg","image/svg+xml":"svg"}[source.mime];
 const asset:OfficialAsset={id:d.id,revision:hash.slice(0,16),path:`assets/${category}/${d.id}-${hash.slice(0,16)}.webp`,category,sha256:hash,mime:"image/webp",bytes:production.bytes.length,width:image.width,height:image.height,approval:d.approval,source:{path:`artwork-source/${category}/${d.id}-${sourceHash.slice(0,16)}.${ext}`,sha256:sourceHash,mime:source.mime,bytes:source.bytes.length}};image.close();master.close();return {asset,production:production.bytes,source:source.bytes};
}
