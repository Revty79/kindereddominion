import {describe,it,expect} from "vitest";
import {currentOwnerContent} from "../src/content/current";
import {initialWorkspace} from "../src/content/baseline";
import {publishRuleset} from "../src/content/rulesets";
import {exportTransfer,parseTransfer,applyImport,validateWorkspace} from "../src/content/transfer";
import {privateAuthoredRuleset} from "./helpers/multiplayer-ruleset";
import {makeMultiplayerScenario,MultiplayerLaboratorySession,laboratoryParticipant} from "../src/sandbox/multiplayer-laboratory";
import {runMultiplayerSimulation,verifyMultiplayerSimulationReport,validateMultiplayerSimulationReport} from "../src/simulation/multiplayer";
import {suggestMultiplayerLaboratoryDeck} from "../src/sandbox/multiplayer-decks";

async function fixture(randomPositions=false){
  let workspace=initialWorkspace();workspace.working={...structuredClone(currentOwnerContent()),id:"working",kind:"draft"};const rule=privateAuthoredRuleset(2,3,5,0);rule.id="private-simulation-transfer";rule.config.collection="mixed";rule.construction!.size={kind:"exact",count:7};rule.construction!.openingHand=2;
  if(randomPositions)rule.multiplayer!.assignment={kind:"deterministic-random",seed:371927};workspace.working.rulesets.push(rule);workspace=publishRuleset(workspace,rule);
  const deck=suggestMultiplayerLaboratoryDeck(workspace.working,rule,{collections:[],rarities:{}}),scenario=await makeMultiplayerScenario(workspace.working,rule,[[...deck],[...deck]],{seed:371927,classification:"production-representative",authoringRevision:workspace.rulesetVersions!.at(-1)});workspace.multiplayerScenarios=[scenario];return {workspace,scenario};
}
const request={count:3,seedStart:0xfffffffe,seedPolicy:"vary-initial" as const,compareStarts:false,maxActions:2000};
describe("isolated multiplayer simulation accounting and existing portable Studio workflows",()=>{
  it("completes seeded AI batches, records participant/card observations and verifies executable examples",async()=>{
    const {scenario}=await fixture(),report=await runMultiplayerSimulation(scenario,request);
    expect(report.completed).toBe(3);expect(report.summaries.map(s=>s.seed)).toEqual([0xfffffffe,0xffffffff,1]);expect(report.examples).toHaveLength(3);
    expect(report.summaries.every(s=>Object.keys(s.cardPlays).length>0&&Object.keys(s.individualPower).length===2)).toBe(true);
    expect(report.competitive).toBe(false);expect(report.rewardsGranted).toBe(false);await verifyMultiplayerSimulationReport(JSON.parse(JSON.stringify(report)));
    const corrupt=structuredClone(report);corrupt.completed++;expect(()=>validateMultiplayerSimulationReport(corrupt)).toThrow(/accounting/);
    const changed=structuredClone(report);changed.examples[0].record.finalSignature="0".repeat(64);await expect(verifyMultiplayerSimulationReport(changed)).rejects.toThrow();
  });
  it("preserves a constructed position and rejects implicit changes to its initial hands",async()=>{
    const {scenario}=await fixture(),session=await MultiplayerLaboratorySession.create(scenario);for(let i=0;i<2;i++)await session.execute(laboratoryParticipant(i),{type:"mulligan",cards:[]});
    const captured=session.capture();await expect(runMultiplayerSimulation(captured,request)).rejects.toThrow(/initial scenario/);
    const report=await runMultiplayerSimulation(captured,{...request,seedPolicy:"captured"});expect(report.completed).toBe(3);expect(new Set(report.summaries.map(s=>s.signature)).size).toBe(1);expect(report.examples).toHaveLength(1);await verifyMultiplayerSimulationReport(report);
  });
  it("compares explicitly artificial starting-position seeds without changing the published declaration",async()=>{
    const {scenario}=await fixture(true),before=JSON.stringify(scenario),report=await runMultiplayerSimulation(scenario,{...request,count:2,compareStarts:true});
    expect(report.completed).toBe(2);expect(JSON.stringify(scenario)).toBe(before);expect(report.examples[0].record.initialization.assignment.seed).toBe(0xfffffffe);await verifyMultiplayerSimulationReport(report);
  });
  it("retains stops and cancellation without manufacturing completed results",async()=>{
    const {scenario}=await fixture(),short=await runMultiplayerSimulation(scenario,{...request,count:1,maxActions:1});expect(short.completed).toBe(0);expect(short.budgetExhausted).toBe(1);await verifyMultiplayerSimulationReport(short);
    const controller=new AbortController();controller.abort();const cancelled=await runMultiplayerSimulation(scenario,request,{signal:controller.signal});expect(cancelled.attempted).toBe(0);expect(cancelled.completed).toBe(0);expect(cancelled.examples).toEqual([]);
  });
  it("exports backups and scenario/report lists through the existing reviewed import protocol",async()=>{
    const {workspace,scenario}=await fixture(),report=await runMultiplayerSimulation(scenario,{...request,count:1});workspace.multiplayerReports=[report];validateWorkspace(workspace);
    const backup=exportTransfer(workspace,"backup");expect(backup.engineVersion).toBe("1.7.0-private.1");const restored=applyImport(initialWorkspace(),parseTransfer(JSON.stringify(backup)),"replace");expect(restored.multiplayerScenarios).toEqual(workspace.multiplayerScenarios);expect(restored.multiplayerReports).toEqual([report]);expect(restored.rulesetVersions).toEqual(workspace.rulesetVersions);
    const scenarios=applyImport(initialWorkspace(),parseTransfer(JSON.stringify(exportTransfer(workspace,"scenarios"))),"replace");expect(scenarios.multiplayerScenarios).toEqual([scenario]);expect(scenarios.rulesetVersions).toEqual(workspace.rulesetVersions);
    const reports=applyImport(initialWorkspace(),parseTransfer(JSON.stringify(exportTransfer(workspace,"reports"))),"replace");expect(reports.multiplayerReports).toEqual([report]);
    expect(()=>applyImport(workspace,exportTransfer(workspace,"scenarios"),"reject")).toThrow(/conflicts/);
    const conflict=structuredClone(workspace);conflict.rulesetVersions![0].name="Conflicting immutable private name";expect(()=>applyImport(conflict,exportTransfer(workspace,"scenarios"),"replace")).toThrow(/immutable/);
  });
});
