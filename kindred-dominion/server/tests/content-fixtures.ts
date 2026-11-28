import type {DB} from "../db";
import type {ContentPack} from "../../src/content/types";
import {gameplayFingerprint,gameplayId} from "../../src/engine/identity";

// Integration suites share a disposable catalog. Earlier immutable-revision tests
// can advance a founder's definition. Follow the existing limited/economy fixture
// publication pattern when explicitly reviewing a new package of original stats;
// never rewrite old definitions or weaken the production revision validator.
export async function reviewedFixtureRevisions(pool:DB,source:ContentPack):Promise<ContentPack>{
  const pack=structuredClone(source),latest=(await pool.query(
    "SELECT DISTINCT ON(card_id) card_id,definition_revision,definition FROM kd.card_revision WHERE card_id=ANY($1::text[]) ORDER BY card_id,definition_revision DESC",
    [pack.cards.map(gameplayId)],
  )).rows;
  for(const card of pack.cards){
    const prior=latest.find(r=>r.card_id===gameplayId(card));
    if(prior&&card.collectible)card.collectible.definitionRevision=Math.max(card.collectible.definitionRevision,
      prior.definition_revision+(gameplayFingerprint(prior.definition)===gameplayFingerprint(card)?0:1));
  }
  return pack;
}
