/** Editable provisional defaults. They are never published rules or competitive fairness policy. */
import {rosterSlot,type PrivateExecutionTemplate} from "./template";
import {participantId} from "./foundation";
import type {Orientation} from "./configuration";
export const privateOrientations:Record<string,Orientation>={east:{xx:1,xy:0,yx:0,yy:1},west:{xx:-1,xy:0,yx:0,yy:1},south:{xx:0,xy:-1,yx:1,yy:0},north:{xx:0,xy:1,yx:-1,yy:0}};
export type PrivateDraftSeat={row:number;col:number;orientation:string;controller:"human"|"computer";team:number|null;rank:number};
export function perimeterDraftSeats(count:number,rows:number,cols:number,teams:number):PrivateDraftSeat[]{
  if(![count,rows,cols,teams].every(Number.isSafeInteger)||count<2||rows<2||cols<2||teams<0)throw Error("Enter positive whole-number roster and board settings.");
  const spots:{row:number;col:number;orientation:string}[]=[];
  for(let col=0;col<cols;col++)spots.push({row:0,col,orientation:"south"});
  for(let row=1;row<rows;row++)spots.push({row,col:cols-1,orientation:"west"});
  for(let col=cols-2;col>=0;col--)spots.push({row:rows-1,col,orientation:"north"});
  for(let row=rows-2;row>0;row--)spots.push({row,col:0,orientation:"east"});
  if(count>spots.length)throw Error("This perimeter suggestion needs more distinct edge tiles. Edit a larger board first.");
  const corners=[{row:0,col:0,orientation:"east"},{row:0,col:cols-1,orientation:"west"},{row:rows-1,col:0,orientation:"east"},{row:rows-1,col:cols-1,orientation:"west"}];
  return Array.from({length:count},(_,i)=>({...count===4?corners[i]:spots[Math.floor(i*spots.length/count)],controller:"human",team:teams?i%teams:null,rank:i}));
}
export function draftPrivateTemplate(rows:number,cols:number,seats:readonly PrivateDraftSeat[],teamCount:number,shared:boolean,method:PrivateExecutionTemplate["assignment"]["kind"],seed:number):PrivateExecutionTemplate{
  const order=seats.map((_,i)=>participantId.parse(rosterSlot(i))),ids=seats.map((_,i)=>`position:${i}`),teams=Array.from({length:teamCount},(_,i)=>({id:`team:${i}`,label:`Provisional team ${i+1}`,slots:seats.flatMap((s,n)=>s.team===i?[n]:[])}));
  return {schema:1,family:"generalized-private-v1",classification:"private-provisional",participantCount:seats.length,controllers:seats.map(s=>s.controller),teams,
    topology:{schema:1,adjacency:"orthogonal",rows,cols,blocked:[],maxTokens:3,maxFortification:3,seats:seats.map((s,i)=>({id:ids[i],position:{row:s.row,col:s.col},orientation:privateOrientations[s.orientation]})),
      starts:seats.map((s,i)=>({position:{row:s.row,col:s.col},holder:{kind:"participant",id:ids[i]},tokens:1,fortification:0}))},
    policy:{schema:1,classification:"private-provisional",relationships:"fixed-affiliations-v1",territory:shared?"shared-team-v1":"individual-v1",targeting:"basic-influence-only-v1",
      turns:"explicit-cyclic-v1",turnOrder:order,startingParticipantId:order[0],scoring:"affiliation-row-power-v1",ties:"shared-draw-v1",completion:"full-active-cycle-passes-v1",elimination:"retain-cards-neutralize-inactive-territory-v1",
      mulligan:"draw-before-return-v1",draw:"after-first-personal-turn-v1",timing:"untimed-v1",rewardsEligible:false,ratingsEligible:false},
    assignment:method==="registration-order"?{kind:method}:method==="deterministic-random"?{kind:method,seed}:method==="competitive-seeding"?{kind:method,ranks:Object.fromEntries(seats.map((s,i)=>[rosterSlot(i),s.rank]))}:{kind:"administrator",seats:Object.fromEntries(ids.map((id,i)=>[rosterSlot(i),id]))}};
}
