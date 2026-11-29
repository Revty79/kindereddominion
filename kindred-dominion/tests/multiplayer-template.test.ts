import {describe,it,expect} from "vitest";
import {readPrivateTemplate,bindPrivateTemplate,rosterSlot,type PrivateExecutionTemplate,type ExecutionMember} from "../src/multiplayer/template";
import {participantId} from "../src/multiplayer/foundation";
import {createPrivateExecution,executePrivateAction,executionLegalPlays,type ExecutionSetup} from "../src/multiplayer/engine-v1";
import {newPrivateRecord,appendPrivateRecord,readPrivateRecord} from "../src/multiplayer/replay-v1";
import {modelBudget} from "./helpers/multiplayer-model";
import {executionFixture} from "./helpers/multiplayer-execution";
import {draftPrivateTemplate,perimeterDraftSeats} from "../src/multiplayer/private-template-draft";

function templateFixture(count=4,teams=2){
  const f=executionFixture(count,count>6?10:3,count>6?10:7,teams),map=new Map(f.input.participants.map((p,i)=>[p.id,rosterSlot(i)]));
  const topology=structuredClone(f.topology);
  topology.starts=topology.starts.map(start=>{const holder=start.holder,seat=topology.seats.find(s=>s.position.row===start.position.row&&s.position.col===start.position.col)??topology.seats[holder.kind==="participant"?f.input.participants.findIndex(p=>p.id===holder.id):0];return {...start,holder:{kind:"participant" as const,id:seat.id}};});
  const template:PrivateExecutionTemplate={schema:1,family:"generalized-private-v1",classification:"private-provisional",participantCount:count,controllers:f.input.participants.map(p=>p.controller.kind),
    teams:f.input.teams.map(team=>({id:team.id,label:team.id,slots:f.input.participants.flatMap((p,i)=>p.teamId===team.id?[i]:[])})),topology,
    policy:{...f.policy,turnOrder:f.policy.turnOrder.map(id=>participantId.parse(map.get(id)!)),startingParticipantId:participantId.parse(map.get(f.policy.startingParticipantId)!)},assignment:{kind:"registration-order"}};
  const teamIds=new Map(f.input.teams.map((t,i)=>[t.id,`local-team:${i}`]));
  const members:ExecutionMember[]=f.input.participants.map((p,i)=>({id:`member:${i}`,seat:i,registrationOrder:i,controller:p.controller,teamId:p.teamId===null?null:teamIds.get(p.teamId)!,deck:[...p.deck],deckPolicy:structuredClone(f.input.deckPolicies[0])}));
  const authority={content:f.input.content,ruleset:f.input.ruleset,teamIds};
  const setup=()=>{const bound=bindPrivateTemplate(template,members,authority,modelBudget),deals=Object.fromEntries(bound.model.participants.map(p=>[p.id,{instances:p.deck.map((_,n)=>`fixture:${p.id}:${n}`),initialOrder:p.deck.map((_,n)=>n),openingOrder:Array.from({length:p.deck.length-bound.model.deckPolicies.find(d=>d.id===p.deckPolicyId)!.openingHand},(_,n)=>n)}]));return {...bound,library:f.library,deals} satisfies ExecutionSetup;};
  return {template,members,authority,setup};
}
describe("declarative private template binding without a second registry",()=>{
  it.each(["registration-order","deterministic-random","competitive-seeding","administrator"] as const)("executes browser shared-team starting resources after mixed controller registration with %s",method=>{
    const f=executionFixture(4,3,5,2),seats=perimeterDraftSeats(4,3,5,2);seats[1].controller="computer";seats[3].controller="computer";
    const template=draftPrivateTemplate(3,5,seats,2,true,method,371927),teamIds=new Map(template.teams.map((t,i)=>[t.id,`local-team:${i}`])),orders=[0,2,1,3],members:ExecutionMember[]=f.input.participants.map((p,i)=>({id:`mixed-member:${i}`,seat:i,registrationOrder:orders[i],controller:seats[i].controller==="human"?{kind:"human",accountRef:`account:${i}`}:{kind:"computer",profile:{id:"private-first-legal-v1",revision:1}},teamId:`local-team:${seats[i].team}`,deck:p.deck,deckPolicy:f.input.deckPolicies[0]}));
    const bound=bindPrivateTemplate(template,members,{content:f.input.content,ruleset:f.input.ruleset,teamIds},modelBudget),deals=Object.fromEntries(members.map(p=>[p.id,{instances:p.deck.map((_,n)=>`card:${p.id}:${n}`),initialOrder:p.deck.map((_,n)=>n),openingOrder:Array.from({length:10},(_,n)=>n)}]));
    let state=createPrivateExecution({...bound,library:f.library,deals});for(const seat of state.initialization.seats)expect(state.board.find(c=>c.row===seat.position.row&&c.col===seat.position.col)?.holder).toEqual({kind:"participant",id:seat.participantId});
    for(const p of members)state=executePrivateAction(state,p.id,{type:"mulligan",cards:[]});for(let n=0;n<4;n++){const move=executionLegalPlays(state)[0];expect(move).toBeTruthy();state=executePrivateAction(state,state.active,move);}expect(state.revision).toBe(8);
  });
  it.each([[2,3,5,0],[4,3,5,2],[6,5,7,3],[10,10,10,0],[20,15,15,4]])("binds the browser's editable %i-participant defaults on %ix%i with %i teams to actual executable ownership",(count,rows,cols,teams)=>{
    const f=executionFixture(count,rows,cols,teams),seats=perimeterDraftSeats(count,rows,cols,teams),template=draftPrivateTemplate(rows,cols,seats,teams,teams>0,"registration-order",1),teamIds=new Map(template.teams.map((t,i)=>[t.id,`actual-team:${i}`]));
    const members:ExecutionMember[]=f.input.participants.map((p,i)=>({id:`actual-member:${i}`,seat:i,registrationOrder:i,controller:{kind:"human",accountRef:`actual-account:${i}`},teamId:seats[i].team===null?null:`actual-team:${seats[i].team}`,deck:p.deck,deckPolicy:f.input.deckPolicies[0]}));
    const bound=bindPrivateTemplate(template,members,{content:f.input.content,ruleset:f.input.ruleset,teamIds},modelBudget),deals=Object.fromEntries(members.map(p=>[p.id,{instances:p.deck.map((_,n)=>`card:${p.id}:${n}`),initialOrder:p.deck.map((_,n)=>n),openingOrder:Array.from({length:10},(_,n)=>n)}]));
    const state=createPrivateExecution({...bound,library:f.library,deals});expect(Object.keys(state.participants)).toHaveLength(count);expect(state.board).toHaveLength(rows*cols);expect(state.initialization.seats.every(s=>members.some(p=>p.id===s.participantId))).toBe(true);
  });
  it.each([2,4,6,10])("binds %i stable participants and preserves turn/position identities across array reorder",count=>{
    const f=templateFixture(count,count===4?2:0),a=createPrivateExecution(f.setup());f.members.reverse();const b=createPrivateExecution(f.setup());expect(b).toEqual(a);expect(a.initialization.seats[0].participantId).toBe("member:0");expect(a.active).toBe("member:0");
  });
  it("assigns starts by registration order independently of logical lobby seat",()=>{
    const f=templateFixture();f.members[1].registrationOrder=3;f.members[3].registrationOrder=1;const s=createPrivateExecution(f.setup());
    expect(s.initialization.seats.map(seat=>seat.participantId)).toEqual(["member:0","member:3","member:2","member:1"]);expect(s.policy.turnOrder).toEqual(["member:0","member:1","member:2","member:3"]);
  });
  it.each(["deterministic-random","competitive-seeding","administrator"] as const)("freezes and replays explicit %s assignment",async kind=>{
    const f=templateFixture(4,2),slots=Array.from({length:4},(_,i)=>rosterSlot(i));
    f.template.assignment=kind==="deterministic-random"?{kind,seed:371927}:kind==="competitive-seeding"?{kind,ranks:Object.fromEntries(slots.map((s,i)=>[s,3-i]))}:{kind,seats:Object.fromEntries(slots.map((s,i)=>[s,f.template.topology.seats[(i+1)%4].id]))};
    const s=createPrivateExecution(f.setup()),r=await newPrivateRecord(s),next=executePrivateAction(s,"member:0",{type:"mulligan",cards:[]}),record=await appendPrivateRecord(r,s,"member:0",{type:"mulligan",cards:[]},next);
    expect((await readPrivateRecord(JSON.stringify(record),{maxRecordBytes:2_000_000,maxActions:100,model:modelBudget})).state).toEqual(next);expect(createPrivateExecution(f.setup())).toEqual(s);
  });
  it("retains individual variable deck sizes without truncation",()=>{
    const f=templateFixture();f.members[1].deck=[...f.members[1].deck,"m001","m001"];f.members[1].deckPolicy.size={kind:"range",minimum:15,maximum:25};const s=createPrivateExecution(f.setup());
    expect(Object.values(s.cards).filter(c=>c.owner==="member:1")).toHaveLength(17);expect(s.participants["member:1"].draw).toHaveLength(12);expect(s.participants["member:0"].draw).toHaveLength(10);
    expect(executionLegalPlays(s)).toEqual([]);
  });
  it("rejects unknown geometry, overlapping teams, rogue controllers and unsupported fields",()=>{
    const f=templateFixture(),unknown=structuredClone(f.template);unknown.topology.starts[0].holder={kind:"participant",id:"unavailable"};expect(()=>readPrivateTemplate(unknown,modelBudget)).toThrow(/unknown geometric seat/);
    const overlap=structuredClone(f.template);overlap.teams[1].slots.push(overlap.teams[0].slots[0]);expect(()=>readPrivateTemplate(overlap,modelBudget)).toThrow(/overlaps/);
    f.members[0].controller={kind:"computer",profile:{id:"unexpected",revision:1}};expect(()=>f.setup()).toThrow(/controllers|slots/);
    expect(()=>readPrivateTemplate({...f.template,script:"forbidden"},modelBudget)).toThrow();expect(()=>readPrivateTemplate(f.template,{...modelBudget,maxParticipants:2})).toThrow();
  });
  it("rejects foreign teams and ineligible starting resources before execution",()=>{
    const f=templateFixture();f.members[0].teamId="foreign-team";expect(()=>f.setup()).toThrow(/team membership/);
    const g=templateFixture();g.template.topology.starts[0].tokens=0;expect(()=>g.setup()).toThrow(/owned starting tile/);
  });
});
