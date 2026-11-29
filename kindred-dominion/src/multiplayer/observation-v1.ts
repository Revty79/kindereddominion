/** Closed participant projection, shared by transport, AI and permitted replay perspectives. */
import {executionLegalPlays,executionScore,type ExecutionState} from "./engine-v1";
import {participantId} from "./foundation";

export function executionPublicEvents(state:ExecutionState){
  return state.events.slice(-120).flatMap(event=>{
    const d=event.data as any;let data:unknown;
    switch(event.type){
      case "initialized":data={engineVersion:state.engineVersion,classification:"private-provisional"};break;
      case "draw":data={count:d.count};break;
      case "opening-completed":data={exchanged:d.exchanged};break;
      case "turn-start":data={turn:d.turn};break;
      case "passed":data={consecutive:d.consecutive};break;
      case "placed":data={card:d.card,definitionId:d.definitionId,row:d.row,col:d.col,owner:d.owner,controller:d.controller};break;
      case "influence":data={row:d.row,col:d.col,mechanic:d.mechanic,before:{holder:d.before.holder,tokens:d.before.tokens,fortification:d.before.fortification},after:{holder:d.after.holder,tokens:d.after.tokens,fortification:d.after.fortification}};break;
      case "zero-power-removed":data={card:d.card};break;
      case "surrendered":data={remainingCardPolicy:state.policy.elimination,individualOwnershipRetained:true};break;
      case "completed":data={result:state.result};break;
      default:return [];
    }
    return [{sequence:event.sequence,revision:event.revision,type:event.type,actor:event.actor,data}];
  });
}
export function participantObservation(state:ExecutionState,viewerValue:string){
  const viewer=participantId.parse(viewerValue),me=Object.hasOwn(state.participants,viewer)?state.participants[viewer]:undefined;
  if(!me)throw Error("Projection viewer is outside the frozen roster.");
  const binding=state.initialization.model.participants.find(p=>p.id===viewer)!,deckPolicy=state.initialization.model.deckPolicies.find(d=>d.id===binding.deckPolicyId)!,policy=state.policy;
  const face=(id:string)=>{const card=state.cards[id];return {id:card.id,definitionId:card.definitionId,owner:card.owner,controller:card.controller,power:state.definitions[card.definitionId].power};};
  return {schema:1,family:state.family,engineVersion:state.engineVersion,revision:state.revision,status:state.phase,participantId:viewer,
    activeParticipantId:state.active,turn:state.turn,passed:[...state.passed],result:state.result,
    configuration:{openingHand:deckPolicy.openingHand,deckSize:binding.deck.length,
      battlefield:{rows:state.initialization.topology.rows,cols:state.initialization.topology.cols,maxTokens:state.initialization.topology.maxTokens,maxFortification:state.initialization.topology.maxFortification}},
    policy:{schema:policy.schema,classification:policy.classification,relationships:policy.relationships,territory:policy.territory,targeting:policy.targeting,turns:policy.turns,
      turnOrder:[...policy.turnOrder],startingParticipantId:policy.startingParticipantId,scoring:policy.scoring,ties:policy.ties,completion:policy.completion,elimination:policy.elimination,
      mulligan:policy.mulligan,draw:policy.draw,timing:policy.timing,rewardsEligible:false,ratingsEligible:false},
    participants:Object.values(state.participants).map(player=>({id:player.id,teamId:player.teamId,status:player.status,openingDone:player.openingDone,turns:player.turns,
      handCount:player.hand.length,drawCount:player.draw.length,graveyard:player.graveyard.map(face),orientation:{...player.orientation}})),
    ownHand:me.hand.map(face),openingDone:me.openingDone,
    board:state.board.map(cell=>({row:cell.row,col:cell.col,blocked:cell.blocked,holder:cell.holder===null?null:{kind:cell.holder.kind,id:cell.holder.id},openedBy:cell.openedBy,
      tokens:cell.tokens,fortification:cell.fortification,creature:cell.creature?face(cell.creature):null})),
    scores:executionScore(state),legalActions:executionLegalPlays(state,me.id),events:executionPublicEvents(state),eventsTotal:state.events.length,
  };
}
export type ParticipantObservation=ReturnType<typeof participantObservation>;
/** Observer DTO is built from public fields; no synthetic participant or hand. */
export function publicObservation(state:ExecutionState){
  const face=(id:string)=>{const card=state.cards[id];return {id:card.id,definitionId:card.definitionId,owner:card.owner,controller:card.controller,power:state.definitions[card.definitionId].power};},policy=state.policy;
  return {schema:1,family:state.family,engineVersion:state.engineVersion,revision:state.revision,status:state.phase,participantId:null,
    activeParticipantId:state.active,turn:state.turn,passed:[...state.passed],result:state.result,
    configuration:{openingHand:0,deckSize:0,battlefield:{rows:state.initialization.topology.rows,cols:state.initialization.topology.cols,maxTokens:state.initialization.topology.maxTokens,maxFortification:state.initialization.topology.maxFortification}},
    policy:{schema:policy.schema,classification:policy.classification,relationships:policy.relationships,territory:policy.territory,targeting:policy.targeting,turns:policy.turns,
      turnOrder:[...policy.turnOrder],startingParticipantId:policy.startingParticipantId,scoring:policy.scoring,ties:policy.ties,completion:policy.completion,elimination:policy.elimination,
      mulligan:policy.mulligan,draw:policy.draw,timing:policy.timing,rewardsEligible:false,ratingsEligible:false},
    participants:Object.values(state.participants).map(player=>({id:player.id,teamId:player.teamId,status:player.status,openingDone:player.openingDone,turns:player.turns,
      handCount:player.hand.length,drawCount:player.draw.length,graveyard:player.graveyard.map(face),orientation:{...player.orientation}})),
    ownHand:[],openingDone:true,board:state.board.map(cell=>({row:cell.row,col:cell.col,blocked:cell.blocked,holder:cell.holder===null?null:{kind:cell.holder.kind,id:cell.holder.id},openedBy:cell.openedBy,
      tokens:cell.tokens,fortification:cell.fortification,creature:cell.creature?face(cell.creature):null})),
    scores:executionScore(state),legalActions:[],events:executionPublicEvents(state),eventsTotal:state.events.length};
}
/** Private deterministic baseline; the selector cannot inspect hidden state or another hand. */
export function choosePrivateBasicAi(observation:ParticipantObservation){
  const me=observation.participants.find(p=>p.id===observation.participantId);
  if(!me||me.status!=="active"||observation.status==="finished")return null;
  if(observation.status==="mulligan")return observation.openingDone?null:{type:"mulligan" as const,cards:[]};
  if(observation.activeParticipantId!==observation.participantId)return null;
  return observation.legalActions[0]??{type:"pass" as const};
}
