/** Private generalized records. Raw deals/hands are never a player/spectator projection. */
import {z} from "zod";
import {freeze,participantId,type ModelLimits} from "./foundation";
import type {AssignmentMethod} from "./configuration";
import {GENERALIZED_ENGINE,GENERALIZED_FAMILY,executionPolicySchema} from "./execution-policy";
import {createPrivateExecution,executePrivateAction,executionActionSchema,type ExecutionState,type ExecutionAction,type ExecutionSetup} from "./engine-v1";

/** Stable across PostgreSQL JSONB key ordering; array order remains authoritative. */
export function executionCanonical(value:unknown):string{
  if(typeof value==="number"&&!Number.isFinite(value))throw Error("Record contains a nonfinite number.");
  if(value===null||typeof value!=="object"){
    const encoded=JSON.stringify(value);if(encoded===undefined)throw Error("Record contains a non-JSON value.");return encoded;
  }
  if(Array.isArray(value))return `[${value.map(executionCanonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${executionCanonical((value as Record<string,unknown>)[key])}`).join(",")}}`;
}
export async function executionSignature(value:unknown){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(executionCanonical(value)));
  return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,"0")).join("");
}
export type PrivateExecutionRecord={
  format:"kindred-private-execution-record";schema:1;family:typeof GENERALIZED_FAMILY;engineVersion:typeof GENERALIZED_ENGINE;
  initialization:ExecutionState["initialization"];policy:ExecutionState["policy"];definitions:ExecutionState["definitions"];deals:ExecutionState["deals"];
  initialSignature:string;finalSignature:string;actions:readonly {readonly actor:string;readonly action:ReturnType<typeof freeze<ExecutionAction>>;readonly signature:string}[];finalResult:ExecutionState["result"];
};
export async function newPrivateRecord(state:ExecutionState):Promise<PrivateExecutionRecord>{
  if(state.revision!==0)throw Error("A new private record requires the actual initial position.");
  const signature=await executionSignature(state);
  return freeze({format:"kindred-private-execution-record",schema:1,family:GENERALIZED_FAMILY,engineVersion:GENERALIZED_ENGINE,
    initialization:state.initialization,policy:state.policy,definitions:state.definitions,deals:state.deals,initialSignature:signature,finalSignature:signature,actions:[],finalResult:state.result});
}
export async function appendPrivateRecord(record:PrivateExecutionRecord,previous:ExecutionState,actor:string,action:ExecutionAction,next:ExecutionState):Promise<PrivateExecutionRecord>{
  if(record.engineVersion!==GENERALIZED_ENGINE||record.family!==GENERALIZED_FAMILY||record.actions.length!==previous.revision||next.revision!==previous.revision+1||record.finalSignature!==await executionSignature(previous))
    throw Error("The private record does not continue the accepted state.");
  const signature=await executionSignature(next);
  return freeze({...record,actions:[...record.actions,{actor:participantId.parse(actor),action:executionActionSchema.parse(action),signature}],finalSignature:signature,finalResult:next.result});
}
export type ReplayBudget={maxRecordBytes:number;maxActions:number;model:ModelLimits};
const checksum=z.string().regex(/^[a-f0-9]{64}$/);
const recordSchema=z.object({format:z.literal("kindred-private-execution-record"),schema:z.literal(1),family:z.literal(GENERALIZED_FAMILY),engineVersion:z.literal(GENERALIZED_ENGINE),
  initialization:z.unknown(),policy:executionPolicySchema,definitions:z.record(z.string(),z.unknown()),deals:z.record(z.string(),z.unknown()),initialSignature:checksum,finalSignature:checksum,
  actions:z.array(z.object({actor:participantId,action:executionActionSchema,signature:checksum}).strict()),finalResult:z.unknown(),
}).strict();
function recordSetup(record:PrivateExecutionRecord,budget:ReplayBudget):ExecutionSetup{
  const init=record.initialization;
  if(!init||init.format!=="kindred-generalized-match-state"||init.schema!==1||init.family!==GENERALIZED_FAMILY||init.phase!=="initialized"||init.revision!==0||init.rosterLocked!==true)
    throw Error("Unknown or noninitial generalized initialization.");
  let assignment:AssignmentMethod;
  switch(init.assignment.method){
    case "registration-order":assignment={kind:"registration-order"};break;
    case "deterministic-random":if(init.assignment.seed===null)throw Error("Missing recorded assignment entropy.");assignment={kind:"deterministic-random",seed:init.assignment.seed};break;
    case "competitive-seeding":if(!init.assignment.ranks)throw Error("Missing recorded seed ranks.");assignment={kind:"competitive-seeding",ranks:new Map(init.assignment.ranks.map(r=>[participantId.parse(r.participantId),r.rank]))};break;
    case "administrator":assignment={kind:"administrator",seats:new Map(init.seats.map(s=>[s.participantId,s.seatId]))};break;
    default:throw Error("Unsupported recorded starting assignment.");
  }
  return {modelJson:JSON.stringify(init.model),topology:init.topology,limits:budget.model,assignment,policy:record.policy,
    library:structuredClone(record.definitions),deals:structuredClone(record.deals)} as ExecutionSetup;
}
export async function readPrivateRecord(json:string,budget:ReplayBudget){
  if(!Number.isSafeInteger(budget.maxRecordBytes)||budget.maxRecordBytes<1||!Number.isSafeInteger(budget.maxActions)||budget.maxActions<0)throw Error("Invalid private replay workload budget.");
  if(new TextEncoder().encode(json).byteLength>budget.maxRecordBytes)throw Error("Private replay exceeds its byte budget.");
  const parsed=recordSchema.extend({actions:recordSchema.shape.actions.max(budget.maxActions)}).parse(JSON.parse(json)),record=parsed as unknown as PrivateExecutionRecord;
  let state=createPrivateExecution(recordSetup(record,budget));
  if(executionCanonical(state.initialization)!==executionCanonical(record.initialization)||executionCanonical(state.definitions)!==executionCanonical(record.definitions)||await executionSignature(state)!==record.initialSignature)
    throw Error("Private replay initialization/checksum differs from its captured source.");
  for(const step of record.actions){state=executePrivateAction(state,step.actor,step.action);if(await executionSignature(state)!==step.signature)throw Error("Private replay action checksum diverged.");}
  if(await executionSignature(state)!==record.finalSignature||executionCanonical(state.result)!==executionCanonical(record.finalResult))throw Error("Private replay final result diverged.");
  return {record:freeze(record),state};
}
export async function privateReplayAt(json:string,index:number,budget:ReplayBudget){
  const {record}=await readPrivateRecord(json,budget);
  if(!Number.isSafeInteger(index)||index<0||index>record.actions.length)throw Error("Private replay position is outside its history.");
  let state=createPrivateExecution(recordSetup(record,budget));
  for(const step of record.actions.slice(0,index))state=executePrivateAction(state,step.actor,step.action);
  return state;
}
