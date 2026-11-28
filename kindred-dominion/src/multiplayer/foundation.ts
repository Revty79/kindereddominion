/** Private, non-executable model. Not an engine version, published ruleset or API DTO. */
import {z} from "zod";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const natural = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive = natural.positive();
export const participantId = id.brand<"ParticipantId">();
export const teamId = id.brand<"TeamId">();
export type ParticipantId = z.infer<typeof participantId>;
export type TeamId = z.infer<typeof teamId>;
const reference = z.object({id, revision:positive}).strict();
const position = z.object({row:natural, col:natural}).strict();
const territory = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("neutral")}).strict(),
  z.object({kind:z.literal("participant"), participantId}).strict(),
  z.object({kind:z.literal("team"), teamId}).strict(),
]);

export const deckPolicySchema = z.object({
  id,
  size:z.discriminatedUnion("kind", [
    z.object({kind:z.literal("exact"), count:positive}).strict(),
    z.object({kind:z.literal("range"), minimum:positive, maximum:positive}).strict(),
  ]),
  openingHand:natural,
  maxCopies:positive,
  // Canonical gameplay identities, including zero for an explicitly forbidden card.
  cardLimits:z.record(id,natural),
  // Existing format policy remains authoritative for collections, rarity and exclusions.
  formatId:id.nullable(),
}).strict().superRefine((value,ctx)=>{
  const minimum=value.size.kind==="exact"?value.size.count:value.size.minimum;
  if(value.size.kind==="range"&&value.size.minimum>value.size.maximum)
    ctx.addIssue({code:"custom",message:"Deck minimum exceeds maximum."});
  if(value.openingHand>minimum)
    ctx.addIssue({code:"custom",message:"Opening hand exceeds the smallest permitted deck."});
});
export type DeckPolicy = z.infer<typeof deckPolicySchema>;

