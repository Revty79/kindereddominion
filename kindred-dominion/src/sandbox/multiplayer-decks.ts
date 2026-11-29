import type {ContentPack,Ruleset} from "../content/types";
import {constructionIssues,constructionBounds} from "../content/deck-construction";
import {libraryOf} from "../content/validation";
import type {LaboratoryEligibility} from "./multiplayer-laboratory";

/** Explicit private fixture suggestion; the shared validator makes the final decision. */
export function suggestMultiplayerLaboratoryDeck(content:ContentPack,rule:Ruleset,eligibility:LaboratoryEligibility):string[]{
  if(!rule.construction||!rule.multiplayer)throw Error("Choose a captured multiplayer construction policy.");
  const policy=rule.construction,target=constructionBounds(policy).minimum,library=libraryOf(content),partial={...policy,size:{kind:"range" as const,minimum:1,maximum:target},openingHand:1},
    groups=policy.mixed?["mixed"]:[...new Set(content.cards.map(c=>c.kindred))];
  for(const kindred of groups){const deck:string[]=[],candidates=content.cards.filter(c=>kindred==="mixed"||c.kindred===kindred).sort((a,b)=>a.rank-b.rank);
    for(let pass=0;pass<target&&deck.length<target;pass++){let added=false;for(const c of candidates){if(!constructionIssues([...deck,c.id],library,rule.config,partial,eligibility).length){deck.push(c.id);added=true;if(deck.length===target)break;}}if(!added)break;}
    if(!constructionIssues(deck,library,rule.config,policy,eligibility).length)return deck;
  }
  throw Error("No simple supported fixture fills this policy. Review eligibility and copy limits, or choose explicit independent test decks. No cards were granted.");
}
