import type {DB} from "./db";
import type {Client} from "./economy-assets";
import type {ContentPack,Ruleset} from "../src/content/types";
import {constructionSchema,constructionConfig,constructionBaseIssues,rulesetRefSchema,type DeckRulesetRef} from "../src/content/deck-construction";
import {validateRules} from "../src/content/validation";
import {reject} from "./errors";

export function rulesetChoices(pack:ContentPack){
  return pack.rulesets.filter(rule=>rule.construction).map(rule=>({
    ref:{contentVersion:pack.id,id:rule.id,revision:rule.revision!},name:rule.name,config:rule.config,construction:rule.construction!,
  }));
}
export async function resolveDeckRuleset(db:DB|Client,value:unknown){
  const ref=rulesetRefSchema.parse(value),row=(await db.query("SELECT pack,channel FROM kd.content_version WHERE id=$1",[ref.contentVersion])).rows[0];
  if(!row||row.channel!=="official")reject(400,"ruleset_unavailable","Choose an immutable officially published ruleset; private Studio drafts are unavailable to players.");
  const pack=row.pack as ContentPack,rule=pack.rulesets.find(r=>r.id===ref.id&&r.revision===ref.revision);
  if(!rule?.construction)reject(400,"ruleset_unavailable","The exact ruleset revision is unavailable for deck construction.");
  const construction=constructionSchema.parse(rule.construction);
  const unsupported=constructionBaseIssues(rule.config);if(unsupported.length)reject(400,"unsupported_ruleset",unsupported.join(" "));
  if(validateRules(rule.config).some(i=>i.severity==="error"))reject(400,"unsupported_ruleset","This ruleset's base engine settings are unsupported.");
  const maximum=construction.size.kind==="exact"?construction.size.count:construction.size.maximum;
  if(construction.execution==="classic-compatible"&&rule.config.safeguards.maxCards<2*maximum)
    reject(400,"unsupported_ruleset","The Classic card safeguard cannot hold both maximum-size decks.");
  return {ref,pack,rule,construction};
}
export async function rulesForSavedDeck(db:DB|Client,deck:{rulesetRef?:DeckRulesetRef|null;config:any},fallback:ContentPack){
  if(!deck.rulesetRef)return {pack:fallback,construction:undefined,rule:undefined};
  return resolveDeckRuleset(db,deck.rulesetRef);
}
export function configForRuleset(rule:Ruleset,count:number,input:{scoring:string;mode:string;collection:string}){
  if(input.scoring!==rule.config.scoring||input.mode!==rule.config.mode)
    reject(400,"ruleset_configuration","This ruleset fixes scoring and play mode. Copy to another ruleset to change them.");
  return {...constructionConfig(rule.config,rule.construction!,count),collection:input.collection};
}
export function rulesetPlayIssues(construction:Ruleset["construction"]):string[]{
  return construction?.execution==="generalized-private"?[construction.capability?"Use Private play for this captured multiplayer ruleset. This solo adapter cannot execute it.":"This private generalized ruleset supports deck preparation; its multiplayer execution is not enabled."]:[];
}
