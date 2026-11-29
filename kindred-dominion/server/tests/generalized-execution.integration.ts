import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {readConfig} from "../config";
import {database,target} from "../db";
import {privateDealsForModel} from "../generalized-entropy";
import {validateStoredGeneralizedSnapshot,validateStoredMatchReplay} from "../replay-integrity";
import {readPrivateModel} from "../../src/multiplayer/foundation";
import {createPrivateExecution,executePrivateAction,executionLegalPlays} from "../../src/multiplayer/engine-v1";
import {newPrivateRecord,appendPrivateRecord,readPrivateRecord} from "../../src/multiplayer/replay-v1";
import {executionFixture} from "../../tests/helpers/multiplayer-execution";
import {modelBudget} from "../../tests/helpers/multiplayer-model";
import {createMatch} from "../../src/engine/game";
import {newRecord} from "../../src/replay/record";
import {DEFAULT_CONFIG} from "../../src/engine/config";

const config=readConfig(),pool=database(config),budget={maxRecordBytes:8_000_000,maxActions:2000,model:modelBudget};
beforeAll(async()=>{await target(pool,config);});afterAll(async()=>{await pool.end();});
describe("private generalized entropy and real PostgreSQL JSONB; no networked capacity claim",()=>{
  it("generates opaque card instances and valid independent private permutations",()=>{
    const f=executionFixture(10,10,10),model=readPrivateModel(f.setup.modelJson,modelBudget),first=privateDealsForModel(model),second=privateDealsForModel(model),ids=[...Object.values(first),...Object.values(second)].flatMap(d=>d.instances);
    expect(ids).toHaveLength(300);expect(new Set(ids).size).toBe(300);expect(ids.every(id=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))).toBe(true);
    for(const deal of Object.values(first)){expect([...deal.initialOrder].sort((a,b)=>a-b)).toEqual(Array.from({length:15},(_,i)=>i));expect([...deal.openingOrder].sort((a,b)=>a-b)).toEqual(Array.from({length:10},(_,i)=>i));}
    expect(()=>createPrivateExecution({...f.setup,deals:first})).not.toThrow();
  });
  it("retains exact state and a complete private outcome across actual JSONB normalization",async()=>{
    const f=executionFixture(4,3,5,2),model=readPrivateModel(f.setup.modelJson,modelBudget);f.setup.deals=privateDealsForModel(model);
    let state=createPrivateExecution(f.setup),record=await newPrivateRecord(state);
    for(const p of model.participants){const action={type:"mulligan" as const,cards:[]},next=executePrivateAction(state,p.id,action);record=await appendPrivateRecord(record,state,p.id,action,next);state=next;}
    for(let n=0;n<4;n++){const action=executionLegalPlays(state)[0],next=executePrivateAction(state,state.active,action);record=await appendPrivateRecord(record,state,state.active,action,next);state=next;}
    for(let n=0;state.phase!=="finished"&&n<4;n++){const action={type:"pass" as const},next=executePrivateAction(state,state.active,action);record=await appendPrivateRecord(record,state,state.active,action,next);state=next;}
    expect(state.phase).toBe("finished");const roundtrip=(await pool.query("SELECT $1::jsonb AS document",[JSON.stringify(record)])).rows[0].document;
    const verified=await readPrivateRecord(JSON.stringify(roundtrip),budget);expect(verified.state).toEqual(state);expect(verified.state.result?.eligibility).toBe("private-development");
    const materialized=(await pool.query("SELECT $1::jsonb AS state",[JSON.stringify(state)])).rows[0].state,
      row={state:materialized,record:roundtrip,revision:state.revision,status:state.phase,result:state.result,engine_version:state.engineVersion,engine_family:state.family,opponent_type:"participants"};
    expect((await validateStoredGeneralizedSnapshot(row)).engineComplete).toBe(true);
    await expect(validateStoredGeneralizedSnapshot({...row,result:{winner:"fabricated"}})).rejects.toThrow(/state\/result/);
    await expect(validateStoredGeneralizedSnapshot({...row,opponent_type:"computer"})).rejects.toThrow(/metadata/);
    const huge=structuredClone(row);huge.state.initialization.topology.rows=1000000000;huge.record.initialization.topology.rows=1000000000;
    await expect(validateStoredGeneralizedSnapshot(huge)).rejects.toThrow(/materialized battlefield/);
  });
  it("keeps the Classic restore branch independent of newer schema tables and rejects unknown families",async()=>{
    const f=executionFixture(),decks=f.input.participants.map(p=>[...p.deck]) as [string[],string[]],state=createMatch(decks,f.library,{...structuredClone(DEFAULT_CONFIG),collection:"Nature"},14,0),record=newRecord(state,f.library,decks);
    const withoutNewerTables={query:()=>{throw Error("A historical Classic record must not query newer schema tables.");}};
    expect((await validateStoredMatchReplay(withoutNewerTables,{id:"unused-no-query-for-classic",record})).family).toBe("classic");
    await expect(validateStoredMatchReplay(pool,{id:"unused",record:{...record,family:"unavailable"}})).rejects.toThrow(/Unknown stored replay family/);
  });
});
