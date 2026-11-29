import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import PersistentGame from "../account/PersistentGame";
import {api,ApiRequestError,downloadJson} from "../account/api";
import {BattleConnectionContext,type BattleConnection} from "./BattleConnection";
import {classicCommandInput,type ClassicCommand} from "../multiplayer/classic-protocol";
import {readNetworkJournal,persistNetworkCommand,acknowledgeNetworkCommand,rejectUncommittedNetworkCommand,withNetworkJournalLock,networkJournalKey,type JournalStorage,type JournalRead} from "./network-journal";
import "./multiplayer.css";
import PrivateMatchTiming from "./PrivateMatchTiming";
import PrivateSocialPlay from "./PrivateSocialPlay";
import PrivateMatchmaking from "./PrivateMatchmaking";
import GeneralizedBattle from "./GeneralizedBattle";
import {GENERALIZED_FAMILY} from "../multiplayer/execution-policy";
import PrivateObservation from "./PrivateObservation";
import PrivateMatchTools from "./PrivateMatchTools";
import PrivateObservationInbox from "./PrivateObservationInbox";
import PrivateExecutionSetup from "./PrivateExecutionSetup";

const storage:JournalStorage={getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)};
const keyOf=(ref:any)=>JSON.stringify({contentVersion:ref.contentVersion,id:ref.id,revision:ref.revision});

