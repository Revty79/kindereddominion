import {useEffect,useState} from "react";
import {api} from "../account/api";
import PlayerReport from "./PlayerReport";
export default function PrivateMatchTools({id,onObserve,onClose}:{id:string;onObserve:(replay:boolean)=>void;onClose:()=>void}){
  const [value,setValue]=useState<any>(null),[name,setName]=useState(""),[minutes,setMinutes]=useState(60),[busy,setBusy]=useState(false),[error,setError]=useState("");
  async function load(){setValue(await api(`/multiplayer/matches/${id}/observers`));}
  useEffect(()=>{let live=true;void api(`/multiplayer/matches/${id}/observers`).then(v=>{if(live)setValue(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[id]);
  async function run(path:string,body:object){if(busy)return;setBusy(true);setError("");try{await api(`/multiplayer/matches/${id}/${path}`,"POST",{requestId:crypto.randomUUID(),...body});await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <section className="player-panel" aria-label="Private match permissions"><h2>Spectators, replay and safety</h2><button onClick={onClose}>Close match permissions</button>{error&&<p role="alert">{error}</p>}{value&&<>
    <p>Every human participant must consent before an invited spectator can see public information. Hands and deck order stay private. Withdrawing consent immediately blocks new spectator reads.</p><p>{value.enabled?"All human participants currently allow invited spectators.":"Spectator access is currently disabled."}</p>
    <ul>{value.consent.map((p:any)=><li key={p.id}>{p.displayName}: {p.allowed?"consents":"has not consented"}</li>)}</ul>
    <button disabled={busy} onClick={()=>void run("observer-consent",{revision:value.ownConsent.revision,allowed:!value.ownConsent.allowed})}>{value.ownConsent.allowed?"Withdraw my spectator consent":"Allow invited spectators"}</button>
    <div className="button-row"><button onClick={()=>onObserve(false)}>Inspect my saved perspective</button><button onClick={()=>onObserve(true)}>Watch my full replay</button><button disabled={busy} onClick={()=>void load().catch(e=>setError(e.message))}>Refresh spectator permissions</button></div>
    {value.host&&<form onSubmit={e=>{e.preventDefault();void run("observers",{username:name,minutes});}}><label>Spectator username<input required minLength={3} maxLength={32} value={name} onChange={e=>setName(e.target.value)}/></label><label>Spectator invitation minutes<input type="number" required min={1} max={1440} value={minutes} onChange={e=>setMinutes(Number(e.target.value))}/></label><button disabled={busy||!value.enabled}>Invite public-only spectator</button></form>}
    {value.grants.map((g:any)=><article key={g.id}><p>{g.display_name} · {g.status} · expires {new Date(g.expires_at).toLocaleString()}</p><button disabled={busy||g.status!=="active"} onClick={()=>void run(`observers/${g.id}/revoke`,{})}>Revoke spectator invitation</button></article>)}
    {value.consent.filter((p:any)=>p.id!==value.ownParticipantId&&p.controller!=="computer").map((p:any)=><article key={p.id}><h3>Report {p.displayName}</h3><PlayerReport context="match" reportedParticipantId={p.id} matchId={id}/></article>)}
  </>}</section>;
}
