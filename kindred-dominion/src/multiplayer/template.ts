/** Declarative private configuration, shared by future existing Studio/player adapters. */
import {z} from "zod";
import {stableId} from "./identifiers";
import {readPrivateModel,participantId,type ModelLimits,type PrivateModelInput,type DeckPolicy} from "./foundation";
import {topologySchema,validateTopology,initializeMatchModel,type BattlefieldTopology,type AssignmentMethod,type Orientation} from "./configuration";
import {executionPolicySchema,executionPolicyReferences,executionPolicyIssues,GENERALIZED_FAMILY} from "./execution-policy";

const natural=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),ref=(id:string)=>({id,revision:1});
const assignmentSchema=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("registration-order")}).strict(),
  z.object({kind:z.literal("deterministic-random"),seed:z.number().int().min(1).max(0xffffffff)}).strict(),
  z.object({kind:z.literal("competitive-seeding"),ranks:z.record(stableId,natural)}).strict(),
  z.object({kind:z.literal("administrator"),seats:z.record(stableId,stableId)}).strict(),
]);
export const privateTemplateSchema=z.object({schema:z.literal(1),family:z.literal(GENERALIZED_FAMILY),classification:z.literal("private-provisional"),
  participantCount:natural.min(2),controllers:z.array(z.enum(["human","computer"])),
  teams:z.array(z.object({id:stableId,label:z.string().min(1).max(80),slots:z.array(natural)}).strict()),
  // Participant holders identify geometric starting-seat IDs until the frozen roster is bound.
  topology:topologySchema,policy:executionPolicySchema,assignment:assignmentSchema,
}).strict();
export type PrivateExecutionTemplate=z.infer<typeof privateTemplateSchema>;
export const rosterSlot=(seat:number)=>`roster:${seat}`;
const orientationRef=(m:Orientation)=>ref(`private:matrix:${m.xx}:${m.xy}:${m.yx}:${m.yy}`);
function templateTeams(t:PrivateExecutionTemplate){return new Map(t.teams.flatMap(team=>team.slots.map(seat=>[seat,team.id] as const)));}
const positionKey=(p:{row:number;col:number})=>`${p.row}:${p.col}`;

