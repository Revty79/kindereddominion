import type {PoolClient} from "pg";
import type {DB} from "./db";
import type {Actor} from "./auth";
import type {ContentPack,Ruleset} from "../src/content/types";
import {rulesetRefSchema,constructionConfig,constructionBaseIssues,constructionSchema,type DeckRulesetRef} from "../src/content/deck-construction";
import {validateRules} from "../src/content/validation";
import {getDeck} from "./player-routes";
import {validateOwnedDeck} from "./inventory";
import {deckFormat} from "./shop-formats";
import {personalCosmetics} from "./cosmetic-loadout";
import {equippedAppearances,appearanceURL} from "./cosmetic-views";
import {digest} from "./security";
import {reject} from "./errors";
import {ApiError} from "./errors";
import {activeContent} from "./catalog";
import {multiplayerRulesetIssues,multiplayerAuthoringBudget} from "../src/multiplayer/ruleset";
import type {ModelLimits} from "../src/multiplayer/foundation";

export function privateClassicIssues(rule:Ruleset):string[]{
  const issues=constructionBaseIssues(rule.config);
  if(rule.multiplayer)issues.push("This captured multiplayer declaration requires its generalized private adapter.");
  issues.push(...validateRules(rule.config).filter(i=>i.severity==="error").map(i=>i.message));
  if(rule.completion!=="twoPasses")issues.push("This Classic adapter requires the preserved two-pass completion policy.");
  if(rule.config.battlefield.rows!==3||rule.config.battlefield.cols!==5)
    issues.push("Expanded battlefield execution is pending the later private multiplayer checkpoint; Classic currently uses 3 × 5.");
  if(rule.construction){
    const parsed=constructionSchema.safeParse(rule.construction);
    if(!parsed.success)issues.push("The deck construction definition is invalid.");
    else if(parsed.data.execution!=="classic-compatible")issues.push("Generalized execution is not enabled at this checkpoint.");
    else {
      const maximum=parsed.data.size.kind==="exact"?parsed.data.size.count:parsed.data.size.maximum;
      issues.push(...validateRules(constructionConfig(rule.config,parsed.data,maximum)).filter(i=>i.severity==="error").map(i=>i.message));
      if(rule.config.safeguards.maxCards<2*maximum)issues.push("The card safeguard cannot hold both maximum-size decks.");
    }
  }
  return [...new Set(issues)];
}
export function privateRulesetChoices(pack:ContentPack,current=pack,limits:ModelLimits=multiplayerAuthoringBudget){return pack.rulesets.map(rule=>{
  const issues=rule.multiplayer?multiplayerRulesetIssues(rule,limits):privateClassicIssues(rule);
  if(rule.availability==="retired"||current.rulesets.find(r=>r.id===rule.id)?.availability==="retired")issues.push("This ruleset is retired from future match creation. Existing games and ownership remain preserved.");
  return {ref:{contentVersion:pack.id,id:rule.id,revision:rule.revision??1},name:rule.name,description:rule.description,
    configuration:rule.config,construction:rule.construction??null,multiplayer:rule.multiplayer??null,multiplayerEngine:rule.multiplayerEngine??null,availability:rule.availability??"available",supported:issues.length===0,reasons:issues};
});}
export async function privateRuleset(db:DB|PoolClient,value:unknown,options:{generalized?:boolean;limits?:ModelLimits;allowRetired?:boolean}={}){
  const ref=rulesetRefSchema.parse(value),stored=(await db.query("SELECT pack FROM kd.content_version WHERE id=$1 AND channel='official'",[ref.contentVersion])).rows[0];
  if(!stored)reject(400,"ruleset_unavailable","Select a published immutable ruleset; private Studio content is unavailable.");
  const pack=stored.pack as ContentPack,rule=pack.rulesets.find(r=>r.id===ref.id&&(r.revision??1)===ref.revision);
  if(!rule)reject(400,"ruleset_unavailable","The exact published ruleset revision is unavailable.");
  const current=await activeContent(db);
  const retired=rule.availability==="retired"||current.rulesets.find(r=>r.id===rule.id)?.availability==="retired";
  if(retired&&!options.allowRetired)reject(400,"ruleset_retired","This ruleset is retired from future match creation. Existing games remain available.");
  const issues=rule.multiplayer&&options.generalized?multiplayerRulesetIssues(rule,options.limits??multiplayerAuthoringBudget):privateClassicIssues(rule);if(issues.length)reject(400,"unsupported_ruleset",issues.join(" "));
  return {ref,pack,rule,retired};
}
export type PrivateRules=Awaited<ReturnType<typeof privateRuleset>>;

