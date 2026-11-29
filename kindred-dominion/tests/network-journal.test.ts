import {describe,it,expect} from "vitest";
import {readNetworkJournal,persistNetworkCommand,acknowledgeNetworkCommand,rejectUncommittedNetworkCommand,networkJournalKey,type JournalStorage} from "../src/player/network-journal";
const owner="c8ed85c4-9940-4ed2-8667-5e1babd36b03",other="cb77e7db-fc23-48bc-a8b7-f19a2df3c2e3",match="757280fd-d25c-4460-86fe-081a6a421b79",participant="3ec5f7b0-3901-481e-9f5f-a64b8ec7dcbd";
const view={id:match,configuration:{openingHand:7}},command={schema:1 as const,participantId:participant,requestId:"operation-one",expectedRevision:3,action:{type:"mulligan",cards:["hand-a","hand-b","hand-c","hand-d","hand-e","hand-f","hand-g"]}};
const memory=()=>{const map=new Map<string,string>();return {map,getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};};
describe("durable private command uncertainty",()=>{
  it("retains generalized coordinates, stable actor and family through the same recovery lock without changing Classic records",()=>{
    const storage=memory(),large={...command,action:{type:"play",card:"opaque-owned-instance",row:29,col:23}},record=persistNetworkCommand(storage,owner,{...view,family:"generalized-private-v1"},large);
    expect(record).toMatchObject({schema:2,family:"generalized-private-v1",command:large});expect(readNetworkJournal(storage,owner,match)).toMatchObject({kind:"pending",record});
    expect(()=>persistNetworkCommand(storage,owner,view,large)).toThrow();expect(acknowledgeNetworkCommand(storage,record)).toBe(true);
    const old=persistNetworkCommand(storage,owner,view,command);expect(old.schema).toBe(1);expect(old).not.toHaveProperty("family");
  });
  it("preserves unknown family records and prevents generalized use of external Classic forfeit",()=>{
    const storage=memory(),key=networkJournalKey(owner,match),raw=JSON.stringify({...persistNetworkCommand(storage,owner,{...view,family:"generalized-private-v1"},command),family:"unknown-engine"});storage.setItem(key,raw);
    expect(readNetworkJournal(storage,owner,match)).toMatchObject({kind:"unreadable",raw});expect(()=>persistNetworkCommand(storage,owner,{...view,family:"generalized-private-v1"},command)).toThrow();expect(storage.getItem(key)).toBe(raw);
    const fresh=memory();expect(()=>persistNetworkCommand(fresh,owner,{...view,family:"generalized-private-v1"},{...command,action:{type:"forfeit"}})).toThrow();expect(fresh.map.size).toBe(0);
  });
  it("recovers the exact actor, original revision and seven-card intent after reload without generating a replacement",()=>{
    const storage=memory(),record=persistNetworkCommand(storage,owner,view,command),recovered=readNetworkJournal(storage,owner,match);
    expect(record.phase).toBe("submitted");expect(recovered.kind).toBe("pending");if(recovered.kind!=="pending")throw Error("Missing original command");
    expect(recovered.record.command).toEqual(command);expect(persistNetworkCommand(storage,owner,view,command)).toEqual(record);
    expect(()=>persistNetworkCommand(storage,owner,view,{...command,requestId:"replacement-id"})).toThrow("recovery");expect(readNetworkJournal(storage,other,match)).toEqual({kind:"empty"});
  });
  it("preserves uncertain network/authentication/parser/version failures and removes only a confirmed uncommitted command",()=>{
    const storage=memory(),record=persistNetworkCommand(storage,owner,view,command);
    for(const code of ["network_error","login_required","csrf_rejected","invalid_input","request_id_conflict","unsupported_match"]){expect(rejectUncommittedNetworkCommand(storage,record,code)).toBe(false);expect(readNetworkJournal(storage,owner,match).kind).toBe("pending");}
    expect(rejectUncommittedNetworkCommand(storage,record,"stale_match")).toBe(true);expect(readNetworkJournal(storage,owner,match)).toEqual({kind:"empty"});
  });
  it("does not let an old acknowledgement clear a different command created by another tab",()=>{
    const storage=memory(),first=persistNetworkCommand(storage,owner,view,command);expect(acknowledgeNetworkCommand(storage,first)).toBe(true);
    const next=persistNetworkCommand(storage,owner,view,{...command,requestId:"operation-two",expectedRevision:4});expect(acknowledgeNetworkCommand(storage,first)).toBe(false);
    const read=readNetworkJournal(storage,owner,match);expect(read.kind==="pending"&&read.record.command.requestId).toBe(next.command.requestId);
  });
  it("keeps malformed, oversized and wrong-owner submitted records verbatim instead of silently discarding them",()=>{
    const storage=memory(),record=persistNetworkCommand(storage,owner,view,command),key=networkJournalKey(owner,match);
    for(const raw of ["{broken",JSON.stringify({...record,ownerId:other}),"x".repeat(256*1024+1)]){storage.setItem(key,raw);expect(readNetworkJournal(storage,owner,match).kind).toBe("unreadable");expect(()=>persistNetworkCommand(storage,owner,view,command)).toThrow();expect(storage.getItem(key)).toBe(raw);expect(acknowledgeNetworkCommand(storage,record)).toBe(false);}
  });
  it("fails before submission when device storage cannot durably write or read the operation",()=>{
    const denied:JournalStorage={getItem:()=>null,setItem:()=>{throw Error("Storage unavailable");},removeItem:()=>{throw Error("Must not clear");}};
    expect(()=>persistNetworkCommand(denied,owner,view,command)).toThrow("Storage unavailable");expect(readNetworkJournal({...denied,getItem:()=>{throw Error("read failure");}},owner,match)).toEqual({kind:"unavailable"});
  });
  it("retains a submitted external forfeit for exact recovery without converting it into Classic surrender",()=>{
    const storage=memory(),forfeit={...command,requestId:"private-forfeit",action:{type:"forfeit"}},record=persistNetworkCommand(storage,owner,view,forfeit);
    const recovered=readNetworkJournal(storage,owner,match);expect(recovered.kind).toBe("pending");if(recovered.kind!=="pending")throw Error("Missing submitted forfeit");
    expect(recovered.record.command).toEqual(forfeit);expect(rejectUncommittedNetworkCommand(storage,record,"network_error")).toBe(false);
    expect(()=>persistNetworkCommand(storage,owner,view,{...forfeit,action:{type:"surrender"}})).toThrow("recovery");expect(acknowledgeNetworkCommand(storage,record)).toBe(true);
  });
});