/** Geometry validation uses explicit shape-only placeholders, never an account or card registry. */
export function readPrivateTemplate(value:unknown,limits:ModelLimits):PrivateExecutionTemplate{
  if(new TextEncoder().encode(JSON.stringify(value)).byteLength>limits.maxModelBytes)throw Error("Private template exceeds its configured byte budget.");
  const t=privateTemplateSchema.extend({controllers:privateTemplateSchema.shape.controllers.max(limits.maxParticipants),
    teams:privateTemplateSchema.shape.teams.max(limits.maxTeams)}).parse(value);
  if(t.participantCount>limits.maxParticipants||t.controllers.length!==t.participantCount||t.topology.seats.length!==t.participantCount)throw Error("Private roster exceeds its configured capacity or lacks seats/controllers.");
  const slots=new Set(Array.from({length:t.participantCount},(_,i)=>rosterSlot(i))),teamBySlot=templateTeams(t),teamSlots=t.teams.flatMap(team=>team.slots),teamIds=new Set(t.teams.map(team=>team.id)),geometryIds=new Set(t.topology.seats.map(s=>s.id));
  if(teamIds.size!==t.teams.length||teamSlots.length!==teamBySlot.size||t.teams.some(team=>!team.slots.length)||teamSlots.some(n=>n>=t.participantCount))throw Error("Private team membership overlaps, is empty or references an unknown slot.");
  if(t.topology.seats.some(s=>!stableId.safeParse(s.id).success))throw Error("Starting-seat identifiers must be stable identifiers.");
  const pids=Array.from(slots),mappedTopology:BattlefieldTopology=structuredClone(t.topology);
  for(const start of mappedTopology.starts){
    if(start.holder.kind==="participant"){
      const geometricId=start.holder.id,index=t.topology.seats.findIndex(s=>s.id===geometricId);if(index<0)throw Error("Starting ownership references an unknown geometric seat.");
      start.holder={kind:"participant",id:pids[index]};
    }else if(start.holder.kind==="team"&&!teamIds.has(start.holder.id))throw Error("Starting ownership references an unknown team.");
  }
  const input:PrivateModelInput={format:"kindred-private-multiplayer-model",schema:1,classification:"private-provisional",content:{version:"template-shape-only",checksum:"0".repeat(64)},ruleset:ref("private:template-shape-only"),
    participants:pids.map((id,i)=>({id,registrationOrder:i,controller:t.controllers[i]==="human"?{kind:"human",accountRef:`template-account:${i}`}:{kind:"computer",profile:ref("private-first-legal-v1")},teamId:teamBySlot.get(i)??null,deckPolicyId:"shape-only",deck:["shape-only","shape-only"]})),
    teams:t.teams.map(team=>({id:team.id})),battlefield:{rows:t.topology.rows,cols:t.topology.cols},deckPolicies:[{id:"shape-only",size:{kind:"exact",count:2},openingHand:1,maxCopies:2,cardLimits:{},formatId:null}],
    starts:{method:"registration-order",policy:ref("private:template-geometry-only"),seed:null,assignments:pids.map((participantId,i)=>({participantId,position:t.topology.seats[i].position,orientation:orientationRef(t.topology.seats[i].orientation)}))},
    initialTerritory:[],policies:structuredClone(executionPolicyReferences(t.policy)) as PrivateModelInput["policies"]};
  const model=readPrivateModel(JSON.stringify(input),limits);validateTopology(mappedTopology,model,limits);
  const issues=executionPolicyIssues(t.policy,model);if(issues.length)throw Error(issues.join("\n"));
  if(t.policy.turnOrder.some(id=>!slots.has(id)))throw Error("Turn order references an unknown roster slot.");
  if(t.assignment.kind==="competitive-seeding"){
    const ranks=Object.entries(t.assignment.ranks);if(ranks.length!==slots.size||ranks.some(([id])=>!slots.has(id))||new Set(ranks.map(([,n])=>n)).size!==slots.size)throw Error("Every roster slot requires a unique explicit seed rank.");
  }
  if(t.assignment.kind==="administrator"){
    const seats=Object.entries(t.assignment.seats);if(seats.length!==slots.size||seats.some(([id,seat])=>!slots.has(id)||!geometryIds.has(seat))||new Set(seats.map(([,seat])=>seat)).size!==slots.size)throw Error("Every roster slot requires a distinct known administrator-assigned position.");
  }
  return structuredClone(t);
}

