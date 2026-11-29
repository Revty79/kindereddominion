import {describe,it,expect} from "vitest";
import {createPrivateExecution,executePrivateAction,executionLegalPlays,type ExecutionAction} from "../src/multiplayer/engine-v1";
import {executionCanonical,executionSignature,newPrivateRecord,appendPrivateRecord,readPrivateRecord,privateReplayAt} from "../src/multiplayer/replay-v1";
import {executionFixture} from "./helpers/multiplayer-execution";
import {modelBudget} from "./helpers/multiplayer-model";

const budget={maxRecordBytes:8_000_000,maxActions:2000,model:modelBudget};
async function recorded(){
  let state=createPrivateExecution(executionFixture(4,3,5,2).setup),record=await newPrivateRecord(state);
  async function command(actor:string,action:ExecutionAction){const next=executePrivateAction(state,actor,action);record=await appendPrivateRecord(record,state,actor,action,next);state=next;}
  for(const p of state.initialization.model.participants)await command(p.id,{type:"mulligan",cards:[]});
  for(let n=0;n<4;n++)await command(state.active,executionLegalPlays(state)[0]);
  for(let n=0;state.phase!=="finished"&&n<4;n++)await command(state.active,{type:"pass"});
  expect(state.phase).toBe("finished");return {state,record};
}
describe("private generalized SHA256 record integrity",()=>{
  it("replays a complete team outcome and navigates its original initialization",async()=>{
    const {state,record}=await recorded(),json=JSON.stringify(record),verified=await readPrivateRecord(json,budget);
    expect(verified.state).toEqual(state);expect(verified.record.finalResult?.eligibility).toBe("private-development");
    expect((await privateReplayAt(json,0,budget)).phase).toBe("mulligan");expect(await privateReplayAt(json,record.actions.length,budget)).toEqual(state);
    await expect(privateReplayAt(json,record.actions.length+1,budget)).rejects.toThrow(/outside/);
  });
  it("survives JSONB-style object-key normalization without changing array or action order",async()=>{
    const {record,state}=await recorded(),normalized=executionCanonical(record);expect((await readPrivateRecord(normalized,budget)).state).toEqual(state);
    expect(await executionSignature({b:2,a:1})).toBe(await executionSignature({a:1,b:2}));expect(await executionSignature([1,2])).not.toBe(await executionSignature([2,1]));
  });
  it("rejects modified outcomes, action order and immutable definitions",async()=>{
    const {record}=await recorded(),outcome=JSON.parse(JSON.stringify(record));outcome.finalResult.winner="fabricated";await expect(readPrivateRecord(JSON.stringify(outcome),budget)).rejects.toThrow(/result diverged/);
    const actions=JSON.parse(JSON.stringify(record));[actions.actions[0],actions.actions[1]]=[actions.actions[1],actions.actions[0]];await expect(readPrivateRecord(JSON.stringify(actions),budget)).rejects.toThrow(/checksum/);
    const definition=JSON.parse(JSON.stringify(record));definition.definitions.n001.power++;await expect(readPrivateRecord(JSON.stringify(definition),budget)).rejects.toThrow(/initialization\/checksum/);
  });
  it("rejects unsupported versions, lost history and falsified initial signatures",async()=>{
    const {record}=await recorded(),version={...record,engineVersion:"unavailable"};await expect(readPrivateRecord(JSON.stringify(version),budget)).rejects.toThrow();
    await expect(readPrivateRecord(JSON.stringify({...record,initialSignature:"0".repeat(64)}),budget)).rejects.toThrow(/initialization\/checksum/);
    await expect(readPrivateRecord(JSON.stringify({...record,actions:record.actions.slice(0,-1)}),budget)).rejects.toThrow(/final result/);
  });
  it("does not append onto a mismatched state or mutate an accepted source record",async()=>{
    const state=createPrivateExecution(executionFixture().setup),record=await newPrivateRecord(state),next=executePrivateAction(state,"p-0",{type:"mulligan",cards:[]});
    const saved=await appendPrivateRecord(record,state,"p-0",{type:"mulligan",cards:[]},next);expect(record.actions).toHaveLength(0);expect(saved.actions).toHaveLength(1);expect(Object.isFrozen(saved.actions)).toBe(true);
    await expect(appendPrivateRecord(saved,state,"p-0",{type:"mulligan",cards:[]},next)).rejects.toThrow(/continue/);
  });
  it("enforces caller replay budgets and rejects non-JSON/nonfinite checksum inputs",async()=>{
    const {record}=await recorded(),json=JSON.stringify(record);await expect(readPrivateRecord(json,{...budget,maxRecordBytes:20})).rejects.toThrow(/byte budget/);
    await expect(readPrivateRecord(json,{...budget,maxActions:1})).rejects.toThrow();expect(()=>executionCanonical(NaN)).toThrow(/nonfinite/);expect(()=>executionCanonical(undefined)).toThrow(/non-JSON/);
  });
});
