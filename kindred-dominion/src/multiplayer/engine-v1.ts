/** Private versioned execution. Never reinterpret accepted Classic states or records. */
import {z} from "zod";
import type {CardDefinition,CardLibrary} from "../engine/types";
import {constructionIssues,type DeckConstruction} from "../content/deck-construction";
import {freeze,participantId,teamId,type ParticipantId,type TeamId,type ModelLimits} from "./foundation";
import {initializeMatchModel,transformedOffset,type AssignmentMethod,type Orientation} from "./configuration";
import {executionPolicySchema,executionPolicyIssues,generalizedDeckCapabilityIssues,GENERALIZED_ENGINE,GENERALIZED_FAMILY,type ExecutionPolicy} from "./execution-policy";

type Initialization=ReturnType<typeof initializeMatchModel>;
export type Holder={kind:"participant";id:ParticipantId}|{kind:"team";id:TeamId}|null;
type PlayingCard={id:string;definitionId:string;originalParticipantId:ParticipantId;owner:ParticipantId;controller:ParticipantId;location:"draw"|"hand"|"battlefield"|"graveyard"};
type Participant={id:ParticipantId;teamId:TeamId|null;orientation:Orientation;status:"active"|"surrendered";openingDone:boolean;turns:number;draw:string[];hand:string[];graveyard:string[]};
type Cell={row:number;col:number;blocked:boolean;holder:Holder;openedBy:ParticipantId|null;tokens:number;fortification:number;creature:string|null};
type Event={sequence:number;revision:number;type:string;actor:ParticipantId|null;data:unknown};
/** Server-generated opaque instance IDs and independent private permutations. Never client input. */
export type PrivateDeal={instances:string[];initialOrder:number[];openingOrder:number[]};
export type PrivateOutcome={schema:1;reason:"passes"|"last-affiliation"|"all-eliminated";winner:string|null;tied:string[];scores:Record<string,number>;eligibility:"private-development"};
type MutableState={
  schema:1;family:typeof GENERALIZED_FAMILY;engineVersion:typeof GENERALIZED_ENGINE;classification:"private-provisional";
  initialization:Initialization;policy:ExecutionPolicy;definitions:CardLibrary;deals:Record<string,PrivateDeal>;
  revision:number;phase:"mulligan"|"playing"|"finished";active:ParticipantId;turn:number;passed:ParticipantId[];
  participants:Record<string,Participant>;cards:Record<string,PlayingCard>;board:Cell[];events:Event[];result:PrivateOutcome|null;
};
export type ExecutionState=ReturnType<typeof freeze<MutableState>>;
export type ExecutionSetup={modelJson:string;topology:unknown;limits:ModelLimits;assignment:AssignmentMethod;policy:unknown;library:CardLibrary;deals:Record<string,PrivateDeal>};
const natural=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const executionActionSchema=z.discriminatedUnion("type",[
  z.object({type:z.literal("mulligan"),cards:z.array(z.string().min(1).max(120))}).strict(),
  z.object({type:z.literal("play"),card:z.string().min(1).max(120),row:natural,col:natural}).strict(),
  z.object({type:z.literal("pass")}).strict(),z.object({type:z.literal("surrender")}).strict(),
]);
export type ExecutionAction=z.infer<typeof executionActionSchema>;
const key=(p:{row:number;col:number})=>`${p.row}:${p.col}`;
const holderKey=(h:Holder)=>h===null?"neutral":`${h.kind}:${h.id}`;
const affiliation=(p:Pick<Participant,"id"|"teamId">)=>p.teamId===null?`participant:${p.id}`:`team:${p.teamId}`;
const emit=(s:MutableState,type:string,actor:ParticipantId|null,data:unknown)=>s.events.push({sequence:s.events.length+1,revision:s.revision,type,actor,data});
function permutation(order:unknown,length:number):order is number[]{return Array.isArray(order)&&order.length===length&&new Set(order).size===length&&order.every(n=>Number.isSafeInteger(n)&&n>=0&&n<length);}
function reorder(ids:string[],order:readonly number[]){if(!permutation(order,ids.length))throw Error("Private shuffle permutation is invalid.");const before=[...ids];ids.splice(0,ids.length,...order.map(n=>before[n]));}
function draw(s:MutableState,p:Participant,amount:number){let count=0;while(count<amount&&p.draw.length){const id=p.draw.shift()!;p.hand.push(id);s.cards[id].location="hand";count++;}if(count)emit(s,"draw",p.id,{count});}
function cellAt(s:ExecutionState,row:number,col:number){const b=s.initialization.topology;return Number.isSafeInteger(row)&&Number.isSafeInteger(col)&&row>=0&&col>=0&&row<b.rows&&col<b.cols?s.board[row*b.cols+col]:undefined;}
function mutableCell(s:MutableState,row:number,col:number){return cellAt(s,row,col) as Cell|undefined;}
function relation(s:ExecutionState,holder:Holder,actor:ParticipantId):"self"|"ally"|"opponent"|"neutral"{
  if(holder===null)return "neutral";
  const p=s.participants[actor];
  if(holder.kind==="team")return p.teamId===holder.id?"ally":"opponent";
  if(holder.id===actor)return "self";
  const other=s.participants[holder.id];return p.teamId!==null&&other.teamId===p.teamId?"ally":"opponent";
}
export function mayUseTerritory(s:ExecutionState,holder:Holder,actor:ParticipantId){
  const r=relation(s,holder,actor);return r==="self"||r==="ally"&&s.policy.territory==="shared-team-v1";
}
function claimedHolder(s:ExecutionState,actor:ParticipantId):Holder{
  const p=s.participants[actor];return s.policy.territory==="shared-team-v1"&&p.teamId!==null?{kind:"team",id:p.teamId}:{kind:"participant",id:actor};
}

