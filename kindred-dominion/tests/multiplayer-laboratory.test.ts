import {describe,it,expect} from "vitest";
import {currentOwnerContent} from "../src/content/current";
import {publishRuleset} from "../src/content/rulesets";
import type {Workspace} from "../src/content/types";
import {privateAuthoredRuleset} from "./helpers/multiplayer-ruleset";
import {executionFixture} from "./helpers/multiplayer-execution";
import {makeMultiplayerScenario,MultiplayerLaboratorySession,multiplayerRegression,simulateMultiplayerScenario,laboratoryParticipant,validateMultiplayerScenario} from "../src/sandbox/multiplayer-laboratory";
import {executionLegalPlays} from "../src/multiplayer/engine-v1";
import {executionSignature,readPrivateRecord} from "../src/multiplayer/replay-v1";
import {multiplayerAuthoringBudget} from "../src/multiplayer/ruleset";
import {participantObservation} from "../src/multiplayer/observation-v1";
import {constructionIssues} from "../src/content/deck-construction";
import {libraryOf} from "../src/content/validation";

async function fixture(options:{representative?:boolean;size?:number;opening?:number;shuffle?:boolean}={}){
  const pack=structuredClone(currentOwnerContent()),rule=privateAuthoredRuleset();pack.id="private-laboratory-fixture";pack.kind="draft";
  if(options.size)rule.construction!.size={kind:"exact",count:options.size};if(options.opening)rule.construction!.openingHand=options.opening;
  pack.rulesets.push(rule);const versions=publishRuleset({working:pack,rulesetVersions:[]} as unknown as Workspace,rule).rulesetVersions!;
  const cards=executionFixture().input.participants[0].deck.slice(0,options.size??15),scenario=await makeMultiplayerScenario(pack,rule,Array.from({length:4},()=>[...cards]),{
    seed:371927,shuffle:options.shuffle??true,classification:options.representative?"production-representative":"artificial",authoringRevision:options.representative?versions[0]:undefined});
  return {pack,rule,scenario};
}
describe("private multiplayer Laboratory uses the real executor and immutable scenario snapshots",()=>{
  it("shares engine capability validation with existing construction without restricting old preparation policies",()=>{
    const {setup,input}=executionFixture(),rule=privateAuthoredRuleset(),cards=[...input.participants[0].deck];cards[0]="n006";
    expect(constructionIssues(cards,setup.library,rule.config,rule.construction!).some(e=>e.includes("abilities"))).toBe(true);
    const old={...rule.construction!,capability:undefined};expect(constructionIssues(cards,setup.library,rule.config,old)).toEqual([]);
  });
  it("builds a representative variable-deck scenario through the shared construction policy",async()=>{
    const {scenario}=await fixture({representative:true,size:7,opening:2}),session=await MultiplayerLaboratorySession.create(scenario);
    expect(session.state.participants[laboratoryParticipant(0)].hand).toHaveLength(2);expect(Object.keys(session.state.cards)).toHaveLength(28);
    const bad=structuredClone(scenario);bad.decks[0].pop();await expect(MultiplayerLaboratorySession.create(bad)).rejects.toThrow(/7 cards/);
    const override=structuredClone(scenario);override.openingHands=[1,1,1,1];expect(()=>validateMultiplayerScenario(override)).toThrow(/artificial/);
  });
  it("captures legal construction, replays its starting position and verifies a real intended placement",async()=>{
    const {scenario}=await fixture({representative:true}),session=await MultiplayerLaboratorySession.create(scenario);
    for(let slot=0;slot<4;slot++)await session.execute(laboratoryParticipant(slot),{type:"mulligan",cards:[]});
    const saved=session.capture(),move=executionLegalPlays(session.state)[0];saved.intended={actor:session.state.active,action:move};
    const result=await multiplayerRegression(saved);expect(result.passed).toBe(true);expect(result.placements).toBe(1);expect(result.coveredRules).toEqual([scenario.rule.id]);expect(result.rewardsGranted).toBe(false);
    saved.expected={stateSignature:result.stateSignature,phase:"playing",minimumPlacements:1};expect((await multiplayerRegression(saved)).passed).toBe(true);
    const imported=JSON.parse(JSON.stringify(saved));expect((await multiplayerRegression(imported)).stateSignature).toBe(result.stateSignature);
    imported.expected.minimumPlacements=2;expect((await multiplayerRegression(imported)).passed).toBe(false);
    const before=await MultiplayerLaboratorySession.create(saved);expect(await executionSignature(before.state)).toBe(await executionSignature(session.state));
  });
  it("keeps participant previews closed and rejects foreign-hand actions in an artificial fixture",async()=>{
    const {scenario}=await fixture(),session=await MultiplayerLaboratorySession.create(scenario),a=laboratoryParticipant(0),b=laboratoryParticipant(1),view=participantObservation(session.state,a);
    expect(view.ownHand.map(c=>c.id)).toEqual([...session.state.participants[a].hand]);expect(JSON.stringify(view)).not.toContain(session.state.participants[b].hand[0]);
    await expect(session.execute(a,{type:"mulligan",cards:[session.state.participants[b].hand[0]]})).rejects.toThrow();expect(session.state.revision).toBe(0);
  });
  it("allows explicitly artificial hands without mutating the authored rule or source pack",async()=>{
    const {pack,rule}=await fixture(),before=JSON.stringify({pack,rule}),cards=executionFixture().input.participants[0].deck;
    const scenario=await makeMultiplayerScenario(pack,rule,Array.from({length:4},()=>[...cards]),{openingHands:[3,4,5,2],classification:"artificial",shuffle:false});
    const session=await MultiplayerLaboratorySession.create(scenario);expect(Object.values(session.state.participants).map(p=>p.hand.length)).toEqual([3,4,5,2]);
    expect(session.state.participants[laboratoryParticipant(0)].hand[0]).toBe("lab:lab-slot:0:0");expect(JSON.stringify({pack,rule})).toBe(before);
  });
  it("rejects concurrent laboratory actions without losing an accepted revision",async()=>{
    const {scenario}=await fixture(),session=await MultiplayerLaboratorySession.create(scenario),a=laboratoryParticipant(0),b=laboratoryParticipant(1);
    const results=await Promise.allSettled([session.execute(a,{type:"mulligan",cards:[]}),session.execute(b,{type:"mulligan",cards:[]})]);
    expect(results.map(r=>r.status)).toEqual(["fulfilled","rejected"]);expect(session.state.revision).toBe(1);expect(session.record.actions).toHaveLength(1);
    await session.execute(b,{type:"mulligan",cards:[]});expect(session.state.revision).toBe(2);expect(session.state.participants[a].openingDone&&session.state.participants[b].openingDone).toBe(true);
  });
  it("finishes repeatable AI simulations and verifies the full private diagnostic replay",async()=>{
    const {scenario}=await fixture(),a=await simulateMultiplayerScenario(scenario),b=await simulateMultiplayerScenario(scenario);
    expect(a.completed).toBe(true);expect(a.placements).toBeGreaterThan(0);expect(a.signature).toBe(b.signature);expect(a.result).toEqual(b.result);expect(a.rewardsGranted).toBe(false);
    const replay=await readPrivateRecord(JSON.stringify(a.record),{maxRecordBytes:16000000,maxActions:2000,model:multiplayerAuthoringBudget});expect(replay.state.phase).toBe("finished");
  });
  it("honors cancellation and bounded work without inventing a completed outcome",async()=>{
    const {scenario}=await fixture(),short=await simulateMultiplayerScenario(scenario,{maxActions:1});expect(short.completed).toBe(false);expect(short.result).toBeNull();
    const controller=new AbortController();controller.abort();const cancelled=await simulateMultiplayerScenario(scenario,{signal:controller.signal});expect(cancelled.cancelled).toBe(true);expect(cancelled.actions).toBe(0);
  });
  it("rejects corrupt content, unsafe keys and unsupported definitions rather than dropping mechanics",async()=>{
    const {scenario}=await fixture(),bad=structuredClone(scenario);bad.content.cards[0].power++;await expect(MultiplayerLaboratorySession.create(bad)).rejects.toThrow(/checksum/);
    const unsafe=JSON.parse(JSON.stringify(scenario));unsafe.expected=JSON.parse('{"__proto__":{"admin":true}}');expect(()=>validateMultiplayerScenario(unsafe)).toThrow(/Unsafe/);
    const unsupported=structuredClone(scenario);unsupported.decks[0][0]="n006";await expect(MultiplayerLaboratorySession.create(unsupported)).rejects.toThrow(/compatibility/);
    const stale=structuredClone(scenario);stale.rule.multiplayer!.policy.turnOrder.reverse();expect(()=>validateMultiplayerScenario(stale)).toThrow(/differs/);
  });
});