export type ExecutionMember={id:string;seat:number;registrationOrder:number;controller:PrivateModelInput["participants"][number]["controller"];teamId:string|null;deck:readonly string[];deckPolicy:DeckPolicy};
export type ExecutionAuthority={content:{version:string;checksum:string};ruleset:{id:string;revision:number};teamIds:ReadonlyMap<string,string>};
/** Resolve template slots once. Accepted state and commands use actual stable identities only. */
export function bindPrivateTemplate(value:unknown,members:readonly ExecutionMember[],authority:ExecutionAuthority,limits:ModelLimits){
  const t=readPrivateTemplate(value,limits),bySlot=new Map(members.map(p=>[rosterSlot(p.seat),p])),teamBySlot=templateTeams(t),ordered=[...members].sort((a,b)=>a.registrationOrder-b.registrationOrder);
  if(members.length!==t.participantCount||bySlot.size!==members.length||members.some(p=>p.seat<0||p.seat>=t.participantCount||t.controllers[p.seat]!==p.controller.kind))throw Error("The frozen roster does not match its reviewed private slots.");
  for(const p of members){const key=teamBySlot.get(p.seat),expected=key===undefined?null:authority.teamIds.get(key);if(expected===undefined||expected!==p.teamId)throw Error("Accepted team membership differs from the reviewed template.");}
  const actual=(slot:string)=>{const p=bySlot.get(slot);if(!p)throw Error("Unclaimed private participant slot.");return participantId.parse(p.id);};
  const policy=executionPolicySchema.parse({...t.policy,turnOrder:t.policy.turnOrder.map(actual),startingParticipantId:actual(t.policy.startingParticipantId)});
  let assignment:AssignmentMethod;
  if(t.assignment.kind==="registration-order")assignment={kind:"registration-order"};
  else if(t.assignment.kind==="deterministic-random")assignment={kind:"deterministic-random",seed:t.assignment.seed};
  else if(t.assignment.kind==="competitive-seeding")assignment={kind:"competitive-seeding",ranks:new Map(Object.entries(t.assignment.ranks).map(([slot,n])=>[actual(slot),n]))};
  else assignment={kind:"administrator",seats:new Map(Object.entries(t.assignment.seats).map(([slot,id])=>[actual(slot),id]))};
  const makeTopology=(owners:ReadonlyMap<string,string>):BattlefieldTopology=>({...structuredClone(t.topology),starts:t.topology.starts.map(start=>{
    let holder=start.holder;
    if(holder.kind==="participant"){const id=owners.get(holder.id);if(!id)throw Error("Missing resolved starting owner.");holder={kind:"participant",id};}
    else if(holder.kind==="team"){const id=authority.teamIds.get(holder.id);if(!id)throw Error("Missing resolved team.");holder={kind:"team",id};}
    return {...structuredClone(start),holder};
  })});
  const input:PrivateModelInput={format:"kindred-private-multiplayer-model",schema:1,classification:"private-provisional",content:structuredClone(authority.content),ruleset:structuredClone(authority.ruleset),
    participants:ordered.map(p=>({id:p.id,registrationOrder:p.registrationOrder,controller:structuredClone(p.controller),teamId:p.teamId,deckPolicyId:`private-deck:${p.id}`,deck:[...p.deck]})),
    teams:t.teams.map(team=>{const id=authority.teamIds.get(team.id);if(!id)throw Error("Missing local team identity.");return {id};}),
    battlefield:{rows:t.topology.rows,cols:t.topology.cols},deckPolicies:ordered.map(p=>({...structuredClone(p.deckPolicy),id:`private-deck:${p.id}`})),
    starts:{method:assignment.kind==="registration-order"?"registration-order":assignment.kind==="deterministic-random"?"seeded":"manual",policy:ref(`private:${assignment.kind}-v1`),seed:assignment.kind==="deterministic-random"?String(assignment.seed):null,
      assignments:ordered.map((p,i)=>({participantId:p.id,position:t.topology.seats[i].position,orientation:orientationRef(t.topology.seats[i].orientation)}))},initialTerritory:[],policies:structuredClone(executionPolicyReferences(policy)) as PrivateModelInput["policies"]};
  const initialTopology=makeTopology(new Map(t.topology.seats.map((seat,i)=>[seat.id,ordered[i].id])));
  input.initialTerritory=initialTopology.starts.map(start=>({position:start.position,holder:start.holder.kind==="neutral"?{kind:"neutral"}:start.holder.kind==="team"?{kind:"team",teamId:start.holder.id}:{kind:"participant",participantId:start.holder.id}}));
  const resolved=initializeMatchModel(JSON.stringify(input),initialTopology,limits,assignment),topology=makeTopology(new Map(resolved.seats.map(seat=>[seat.seatId,seat.participantId])));
  input.starts.assignments=resolved.seats.map(seat=>({participantId:seat.participantId,position:{...seat.position},orientation:orientationRef(seat.orientation)}));
  input.initialTerritory=topology.starts.map(start=>({position:start.position,holder:start.holder.kind==="neutral"?{kind:"neutral"}:start.holder.kind==="team"?{kind:"team",teamId:start.holder.id}:{kind:"participant",participantId:start.holder.id}}));
  const modelJson=JSON.stringify(input),model=readPrivateModel(modelJson,limits);
  const issues=executionPolicyIssues(policy,model);if(issues.length)throw Error(issues.join("\n"));
  // Every advertised starting position must be an owned playable resource in this private policy.
  for(const seat of resolved.seats){const start=topology.starts.find(start=>positionKey(start.position)===positionKey(seat.position)),member=members.find(p=>p.id===seat.participantId)!;
    const ownerId=start?.holder.kind==="participant"?start.holder.id:null,owner=ownerId===null?undefined:members.find(p=>p.id===ownerId);
    const allowed=ownerId!==null?ownerId===member.id||policy.territory==="shared-team-v1"&&owner?.teamId!==null&&owner?.teamId===member.teamId:start?.holder.kind==="team"&&policy.territory==="shared-team-v1"&&start.holder.id===member.teamId;
    if(!allowed||!start||start.tokens<1)throw Error("This private policy requires an eligible owned starting tile at every assigned position.");
  }
  return {model,modelJson,topology,assignment,policy,limits:structuredClone(limits)};
}
