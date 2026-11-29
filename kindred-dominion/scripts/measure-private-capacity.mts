/** Reproducible diagnostic workloads. No database, accounts, rewards or hosted access. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {performance} from "node:perf_hooks";
import {execFileSync} from "node:child_process";
import {currentOwnerContent} from "../src/content/current";
import {DEFAULT_CONFIG} from "../src/engine/config";
import {emptyScenario,addInstance,validateScenario} from "../src/sandbox/scenario";
import {LaboratorySession,laboratoryMetadata,exportRegression} from "../src/sandbox/laboratory";
import {signature,validateRecord,replayAt} from "../src/replay/record";
import {makeMultiplayerScenario,simulateMultiplayerScenario} from "../src/sandbox/multiplayer-laboratory";
import {suggestMultiplayerLaboratoryDeck} from "../src/sandbox/multiplayer-decks";
import {privateAuthoredRuleset} from "../tests/helpers/multiplayer-ruleset";
import {multiplayerAuthoringBudget} from "../src/multiplayer/ruleset";
import {readPrivateRecord} from "../src/multiplayer/replay-v1";

const directory=path.resolve(process.argv[2]??".local/v17pq/diagnostic-workloads"),relative=path.relative(path.resolve(".local"),directory);
if(relative.startsWith("..")||path.isAbsolute(relative))throw Error("Diagnostic output must remain in ignored .local storage.");fs.mkdirSync(directory,{recursive:true});
const content=currentOwnerContent(),contentChecksum=()=>createHash("sha256").update(JSON.stringify(content)).digest("hex"),original=contentChecksum(),durations:number[]=[],distribution=(v:number[])=>{const a=[...v].sort((a,b)=>a-b);return {samples:a.length,min:a[0],p50:a[Math.ceil(a.length*.5)-1],p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1)};};
let scenario=emptyScenario(content,{...structuredClone(DEFAULT_CONFIG),mode:"free"},"Artificial dense Classic overlapping ability investigation");scenario.description="Private artificial 14-creature battlefield. Four enemy Porcupines, allied Ravens and vulnerable creatures exercise existing weakening, destruction and reaction abilities; no changed card definitions or approved competitive format.";
for(let row=0;row<3;row++)for(let col=0;col<5;col++){
 if(row===1&&col===2)continue;const neighbor=Math.abs(row-1)+Math.abs(col-2)===1,diagonal=Math.abs(row-1)===1&&Math.abs(col-2)===1;
 scenario.state=addInstance(scenario.state,neighbor?"n011":diagonal?"n012":"n001",neighbor?1:0,"battlefield",{row,col});
}
for(const cell of scenario.state.board){cell.owner=cell.creature?scenario.state.cards[cell.creature].owner:0;cell.tokens=DEFAULT_CONFIG.battlefield.maxTokens;}
scenario.state=addInstance(scenario.state,"n019",0,"hand");const action={type:"play" as const,player:0 as const,card:`c${scenario.state.nextCard-1}`,row:1,col:2};scenario.laboratory={...laboratoryMetadata(content,scenario.state.seed),reference:"V1.7P-Q isolated dense ability measurement",intendedAction:action};
assert.deepEqual(validateScenario(scenario).filter(i=>i.severity==="error"),[]);let final:LaboratorySession|undefined;
for(let n=0;n<30;n++){const session=new LaboratorySession(scenario),start=performance.now();session.execute(action);durations.push(performance.now()-start);validateRecord(session.record);assert.equal(signature(replayAt(session.record,1).state),signature(session.state));final=session;}
const view=final!.view(),categories:Record<string,number>={};for(const event of view.resolution?.events??[])for(const effect of event.effects??[])categories[effect.category]=(categories[effect.category]??0)+1;fs.writeFileSync(path.join(directory,"dense-effects.json"),JSON.stringify({categories,events:view.resolution?.events.map(e=>({kind:e.kind,caption:e.caption})),survivors:final!.state.board.filter(c=>c.creature).length},null,2));assert.ok((categories.power??0)>=4);assert.ok((categories.destruction??0)>=2);assert.ok(final!.state.board.filter(c=>c.creature).length<15);assert.equal(contentChecksum(),original);
fs.writeFileSync(path.join(directory,"dense-classic-regression.json"),JSON.stringify(exportRegression(scenario),null,2));fs.writeFileSync(path.join(directory,"dense-classic-record.json"),JSON.stringify(final!.record,null,2));
const dense={classification:"artificial-original-Classic-laboratory-diagnostic",initialCreatures:14,initialDefinitions:150,actions:1,repetitions:30,abilityAndTurnResolutionMilliseconds:distribution(durations),effects:categories,resolutionTruncated:view.resolution?.truncated??false,deterministicReplay:true,printedDefinitionsUnchanged:true};
const models=[];
for(const [count,rows,cols]of [[2,3,5],[4,3,7],[4,5,7],[6,5,9],[10,10,10],[20,15,15]]){
 const pack=structuredClone(content);pack.id="capacity-private-diagnostic";pack.kind="draft";const rule=privateAuthoredRuleset(count,rows,cols,count===4?2:0);pack.rulesets.push(rule);const deck=suggestMultiplayerLaboratoryDeck(pack,rule,{collections:[],rarities:{}}),made=performance.now(),fixture=await makeMultiplayerScenario(pack,rule,Array.from({length:count},()=>[...deck]),{seed:371927,classification:"artificial"}),constructionMilliseconds=performance.now()-made,start=performance.now(),result=await simulateMultiplayerScenario(fixture,{maxActions:5000});assert.equal(result.completed,true);
 const executionMilliseconds=performance.now()-start,replayStart=performance.now();await readPrivateRecord(JSON.stringify(result.record),{maxRecordBytes:16000000,maxActions:5000,model:multiplayerAuthoringBudget});const replayMilliseconds=performance.now()-replayStart;models.push({classification:"deterministic-in-process-simulation-not-browser-capacity",participants:count,battlefield:{rows,cols},constructionMilliseconds,executionMilliseconds,replayMilliseconds,actions:result.record.actions.length,recordBytes:Buffer.byteLength(JSON.stringify(result.record)),complete:result.completed,result:result.result});
 fs.writeFileSync(path.join(directory,`scenario-${count}-${rows}x${cols}.json`),JSON.stringify(fixture,null,2));fs.writeFileSync(path.join(directory,`record-${count}-${rows}x${cols}.json`),JSON.stringify(result.record,null,2));
}
assert.equal(contentChecksum(),original);const result={schema:1,sourceCommit:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",windowsHide:true}).trim(),dense,models,noDatabaseAccess:true,noLegitimateEffects:true,playableCapacityClaim:false};fs.writeFileSync(path.join(directory,"result.json"),JSON.stringify(result,null,2));console.log(JSON.stringify({dense,models:models.map(({result,...m})=>m),noLegitimateEffects:true}));
