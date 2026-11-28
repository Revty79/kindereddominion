/** Versioned generalized initialization. Execution is deliberately added separately. */
import {z} from "zod";
import {readPrivateModel,participantId,rosterRelationship,freeze,type ModelLimits,type ParticipantId,type PrivateModel} from "./foundation";

const natural=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive=natural.positive();
const position=z.object({row:natural,col:natural}).strict();
export const orientationSchema=z.object({xx:z.number().int().min(-1).max(1),xy:z.number().int().min(-1).max(1),
  yx:z.number().int().min(-1).max(1),yy:z.number().int().min(-1).max(1)}).strict().refine(m=>
  m.xx*m.xx+m.xy*m.xy===1&&m.yx*m.yx+m.yy*m.yy===1&&m.xx*m.yx+m.xy*m.yy===0,"Orientation must be an orthogonal grid rotation/reflection.");
export type Orientation=z.infer<typeof orientationSchema>;
const relationshipPolicy=z.object({teammate:z.enum(["ally","neutral"]),other:z.enum(["opponent","neutral"])}).strict();
export function evaluateRelationship(model:PrivateModel,actor:ParticipantId,target:ParticipantId,policy:z.infer<typeof relationshipPolicy>){
  const approved=relationshipPolicy.parse(policy),relation=rosterRelationship(model,actor,target);
  return relation==="self"?"self":approved[relation==="teammate"?"teammate":"other"];
}
export const transformedOffset=(x:number,y:number,input:Orientation)=>{
  const m=orientationSchema.parse(input);return {x:m.xx*x+m.xy*y,y:m.yx*x+m.yy*y};
};
const holder=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("neutral")}).strict(),
  z.object({kind:z.literal("participant"),id:z.string().min(1)}).strict(),
  z.object({kind:z.literal("team"),id:z.string().min(1)}).strict(),
]);
export const topologySchema=z.object({
  schema:z.literal(1),adjacency:z.literal("orthogonal"),rows:positive,cols:positive,maxTokens:positive,maxFortification:natural,
  blocked:z.array(position),
  starts:z.array(z.object({position,holder,tokens:natural,fortification:natural}).strict()),
  seats:z.array(z.object({id:z.string().min(1),position,orientation:orientationSchema}).strict()),
}).strict();
export type BattlefieldTopology=z.infer<typeof topologySchema>;

export function validateTopology(value:unknown,model:PrivateModel,limits:ModelLimits):BattlefieldTopology{
  const b=topologySchema.parse(value),key=(p:z.infer<typeof position>)=>`${p.row}:${p.col}`;
  const cells=b.rows*b.cols;
  if(!Number.isSafeInteger(cells)||cells>limits.maxBoardCells)throw Error("Topology exceeds operational cell budget.");
  if(b.rows!==model.battlefield.rows||b.cols!==model.battlefield.cols)throw Error("Topology dimensions differ from the frozen model.");
  const blocked=new Set(b.blocked.map(key)),starts=new Set(b.starts.map(s=>key(s.position))),seats=new Set(b.seats.map(s=>s.id));
  if(blocked.size!==b.blocked.length||starts.size!==b.starts.length||seats.size!==b.seats.length)throw Error("Overlapping topology records or duplicate seats.");
  if(new Set(b.seats.map(s=>key(s.position))).size!==b.seats.length)throw Error("Starting seats overlap.");
  if(b.seats.length!==model.participants.length)throw Error("A seat is required for every participant.");
  const participants=new Set(model.participants.map(p=>String(p.id))),teams=new Set(model.teams.map(t=>String(t.id)));
  const valid=(p:z.infer<typeof position>)=>p.row<b.rows&&p.col<b.cols;
  for(const p of b.blocked)if(!valid(p))throw Error("Blocked position is out of bounds.");
  for(const t of b.starts){
    if(!valid(t.position)||blocked.has(key(t.position)))throw Error("Starting tile is blocked or out of bounds.");
    if(t.tokens>b.maxTokens||t.fortification>b.maxFortification)throw Error("Starting values exceed their configured cap.");
    if(t.holder.kind==="neutral"&&(t.tokens!==0||t.fortification!==0))throw Error("Neutral starting tiles cannot contain owned placement resources.");
    if(t.holder.kind==="participant"&&!participants.has(t.holder.id)||t.holder.kind==="team"&&!teams.has(t.holder.id))throw Error("Starting ownership references an unknown participant or team.");
  }
  for(const s of b.seats)if(!valid(s.position)||blocked.has(key(s.position)))throw Error("Seat is blocked or out of bounds.");
  // Connected playable topology is the only currently supported geometry contract.
  const origin=b.seats[0]?.position;if(!origin)throw Error("No starting seat.");
  const seen=new Set<string>([key(origin)]),queue=[origin];
  for(let i=0;i<queue.length;i++)for(const [dr,dc]of [[1,0],[-1,0],[0,1],[0,-1]]){
    const p={row:queue[i].row+dr,col:queue[i].col+dc},k=key(p);
    if(p.row>=0&&p.col>=0&&valid(p)&&!blocked.has(k)&&!seen.has(k)){seen.add(k);queue.push(p);}
  }
  if(seen.size!==cells-blocked.size)throw Error("Playable topology contains unreachable components.");
  return structuredClone(b);
}

