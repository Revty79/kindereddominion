import type {PoolClient} from "pg";
import type {ContentPack} from "../src/content/types";
import type {BackendConfig} from "./config";
import {multiplayerRulesetIssues,multiplayerAuthoringBudget} from "../src/multiplayer/ruleset";
import {selectedConfiguration} from "./configuration";
import {reject} from "./errors";
import {constructionBaseIssues} from "../src/content/deck-construction";

/** Only explicitly selected declarations are subject to new admission settings. */
export function validatePublicationRulesets(pack:ContentPack,ids:readonly string[],config:BackendConfig){
  for(const id of ids){
    const rule=pack.rulesets.find(r=>r.id===id);if(!rule)reject(400,"ruleset_missing","A selected ruleset is absent from this immutable content revision.");
    const baseIssues=constructionBaseIssues(rule.config);if(baseIssues.length)reject(400,"ruleset_dependencies",baseIssues.join(" "));
    if(rule.multiplayer){const issues=multiplayerRulesetIssues(rule,rule.availability==="retired"?multiplayerAuthoringBudget:config.privateModelLimits);
      if(issues.length)reject(400,"ruleset_dependencies",issues.join(" "));
    }
  }
}
/** Called after the existing coordinated configuration publishers, inside their transaction. */
export async function requirePublicationRulesetDependencies(c:PoolClient,pack:ContentPack,ids:readonly string[]){
  const required=[...new Set(pack.rulesets.filter(r=>ids.includes(r.id)&&r.availability!=="retired").flatMap(r=>r.construction?.collections??[]))];
  if(!required.length)return;
  const shop=await selectedConfiguration(c,"shop"),available=new Set((shop?.document.collections??[]).filter((r:any)=>r.status==="published").map((r:any)=>r.id));
  if(required.some(id=>!available.has(id)))reject(400,"ruleset_collection_dependency","A ruleset requires a published acquisition collection. Include its reviewed Shop draft in the same release or correct the restriction.");
}
