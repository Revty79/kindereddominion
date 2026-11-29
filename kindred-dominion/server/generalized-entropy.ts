import crypto from "node:crypto";
import type {PrivateModel} from "../src/multiplayer/foundation";
import type {PrivateDeal} from "../src/multiplayer/engine-v1";

/** Hidden deck permutations are independent of publicly inspectable seat-assignment seeds. */
function privatePermutation(length:number){
  const order=Array.from({length},(_,i)=>i);
  for(let i=length-1;i>0;i--){const j=crypto.randomInt(i+1);[order[i],order[j]]=[order[j],order[i]];}
  return order;
}
/** Called only after roster/deck admission. This plan never comes from a player command. */
export function privateDealsForModel(model:PrivateModel):Record<string,PrivateDeal>{
  return Object.fromEntries(model.participants.map(p=>{
    const policy=model.deckPolicies.find(d=>d.id===p.deckPolicyId)!;
    return [p.id,{instances:p.deck.map(()=>crypto.randomUUID()),initialOrder:privatePermutation(p.deck.length),
      openingOrder:privatePermutation(p.deck.length-policy.openingHand)}];
  }));
}
