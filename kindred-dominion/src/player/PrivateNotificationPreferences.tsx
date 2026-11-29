import {useEffect,useState} from "react";
import {api} from "../account/api";
export default function PrivateNotificationPreferences({onChanged}:{onChanged:()=>Promise<void>}){
  const [value,setValue]=useState<any>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  useEffect(()=>{let live=true;void api("/social/notification-preferences").then(v=>{if(live)setValue(v);}).catch(e=>{if(live)setMessage(e.message);});return()=>{live=false;};},[]);
  return <details><summary>Optional invitation notifications</summary><p>Mute optional notices while keeping requests and invitations in their histories. Match results, settlement and security records remain available.</p>{value&&<form onSubmit={e=>{e.preventDefault();if(busy)return;setBusy(true);void api("/social/notification-preferences","POST",{requestId:crypto.randomUUID(),...value}).then(async()=>{setValue(await api("/social/notification-preferences"));await onChanged();setMessage("Notification preferences saved.");}).catch(e=>setMessage(e.message)).finally(()=>setBusy(false));}}>
    <label><input type="checkbox" checked={value.muteFriendNotices} onChange={e=>setValue({...value,muteFriendNotices:e.target.checked})}/>Mute friend request notices</label><label><input type="checkbox" checked={value.muteMatchNotices} onChange={e=>setValue({...value,muteMatchNotices:e.target.checked})}/>Mute direct match and spectator invitation notices</label><button disabled={busy}>Save invitation notifications</button>
  </form>}{message&&<p role="status">{message}</p>}</details>;
}