/** Replays validate captured deck legality; live account/ownership authority stays in existing server services. */
export function createPrivateExecution(setup:ExecutionSetup):ExecutionState{
  const initialization=initializeMatchModel(setup.modelJson,setup.topology,setup.limits,setup.assignment),model=initialization.model;
  const policy=executionPolicySchema.parse(setup.policy),issues=executionPolicyIssues(policy,model);
  if(model.participants.length<2)issues.push("Execution needs at least two distinct participants.");
  const method=initialization.assignment.method,expectedMethod=method==="registration-order"?"registration-order":method==="deterministic-random"?"seeded":"manual";
  if(model.starts.method!==expectedMethod||model.starts.policy.id!==`private:${method}-v1`||model.starts.policy.revision!==1||
    model.starts.seed!==(method==="deterministic-random"?String(initialization.assignment.seed):null))issues.push("Frozen starting policy/entropy differs from the resolved assignment algorithm.");
  for(const seat of initialization.seats){
    const recorded=model.starts.assignments.find(a=>a.participantId===seat.participantId);
    if(!recorded||key(recorded.position)!==key(seat.position))issues.push("Frozen starting assignment differs from the resolved topology seat.");
    if(recorded&&(recorded.orientation.id!==`private:matrix:${seat.orientation.xx}:${seat.orientation.xy}:${seat.orientation.yx}:${seat.orientation.yy}`||recorded.orientation.revision!==1))issues.push("Frozen orientation reference differs from the resolved matrix.");
  }
  const expectedTerritory=new Map(initialization.topology.starts.flatMap(t=>t.holder.kind==="neutral"?[]:[[key(t.position),`${t.holder.kind}:${t.holder.id}`]]));
  const recordedTerritory=new Map(model.initialTerritory.flatMap(t=>t.holder.kind==="neutral"?[]:[[key(t.position),t.holder.kind==="participant"?`participant:${t.holder.participantId}`:`team:${t.holder.teamId}`]]));
  if(expectedTerritory.size!==recordedTerritory.size||[...expectedTerritory].some(([k,v])=>recordedTerritory.get(k)!==v))issues.push("Frozen territory differs from the executable topology.");
  for(const p of model.participants){
    const d=model.deckPolicies.find(d=>d.id===p.deckPolicyId)!;
    if(p.id.length>96)issues.push(`${p.id}: participant identity exceeds the command identifier envelope.`);
    const deal=Object.hasOwn(setup.deals,p.id)?setup.deals[p.id]:undefined;
    if(!deal||Object.keys(deal).some(k=>!["instances","initialOrder","openingOrder"].includes(k))||
      !Array.isArray(deal.instances)||deal.instances.length!==p.deck.length||deal.instances.some(id=>typeof id!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(id))||
      !permutation(deal.initialOrder,p.deck.length)||!permutation(deal.openingOrder,p.deck.length-d.openingHand))issues.push(`${p.id}: invalid private instance/deal plan.`);
    const construction:DeckConstruction={schema:1,size:structuredClone(d.size),openingHand:d.openingHand,maxCopies:d.maxCopies,cardLimits:{...d.cardLimits},kindreds:[],collections:[],excludeCards:[],mixed:true,execution:"generalized-private"};
    issues.push(...constructionIssues(p.deck,setup.library,{mode:"standard",collection:"mixed"},construction).map(message=>`${p.id}: ${message}`));
    issues.push(...generalizedDeckCapabilityIssues(p.deck,setup.library).map(message=>`${p.id}: ${message}`));
  }
  const instances=Object.values(setup.deals).flatMap(d=>d?.instances??[]);
  if(Object.keys(setup.deals).length!==model.participants.length||Object.keys(setup.deals).some(id=>!model.participants.some(p=>p.id===id))||new Set(instances).size!==instances.length)issues.push("Private deal plan has duplicate instances or unknown participants.");
  if(issues.length)throw Error([...new Set(issues)].join("\n"));
  const definitions=Object.fromEntries([...new Set(model.participants.flatMap(p=>[...p.deck]))].map(id=>[id,structuredClone(setup.library[id])])) as CardLibrary;
  const s:MutableState={schema:1,family:GENERALIZED_FAMILY,engineVersion:GENERALIZED_ENGINE,classification:"private-provisional",initialization,policy,definitions,
    deals:structuredClone(setup.deals),revision:0,phase:"mulligan",active:policy.startingParticipantId,turn:0,passed:[],participants:{},cards:{},board:[],events:[],result:null};
  const b=initialization.topology,blocked=new Set(b.blocked.map(key));
  for(let row=0;row<b.rows;row++)for(let col=0;col<b.cols;col++)s.board.push({row,col,blocked:blocked.has(`${row}:${col}`),holder:null,openedBy:null,tokens:0,fortification:0,creature:null});
  for(const t of b.starts)Object.assign(mutableCell(s,t.position.row,t.position.col)!,{holder:t.holder.kind==="neutral"?null:t.holder.kind==="participant"?{kind:"participant",id:participantId.parse(t.holder.id)}:{kind:"team",id:teamId.parse(t.holder.id)},tokens:t.tokens,fortification:t.fortification});
  for(const p of [...model.participants].sort((a,b)=>a.registrationOrder-b.registrationOrder)){
    const seat=initialization.seats.find(a=>a.participantId===p.id)!,participant:Participant={id:p.id,teamId:p.teamId,orientation:{...seat.orientation},status:"active",openingDone:false,turns:0,draw:[],hand:[],graveyard:[]};
    s.participants[p.id]=participant;
    for(let n=0;n<p.deck.length;n++){const id=s.deals[p.id].instances[n];s.cards[id]={id,definitionId:p.deck[n],originalParticipantId:p.id,owner:p.id,controller:p.id,location:"draw"};participant.draw.push(id);}
    reorder(participant.draw,s.deals[p.id].initialOrder);draw(s,participant,model.deckPolicies.find(d=>d.id===p.deckPolicyId)!.openingHand);
  }
  emit(s,"initialized",null,{engineVersion:s.engineVersion,policy:s.policy,classification:s.classification});
  assertExecutionInvariants(s);return freeze(s);
}

