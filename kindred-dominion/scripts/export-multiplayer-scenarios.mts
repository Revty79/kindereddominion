/** Reproducible artificial engine fixtures. Never exports an account or live match. */
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {executionFixture} from "../tests/helpers/multiplayer-execution";
import {createPrivateExecution,executePrivateAction,executionLegalPlays,type ExecutionAction} from "../src/multiplayer/engine-v1";
import {newPrivateRecord,appendPrivateRecord,readPrivateRecord,executionSignature} from "../src/multiplayer/replay-v1";

const directory=".local/v17ik/scenarios";
await fs.mkdir(directory,{recursive:true});
const summaries=[];
for(const [count,rows,cols,teams] of [[2,3,5,0],[4,3,5,2],[4,5,9,2],[6,5,9,0],[10,10,10,0],[20,15,15,0]]){
  const {setup}=executionFixture(count,rows,cols,teams);
  let state=createPrivateExecution(setup),record=await newPrivateRecord(state),placements=0;
  async function act(actor:string,action:ExecutionAction){
    const next=executePrivateAction(state,actor,action);
    record=await appendPrivateRecord(record,state,actor,action,next);state=next;
  }
  for(const p of state.initialization.model.participants)await act(p.id,{type:"mulligan",cards:[]});
  for(let steps=0;state.phase!=="finished"&&steps<2000;steps++){
    const action=executionLegalPlays(state)[0];if(action)placements++;
    await act(state.active,action??{type:"pass"});
  }
  assert.equal(state.phase,"finished");assert.ok(placements>0);
  const budget={maxRecordBytes:16*1024*1024,maxActions:2000,model:setup.limits};
  const replay=await readPrivateRecord(JSON.stringify(record),budget);
  assert.equal(await executionSignature(replay.state),await executionSignature(state));
  const summary={classification:"artificial-private-simulation",participants:count,rows,cols,teams,placements,
    actions:record.actions.length,finalSignature:record.finalSignature,result:state.result,
    browserEvidence:false,capacityGuarantee:false,rewardsGranted:false};
  const file=`${directory}/${count}-participants-${rows}x${cols}-${teams}-teams.json`;
  await fs.writeFile(file,JSON.stringify({summary,budget,record},null,2));summaries.push({...summary,file});
}
await fs.writeFile(directory+"/index.json",JSON.stringify(summaries,null,2));
console.log(JSON.stringify({artificialExports:summaries.length,deterministicReplayVerified:true,privateDirectory:directory,liveMatchesExported:0}));
