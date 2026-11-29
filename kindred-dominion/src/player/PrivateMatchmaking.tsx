import {useEffect,useState} from "react";
import {api} from "../account/api";
import {notificationsChanged} from "./Notifications";

export default function PrivateMatchmaking({selectedRuleset,onOpen,activeTimedMatch,onChanged}:{selectedRuleset:string;onOpen:(id:string)=>Promise<void>;activeTimedMatch:boolean;onChanged:()=>Promise<void>}){
  const [capability,setCapability]=useState<any>(null),[entries,setEntries]=useState<any[]>([]),[decks,setDecks]=useState<any[]>([]),[deck,setDeck]=useState(""),[region,setRegion]=useState("local-dev"),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [timing,setTiming]=useState("casual"),[entriesReady,setEntriesReady]=useState(false);
  const refresh=async()=>{const v=await api("/multiplayer/queue");setEntries(v.entries);setEntriesReady(true);const saved=v.entries.find((e:any)=>e.status==="searching");if(saved)setTiming(saved.timing);};
  useEffect(()=>{let live=true;void api("/multiplayer/capabilities").then(v=>{if(live)setCapability(v);}).catch(e=>{if(live)setError(e.message);});void api("/multiplayer/queue").then(v=>{if(live){setEntries(v.entries);setEntriesReady(true);const saved=v.entries.find((e:any)=>e.status==="searching");if(saved)setTiming(saved.timing);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
  useEffect(()=>{
    const controller=new AbortController();setDeck("");setDecks([]);if(!selectedRuleset)return;
    const ref=JSON.parse(selectedRuleset),query=new URLSearchParams({...ref,revision:String(ref.revision)});
    void api(`/multiplayer/queue/decks?${query}`,"GET",undefined,{signal:controller.signal}).then(v=>{if(!controller.signal.aborted)setDecks(v.decks);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);});return()=>controller.abort();
  },[selectedRuleset]);
  useEffect(()=>{if(!entries.some(e=>e.status==="searching"))return;let stopped=false,reading=false;const timer=setInterval(()=>{if(reading)return;reading=true;void api("/multiplayer/queue").then(async v=>{if(!stopped){setEntries(v.entries);if(!v.entries.some((e:any)=>e.status==="searching"))await onChanged();}}).catch(e=>{if(!stopped)setError(e.message);}).finally(()=>{reading=false;});},2000);return()=>{stopped=true;clearInterval(timer);};},[entries.some(e=>e.status==="searching"),onChanged]);
  async function run(action:()=>Promise<unknown>){if(busy)return;setBusy(true);setError("");try{await action();await refresh();await onChanged();notificationsChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const current=entries.find(e=>e.status==="searching"),choice=capability?.timingChoices?.find((c:any)=>c.value===timing),policy=choice?.policy,reserved=timing==="timed"&&activeTimedMatch;
  return <section className="player-panel" aria-label="Private Classic matchmaking"><h2>Private Classic matchmaking</h2><p>Two independent human accounts, published immutable rules and owned compatible decks. Unrated DEV testing only; public and ranked queues are disabled.</p>
    {error&&<p role="alert">{error}</p>}
    <label>Match timing<select aria-label="Private queue timing" value={timing} disabled={busy||!!current||!entriesReady} onChange={e=>setTiming(e.target.value)}><option value="casual">Casual — no time limits or timeouts</option><option value="timed">Timed private test</option></select></label>
    {policy&&(timing==="casual"?<p><strong>Casual — no time limits or timeouts.</strong> Play at your own pace and resume saved games whenever ready. Saved casual games can remain open alongside other matches.</p>:<p>Provisional timed policy: turn {policy.turnSeconds}s · opening {policy.openingSeconds}s · reconnect {policy.reconnectSeconds}s · abandonment {policy.abandonSeconds}s.</p>)}
    <p>Queue reservations expire after five minutes before a match starts. Players with different timing choices are matched separately.</p>
    {reserved&&<p role="status">An active timed match reserves your timed queue entry. Casual games remain available.</p>}
    <label>Compatible queue deck<select aria-label="Private queue deck" disabled={busy||!!current||reserved} value={deck} onChange={e=>setDeck(e.target.value)}><option value="">Choose an owned compatible deck</option>{decks.map(d=><option key={d.id} value={d.id} disabled={!d.compatible}>{d.name}{d.compatible?` · ${d.count} cards`:" · incompatible"}</option>)}</select></label>
    {decks.some(d=>!d.compatible)&&<details><summary>Queue deck compatibility</summary>{decks.filter(d=>!d.compatible).map(d=><p key={d.id}><strong>{d.name}:</strong> {d.reasons.join(" ")}</p>)}</details>}
    <label>Region preference<select aria-label="Private queue region" value={region} disabled={busy||!!current} onChange={e=>setRegion(e.target.value)}><option value="local-dev">Local DEV</option><option value="any">Any available region</option></select></label><p>Only the local DEV region exists. This preference does not claim measured latency.</p>
    <button disabled={busy||!!current||reserved||!entriesReady||!deck||!selectedRuleset||!choice} onClick={()=>void run(async()=>{const d=decks.find(d=>d.id===deck);await api("/multiplayer/queue","POST",{requestId:crypto.randomUUID(),rulesetRef:JSON.parse(selectedRuleset),deckId:d.id,deckRevision:d.revision,timing,region,lifecyclePolicyChecksum:choice.checksum});})}>Join private Classic queue</button>
    <button disabled={busy} onClick={()=>void run(async()=>{setCapability(await api("/multiplayer/capabilities"));})}>Refresh private queue</button>
    <div className="network-social-list">{entries.map(entry=><article key={entry.id} data-queue-entry-id={entry.id}><strong>{entry.status}</strong><p>{entry.rulesetRef.id} revision {entry.rulesetRef.revision} · {entry.timing==="casual"?"Casual — untimed":"Timed private test"} · {entry.region} · queue reservation expires {new Date(entry.expiresAt).toLocaleString()}</p>{entry.reason&&<p>{entry.reason}</p>}
      {entry.status==="searching"&&<button disabled={busy} onClick={()=>void run(()=>api(`/multiplayer/queue/${entry.id}/cancel`,"POST",{requestId:crypto.randomUUID()}))}>Cancel private queue entry</button>}
      {entry.matchId&&<button disabled={busy} onClick={()=>void run(()=>onOpen(entry.matchId))}>Open matched private game</button>}
    </article>)}</div>
  </section>;
}
