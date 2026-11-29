/** Explicit artificial fixtures. No account, ownership, browser or playable-capacity claim. */
import {currentOwnerContent} from "../../src/content/current";
import {libraryOf} from "../../src/content/validation";
import {participantId,type PrivateModelInput} from "../../src/multiplayer/foundation";
import {executionPolicyReferences,type ExecutionPolicy} from "../../src/multiplayer/execution-policy";
import type {ExecutionSetup,PrivateDeal} from "../../src/multiplayer/engine-v1";
import type {Orientation} from "../../src/multiplayer/configuration";
import {multiplayerFixture,modelBudget} from "./multiplayer-model";

export function executionFixture(count=2,rows=3,cols=5,teams=0){
  const {input,topology}=multiplayerFixture(count,rows,cols,teams),library=libraryOf(structuredClone(currentOwnerContent()));
  const deck=[...Array(3).fill("n001"),...["n002","n003","n004","n008","n009","n010"].flatMap(id=>[id,id])];
  for(const p of input.participants)p.deck=[...deck];
  input.deckPolicies[0].maxCopies=2;
  const policy:ExecutionPolicy={schema:1,classification:"private-provisional",relationships:"fixed-affiliations-v1",territory:teams?"shared-team-v1":"individual-v1",targeting:"basic-influence-only-v1",
    turns:"explicit-cyclic-v1",turnOrder:input.participants.map(p=>participantId.parse(p.id)),startingParticipantId:participantId.parse(input.participants[0].id),scoring:"affiliation-row-power-v1",ties:"shared-draw-v1",completion:"full-active-cycle-passes-v1",elimination:"retain-cards-neutralize-inactive-territory-v1",mulligan:"draw-before-return-v1",draw:"after-first-personal-turn-v1",timing:"untimed-v1",rewardsEligible:false,ratingsEligible:false};
  input.policies=structuredClone(executionPolicyReferences(policy)) as PrivateModelInput["policies"];
  input.starts.policy={id:"private:registration-order-v1",revision:1};
  const east:Orientation={xx:1,xy:0,yx:0,yy:1},west:Orientation={xx:-1,xy:0,yx:0,yy:1},south:Orientation={xx:0,xy:-1,yx:1,yy:0},north:Orientation={xx:0,xy:1,yx:-1,yy:0};
  const perimeter:{row:number;col:number;orientation:Orientation}[]=[];
  for(let col=0;col<cols;col++)perimeter.push({row:0,col,orientation:south});
  for(let row=1;row<rows;row++)perimeter.push({row,col:cols-1,orientation:west});
  for(let col=cols-2;col>=0;col--)perimeter.push({row:rows-1,col,orientation:north});
  for(let row=rows-2;row>0;row--)perimeter.push({row,col:0,orientation:east});
  const spots=count===2?[{row:0,col:0,orientation:east},{row:0,col:cols-1,orientation:west}]:
    count===4&&teams===2?[{row:0,col:0,orientation:east},{row:0,col:cols-1,orientation:west},{row:rows-1,col:0,orientation:east},{row:rows-1,col:cols-1,orientation:west}]:
    Array.from({length:count},(_,i)=>perimeter[Math.floor(i*perimeter.length/count)]);
  if(new Set(spots.map(p=>`${p.row}:${p.col}`)).size!==count)throw Error("Fixture needs enough distinct perimeter positions.");
  topology.seats=spots.map((p,i)=>({id:`seat-${i}`,position:{row:p.row,col:p.col},orientation:{...p.orientation}}));
  topology.starts=spots.map((p,i)=>({position:{row:p.row,col:p.col},holder:teams?{kind:"team" as const,id:input.participants[i].teamId!}:{kind:"participant" as const,id:input.participants[i].id},tokens:1,fortification:0}));
  if(count===2)topology.starts=Array.from({length:rows},(_,row)=>[
    {position:{row,col:0},holder:{kind:"participant" as const,id:input.participants[0].id},tokens:1,fortification:0},
    {position:{row,col:cols-1},holder:{kind:"participant" as const,id:input.participants[1].id},tokens:1,fortification:0},
  ]).flat();
  input.starts.assignments=spots.map((p,i)=>({participantId:input.participants[i].id,position:{row:p.row,col:p.col},orientation:{id:`private:matrix:${p.orientation.xx}:${p.orientation.xy}:${p.orientation.yx}:${p.orientation.yy}`,revision:1}}));
  input.initialTerritory=topology.starts.map(t=>({position:{...t.position},holder:t.holder.kind==="team"?{kind:"team",teamId:t.holder.id}:t.holder.kind==="participant"?{kind:"participant",participantId:t.holder.id}:{kind:"neutral"}}));
  const deals:Record<string,PrivateDeal>=Object.fromEntries(input.participants.map(p=>[p.id,{instances:p.deck.map((_,n)=>`fixture:${p.id}:${n}`),initialOrder:p.deck.map((_,n)=>n),openingOrder:Array.from({length:p.deck.length-5},(_,n)=>n)}]));
  const setup:ExecutionSetup={modelJson:JSON.stringify(input),topology,limits:modelBudget,assignment:{kind:"registration-order"},policy,library,deals};
  return {setup,input,topology,policy,library,deals};
}