export function executionPlacementIssue(s:ExecutionState,actor:ParticipantId,cardId:string,row:number,col:number):string|null{
  const p=s.participants[actor];if(!p||p.status!=="active")return "This participant cannot act.";
  if(s.phase!=="playing"||s.active!==actor)return "It is not your placement turn.";
  const card=Object.hasOwn(s.cards,cardId)?s.cards[cardId]:undefined;
  if(!card||card.owner!==actor||card.controller!==actor||!p.hand.includes(cardId))return "Choose a card from your own hand.";
  const cell=cellAt(s,row,col);if(!cell||cell.blocked)return "This position is outside the playable battlefield.";
  if(!mayUseTerritory(s,cell.holder,actor))return "This tile is outside your permitted territory.";
  if(cell.creature)return "This position is occupied.";
  if(cell.tokens<s.definitions[card.definitionId].rank)return "This tile does not meet the printed placement rank.";
  return null;
}
export function executionLegalPlays(s:ExecutionState,actor=s.active):Extract<ExecutionAction,{type:"play"}>[]{
  const p=s.participants[actor];if(!p||s.phase!=="playing"||s.active!==actor||p.status!=="active")return [];
  return p.hand.flatMap(card=>s.board.filter(c=>!executionPlacementIssue(s,actor,card,c.row,c.col)).map(c=>({type:"play" as const,card,row:c.row,col:c.col})));
}

