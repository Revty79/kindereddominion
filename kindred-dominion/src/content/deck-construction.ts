import {z} from "zod";
import {ID} from "./ids";
import {gameplayId} from "../engine/identity";
import {validateDeck} from "../engine/game";
import type {CardLibrary,GameConfig} from "../engine/types";
import {formatIssues,type EligibilityCatalog} from "./eligibility";
import {GENERALIZED_ENGINE,GENERALIZED_FAMILY,generalizedDeckCapabilityIssues} from "../multiplayer/execution-policy";

const positive=z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const id=z.string().regex(ID);
export const rulesetRefSchema=z.object({contentVersion:id,id,revision:positive}).strict();
export type DeckRulesetRef=z.infer<typeof rulesetRefSchema>;
export const constructionSchema=z.object({
  schema:z.literal(1),
  size:z.discriminatedUnion("kind",[
    z.object({kind:z.literal("exact"),count:positive}).strict(),
    z.object({kind:z.literal("range"),minimum:positive,maximum:positive}).strict(),
  ]),
  openingHand:positive,maxCopies:positive,
  cardLimits:z.record(id,z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)),
  kindreds:z.array(z.string().min(1)),collections:z.array(id),excludeCards:z.array(id),
  mixed:z.boolean(),
  execution:z.enum(["classic-compatible","generalized-private"]),
  capability:z.object({family:z.literal(GENERALIZED_FAMILY),engine:z.literal(GENERALIZED_ENGINE)}).strict().optional(),
}).strict().superRefine((p,c)=>{
  const min=p.size.kind==="exact"?p.size.count:p.size.minimum,max=p.size.kind==="exact"?p.size.count:p.size.maximum;
  if(min>max)c.addIssue({code:"custom",message:"Deck minimum exceeds maximum."});
  if(p.openingHand>min)c.addIssue({code:"custom",message:"Opening hand exceeds minimum deck size."});
  if(p.capability&&p.execution!=="generalized-private")c.addIssue({code:"custom",message:"A generalized capability requires private generalized construction."});
  // These are requirements of the preserved Classic engine/mulligan, not N-player limits.
  if(p.execution==="classic-compatible"&&(max>50||p.openingHand*2>min))
    c.addIssue({code:"custom",message:"The existing Classic validation envelope supports at most 50 cards and the engine needs two opening hands for its mulligan; use private generalized construction for other settings."});
});
export type DeckConstruction=z.infer<typeof constructionSchema>;
/** New bound policies cannot smuggle unsupported engine settings through legacy JSON. */
export function constructionBaseIssues(value:unknown):string[]{
  const natural=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),point=z.object({row:natural,col:natural}).strict();
  const schema=z.object({
    battlefield:z.object({rows:positive,cols:positive,maxTokens:positive,maxFortification:natural,
      starts:z.array(z.object({player:z.union([z.literal(0),z.literal(1)]),positions:z.array(point),tokens:natural,fortification:natural}).strict())}).strict(),
    scoring:z.enum(["classic","domination"]),mode:z.enum(["standard","free"]),collection:z.string().min(1),deckSize:positive,openingHand:positive,maxCopies:positive,
    safeguards:z.object({maxResolutionSteps:positive,maxGeneratedPerMatch:positive,maxResurrections:positive,maxCards:positive}).strict(),
  }).strict();
  const result=schema.safeParse(value);return result.success?[]:result.error.issues.map(i=>`Unsupported ruleset setting ${i.path.join(".")}: ${i.message}`);
}
export const constructionBounds=(p:DeckConstruction)=>p.size.kind==="exact"?{minimum:p.size.count,maximum:p.size.count}:{minimum:p.size.minimum,maximum:p.size.maximum};
export const constructionLabel=(p:DeckConstruction)=>{const b=constructionBounds(p);return b.minimum===b.maximum?String(b.minimum):`${b.minimum}–${b.maximum}`;};

/** One pure validator for player/Studio/AI/laboratory/match adapters. No ownership mutation. */
export function constructionIssues(cards:readonly string[],library:CardLibrary,config:Pick<GameConfig,"mode"|"collection">,policy:DeckConstruction,
  eligibility:Pick<EligibilityCatalog,"collections"|"rarities">={collections:[],rarities:{}},owned?:ReadonlyMap<string,number>):string[]{
  const parsed=constructionSchema.safeParse(policy);if(!parsed.success)return parsed.error.issues.map(i=>i.message);
  const p=parsed.data,b=constructionBounds(p),errors:string[]=[];
  if(p.capability)errors.push(...generalizedDeckCapabilityIssues(cards,library));
  if(cards.length<b.minimum||cards.length>b.maximum)errors.push(`This ruleset requires ${constructionLabel(p)} cards (has ${cards.length}).`);
  const counts=new Map<string,number>(),caps=new Map<string,number>(),kindreds=new Set<string>();
  for(const card of Object.values(library)){
    const key=gameplayId(card),cap=config.mode==="free"?p.maxCopies:card.maxCopies??p.maxCopies;
    caps.set(key,Math.min(caps.get(key)??cap,cap,p.cardLimits[key]??cap));
  }
  for(const key of Object.keys(p.cardLimits))if(!caps.has(key))errors.push(`${key}: copy restriction references an unknown permanent identity.`);
  for(const id of cards){
    if(!Object.hasOwn(library,id)){errors.push(`${id}: unknown definition.`);continue;}
    const card=library[id],key=gameplayId(card);counts.set(key,(counts.get(key)??0)+1);kindreds.add(card.kindred);
    if(config.collection!=="mixed"&&card.kindred!==config.collection)errors.push(`${card.name} is outside ${config.collection}.`);
    if(p.excludeCards.includes(key))errors.push(`${key}: excluded by this ruleset.`);
  }
  if(!p.mixed&&kindreds.size>1)errors.push("This ruleset requires a pure single-Kindred deck.");
  for(const [key,count]of counts){
    if(count>caps.get(key)!)errors.push(`${key}: ${count} copies exceeds the ruleset limit of ${caps.get(key)}.`);
    if(owned){const quantity=owned.get(key)??0;if(!Number.isSafeInteger(quantity)||quantity<count)errors.push(`${key}: deck requires ${count}, owned ${Number.isSafeInteger(quantity)?quantity:0}.`);}
  }
  // Reuse the authoritative membership semantics; size and canonical copies are above.
  errors.push(...formatIssues([...cards],library,{id:"ruleset",name:"Ruleset",description:"",enabled:true,collections:p.collections,
    excludeCollections:[],kindreds:p.kindreds,excludeCards:[],rarities:[],deckSize:cards.length,maxCopies:Math.max(cards.length,1),cardLimits:{},standardArtwork:false,eventPool:[]},eligibility));
  return [...new Set(errors)];
}

export function rulesetDeckIssues(cards:string[],library:CardLibrary,config:GameConfig,construction?:DeckConstruction,
  eligibility?:Pick<EligibilityCatalog,"collections"|"rarities">,owned?:ReadonlyMap<string,number>){
  return construction?constructionIssues(cards,library,config,construction,eligibility,owned):validateDeck(cards,library,config);
}

export function constructionConfig(base:GameConfig,policy:DeckConstruction,count:number):GameConfig{
  const p=constructionSchema.parse(policy),b=constructionBounds(p);
  return {...structuredClone(base),deckSize:Math.max(b.minimum,count),openingHand:p.openingHand,maxCopies:p.maxCopies};
}
