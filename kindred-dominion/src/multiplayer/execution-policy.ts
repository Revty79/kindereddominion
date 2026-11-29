/** Explicit private fixtures. These policies are not approved competitive rules. */
import {z} from "zod";
import type {CardDefinition,CardLibrary} from "../engine/types";
import {participantId,type PrivateModel} from "./foundation";

export const GENERALIZED_ENGINE="1.7.0-private.1" as const;
export const GENERALIZED_FAMILY="generalized-private-v1" as const;
export const executionPolicySchema=z.object({
  schema:z.literal(1),classification:z.literal("private-provisional"),
  relationships:z.literal("fixed-affiliations-v1"),
  territory:z.enum(["individual-v1","shared-team-v1"]),
  targeting:z.literal("basic-influence-only-v1"),
  turns:z.literal("explicit-cyclic-v1"),turnOrder:z.array(participantId).min(2),startingParticipantId:participantId,
  scoring:z.literal("affiliation-row-power-v1"),ties:z.literal("shared-draw-v1"),
  completion:z.literal("full-active-cycle-passes-v1"),
  elimination:z.literal("retain-cards-neutralize-inactive-territory-v1"),
  mulligan:z.literal("draw-before-return-v1"),
  draw:z.literal("after-first-personal-turn-v1"),
  timing:z.literal("untimed-v1"),
  rewardsEligible:z.literal(false),ratingsEligible:z.literal(false),
}).strict();
export type ExecutionPolicy=z.infer<typeof executionPolicySchema>;
export function executionPolicyReferences(p:ExecutionPolicy){
  const names={relationships:p.relationships,placement:"empty-owned-rank-v1",targeting:p.targeting,territory:p.territory,
    turns:p.turns,scoring:p.scoring,completion:p.completion};
  return Object.fromEntries(Object.entries(names).map(([key,id])=>[key,{id:`private:${id}`,revision:1}])) as PrivateModel["policies"];
}

export function executionPolicyIssues(value:unknown,model:PrivateModel):string[]{
  const parsed=executionPolicySchema.safeParse(value);
  if(!parsed.success)return parsed.error.issues.map(i=>`Unsupported private execution policy ${i.path.join(".")}: ${i.message}`);
  const p=parsed.data,ids=new Set(model.participants.map(m=>m.id)),issues:string[]=[];
  for(const [key,ref] of Object.entries(executionPolicyReferences(p))){
    const captured=model.policies[key as keyof PrivateModel["policies"]];
    if(captured.id!==ref.id||captured.revision!==ref.revision)issues.push(`${key}: model policy reference differs from the explicit executable private policy.`);
  }
  if(p.turnOrder.length!==ids.size||new Set(p.turnOrder).size!==ids.size||p.turnOrder.some(id=>!ids.has(id)))
    issues.push("Explicit turn order must contain every frozen participant exactly once.");
  if(!ids.has(p.startingParticipantId))issues.push("Starting participant is outside the frozen roster.");
  for(const d of model.deckPolicies){
    const minimum=d.size.kind==="exact"?d.size.count:d.size.minimum;
    if(d.openingHand<1||d.openingHand*2>minimum)issues.push(`${d.id}: this draw-before-return revision needs a positive opening and two opening hands in the smallest deck.`);
  }
  const humans=model.participants.flatMap(m=>m.controller.kind==="human"?[m.controller.accountRef]:[]);
  if(new Set(humans).size!==humans.length)issues.push("One human account cannot occupy multiple private seats.");
  if(new Set(model.participants.map(m=>m.teamId===null?`participant:${m.id}`:`team:${m.teamId}`)).size<2)
    issues.push("This outcome policy needs at least two independent affiliations.");
  return issues;
}

const ordinaryFields=new Set(["id","name","kindred","power","type","rank","tags","influence","abilities","text","glyph","collectible","maxCopies",
  "prerequisite","protections","continuous","scaling","scoring"]);
/** Capability-based eligibility includes future runtime definitions; never an ID whitelist. */
export function generalizedCardIssues(card:CardDefinition):string[]{
  const issues:string[]=[];
  if(!card||typeof card!=="object")return ["Missing immutable card definition."];
  if(typeof card.id!=="string"||!card.id||typeof card.name!=="string"||typeof card.kindred!=="string"||
    !Array.isArray(card.tags)||card.tags.some(t=>typeof t!=="string")||!Array.isArray(card.abilities)||
    typeof card.text!=="string"||typeof card.glyph!=="string")issues.push("Malformed immutable card definition.");
  if(card.maxCopies!==undefined&&(!Number.isSafeInteger(card.maxCopies)||card.maxCopies<1))issues.push("Invalid printed copy limit.");
  for(const key of Object.keys(card))if(!ordinaryFields.has(key))issues.push(`Unsupported definition field ${key}.`);
  if(card.type!=="standard")issues.push("Evolution/replacement host and ownership policies are not executable in this private revision.");
  for(const field of ["abilities","continuous","scaling","scoring","protections"] as const){
    const entries=card[field];
    if(entries!==undefined&&(!Array.isArray(entries)||entries.length>0))issues.push(`${field}: generalized compatibility is not implemented in this revision.`);
  }
  if(card.prerequisite!==undefined)issues.push("Prerequisite/host policy requires separate compatibility review.");
  if(![1,2,3].includes(card.rank)||!Number.isSafeInteger(card.power)||card.power<0||card.power>100000)
    issues.push("Invalid printed rank or power.");
  if(!Array.isArray(card.influence)||card.influence.length>100)issues.push("Invalid bounded influence pattern.");
  else for(const i of card.influence)if(!i||!["expansion","fortification","overthrow"].includes(i.mechanic)||
    !Number.isSafeInteger(i.x)||!Number.isSafeInteger(i.y)||Math.abs(i.x)>100||Math.abs(i.y)>100||
    !Number.isSafeInteger(i.amount)||i.amount<0||i.amount>100)issues.push("Unsupported influence point.");
  return [...new Set(issues)];
}
export function generalizedDeckCapabilityIssues(cards:readonly string[],library:CardLibrary){
  return [...new Set(cards)].flatMap(id=>Object.hasOwn(library,id)?[
    ...(library[id].id===id?[]:[`${id}: definition identity does not match its captured key.`]),
    ...generalizedCardIssues(library[id]).map(reason=>`${library[id].name}: ${reason}`),
  ]:[`${id}: unknown definition.`]);
}