function influence(s:MutableState,c:Cell,actor:ParticipantId,point:CardDefinition["influence"][number]){
  if(c.blocked)return;
  const r=relation(s,c.holder,actor),friendly=mayUseTerritory(s,c.holder,actor),b=s.initialization.topology;
  if(r==="ally"&&!friendly||c.creature&&!friendly)return;
  const before={holder:holderKey(c.holder),tokens:c.tokens,fortification:c.fortification};
  const claim=(tokens:number)=>{c.holder=claimedHolder(s,actor);c.openedBy=actor;c.tokens=Math.min(tokens,b.maxTokens);c.fortification=0;};
  if(point.mechanic==="fortification"){if(friendly)c.fortification=Math.min(c.fortification+point.amount,b.maxFortification);}
  else if(point.mechanic==="overthrow"){if(r==="opponent"&&point.amount>0)claim(point.amount);}
  else for(let n=0;n<point.amount;n++){
    if(mayUseTerritory(s,c.holder,actor))c.tokens=Math.min(c.tokens+1,b.maxTokens);
    else if(c.holder!==null&&c.fortification>0)c.fortification--;
    else claim(1);
  }
  const after={holder:holderKey(c.holder),tokens:c.tokens,fortification:c.fortification};
  if(JSON.stringify(before)!==JSON.stringify(after))emit(s,"influence",actor,{row:c.row,col:c.col,mechanic:point.mechanic,before,after});
}
function activeIds(s:ExecutionState){return s.policy.turnOrder.filter(id=>s.participants[id].status==="active");}
function nextActive(s:ExecutionState,after:ParticipantId){const order=s.policy.turnOrder,start=order.indexOf(after);for(let n=1;n<=order.length;n++){const id=order[(start+n)%order.length];if(s.participants[id].status==="active")return id;}return after;}
function beginTurn(s:MutableState){s.turn++;const p=s.participants[s.active];p.turns++;if(p.turns>1)draw(s,p,1);emit(s,"turn-start",p.id,{turn:s.turn});}
export function executionScore(s:ExecutionState){
  const groups=[...new Set(Object.values(s.participants).map(affiliation))].sort(),totals=Object.fromEntries(groups.map(g=>[g,0])),individualPower=Object.fromEntries(Object.keys(s.participants).map(id=>[id,0]));
  const rows=Array.from({length:s.initialization.topology.rows},()=>({powers:Object.fromEntries(groups.map(g=>[g,0])),winner:null as string|null,points:0}));
  for(const c of s.board)if(c.creature){const card=s.cards[c.creature],p=s.participants[card.controller];if(p.status==="active"){const power=s.definitions[card.definitionId].power;rows[c.row].powers[affiliation(p)]+=power;individualPower[p.id]+=power;}}
  for(const row of rows){const max=Math.max(...Object.values(row.powers)),winners=groups.filter(g=>row.powers[g]===max);if(max>0&&winners.length===1){row.winner=winners[0];row.points=max;totals[row.winner]+=max;}}
  if([...Object.values(totals),...Object.values(individualPower)].some(n=>!Number.isSafeInteger(n)))throw Error("Private score exceeds integer capacity.");
  return {groups:totals,rows,individualPower};
}
function finish(s:MutableState,reason:PrivateOutcome["reason"]){
  const scores=executionScore(s).groups,eligible=[...new Set(activeIds(s).map(id=>affiliation(s.participants[id])))],max=Math.max(...eligible.map(g=>scores[g])),tied=eligible.filter(g=>scores[g]===max).sort();
  s.phase="finished";s.result={schema:1,reason,winner:tied.length===1?tied[0]:null,tied:tied.length>1?tied:[],scores,eligibility:"private-development"};emit(s,"completed",null,s.result);
}
function surrender(s:MutableState,actor:ParticipantId){
  s.participants[actor].status="surrendered";s.participants[actor].openingDone=true;s.passed=[];
  const alive=activeIds(s),groups=new Set(alive.map(id=>affiliation(s.participants[id])));
  for(const c of s.board){const inactive=c.holder?.kind==="participant"?s.participants[c.holder.id].status!=="active":c.holder?.kind==="team"?!groups.has(`team:${c.holder.id}`):false;if(inactive){c.holder=null;c.openedBy=null;c.tokens=0;c.fortification=0;}}
  emit(s,"surrendered",actor,{remainingCardPolicy:s.policy.elimination,individualOwnershipRetained:true});
  if(groups.size<2){finish(s,groups.size?"last-affiliation":"all-eliminated");return;}
  if(s.active===actor){s.active=nextActive(s,actor);if(s.phase==="playing")beginTurn(s);}
  if(s.phase==="mulligan"&&alive.every(id=>s.participants[id].openingDone)){s.phase="playing";beginTurn(s);}
}

