import {useState} from "react";
import {createPortal} from "react-dom";
import GeneralizedBattle from "../player/GeneralizedBattle";
import {participantObservation} from "../multiplayer/observation-v1";
import type {MultiplayerLaboratorySession} from "../sandbox/multiplayer-laboratory";
import "./laboratory.css";

export default function MultiplayerLaboratoryBattle({session,onExit,onChange}:{session:MultiplayerLaboratorySession;onExit:()=>void;onChange:()=>void}){
  const[viewer,setViewer]=useState(Object.keys(session.state.participants)[0]),[revision,setRevision]=useState(session.state.revision),state=session.state,
    actual=state.participants[viewer]?viewer:Object.keys(state.participants)[0],observation=participantObservation(state,actual),model=state.initialization.model,
    value={...observation,id:session.scenario.id,content:session.scenario.content,participantPresentations:{},
      participants:observation.participants.map(p=>{const slot=model.participants.findIndex(m=>m.id===p.id);return {...p,displayName:`Roster slot ${slot+1}`,seat:slot,controller:model.participants[slot].controller.kind};}),
      teams:session.scenario.rule.multiplayer!.teams.map(t=>({id:`lab-team:${t.id}`,label:t.label}))};
  return createPortal(<div className="studio-lab-battle" role="region" aria-label="Isolated multiplayer Battle Laboratory" data-laboratory-revision={revision}>
    <header className="studio-lab-banner"><strong>PRIVATE MULTIPLAYER BATTLE LABORATORY · {session.scenario.classification}</strong><span>No account ownership, rewards or ratings. Perspective switching is restricted to Studio.</span><label>Preview roster slot<select aria-label="Laboratory participant perspective" value={actual} onChange={e=>setViewer(e.target.value)}>{model.participants.map((p,i)=><option key={p.id} value={p.id}>Roster slot {i+1} · {p.controller.kind}</option>)}</select></label></header>
    <GeneralizedBattle value={value} paused={false} studio exitLabel="Return to multiplayer laboratory controls" onExit={onExit} onAction={async(action,expected)=>{await session.execute(actual,action,expected);setRevision(session.state.revision);onChange();}}/>
  </div>,document.body);
}
