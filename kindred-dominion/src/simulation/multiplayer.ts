import {z} from "zod";
import {GENERALIZED_ENGINE} from "../multiplayer/execution-policy";
import {executionSignature,executionCanonical,readPrivateRecord,type PrivateExecutionRecord} from "../multiplayer/replay-v1";
import {multiplayerAuthoringBudget} from "../multiplayer/ruleset";
import {validateMultiplayerScenario,simulateMultiplayerScenario,type MultiplayerScenario} from "../sandbox/multiplayer-laboratory";
import {safeTree} from "../content/import-safety";

type SimulationResult=Awaited<ReturnType<typeof simulateMultiplayerScenario>>;
export type MultiplayerSimulationSummary={seed:number;status:"complete"|"budget"|"cancelled"|"fault";actions:number;placements:number;cardPlays:Record<string,number>;individualPower:Record<string,number>;signature:string|null;result:SimulationResult["result"];error?:string};
export type MultiplayerSimulationReport={format:"kindred-multiplayer-simulation";schema:1;id:string;name:string;createdAt:string;engineVersion:typeof GENERALIZED_ENGINE;
  classification:"private-testing";scenario:MultiplayerScenario;scenarioChecksum:string;request:{count:number;seedStart:number;seedPolicy:"captured"|"vary-initial";compareStarts:boolean;maxActions:number};
  attempted:number;completed:number;budgetExhausted:number;faults:number;cancelled:number;summaries:MultiplayerSimulationSummary[];examples:{seed:number;record:PrivateExecutionRecord}[];rewardsGranted:false;competitive:false};
const natural=z.number().int().nonnegative(),seedSchema=z.number().int().min(1).max(0xffffffff),checksum=z.string().regex(/^[a-f0-9]{64}$/),
  summarySchema=z.object({seed:seedSchema,status:z.enum(["complete","budget","cancelled","fault"]),actions:natural,placements:natural,cardPlays:z.record(z.string(),natural),individualPower:z.record(z.string(),z.number().finite()),signature:checksum.nullable(),result:z.unknown(),error:z.string().max(2000).optional()}).strict(),
  reportSchema=z.object({format:z.literal("kindred-multiplayer-simulation"),schema:z.literal(1),id:z.string().regex(/^[a-z][a-z0-9_-]{0,79}$/),name:z.string().min(1).max(160),createdAt:z.iso.datetime({offset:true}),engineVersion:z.literal(GENERALIZED_ENGINE),
    classification:z.literal("private-testing"),scenario:z.unknown(),scenarioChecksum:checksum,request:z.object({count:natural.min(1).max(100),seedStart:seedSchema,seedPolicy:z.enum(["captured","vary-initial"]),compareStarts:z.boolean(),maxActions:natural.min(1).max(20000)}).strict(),
    attempted:natural,completed:natural,budgetExhausted:natural,faults:natural,cancelled:natural,summaries:z.array(summarySchema).max(100),examples:z.array(z.object({seed:seedSchema,record:z.unknown()}).strict()).max(3),rewardsGranted:z.literal(false),competitive:z.literal(false)}).strict();
