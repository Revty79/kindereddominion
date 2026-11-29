import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import type {ContentPack} from "../content/types";
import type {ExecutionState} from "../multiplayer/engine-v1";
import {privateReplayAt,type PrivateExecutionRecord} from "../multiplayer/replay-v1";
import {participantObservation} from "../multiplayer/observation-v1";
import {multiplayerAuthoringBudget} from "../multiplayer/ruleset";
import GeneralizedBattle from "../player/GeneralizedBattle";
import "./laboratory.css";

export default function MultiplayerDiagnosticReplay({record,content,onExit}:{record:PrivateExecutionRecord;content:ContentPack;onExit:()=>void}){
  const[index,setIndex]=useState(0),[viewer,setViewer]=useState<string>(record.initialization.model.participants[0].id),[state,setState]=useState<ExecutionState|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),ticket=useRef(0);
  useEffect(()=>{let live=true;const current=++ticket.current;setBusy(true);void privateReplayAt(JSON.stringify(record),index,{maxRecordBytes:16*1024*1024,maxActions:20000,model:multiplayerAuthoringBudget}).then(value=>{if(live&&current===ticket.current){setState(value);setError("");}}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setBusy(false);});return()=>{live=false;};},[record,index]);
  const observation=state?participantObservation(state,viewer):null,model=record.initialization.model,
    value=observation?{...observation,id:"private-diagnostic-replay",content:{...content,cards:Object.values(record.definitions)},participantPresentations:{},teams:model.teams.map(t=>({id:t.id,label:t.id})),
      participants:observation.participants.map(p=>{const slot=model.participants.findIndex(m=>m.id===p.id);return {...p,displayName:`Roster slot ${slot+1}`,seat:slot,controller:model.participants[slot].controller.kind};})}:null;
  return createPortal(<div className="studio-lab-battle" role="region" aria-label="Private multiplayer diagnostic replay"><header className="studio-lab-banner"><strong>PRIVATE STUDIO DIAGNOSTIC REPLAY · READ ONLY</strong><span>Raw virtual fixture records stay in Studio. This viewer gives no player or spectator permissions.</span>
    <button disabled={busy||index===0} onClick={()=>setIndex(0)}>Replay beginning</button><button disabled={busy||index===0} onClick={()=>setIndex(n=>n-1)}>Previous private action</button><label>Replay action<input aria-label="Private replay action" type="range" min={0} max={record.actions.length} value={index} onChange={e=>setIndex(Number(e.target.value))}/></label><span>{index} / {record.actions.length}</span><button disabled={busy||index===record.actions.length} onClick={()=>setIndex(n=>n+1)}>Next private action</button><button disabled={busy||index===record.actions.length} onClick={()=>setIndex(record.actions.length)}>Replay final position</button>
    <label>Permitted Studio perspective<select aria-label="Private replay perspective" value={viewer} onChange={e=>setViewer(e.target.value)}>{model.participants.map((p,i)=><option key={p.id} value={p.id}>Roster slot {i+1}</option>)}</select></label><button onClick={onExit}>Close private diagnostic replay</button></header>
    {error&&<p role="alert">{error}</p>}{busy&&<p role="status">Verifying captured engine, policies, definitions and action checksums…</p>}{value&&<GeneralizedBattle value={value} paused studio exitLabel="Return to private simulation report" onExit={onExit} onAction={async()=>{throw Error("Diagnostic replay is read only.");}}/>}
  </div>,document.body);
}
