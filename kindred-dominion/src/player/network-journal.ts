import {z} from "zod";
import {classicCommandInput,privateNetworkActionInputFor} from "../multiplayer/classic-protocol";

export type JournalStorage=Pick<Storage,"getItem"|"setItem"|"removeItem">;
const schema=z.object({format:z.literal("kindred-network-command"),schema:z.literal(1),
  ownerId:z.string().uuid(),matchId:z.string().uuid(),openingHand:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  phase:z.literal("submitted"),createdAt:z.string().datetime(),command:classicCommandInput}).strict();
export type NetworkJournal=z.infer<typeof schema>;
export type JournalRead={kind:"empty"}|{kind:"pending";record:NetworkJournal;raw:string}|{kind:"unreadable";raw:string}|{kind:"unavailable"};
export const networkJournalKey=(ownerId:string,matchId:string)=>`kindred:network-command:v1:${z.string().uuid().parse(ownerId)}:${z.string().uuid().parse(matchId)}`;
const canonical=(value:unknown)=>JSON.stringify(value,(_,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const same=(a:NetworkJournal,b:NetworkJournal)=>a.ownerId===b.ownerId&&a.matchId===b.matchId&&canonical(a.command)===canonical(b.command);

/** Unknown/corrupt submitted intent is retained verbatim and blocks new intent. */
export function readNetworkJournal(storage:JournalStorage,ownerId:string,matchId:string):JournalRead{
  let raw:string|null;try{raw=storage.getItem(networkJournalKey(ownerId,matchId));}catch{return {kind:"unavailable"};}
  if(raw===null)return {kind:"empty"};
  try{
    if(raw.length>256*1024)return {kind:"unreadable",raw};
    const parsed=schema.safeParse(JSON.parse(raw));
    if(!parsed.success||parsed.data.ownerId!==ownerId||parsed.data.matchId!==matchId||!privateNetworkActionInputFor(parsed.data.openingHand).safeParse(parsed.data.command.action).success)return {kind:"unreadable",raw};
    return {kind:"pending",record:parsed.data,raw};
  }catch{return {kind:"unreadable",raw};}
}

/** Call while holding the account/match Web Lock; write and verify before HTTP. */
export function persistNetworkCommand(storage:JournalStorage,ownerId:string,view:any,command:z.input<typeof classicCommandInput>):NetworkJournal{
  const current=readNetworkJournal(storage,ownerId,view.id);
  const normalized=classicCommandInput.parse(command),action=privateNetworkActionInputFor(view.configuration.openingHand).parse(normalized.action);
  const record=schema.parse({format:"kindred-network-command",schema:1,ownerId,matchId:view.id,openingHand:view.configuration.openingHand,phase:"submitted",createdAt:new Date().toISOString(),command:{...normalized,action}});
  if(current.kind==="pending"){
    if(same(current.record,record))return current.record;
    throw Error("A saved command still needs recovery. Resume it before choosing another action.");
  }
  if(current.kind!=="empty")throw Error("The saved command record is unavailable or unreadable. Its original data is preserved.");
  const key=networkJournalKey(ownerId,view.id),raw=JSON.stringify(record);
  storage.setItem(key,raw);
  if(storage.getItem(key)!==raw)throw Error("Command persistence changed before submission. No new request was sent.");
  return record;
}

/** An old tab/receipt must never erase another submitted command. */
export function acknowledgeNetworkCommand(storage:JournalStorage,record:NetworkJournal){
  const current=readNetworkJournal(storage,record.ownerId,record.matchId);
  if(current.kind!=="pending"||!same(current.record,record))return false;
  storage.removeItem(networkJournalKey(record.ownerId,record.matchId));return true;
}
export function rejectUncommittedNetworkCommand(storage:JournalStorage,record:NetworkJournal,code:string){
  // These errors are emitted only after authenticated membership and receipt
  // lookup. Network/authentication, parser, version and identifier uncertainty
  // preserve the original operation for exact retry or review.
  if(!["illegal_action","stale_match","match_finished","resolution_fault","lifecycle_unavailable"].includes(code))return false;
  return acknowledgeNetworkCommand(storage,record);
}

/** Atomic device coordination across tabs; no localStorage pseudo-CAS lock. */
export async function withNetworkJournalLock<T>(ownerId:string,matchId:string,run:()=>T|Promise<T>):Promise<T>{
  if(!navigator.locks)throw Error("This browser cannot safely coordinate private match commands across tabs.");
  return navigator.locks.request(networkJournalKey(ownerId,matchId),run);
}
