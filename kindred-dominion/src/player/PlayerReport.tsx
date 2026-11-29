import {useState} from "react";
import {api} from "../account/api";
export default function PlayerReport({context,reportedId,reportedParticipantId,matchId}:{context:"profile"|"match";reportedId?:string;reportedParticipantId?:string;matchId?:string}){
  const [category,setCategory]=useState("other"),[explanation,setExplanation]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[key,setKey]=useState(()=>crypto.randomUUID());
  return <details><summary>Report this player</summary><form onSubmit={e=>{e.preventDefault();if(busy)return;setBusy(true);setMessage("");void api("/safety/reports","POST",{requestId:key,context,...(reportedId?{reportedId}:{}),...(reportedParticipantId?{reportedParticipantId}:{}),...(matchId?{matchId}:{}),category,explanation}).then(()=>{setMessage("Report recorded privately. A report is an allegation, not a finding.");setExplanation("");setKey(crypto.randomUUID());}).catch(e=>setMessage(e.message)).finally(()=>setBusy(false));}}>
    <p>Describe what happened. Relevant public profile or match evidence is retained for administrator review. Do not include passwords or payment details.</p>
    <label>Report category<select aria-label="Report category" value={category} disabled={busy} onChange={e=>{setCategory(e.target.value);setKey(crypto.randomUUID());}}>{["harassment","cheating","privacy","inappropriate-profile","other"].map(c=><option key={c}>{c}</option>)}</select></label>
    <label>Report explanation<textarea required minLength={5} maxLength={1000} value={explanation} disabled={busy} onChange={e=>{setExplanation(e.target.value);setKey(crypto.randomUUID());}}/></label><button disabled={busy||explanation.trim().length<5}>Submit private report</button>{message&&<p role="status">{message}</p>}
  </form></details>;
}