/** Atomic pure transition. A rejected command never mutates its original snapshot. */
export function executePrivateAction(original:ExecutionState,actorValue:string,input:unknown):ExecutionState{
  const actor=participantId.parse(actorValue),p=Object.hasOwn(original.participants,actor)?original.participants[actor]:undefined,action=executionActionSchema.parse(input);
  if(!p||p.status!=="active"||original.phase==="finished")throw Error("This frozen participant cannot act.");
  if(action.type==="mulligan"){
    if(original.phase!=="mulligan"||p.openingDone)throw Error("Opening choice is unavailable.");
    if(action.cards.length>p.hand.length||new Set(action.cards).size!==action.cards.length||action.cards.some(id=>!p.hand.includes(id)))throw Error("Opening choice references another or duplicate card.");
  }else if(action.type!=="surrender"){
    if(original.phase!=="playing"||original.active!==actor)throw Error("It is not your turn.");
    if(action.type==="play"){const issue=executionPlacementIssue(original,actor,action.card,action.row,action.col);if(issue)throw Error(issue);}
  }
  const s=structuredClone(original) as MutableState;s.revision++;
  if(action.type==="surrender")surrender(s,actor);
  else if(action.type==="mulligan"){
    const player=s.participants[actor];player.hand=player.hand.filter(id=>!action.cards.includes(id));draw(s,player,action.cards.length);
    for(const id of action.cards){s.cards[id].location="draw";player.draw.push(id);}reorder(player.draw,s.deals[actor].openingOrder);player.openingDone=true;emit(s,"opening-completed",actor,{exchanged:action.cards.length});
    if(activeIds(s).every(id=>s.participants[id].openingDone)){s.phase="playing";beginTurn(s);}
  }else{
    if(action.type==="play"){
      const player=s.participants[actor],card=s.cards[action.card],definition=s.definitions[card.definitionId],cell=mutableCell(s,action.row,action.col)!;
      player.hand.splice(player.hand.indexOf(card.id),1);card.location="battlefield";cell.creature=card.id;s.passed=[];emit(s,"placed",actor,{card:card.id,definitionId:card.definitionId,row:cell.row,col:cell.col,owner:card.owner,controller:card.controller});
      for(const point of definition.influence){const offset=transformedOffset(point.x,point.y,player.orientation),target=mutableCell(s,cell.row+offset.y,cell.col+offset.x);if(target)influence(s,target,actor,point);}
      if(definition.power===0){cell.creature=null;card.location="graveyard";player.graveyard.push(card.id);emit(s,"zero-power-removed",actor,{card:card.id});}
    }else{s.passed.push(actor);emit(s,"passed",actor,{consecutive:s.passed.length});}
    if(activeIds(s).every(id=>s.passed.includes(id)))finish(s,"passes");else{s.active=nextActive(s,actor);beginTurn(s);}
  }
  assertExecutionInvariants(s);return freeze(s);
}

