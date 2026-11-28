import type {PrivateModelInput,ModelLimits} from "../../src/multiplayer/foundation";
import type {BattlefieldTopology} from "../../src/multiplayer/configuration";
export const modelBudget:ModelLimits={maxModelBytes:400_000,maxParticipants:30,maxTeams:30,maxBoardCells:900,maxDeckSize:250,maxTotalCards:7500};
export function multiplayerFixture(count=2,rows=3,cols=5,teams=0){
  const ref=(id:string)=>({id:"private-fixture:"+id,revision:1});
  const input:PrivateModelInput={format:"kindred-private-multiplayer-model",schema:1,classification:"private-provisional",
    content:{version:"fixture",checksum:"a".repeat(64)},ruleset:ref("rules"),
    participants:Array.from({length:count},(_,i)=>({id:`p-${i}`,registrationOrder:i,controller:i%2?{kind:"computer",profile:ref("ai")}:{kind:"human",accountRef:`account-${i}`},teamId:teams?`t-${i%teams}`:null,deckPolicyId:"deck",deck:Array(15).fill("n001")})),
    teams:Array.from({length:teams},(_,i)=>({id:`t-${i}`})),battlefield:{rows,cols},
    deckPolicies:[{id:"deck",size:{kind:"exact",count:15},openingHand:5,maxCopies:15,cardLimits:{},formatId:null}],
    starts:{method:"registration-order",policy:ref("registration"),seed:null,assignments:Array.from({length:count},(_,i)=>({participantId:`p-${i}`,position:{row:Math.floor(i/cols),col:i%cols},orientation:ref("right")}))},
    initialTerritory:[],policies:{relationships:ref("relationships"),placement:ref("placement"),targeting:ref("targeting"),territory:ref("territory"),turns:ref("turns"),scoring:ref("scoring"),completion:ref("completion")}};
  const topology:BattlefieldTopology={schema:1,adjacency:"orthogonal",rows,cols,maxTokens:3,maxFortification:3,blocked:[],
    starts:[{position:{row:0,col:0},holder:teams?{kind:"team",id:"t-0"}:{kind:"participant",id:"p-0"},tokens:1,fortification:0}],
    seats:input.starts.assignments.map((s,i)=>({id:`seat-${i}`,position:{...s.position},orientation:{xx:i%2?-1:1,xy:0,yx:0,yy:1}}))};
  return {input,topology};
}