const participant = z.object({
  id:participantId,
  registrationOrder:natural,
  controller:z.discriminatedUnion("kind",[
    z.object({kind:z.literal("human"),accountRef:id}).strict(),
    z.object({kind:z.literal("computer"),profile:reference}).strict(),
  ]),
  teamId:teamId.nullable(),
  deckPolicyId:id,
  deck:z.array(id),
}).strict();
const modelSchema=z.object({
  format:z.literal("kindred-private-multiplayer-model"),
  schema:z.literal(1),
  classification:z.literal("private-provisional"),
  content:z.object({version:id,checksum:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  ruleset:reference,
  participants:z.array(participant).min(1),
  teams:z.array(z.object({id:teamId}).strict()),
  battlefield:z.object({rows:positive,cols:positive}).strict(),
  deckPolicies:z.array(deckPolicySchema).min(1),
  starts:z.object({
    method:z.enum(["manual","registration-order","seeded","random"]),
    policy:reference,
    // Resolved entropy and assignments must be saved; no unseeded random execution here.
    seed:id.nullable(),
    assignments:z.array(z.object({participantId,position,orientation:reference}).strict()),
  }).strict(),
  initialTerritory:z.array(z.object({position,holder:territory}).strict()),
  policies:z.object({
    relationships:reference,placement:reference,targeting:reference,territory:reference,
    turns:reference,scoring:reference,completion:reference,
  }).strict(),
}).strict();
export type PrivateModelInput = z.input<typeof modelSchema>;
type DeepReadonly<T> = T extends string|number|boolean|bigint|symbol|null|undefined ? T
  : T extends readonly unknown[] ? {readonly [K in keyof T]:DeepReadonly<T[K]>}
  : T extends object ? {readonly [K in keyof T]:DeepReadonly<T[K]>} : T;
export type PrivateModel = DeepReadonly<z.infer<typeof modelSchema>>;

/** Caller-supplied operational budgets, never competitive or permanent game limits. */
const limitsSchema=z.object({
  maxModelBytes:positive,maxParticipants:positive,maxTeams:natural,maxBoardCells:positive,
  maxDeckSize:positive,maxTotalCards:positive,
}).strict();
export type ModelLimits = z.infer<typeof limitsSchema>;
export type ModelIssue = {path:string;message:string};

export function freeze<T>(value:T):DeepReadonly<T>{
  if(value&&typeof value==="object"){
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}

/** Strict bounded JSON reader, intentionally unused by live routes and publication. */
export function readPrivateModel(json:string,limits:ModelLimits):PrivateModel{
  const budget=limitsSchema.parse(limits);
  if(new TextEncoder().encode(json).byteLength>budget.maxModelBytes)throw Error("Private model exceeds byte budget.");
  const model=modelSchema.extend({
    participants:z.array(participant.extend({deck:z.array(id).max(budget.maxDeckSize)})).min(1).max(budget.maxParticipants),
    teams:z.array(z.object({id:teamId}).strict()).max(budget.maxTeams),
    deckPolicies:z.array(deckPolicySchema).min(1).max(budget.maxParticipants),
    starts:modelSchema.shape.starts.extend({assignments:z.array(modelSchema.shape.starts.shape.assignments.element).max(budget.maxParticipants)}),
    initialTerritory:modelSchema.shape.initialTerritory.max(budget.maxBoardCells),
  }).parse(JSON.parse(json));
  const issues:ModelIssue[]=[],issue=(path:string,message:string)=>issues.push({path,message});
  const unique=(values:readonly (string|number)[],path:string)=>{
    if(new Set(values).size!==values.length)issue(path,"Duplicate identity or order.");
  };
  unique(model.participants.map(p=>p.id),"participants.id");
  unique(model.participants.map(p=>p.registrationOrder),"participants.registrationOrder");
  unique(model.teams.map(t=>t.id),"teams.id");
  unique(model.deckPolicies.map(p=>p.id),"deckPolicies.id");
  const participants=new Set(model.participants.map(p=>p.id)),teams=new Set(model.teams.map(t=>t.id));
  const policyById=new Map(model.deckPolicies.map(p=>[p.id,p]));
  const cells=model.battlefield.rows*model.battlefield.cols;
  if(!Number.isSafeInteger(cells)||cells>budget.maxBoardCells)issue("battlefield","Board exceeds cell budget.");
  let totalCards=0;
  for(const p of model.participants){
    if(p.teamId!==null&&!teams.has(p.teamId))issue(`participants.${p.id}.teamId`,"Unknown team.");
    const policy=policyById.get(p.deckPolicyId);
    if(!policy)issue(`participants.${p.id}.deckPolicyId`,"Unknown deck policy.");
    else if(!sizePermits(policy,p.deck.length))issue(`participants.${p.id}.deck`,"Deck size is outside its policy.");
    totalCards+=p.deck.length;
  }
  if(!Number.isSafeInteger(totalCards)||totalCards>budget.maxTotalCards)issue("participants.deck","Aggregate deck workload exceeds budget.");
  for(const p of model.deckPolicies){
    const maximum=p.size.kind==="exact"?p.size.count:p.size.maximum;
    if(maximum>budget.maxDeckSize)issue(`deckPolicies.${p.id}`,"Deck policy exceeds operational size budget.");
  }
  const inBounds=(p:z.infer<typeof position>,path:string)=>{
    if(p.row>=model.battlefield.rows||p.col>=model.battlefield.cols)issue(path,"Position is outside battlefield.");
  };
  unique(model.starts.assignments.map(s=>s.participantId),"starts.assignments");
  if(model.starts.assignments.length!==participants.size)issue("starts.assignments","Every participant needs one frozen starting assignment.");
  for(const s of model.starts.assignments){
    if(!participants.has(s.participantId))issue("starts.assignments","Unknown participant.");
    inBounds(s.position,"starts.assignments.position");
  }
  if((model.starts.method==="seeded"||model.starts.method==="random")!== (model.starts.seed!==null))
    issue("starts.seed","Seeded/random assignments require recorded entropy; other methods require null.");
  unique(model.initialTerritory.map(t=>`${t.position.row}:${t.position.col}`),"initialTerritory.position");
  for(const t of model.initialTerritory){
    inBounds(t.position,"initialTerritory.position");
    if(t.holder.kind==="participant"&&!participants.has(t.holder.participantId))issue("initialTerritory.holder","Unknown participant.");
    if(t.holder.kind==="team"&&!teams.has(t.holder.teamId))issue("initialTerritory.holder","Unknown team.");
  }
  if(issues.length)throw Error(issues.map(i=>`${i.path}: ${i.message}`).join("\n"));
  return freeze(model);
}

export function sizePermits(policy:DeepReadonly<DeckPolicy>,count:number):boolean{
  return Number.isSafeInteger(count)&&(policy.size.kind==="exact"?count===policy.size.count
    :count>=policy.size.minimum&&count<=policy.size.maximum);
}

/** Structural relationship only: teammate does NOT imply friendly targeting or shared vision. */
export function rosterRelationship(model:PrivateModel,a:ParticipantId,b:ParticipantId):"self"|"teammate"|"other"{
  const x=model.participants.find(p=>p.id===a),y=model.participants.find(p=>p.id===b);
  if(!x||!y)throw Error("Unknown participant.");
  return a===b?"self":x.teamId!==null&&x.teamId===y.teamId?"teammate":"other";
}

/** A reference shape for future state; team territory can never own/control a card. */
const cardControl=z.object({
  instanceId:id,definitionId:id,originalParticipantId:participantId,owner:participantId,controller:participantId,
}).strict();
export function readCardControl(value:unknown,model:PrivateModel){
  const binding=cardControl.parse(value),members=new Set(model.participants.map(p=>p.id));
  if(![binding.originalParticipantId,binding.owner,binding.controller].every(p=>members.has(p)))
    throw Error("Card ownership/control must reference individual participants.");
  return freeze(binding);
}

export function assertExecutableModel(_model:PrivateModel):never{
  throw Error("Private model has no executable engine, approved policies, publication or player access.");
}
