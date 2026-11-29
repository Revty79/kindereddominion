import {useEffect,useState} from "react";
import {api} from "../account/api";
import PrivateTemplateEditor from "../ui/PrivateTemplateEditor";
import type {ModelLimits} from "../multiplayer/foundation";
import type {PrivateExecutionTemplate} from "../multiplayer/template";
export default function PrivateExecutionSetup({busy,onCreate}:{busy:boolean;onCreate:(template:PrivateExecutionTemplate)=>Promise<void>}){
  const[limits,setLimits]=useState<ModelLimits|null>(null),[error,setError]=useState("");
  useEffect(()=>{let live=true;void api("/multiplayer/capabilities").then(c=>{if(live)setLimits(c.execution.find((f:any)=>f.family==="generalized-private-v1")?.limits??null);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
  return limits?<PrivateTemplateEditor limits={limits} busy={busy} onApply={onCreate}/>:<section className="player-panel"><h2>Provisional team and free-for-all lobby</h2><p role={error?"alert":"status"}>{error||"Loading this server’s private execution safeguards."}</p></section>;
}