function NetworkBattle({accountId,initial,onExit}:{accountId:string;initial:any;onExit:()=>void}){
  const [view,setView]=useState(initial),[journal,setJournal]=useState<JournalRead>(()=>readNetworkJournal(storage,accountId,initial.id)),[connected,setConnected]=useState(true),[recovering,setRecovering]=useState(false),[message,setMessage]=useState("");
  const latest=useRef(view),mounted=useRef(true),sending=useRef(false),journalRef=useRef(journal);latest.current=view;journalRef.current=journal;
  const canLock=typeof navigator.locks!=="undefined",key=networkJournalKey(accountId,initial.id);
  const syncJournal=useCallback(()=>{if(mounted.current)setJournal(readNetworkJournal(storage,accountId,initial.id));},[accountId,initial.id]);
  const accept=useCallback((value:any)=>{const current=latest.current;if(!mounted.current||value.id!==current.id||value.participantId!==current.participantId||value.revision<current.revision)return;if(value.contentVersion!==current.contentVersion&&!value.content)throw Error("Content revision changed unexpectedly. Refresh the complete saved battle.");const next={...value,content:value.content??current.content};latest.current=next;setView(next);},[]);
  const send=useCallback(async(command:ClassicCommand)=>{
    if(!navigator.onLine)throw Error("You are offline. The saved command is preserved; reconnect before resuming it.");
    if(sending.current)throw Error("A command is already being checked. Its original identifier is preserved.");
    sending.current=true;if(mounted.current)setRecovering(true);let record:ReturnType<typeof persistNetworkCommand>|undefined;
    try{
      record=await withNetworkJournalLock(accountId,initial.id,()=>persistNetworkCommand(storage,accountId,latest.current,command));syncJournal();
      // This view already owns its immutable pack. The hint changes only the
      // response representation; command identity and authority stay identical.
      const result=await api(`/multiplayer/matches/${initial.id}/actions`,"POST",record.command,{headers:{"X-Kindred-Content-Version":latest.current.contentVersion}});
      if(result.ack?.requestId!==record.command.requestId)throw Error("The saved command acknowledgement was incomplete. Its original operation is retained.");
      accept(result);await withNetworkJournalLock(accountId,initial.id,()=>acknowledgeNetworkCommand(storage,record!));
      if(mounted.current){setConnected(true);setMessage("");}return result;
    }catch(e){
      if(record&&e instanceof ApiRequestError){const rejected=await withNetworkJournalLock(accountId,initial.id,()=>rejectUncommittedNetworkCommand(storage,record!,e.code)).catch(()=>false);if(rejected){try{accept(await api(`/multiplayer/matches/${initial.id}`));}catch{/* Keep the last saved position; polling can resume without resubmitting. */}}}
      if(mounted.current){setMessage(e instanceof Error?e.message:"The command needs recovery.");if(e instanceof ApiRequestError&&[401,403].includes(e.status))setConnected(false);}throw e;
    }finally{sending.current=false;if(mounted.current)setRecovering(false);syncJournal();}
  },[accountId,initial.id,accept,syncJournal]);
  const request=useMemo(()=>{
    const execute:typeof api=async(path,method="GET",body,options)=>{
      if(path===`/matches/${initial.id}/actions`&&method==="POST"){
        const input=body as any;return send(classicCommandInput.parse({schema:1,participantId:latest.current.participantId,requestId:input.requestId,expectedRevision:input.revision,action:input.action}));
      }
      const target=path.startsWith(`/matches/${initial.id}`)?path.replace(`/matches/${initial.id}`,`/multiplayer/matches/${initial.id}`):path;
      return api(target,method,body,options);
    };return execute;
  },[initial.id,send]);
  const reconnect=useCallback(async()=>{try{const value=await api(`/multiplayer/matches/${initial.id}`);accept(value);if(mounted.current){setConnected(true);setMessage("");}syncJournal();}catch(e){if(mounted.current){setConnected(false);setMessage(e instanceof Error?e.message:"Connection is unavailable.");}}},[initial.id,accept,syncJournal]);
  useEffect(()=>{
    mounted.current=true;const controller=new AbortController();let reading=false,lastPresence=0;
    async function poll(){if(reading||sending.current||!navigator.onLine)return;reading=true;
      try{
        const before=latest.current,value=await api(`/multiplayer/matches/${initial.id}?afterRevision=${before.revision}`,"GET",undefined,{signal:controller.signal});
        if(!mounted.current||controller.signal.aborted||sending.current)return;
        if(!value.unchanged)accept(value);else if(value.revision===latest.current.revision)accept({...latest.current,lifecycle:value.lifecycle});
        const current=latest.current,interval=Math.max(1000,Math.min(10000,(current.lifecycle?.policy.reconnectSeconds??120)*1000/3));
        if(current.lifecycle?.status==="active"&&Date.now()-lastPresence>=interval){
          const presence=await api(`/multiplayer/matches/${initial.id}/presence`,"POST",{},{signal:controller.signal});
          if(!mounted.current||controller.signal.aborted||sending.current)return;lastPresence=Date.now();
          if(presence.advanced)accept(await api(`/multiplayer/matches/${initial.id}`,"GET",undefined,{signal:controller.signal}));
          else if(presence.revision===latest.current.revision)accept({...latest.current,lifecycle:presence.lifecycle});
        }
        setConnected(true);if(journalRef.current.kind==="empty")setMessage("");
      }
      catch(e){if(mounted.current&&!controller.signal.aborted){setConnected(false);setMessage(e instanceof Error?e.message:"Connection interrupted. The last saved position is retained.");}}
      finally{reading=false;}
    }
    const change=(event:StorageEvent)=>{if(event.key===key||event.key===null)syncJournal();},refresh=()=>void poll(),offline=()=>{if(mounted.current){setConnected(false);setMessage("You are offline. The last saved battlefield is retained; new commands are paused.");}},interval=setInterval(refresh,2000);
    window.addEventListener("storage",change);window.addEventListener("online",refresh);window.addEventListener("offline",offline);window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);
    return()=>{mounted.current=false;controller.abort();clearInterval(interval);window.removeEventListener("storage",change);window.removeEventListener("online",refresh);window.removeEventListener("offline",offline);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[initial.id,key,accept,syncJournal]);
  const paused=!canLock||!connected||!navigator.onLine||journal.kind!=="empty",connection:BattleConnection=useMemo(()=>({request,sandbox:false,refresh:false,preferenceEvent:"kindred-presentation-updated",paused,
    details:<PrivateMatchTiming value={view} paused={paused} onForfeit={revision=>send(classicCommandInput.parse({schema:1,participantId:latest.current.participantId,requestId:crypto.randomUUID(),expectedRevision:revision,action:{type:"forfeit"}}))}/>}),[request,paused,view,send]);
  return <div className="network-battle" data-network-match={view.id} data-participant-id={view.participantId} data-viewer-seat={view.viewer} data-authoritative-revision={view.revision}>
    {(!canLock||!connected||journal.kind==="unreadable"||journal.kind==="unavailable"||journal.kind==="pending"&&!recovering||message)&&<section className="network-recovery" aria-label="Private match connection" role="status">
      {!canLock?<p>This browser cannot safely coordinate private match commands across tabs.</p>:journal.kind==="pending"?<><strong>{recovering?"Checking saved command…":"A saved command needs confirmation."}</strong><p>{recovering?"Waiting for the authoritative acknowledgement.":"Its original actor, revision and identifier are retained. Resume that command before choosing another action."}</p><button disabled={recovering} onClick={()=>void send(journal.record.command).catch(()=>undefined)}>Resume saved command</button></>:journal.kind==="unreadable"?<><strong>The saved command record needs review.</strong><p>The original data is preserved; a potentially submitted operation cannot be discarded.</p><button onClick={()=>downloadJson("private-command-recovery.json",{raw:journal.raw})}>Export command recovery record</button></>:journal.kind==="unavailable"?<p>Device command storage is unavailable. New commands are paused.</p>:!connected?<p>Connection interrupted. The last authoritative position is retained.</p>:null}
      {message&&<p>{message}</p>}<button disabled={recovering} onClick={()=>void reconnect()}>Refresh saved battle</button><button onClick={onExit}>Return to private lobbies</button>
    </section>}
    {view.family===GENERALIZED_FAMILY?<GeneralizedBattle value={view} paused={paused} onExit={onExit} onAction={(action,revision)=>send(classicCommandInput.parse({schema:1,participantId:latest.current.participantId,requestId:crypto.randomUUID(),expectedRevision:revision,action}))}/>:<BattleConnectionContext.Provider value={connection}><PersistentGame value={view} onChange={accept} onExit={onExit} onError={setMessage}/></BattleConnectionContext.Provider>}
  </div>;
}

export default function PrivateMultiplayer({accountId,enabled,onExit}:{accountId:string;enabled:boolean;onExit:()=>void}){
  const [rules,setRules]=useState<any[]>([]),[selected,setSelected]=useState(""),[lobbies,setLobbies]=useState<any[]>([]),[invitations,setInvitations]=useState<any[]>([]),[matches,setMatches]=useState<any[]>([]),[lobby,setLobby]=useState<any>(null),[decks,setDecks]=useState<any[]>([]),[deckId,setDeckId]=useState(""),[recipient,setRecipient]=useState(""),[match,setMatch]=useState<any>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
  const live=useRef(true),busyRef=useRef(false),generation=useRef(0),currentLobby=useRef<any>(null);currentLobby.current=lobby;
  const [lobbyTiming,setLobbyTiming]=useState("casual"),[tools,setTools]=useState<string|null>(null),[observation,setObservation]=useState<{id:string;replay:boolean}|null>(null);
  const pickedRule=rules.find(r=>keyOf(r.ref)===selected);
  const matchPageRef=useRef(0),[matchPage,setMatchPage]=useState(0),[moreMatches,setMoreMatches]=useState(false),[activeTimedMatch,setActiveTimedMatch]=useState(false);
  const refresh=useCallback(async()=>{const ticket=++generation.current;
    const [r,l,i,m]=await Promise.all([api("/multiplayer/rulesets"),api("/multiplayer/lobbies"),api("/multiplayer/invitations"),api(`/multiplayer/matches?page=${matchPageRef.current}`)]);
    if(!live.current||ticket!==generation.current)return;
    setRules(r.rulesets);setSelected(value=>value&&r.rulesets.some((r:any)=>r.supported&&keyOf(r.ref)===value)?value:r.rulesets.some((r:any)=>r.supported)?keyOf(r.rulesets.find((r:any)=>r.supported).ref):"");setLobbies(l.lobbies);setInvitations(i.invitations);setMatches(m.matches);
    setMoreMatches(m.hasMore);setActiveTimedMatch(m.hasActiveTimedMatch);
  },[]);
  const openLobby=useCallback(async(id:string)=>{const [value,choices]=await Promise.all([api(`/multiplayer/lobbies/${id}`),api(`/multiplayer/lobbies/${id}/decks`)]);if(!live.current)return;setLobby(value);setDecks(choices.decks);setDeckId(old=>choices.decks.some((d:any)=>d.id===old&&d.compatible)?old:choices.decks.find((d:any)=>d.id===value.participants.find((p:any)=>p.id===value.participantId)?.deck?.id)?.id??choices.decks.find((d:any)=>d.compatible)?.id??"");},[]);
  const openMatch=useCallback(async(id:string)=>{const value=await api(`/multiplayer/matches/${id}`);if(!live.current)return;setMatch(value);history.replaceState(null,"",`#multiplayer?match=${encodeURIComponent(id)}`);},[]);
  async function run(task:()=>Promise<void>){if(busyRef.current)return;busyRef.current=true;setBusy(true);setError("");try{await task();}catch(e){if(live.current)setError(e instanceof Error?e.message:"Private play could not complete.");}finally{busyRef.current=false;if(live.current)setBusy(false);}}
  useEffect(()=>{live.current=true;if(!enabled){setLoading(false);return()=>{live.current=false;};}
    void refresh().then(async()=>{const id=new URLSearchParams(location.hash.split("?")[1]??"").get("match");if(id)await openMatch(id);}).catch(e=>{if(live.current)setError(e.message);}).finally(()=>{if(live.current)setLoading(false);});
    return()=>{live.current=false;generation.current++;};
  },[accountId,enabled,refresh,openMatch]);
  useEffect(()=>{if(!enabled||match)return;let reading=false;const tick=async()=>{const current=currentLobby.current;if(reading||busyRef.current||document.hidden||!current||current.status!=="open")return;reading=true;try{const fresh=await api(`/multiplayer/lobbies/${current.id}`);if(live.current&&!busyRef.current&&currentLobby.current?.id===current.id&&fresh.revision>=currentLobby.current.revision)setLobby(fresh);}catch(e){if(live.current)setError(e instanceof Error?e.message:"Lobby refresh is unavailable.");}finally{reading=false;}};const interval=setInterval(()=>void tick(),3000);return()=>clearInterval(interval);},[enabled,match]);
  const leaveMatch=()=>{setMatch(null);setLobby(null);history.replaceState(null,"","#multiplayer");void refresh().catch(e=>setError(e.message));};
  async function challenge(username:string){
    if(!selected)throw Error("Select a published compatible ruleset before preparing a challenge.");
    if(busyRef.current)throw Error("Another private lobby operation is still being checked.");
    busyRef.current=true;setBusy(true);
    try{
      const created=await api("/multiplayer/lobbies","POST",{requestId:crypto.randomUUID(),rulesetRef:JSON.parse(selected),timing:lobbyTiming});
      await api(`/multiplayer/lobbies/${created.id}/invitations`,"POST",{requestId:crypto.randomUUID(),revision:created.revision,username});
      await refresh();await openLobby(created.id);
    }finally{busyRef.current=false;if(live.current)setBusy(false);}
  }
  if(observation)return <PrivateObservation key={observation.id} {...observation} onExit={()=>setObservation(null)}/>;
  if(match)return <NetworkBattle key={accountId+match.id} accountId={accountId} initial={match} onExit={leaveMatch}/>;
  return <div className="player-app private-multiplayer"><header className="player-header"><strong>Kindred Dominion · Private play</strong><button onClick={onExit}>Main menu</button></header><main className="player-main">
    <p className="player-eyebrow">PRIVATE DEVELOPMENT CHECKPOINT</p><h1>Private multiplayer</h1><p>Authenticated Classic and provisional team or independent-participant play with published content and owned decks. Public play, ranked competition and rewards are disabled.</p>
    {!enabled?<section className="player-panel"><h2>Private multiplayer is disabled</h2><p>This server has not enabled the isolated private development capability.</p></section>:<>
      {error&&<section className="player-message" role="alert"><p>{error}</p><button disabled={busy} onClick={()=>void run(async()=>{await refresh();if(lobby)await openLobby(lobby.id);})}>Refresh private play</button></section>}
      {loading?<p role="status">Loading private play…</p>:<div className="network-columns"><section className="player-panel"><h2>Create a private lobby</h2>
        <label>Published ruleset<select aria-label="Private match ruleset" value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);if(rules.find(r=>keyOf(r.ref)===e.target.value)?.multiplayer)setLobbyTiming("casual");}}>{rules.map(r=><option key={keyOf(r.ref)} value={keyOf(r.ref)} disabled={!r.supported}>{r.name} · {r.ref.id} revision {r.ref.revision}{r.supported?"":" — unavailable"}</option>)}</select></label>
        {pickedRule&&<><p>{pickedRule.construction?pickedRule.construction.size.kind==="exact"?pickedRule.construction.size.count:`${pickedRule.construction.size.minimum}–${pickedRule.construction.size.maximum}`:pickedRule.configuration.deckSize} cards · opening {pickedRule.construction?.openingHand??pickedRule.configuration.openingHand} · {pickedRule.multiplayer?`${pickedRule.multiplayer.topology.rows} × ${pickedRule.multiplayer.topology.cols} · ${pickedRule.multiplayer.participantCount} captured private participants`:"3 × 5 · two independent human participants"}</p><details><summary>Inspect published ruleset and eligibility</summary><p>{pickedRule.description}</p><pre>{JSON.stringify({reference:pickedRule.ref,construction:pickedRule.construction,multiplayer:pickedRule.multiplayer,engine:pickedRule.multiplayerEngine},null,2)}</pre></details></>}
        <p>Seats follow registration order. The original Classic engine chooses the first turn on the server. A published multiplayer format uses its captured roster, teams, positions and policies. The separate private experiment controls remain available with Classic-compatible base rules.</p>
        <label>Match timing<select aria-label="Private lobby timing" value={lobbyTiming} disabled={busy} onChange={e=>setLobbyTiming(e.target.value)}><option value="casual">Casual — no time limits or timeouts</option><option value="timed" disabled={!!pickedRule?.multiplayer}>Timed private test</option></select></label>
        <p>{lobbyTiming==="casual"?"Casual matches stay saved until the players finish them. Turns, opening choices and disconnections have no automatic deadlines.":"Review the captured timed policy in the lobby before becoming ready."}</p>
        <button className="primary" disabled={busy||!selected} onClick={()=>void run(async()=>{const value=await api("/multiplayer/lobbies","POST",{requestId:crypto.randomUUID(),rulesetRef:JSON.parse(selected),timing:pickedRule?.multiplayer?"casual":lobbyTiming});await refresh();await openLobby(value.id);})}>Create private lobby</button>
        <details><summary>Unsupported configuration explanations</summary>{rules.filter(r=>!r.supported).map(r=><p key={keyOf(r.ref)}>{r.name}: {r.reasons.join(" ")}</p>)}<p>Generalized private execution rejects card abilities whose multiplayer semantics are unimplemented. Live competition and unsupported policies remain unavailable.</p></details>
      </section><section className="player-panel"><h2>Private invitations</h2><button disabled={busy} onClick={()=>void run(refresh)}>Refresh invitations and lobbies</button>
        {!invitations.length&&<p>No private invitations.</p>}{invitations.map(i=><article className="network-invitation" key={i.id} data-invitation-id={i.id}><strong>{i.senderName}</strong><p>{i.rulesetRef.id} · {i.status} · expires {new Date(i.expiresAt).toLocaleString()}</p>{i.status==="pending"&&<div className="button-row">{[true,false].map(accept=><button key={String(accept)} disabled={busy} onClick={()=>void run(async()=>{const result=await api(`/multiplayer/invitations/${i.id}/respond`,"POST",{requestId:crypto.randomUUID(),accept});await refresh();if(result.lobby)await openLobby(result.lobby.id);})}>{accept?"Accept private invitation":"Decline private invitation"}</button>)}</div>}</article>)}
      </section></div>}
      {!loading&&!pickedRule?.multiplayer&&<PrivateExecutionSetup busy={busy||!selected} onCreate={template=>run(async()=>{const value=await api("/multiplayer/lobbies","POST",{requestId:crypto.randomUUID(),rulesetRef:JSON.parse(selected),participantCount:template.participantCount,teams:template.policy.territory==="shared-team-v1"?"shared":"independent",assignment:template.assignment.kind,timing:"casual",privateExecution:template});await refresh();await openLobby(value.id);})}/>}
      {!loading&&<div className="network-columns"><PrivateSocialPlay onChallenge={challenge}/>{pickedRule?.multiplayer?<section className="player-panel"><h2>Private format matching</h2><p>Create the captured private lobby and invite its participants. Automated queue matching currently supports reviewed Classic configurations.</p></section>:<PrivateMatchmaking selectedRuleset={selected} onOpen={openMatch} activeTimedMatch={activeTimedMatch} onChanged={refresh}/>}</div>}
      {lobby&&<section className="player-panel network-lobby" aria-label="Private lobby" data-lobby-id={lobby.id}><header><h2>{lobby.rulesetName} lobby</h2><span>{lobby.status} · revision {lobby.revision}</span></header>
        {lobby.privateExecution&&<p><strong>Provisional private execution · casual with no time limits or timeouts.</strong> {lobby.privateExecution.topology.rows} × {lobby.privateExecution.topology.cols} · {lobby.capacity} participants · {lobby.privateExecution.policy.territory==="shared-team-v1"?"Shared team territory":"Individual territory"} · basic influence only. No rewards or ratings.</p>}
        {lobby.lifecyclePolicy?.id==="private-classic-untimed-v1"?<p><strong>Casual — no time limits or timeouts.</strong> Disconnected games stay saved for the players to resume. Passing, surrender and an explicit private forfeit remain player choices.</p>:lobby.lifecyclePolicy?<p>Provisional private timing: turn {lobby.lifecyclePolicy.turnSeconds}s · opening {lobby.lifecyclePolicy.openingSeconds}s · reconnect {lobby.lifecyclePolicy.reconnectSeconds}s · abandonment {lobby.lifecyclePolicy.abandonSeconds}s. Review before readiness. No rewards, ratings or penalties.</p>:lobby.privateExecution?<p>Each computer uses a reviewed virtual copy of the host’s owned deck. No inventory or limited-edition issuance is generated.</p>:<p>This original lobby retains untimed private Classic behavior.</p>}
        <p>{(lobby.privateExecution?.topology??lobby.configuration.battlefield).rows} × {(lobby.privateExecution?.topology??lobby.configuration.battlefield).cols} · {lobby.privateExecution?"Provisional affiliation row scoring":lobby.configuration.scoring} · {lobby.construction?lobby.construction.size.kind==="exact"?lobby.construction.size.count:`${lobby.construction.size.minimum}–${lobby.construction.size.maximum}`:lobby.configuration.deckSize} cards · independent hands · registration-order seats</p>
        <ol className="network-roster">{lobby.participants.map((p:any)=><li key={p.id} data-participant-id={p.id}><strong>Seat {p.seat+1}: {p.displayName}{p.id===lobby.participantId?" · You":""}</strong><span>{p.ready?"Ready":"Not ready"} · {p.controller}{p.teamId?` · ${lobby.teams?.find((t:any)=>t.id===p.teamId)?.label??"Private team"}`:""}</span>{p.deck&&<small>{p.deck.name} · {p.deck.count} cards · revision {p.deck.revision}</small>}</li>)}</ol>
        {lobby.status==="open"&&<>{lobby.futureStartsEnabled===false&&<p role="status">This ruleset is retired from new matches. Its saved lobbies and existing games remain preserved; cancel this lobby or choose an available format.</p>}<div className="network-deck-choice"><label>Compatible saved deck<select aria-label="Private lobby deck" value={deckId} disabled={busy} onChange={e=>setDeckId(e.target.value)}><option value="">Choose a compatible formation</option>{decks.map(d=><option key={d.id} value={d.id} disabled={!d.compatible}>{d.name}{d.compatible?` · ${d.count} cards`:" · incompatible"}</option>)}</select></label><button disabled={busy||!deckId||lobby.futureStartsEnabled===false} onClick={()=>void run(async()=>{const d=decks.find(d=>d.id===deckId);const value=await api(`/multiplayer/lobbies/${lobby.id}/ready`,"POST",{requestId:crypto.randomUUID(),revision:lobby.revision,ready:true,deckId:d.id,deckRevision:d.revision});setLobby(value);await refresh();})}>Ready with selected deck</button><button disabled={busy} onClick={()=>void run(async()=>{setLobby(await api(`/multiplayer/lobbies/${lobby.id}/ready`,"POST",{requestId:crypto.randomUUID(),revision:lobby.revision,ready:false}));})}>Not ready</button></div>
          {decks.some(d=>!d.compatible)&&<details><summary>Why some decks are incompatible</summary>{decks.filter(d=>!d.compatible).map(d=><p key={d.id}>{d.name}: {d.reasons.join(" ")}</p>)}</details>}
          {lobby.isHost&&lobby.privateExecution?.controllers.map((controller:string,seat:number)=>controller==="computer"&&<button key={seat} disabled={busy||!deckId||lobby.futureStartsEnabled===false} onClick={()=>void run(async()=>{const d=decks.find(d=>d.id===deckId);setLobby(await api(`/multiplayer/lobbies/${lobby.id}/computer`,"POST",{requestId:crypto.randomUUID(),revision:lobby.revision,seat,deckId:d.id,deckRevision:d.revision}));})}>Configure computer slot {seat+1} from selected owned deck</button>)}
          {lobby.isHost&&(!lobby.privateExecution||lobby.privateExecution.controllers.some((controller:string,seat:number)=>controller==="human"&&!lobby.participants.some((p:any)=>p.seat===seat)))&&<form className="network-invite-form" onSubmit={e=>{e.preventDefault();void run(async()=>{setLobby(await api(`/multiplayer/lobbies/${lobby.id}/invitations`,"POST",{requestId:crypto.randomUUID(),revision:lobby.revision,username:recipient}));setRecipient("");await refresh();});}}><label>Player username<input aria-label="Invite player username" value={recipient} onChange={e=>setRecipient(e.target.value)} required minLength={3} maxLength={32}/></label><button disabled={busy||!recipient||lobby.futureStartsEnabled===false}>Send private invitation</button></form>}
          {lobby.privateExecution&&<p>Computer configuration changes clear human ready approvals. Once the human slots are filled, additional invitations close; computer slots stay reserved.</p>}
          {lobby.isHost&&<div className="button-row"><button className="primary" disabled={busy||lobby.futureStartsEnabled===false||lobby.participants.length!==lobby.capacity||lobby.participants.some((p:any)=>!p.ready)} onClick={()=>void run(async()=>{const value=await api(`/multiplayer/lobbies/${lobby.id}/start`,"POST",{requestId:crypto.randomUUID(),revision:lobby.revision});setLobby(value);await openMatch(value.matchId);})}>Start private match</button><button disabled={busy} onClick={()=>void run(async()=>{setLobby(await api(`/multiplayer/lobbies/${lobby.id}/cancel`,"POST",{requestId:crypto.randomUUID(),revision:lobby.revision}));await refresh();})}>Cancel private lobby</button></div>}
        </>}
        {lobby.status==="started"&&<button className="primary" disabled={busy} onClick={()=>void run(()=>openMatch(lobby.matchId))}>Open private match</button>}
        <button disabled={busy} onClick={()=>void run(()=>openLobby(lobby.id))}>Refresh this lobby</button>
      </section>}
      <section className="player-panel"><h2>Your private lobbies</h2>{!lobbies.length&&<p>No private lobbies.</p>}<div className="network-history">{lobbies.map(l=><button disabled={busy} key={l.id} data-lobby-id={l.id} onClick={()=>void run(()=>openLobby(l.id))}>{l.rulesetRef.id} · {l.hostName} · {l.status}</button>)}</div></section>
      <PrivateObservationInbox onOpen={(id,replay)=>setObservation({id,replay})}/>{tools&&<PrivateMatchTools key={tools} id={tools} onClose={()=>setTools(null)} onObserve={replay=>setObservation({id:tools,replay})}/>}
      <section className="player-panel"><h2>Your private matches</h2>{!matches.length&&<p>No private matches on this page.</p>}<div className="network-history">{matches.map(m=><article key={m.id}><button disabled={busy} data-match-id={m.id} onClick={()=>void run(()=>openMatch(m.id))}>{m.status==="finished"?"Review":"Resume"} {m.timing==="casual"?"casual":"timed"} private match · {new Date(m.createdAt).toLocaleString()}</button><button disabled={busy} onClick={()=>setTools(m.id)}>Spectators, replay and safety</button></article>)}</div><div className="button-row"><button disabled={busy||matchPage===0} onClick={()=>void run(async()=>{matchPageRef.current=Math.max(0,matchPageRef.current-1);setMatchPage(matchPageRef.current);await refresh();})}>Newer private matches</button><button disabled={busy||!moreMatches} onClick={()=>void run(async()=>{matchPageRef.current++;setMatchPage(matchPageRef.current);await refresh();})}>Older private matches</button></div></section>
    </>}
  </main></div>;
}