export function validateMultiplayerSimulationReport(value:unknown):asserts value is MultiplayerSimulationReport{
  safeTree(value);if(new TextEncoder().encode(JSON.stringify(value)).length>16*1024*1024)throw Error("Private simulation report exceeds the workspace byte budget.");
  const report=reportSchema.parse(value);validateMultiplayerScenario(report.scenario);
  if(report.completed+report.budgetExhausted+report.faults+report.cancelled!==report.attempted||report.summaries.length!==report.attempted||report.attempted>report.request.count)throw Error("Private simulation outcome accounting is inconsistent.");
  for(const [status,amount]of [["complete",report.completed],["budget",report.budgetExhausted],["fault",report.faults],["cancelled",report.cancelled]] as const)if(report.summaries.filter(s=>s.status===status).length!==amount)throw Error("Private simulation summary counts differ.");
  for(const s of report.summaries)if((s.status==="complete")!==!!s.result||s.status!=="fault"&&!s.signature||s.status==="complete"&&(s.result as any).eligibility!=="private-development")throw Error("Private simulation outcome contract is invalid.");
  for(const [i,s]of report.summaries.entries())if(s.seed!==(report.request.seedPolicy==="captured"?report.scenario.seed:((report.request.seedStart-1+i)%0xffffffff)+1))throw Error("Private simulation seed sequence differs from its request.");
  if(report.examples.some(e=>!(e.record as any)?.actions||!Array.isArray((e.record as any).actions)))throw Error("Private simulation example lacks its versioned replay actions.");
}
export async function multiplayerSimulationVariant(scenario:MultiplayerScenario,seed:number,compareStarts:boolean){
  const next=structuredClone(scenario);next.seed=seed;delete next.expected;delete next.intended;
  if(compareStarts){if(next.prelude.length||next.rule.multiplayer!.assignment.kind!=="deterministic-random")throw Error("Starting-position comparisons require an initial scenario with deterministic-random assignment.");
    next.classification="artificial";next.rule.multiplayer!.assignment.seed=seed;next.content.rulesets=next.content.rulesets.map(r=>r.id===next.rule.id?structuredClone(next.rule):r);next.contentChecksum=await executionSignature(next.content);
  }
  return next;
}
export async function runMultiplayerSimulation(scenario:MultiplayerScenario,request:MultiplayerSimulationReport["request"],options:{signal?:AbortSignal;onProgress?:(completed:number,total:number)=>void}={}){
  validateMultiplayerScenario(scenario);scenario=JSON.parse(JSON.stringify(scenario));reportSchema.shape.request.parse(request);
  if(request.seedPolicy==="vary-initial"&&scenario.prelude.length)throw Error("Varying initial deals requires a saved initial scenario without construction actions. Captured positions retain their original seed.");
  if(request.compareStarts&&request.seedPolicy!=="vary-initial")throw Error("Starting-position comparisons require explicit varying initial seeds.");
  const report:MultiplayerSimulationReport={format:"kindred-multiplayer-simulation",schema:1,id:"report-"+crypto.randomUUID(),name:scenario.name+" · private AI simulation",createdAt:new Date().toISOString(),engineVersion:GENERALIZED_ENGINE,classification:"private-testing",
    scenario:structuredClone(scenario),scenarioChecksum:await executionSignature(scenario),request:{...request},attempted:0,completed:0,budgetExhausted:0,faults:0,cancelled:0,summaries:[],examples:[],rewardsGranted:false,competitive:false};
  for(let i=0;i<request.count&&!options.signal?.aborted;i++){
    const seed=request.seedPolicy==="captured"?scenario.seed:((request.seedStart-1+i)%0xffffffff)+1;report.attempted++;
    try{const run=await simulateMultiplayerScenario(await multiplayerSimulationVariant(scenario,seed,request.compareStarts),{maxActions:request.maxActions,signal:options.signal}),status=run.completed?"complete":run.cancelled?"cancelled":"budget";
      report.summaries.push({seed,status,actions:run.actions,placements:run.placements,cardPlays:run.cardPlays,individualPower:run.individualPower,signature:run.signature,result:run.result});
      if(run.completed)report.completed++;else if(run.cancelled)report.cancelled++;else report.budgetExhausted++;
      if(report.examples.length<3&&status!=="cancelled"&&!report.examples.some(e=>e.seed===seed))report.examples.push({seed,record:run.record});
    }catch(error){report.faults++;report.summaries.push({seed,status:"fault",actions:0,placements:0,cardPlays:{},individualPower:{},signature:null,result:null,error:(error instanceof Error?error.message:"Simulation fault").slice(0,2000)});}
    options.onProgress?.(report.attempted,request.count);
  }
  validateMultiplayerSimulationReport(report);return report;
}
/** Examples are executable evidence; aggregate observations never become signed player results. */
export async function verifyMultiplayerSimulationReport(value:unknown){
  validateMultiplayerSimulationReport(value);if(await executionSignature(value.scenario)!==value.scenarioChecksum)throw Error("Private simulation scenario checksum differs.");
  for(const example of value.examples){
    const verified=await readPrivateRecord(JSON.stringify(example.record),{maxRecordBytes:16*1024*1024,maxActions:20000,model:multiplayerAuthoringBudget}),
      candidates=value.summaries.filter(s=>s.seed===example.seed&&s.status!=="fault"),expected=await simulateMultiplayerScenario(await multiplayerSimulationVariant(value.scenario,example.seed,value.request.compareStarts),{maxActions:value.request.maxActions});
    if(!candidates.some(s=>s.signature===expected.signature&&s.actions===expected.actions&&s.placements===expected.placements&&executionCanonical(s.result)===executionCanonical(expected.result)&&executionCanonical(s.cardPlays)===executionCanonical(expected.cardPlays)&&executionCanonical(s.individualPower)===executionCanonical(expected.individualPower))||
      executionCanonical(verified.record)!==executionCanonical(expected.record))throw Error("Private simulation diagnostic replay differs from its captured scenario and outcome.");
  }
}
