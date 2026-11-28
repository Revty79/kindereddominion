import type {Domain} from "./configuration";
import {setupDependencies} from "./setup-rules";
import {digest} from "./security";
export const releaseDomains=["shop","limited","economy","commerce"] as const;
export type ReleaseDomain=typeof releaseDomains[number];
export type ConfigurationSnapshot={domain:ReleaseDomain;id:string;revision:number;digest:string;document:any;expectedActiveId:string|null};
export type ReleasePayload={
  mode:"official"|"private-testing";
  content:{id:string;digest:string;baseVersion:string}|null;
  configurations:ConfigurationSnapshot[];
  prerequisiteEconomy:ConfigurationSnapshot|null;
  prerequisiteShop:any|null;
  laboratory:string[];
  availableAt:string|null;
  retirementOf:string|null;
};
export function releaseSteps(payload:ReleasePayload){
  const steps:{domain:Domain;source:ConfigurationSnapshot|null;document:any;prerequisite:boolean}[]=[];
  const chosen=(domain:ReleaseDomain)=>payload.configurations.find(s=>s.domain===domain);
  const add=(s:ConfigurationSnapshot|undefined|null)=>{if(s)steps.push({domain:s.domain,source:s,document:s.document,prerequisite:false});};
  if(payload.prerequisiteEconomy)steps.push({domain:"economy",source:payload.prerequisiteEconomy,document:payload.prerequisiteEconomy.document,prerequisite:true});
  const economy=chosen("economy"),earlyEconomy=economy&&!setupDependencies("economy",economy.document).some(d=>d.target==="shop"||d.target==="limited");
  if(earlyEconomy)add(economy);
  if(payload.prerequisiteShop)steps.push({domain:"shop",source:null,document:payload.prerequisiteShop,prerequisite:true});
  add(chosen("limited"));add(chosen("shop"));
  if(!earlyEconomy)add(economy);
  add(chosen("commerce"));return steps;
}
export function releaseContentReferences(payload:ReleasePayload,library:Set<string>,packaged:Set<string>){
  const cards=new Set<string>(),assets=new Map<string,{id:string;revision:string}>();
  const card=(value:string)=>{if(library.has(value)&&!packaged.has(value))cards.add(value);};
  const walk=(value:unknown)=>{
    if(typeof value==="string")card(value);
    else if(value&&typeof value==="object"){
      const v=value as Record<string,unknown>;
      if(typeof v.id==="string"&&typeof v.revision==="string"&&/^[a-f0-9]{16}$/.test(v.revision))assets.set(v.id+"@"+v.revision,{id:v.id,revision:v.revision});
      for(const [key,child]of Object.entries(v)){card(key);walk(child);}
    }
  };
  for(const configuration of payload.configurations)walk(configuration.document);
  if(payload.prerequisiteShop)walk(payload.prerequisiteShop);
  return {cards:[...cards],assets:[...assets.values()]};
}
export function releaseConsequences(payload:ReleasePayload,currentShop:any){
  const shop=payload.configurations.find(c=>c.domain==="shop")?.document;
  const changed=shop?.products.filter((p:any)=>{const old=currentShop?.products.find((old:any)=>old.id===p.id);return !old||digest(p)!==digest(old);})??[];
  return {
    destinations:[...(payload.content?["Gameplay catalog / approved artwork"]:[]),...payload.configurations.map(c=>c.domain)],
    products:changed.map((p:any)=>({id:p.id,name:p.name,type:p.type,mode:p.mode,enabled:p.enabled,status:p.status,currency:p.currency,price:p.price,quantity:p.quantity,limitedEdition:p.limitedEdition??null,startsAt:p.startsAt??null,endsAt:p.endsAt??null})),
    steps:releaseSteps(payload).map(s=>({domain:s.domain,prerequisite:s.prerequisite,draftId:s.source?.id??null})),
    availability:payload.availableAt??"Immediately after separate approved publication",
    ownership:"Existing ownership, serial histories and active matches are preserved. No purchase or edition issuance is performed by the coordinator.",
    grantPolicy:"Any existing approved configuration activation hooks retain their own validation, provenance and idempotency. Review changes to automatic grant policies explicitly.",
    futureDestinations:["Tournament rewards","Physical redemption"],
  };
}