export function assertExecutionInvariants(s:ExecutionState){
  if(s.family!==GENERALIZED_FAMILY||s.engineVersion!==GENERALIZED_ENGINE||s.schema!==1||s.classification!=="private-provisional")throw Error("Unknown private engine/state version.");
  const ids=Object.keys(s.participants),modelIds=s.initialization.model.participants.map(p=>String(p.id));
  if(ids.length!==modelIds.length||ids.some(id=>!modelIds.includes(id))||!Object.hasOwn(s.participants,s.active))throw Error("Private roster identity changed.");
  if(s.phase!=="finished"&&s.participants[s.active].status!=="active")throw Error("Inactive participant retained the turn.");
  const seen=new Set<string>(),visit=(id:string,owner:ParticipantId|undefined,location:PlayingCard["location"])=>{
    if(seen.has(id)||!Object.hasOwn(s.cards,id))throw Error("Duplicate or unknown card instance.");seen.add(id);const c=s.cards[id];
    if(c.location!==location||owner!==undefined&&c.owner!==owner||c.owner!==c.controller||c.owner!==c.originalParticipantId||!Object.hasOwn(s.participants,c.owner)||!Object.hasOwn(s.definitions,c.definitionId))throw Error("Card zone or individual ownership changed.");
  };
  for(const p of Object.values(s.participants))for(const zone of ["draw","hand","graveyard"] as const)for(const id of p[zone])visit(id,p.id,zone);
  const b=s.initialization.topology,blocked=new Set(b.blocked.map(key));if(s.board.length!==b.rows*b.cols)throw Error("Board size changed.");
  for(let n=0;n<s.board.length;n++){
    const c=s.board[n];if(c.row!==Math.floor(n/b.cols)||c.col!==n%b.cols||c.blocked!==blocked.has(key(c)))throw Error("Board topology changed.");
    if(!Number.isSafeInteger(c.tokens)||c.tokens<0||c.tokens>b.maxTokens||!Number.isSafeInteger(c.fortification)||c.fortification<0||c.fortification>b.maxFortification)throw Error("Invalid placement resources.");
    if(c.holder===null&&(c.tokens!==0||c.fortification!==0)||c.blocked&&(c.holder!==null||c.creature!==null))throw Error("Blocked/neutral territory has invalid resources.");
    if(c.holder?.kind==="participant"&&!Object.hasOwn(s.participants,c.holder.id)||c.holder?.kind==="team"&&!s.initialization.model.teams.some(t=>t.id===c.holder!.id))throw Error("Unknown territory holder.");
    if(c.openedBy!==null&&!Object.hasOwn(s.participants,c.openedBy))throw Error("Unknown territory provenance.");
    if(c.creature)visit(c.creature,undefined,"battlefield");
  }
  if(seen.size!==Object.keys(s.cards).length)throw Error("A card instance disappeared.");
  if(new Set(s.passed).size!==s.passed.length||s.passed.some(id=>s.participants[id]?.status!=="active"))throw Error("Invalid consecutive pass history.");
  if((s.phase==="finished")!==(s.result!==null))throw Error("Completion/result disagree.");
}
