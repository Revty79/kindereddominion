/** Disposable test templates, distinct from published competitive rules. */
import {executionFixture} from "./multiplayer-execution";
import {rosterSlot,type PrivateExecutionTemplate} from "../../src/multiplayer/template";
import {participantId} from "../../src/multiplayer/foundation";
export function privateExecutionTemplate(count=4,rows=3,cols=5,teams=2):PrivateExecutionTemplate{
  const f=executionFixture(count,rows,cols,teams),topology=structuredClone(f.topology);
  topology.starts=topology.starts.map(start=>{const holder=start.holder;return {...start,holder:holder.kind==="participant"?{kind:"participant",id:topology.seats[f.input.participants.findIndex(p=>p.id===holder.id)].id}:holder};});
  return {schema:1,family:"generalized-private-v1",classification:"private-provisional",participantCount:count,controllers:f.input.participants.map(()=>"human"),
    teams:f.input.teams.map(team=>({id:team.id,label:`Provisional ${team.id}`,slots:f.input.participants.flatMap((p,i)=>p.teamId===team.id?[i]:[])})),topology,
    policy:{...f.policy,turnOrder:f.input.participants.map((_,i)=>participantId.parse(rosterSlot(i))),startingParticipantId:participantId.parse(rosterSlot(0))},assignment:{kind:"registration-order"}};
}