export type AssignmentMethod={kind:"registration-order"}|{kind:"deterministic-random";seed:number}|
  {kind:"competitive-seeding";ranks:ReadonlyMap<ParticipantId,number>}|
  {kind:"administrator";seats:ReadonlyMap<ParticipantId,string>}|{kind:"player-selected"};
export function assignStartingSeats(model:PrivateModel,topology:BattlefieldTopology,method:AssignmentMethod,phase:"lobby"|"active"){
  if(phase!=="lobby")throw Error("The active roster is locked; late entry and reassignment are unavailable.");
  if(method.kind==="player-selected")throw Error("Player-selected starting positions require a reviewed reservation policy and are not operational.");
  let roster=[...model.participants].sort((a,b)=>a.registrationOrder-b.registrationOrder);
  if(method.kind==="deterministic-random"){
    if(!Number.isSafeInteger(method.seed)||method.seed<1||method.seed>0xffffffff)throw Error("Provide explicit nonzero uint32 assignment entropy.");
    let seed=method.seed;for(let i=roster.length-1;i>0;i--){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;const n=(seed>>>0)%(i+1);[roster[i],roster[n]]=[roster[n],roster[i]];}
  }
  if(method.kind==="competitive-seeding"){
    if(method.ranks.size!==roster.length||roster.some(p=>!Number.isSafeInteger(method.ranks.get(p.id)))||new Set(method.ranks.values()).size!==roster.length)throw Error("Every participant needs a unique explicit seed rank.");
    roster.sort((a,b)=>method.ranks.get(a.id)!-method.ranks.get(b.id)!);
  }
  if(topology.seats.length!==roster.length)throw Error("Seat count differs from roster.");
  if(method.kind==="administrator"&&method.seats.size!==roster.length)throw Error("Every participant needs an explicit seat assignment.");
  const result=roster.map((p,i)=>{
    const seat=method.kind==="administrator"?topology.seats.find(s=>s.id===method.seats.get(p.id)):topology.seats[i];
    if(!seat)throw Error("Unknown or missing assigned seat.");return {participantId:p.id,seatId:seat.id,position:{...seat.position},orientation:{...seat.orientation}};
  });
  if(new Set(result.map(a=>a.seatId)).size!==roster.length)throw Error("Assigned seats overlap.");
  return result;
}

export const commandSchema=z.object({schema:z.literal(1),family:z.literal("generalized-private-v1"),
  actor:z.string().min(1).max(120),requestId:z.string().min(1).max(120),expectedRevision:natural,
  action:z.discriminatedUnion("type",[
    z.object({type:z.literal("mulligan"),cards:z.array(z.string().min(1)).max(1000)}).strict(),
    z.object({type:z.literal("play"),card:z.string().min(1).max(120),row:natural,col:natural}).strict(),
    z.object({type:z.literal("pass")}).strict(),z.object({type:z.literal("surrender")}).strict(),
  ]),
}).strict();
export type GeneralizedCommand=z.infer<typeof commandSchema>;
export const eventSchema=z.object({schema:z.literal(1),family:z.literal("generalized-private-v1"),sequence:natural,revision:natural,
  type:z.enum(["initialized","command-accepted","completed"]),actor:participantId.nullable(),requestId:z.string().min(1).max(120).nullable()}).strict();
export type GeneralizedEvent=z.infer<typeof eventSchema>;
export function validateEventContinuation(events:unknown[],model:PrivateModel,previous:{sequence:number;revision:number}){
  let {sequence,revision}=previous;const members=new Set(model.participants.map(p=>p.id));
  return events.map(value=>{const event=eventSchema.parse(value);
    if(event.sequence!==sequence+1||event.revision<revision)throw Error("Event continuation is out of order.");
    if(event.actor!==null&&!members.has(event.actor))throw Error("Event actor is outside the frozen roster.");
    if(event.type==="command-accepted"&&(event.actor===null||event.requestId===null))throw Error("Accepted commands need an actor and request identity.");
    sequence=event.sequence;revision=event.revision;return freeze(event);
  });
}
export function initializeMatchModel(json:string,topology:unknown,limits:ModelLimits,method:AssignmentMethod){
  const model=readPrivateModel(json,limits),board=validateTopology(topology,model,limits),seats=assignStartingSeats(model,board,method,"lobby");
  const event:GeneralizedEvent={schema:1,family:"generalized-private-v1",sequence:0,revision:0,type:"initialized",actor:null,requestId:null};
  return freeze({format:"kindred-generalized-match-state" as const,schema:1 as const,family:"generalized-private-v1" as const,
    revision:0,phase:"initialized" as const,rosterLocked:true,model,topology:board,seats,
    assignment:{method:method.kind,algorithm:method.kind==="deterministic-random"?"xorshift32-v1":null,
      seed:method.kind==="deterministic-random"?method.seed:null,
      ranks:method.kind==="competitive-seeding"?[...method.ranks].map(([participantId,rank])=>({participantId,rank})):null},events:[event]});
}
