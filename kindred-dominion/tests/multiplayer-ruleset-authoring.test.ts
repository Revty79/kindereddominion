import {describe,it,expect} from "vitest";
import {currentOwnerContent} from "../src/content/current";
import {validatePack} from "../src/content/validation";
import {publishRuleset,preserveRulesetVersions} from "../src/content/rulesets";
import {multiplayerRulesetIssues,multiplayerAuthoringBudget} from "../src/multiplayer/ruleset";
import {privateExecutionTemplate} from "./helpers/private-execution-template";
import type {Ruleset,Workspace} from "../src/content/types";

import {privateAuthoredRuleset as rule} from "./helpers/multiplayer-ruleset";
describe("one content ruleset with a versioned private multiplayer declaration",()=>{
  it.each([[2,3,5,0],[4,3,5,2],[6,5,9,0],[10,10,10,0],[20,15,15,0]])("validates %i participants on %ix%i with %i teams as private authoring only",(n,rows,cols,teams)=>{
    const r=rule(n,rows,cols,teams),pack=structuredClone(currentOwnerContent());pack.rulesets.push(r);
    expect(multiplayerRulesetIssues(r)).toEqual([]);expect(validatePack(pack).filter(i=>i.severity==="error")).toEqual([]);
  });
  it("keeps the complete founding catalog valid and Classic declarations unchanged",()=>{
    const pack=currentOwnerContent(),before=JSON.stringify(pack);for(const r of pack.rulesets)expect(multiplayerRulesetIssues(r)).toEqual([]);
    expect(validatePack(pack).filter(i=>i.severity==="error")).toEqual([]);expect(JSON.stringify(pack)).toBe(before);
  });
  it("rejects unsupported policies, malformed declarations, legacy completion and construction mismatch",()=>{
    const r=rule();expect(multiplayerRulesetIssues({...r,completion:"twoPasses"})).not.toEqual([]);
    expect(multiplayerRulesetIssues({...r,multiplayer:undefined})).not.toEqual([]);
    expect(multiplayerRulesetIssues({...r,construction:undefined})).not.toEqual([]);
    expect(multiplayerRulesetIssues({...r,multiplayerEngine:"unknown"})).not.toEqual([]);
    expect(multiplayerRulesetIssues({...r,multiplayer:null as any})).not.toEqual([]);
    const bad=structuredClone(r);(bad.multiplayer!.policy as any).timing="timed-v1";expect(multiplayerRulesetIssues(bad)).not.toEqual([]);
    const unknown=structuredClone(r);(unknown.multiplayer as any).script="arbitrary";expect(multiplayerRulesetIssues(unknown)).not.toEqual([]);
    const pack=structuredClone(currentOwnerContent());pack.rulesets.push({...r,privateNotes:"Private author fixture note"} as typeof r);expect(validatePack(pack).some(i=>i.path.endsWith(".privateNotes")&&i.severity==="error")).toBe(true);
  });
  it("uses caller admission budgets without rewriting an accepted declaration",()=>{
    const r=rule(10,10,10,0),before=JSON.stringify(r);
    expect(multiplayerRulesetIssues(r,{...multiplayerAuthoringBudget,maxParticipants:4})).not.toEqual([]);
    expect(multiplayerRulesetIssues(r,{...multiplayerAuthoringBudget,maxTotalCards:149})).not.toEqual([]);
    expect(multiplayerRulesetIssues(r)).toEqual([]);expect(JSON.stringify(r)).toBe(before);
  });
  it("preserves complete immutable private revisions across later topology and availability changes",()=>{
    const r=rule(),w={working:currentOwnerContent(),rulesetVersions:[]} as unknown as Workspace;
    const first=publishRuleset(w,r,"2026-11-29T00:00:00.000Z"),changed={...r,multiplayer:privateExecutionTemplate(6,5,9,0),availability:"retired" as const},second=publishRuleset(first,changed,"2026-11-29T00:01:00.000Z");
    expect(second.rulesetVersions![0]).toEqual(first.rulesetVersions![0]);expect(second.rulesetVersions![1].multiplayer!.participantCount).toBe(6);
    expect(second.rulesetVersions![1].availability).toBe("retired");expect(()=>publishRuleset(second,changed)).toThrow(/already/);
    const corrupt=structuredClone(second);corrupt.rulesetVersions![0].multiplayer!.topology.starts[0].tokens=2;
    expect(()=>preserveRulesetVersions(second,corrupt)).toThrow(/immutable/);
  });
});