/** The same saved-deck, owned-copy, format and limited-edition authority as solo. */
export async function checkedPrivateDeck(c:PoolClient,actor:Actor,deckId:string,expectedRevision:number,rules:PrivateRules,lock=false){
  const deck=await getDeck(c,deckId,actor.id,lock);
  if(deck.revision!==expectedRevision)reject(409,"stale_deck","The deck changed. Review it again before becoming ready.");
  if(deck.draft||deck.testingAccess)reject(400,"deck_not_ready","Choose a saved legal owned playing deck; private Studio drafts are unavailable.");
  if(deck.rulesetRef&&digest(deck.rulesetRef)!==digest(rules.ref))reject(400,"deck_ruleset_mismatch","Copy this deck into the selected immutable ruleset before using it here.");
  if(rules.rule.construction&&!deck.rulesetRef)reject(400,"deck_ruleset_mismatch","Bind a separate deck copy to this ruleset in Deck Builder.");
  const config=rules.rule.construction?constructionConfig(rules.rule.config,rules.rule.construction,deck.cards.length):structuredClone(rules.rule.config);
  for(const key of ["scoring","mode","deckSize","openingHand","maxCopies"] as const)
    if(deck.config[key]!==config[key])reject(400,"deck_configuration_mismatch","The saved deck's size, opening hand, mode or scoring differs from this ruleset. Prepare a separate compatible copy.");
  const eligibility=await deckFormat(c,deck.cards,rules.pack,config,deck.formatId,actor.id,rules.rule.construction);
  if(eligibility.errors.length)reject(400,"deck_format_ineligible",eligibility.errors.join(" "));
  // A player's stricter pure-Kindred choice remains enforced independently of
  // the match's shared eligibility, so different pure decks can face one another.
  await validateOwnedDeck(c,actor,deck.cards,rules.pack,config.collection==="mixed"?{...config,collection:deck.config.collection}:config,false,false,rules.rule.construction,eligibility.membership);
  const standard=!!eligibility.definition?.standardArtwork,appearances=await equippedAppearances(c,actor.id,standard);
  const presentation={personalCosmetics:await personalCosmetics(c,actor.id,standard),
    cosmetics:Object.fromEntries(Object.entries(appearances).map(([id,value]:[string,any])=>[id,appearanceURL(value.asset.id,value.asset.revision)])),
    appearanceAssets:appearances,rarities:eligibility.rarities,shopVersion:eligibility.shopVersion,formatId:eligibility.formatId};
  return {deck,config,presentation,snapshot:{schema:1,deckId:deck.id,deckRevision:deck.revision,name:deck.name,cards:structuredClone(deck.cards),configuration:config,
    rulesetRef:rules.ref,formatId:eligibility.formatId,shopVersion:eligibility.shopVersion}};
}
export const samePrivateConfig=(a:unknown,b:unknown)=>digest(a)===digest(b);
export type PrivateRulesetRef=DeckRulesetRef;

export async function privateDeckChoices(c:PoolClient,actor:Actor,rules:PrivateRules){
  const decks=(await c.query("SELECT id,name,revision FROM kd.deck WHERE player_id=$1 AND deleted_at IS NULL ORDER BY created_at,id LIMIT 100",[actor.id])).rows,choices=[];
  for(const d of decks){
    try{const checked=await checkedPrivateDeck(c,actor,d.id,d.revision,rules);choices.push({id:d.id,name:d.name,revision:d.revision,count:checked.deck.cards.length,compatible:true,reasons:[]});}
    catch(e){if(!(e instanceof ApiError))throw e;choices.push({id:d.id,name:d.name,revision:d.revision,compatible:false,reasons:[e.message]});}
  }
  return choices;
}
