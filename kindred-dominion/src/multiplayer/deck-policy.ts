/** Private deck-policy rehearsal. Existing live inventory/format validation remains authoritative. */
import {formatIssues,type EligibilityCatalog} from "../content/eligibility";
import {gameplayId} from "../engine/identity";
import type {CardLibrary} from "../engine/types";
import {deckPolicySchema,sizePermits,type DeckPolicy, type ModelLimits} from "./foundation";

export type DeckSnapshot = {
  contentVersion:string;
  library:CardLibrary;
  eligibility:EligibilityCatalog;
  // Same canonical gameplay identity quantities as inventory. Never grant/reserve copies here.
  owned:ReadonlyMap<string,number>;
};

export function inspectPrivateDeck(cards:readonly string[],input:DeckPolicy,snapshot:DeckSnapshot,
  expected:{contentVersion:string;eligibilityVersion:string|null},limits:Pick<ModelLimits,"maxDeckSize">):string[]{
  if(!Number.isSafeInteger(limits.maxDeckSize)||limits.maxDeckSize<1)throw Error("Invalid deck workload budget.");
  if(cards.length>limits.maxDeckSize)return ["Deck exceeds operational size budget."];
  const policy=deckPolicySchema.parse(input),errors:string[]=[];
  const maximum=policy.size.kind==="exact"?policy.size.count:policy.size.maximum;
  if(maximum>limits.maxDeckSize)return ["Deck policy exceeds operational size budget."];
  if(snapshot.contentVersion!==expected.contentVersion||snapshot.eligibility.version!==expected.eligibilityVersion)
    return ["Content or eligibility snapshot revision differs from the pinned model."];
  if(!sizePermits(policy,cards.length))errors.push("Deck size is outside its ruleset policy.");
  const counts=new Map<string,number>(),limitsByIdentity=new Map<string,number>();
  for(const definition of Object.values(snapshot.library)){
    const identity=gameplayId(definition),cap=Math.min(policy.maxCopies,definition.maxCopies??policy.maxCopies,policy.cardLimits[identity]??policy.maxCopies);
    limitsByIdentity.set(identity,Math.min(limitsByIdentity.get(identity)??cap,cap));
  }
  for(const id of cards){
    if(!Object.hasOwn(snapshot.library,id)){errors.push(`${id}: unknown definition.`);continue;}
    const identity=gameplayId(snapshot.library[id]);counts.set(identity,(counts.get(identity)??0)+1);
  }
  for(const [identity,count]of counts){
    if(count>limitsByIdentity.get(identity)!)errors.push(`${identity}: copy limit exceeded.`);
    const owned=snapshot.owned.get(identity)??0;
    if(!Number.isSafeInteger(owned)||owned<0||count>owned)errors.push(`${identity}: insufficient authoritative owned copies.`);
    if(snapshot.eligibility.retired.includes(identity))errors.push(`${identity}: retired identity.`);
  }
  if(policy.formatId!==null){
    const format=snapshot.eligibility.formats.find(f=>f.id===policy.formatId);
    if(!format)errors.push("Pinned playing format is unavailable.");
    else{
      // Only the deck-size check is adapted to the already-validated exact/range policy.
      // Collection/rarity/Kindred/pool membership and exclusions use the shared service.
      errors.push(...formatIssues([...cards],snapshot.library,{...format,deckSize:cards.length},snapshot.eligibility));
      // Shared format copies count definition IDs; also enforce across artwork variants.
      for(const [identity,count]of counts){
        const variants=Object.values(snapshot.library).filter(c=>gameplayId(c)===identity);
        const cap=Math.min(format.maxCopies,...variants.map(c=>format.cardLimits[c.id]??format.maxCopies));
        if(count>cap)errors.push(`${identity}: format copy limit exceeded.`);
      }
    }
  }
  return [...new Set(errors)];
}
