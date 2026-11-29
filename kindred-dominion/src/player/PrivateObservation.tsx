import {useEffect,useMemo,useRef,useState} from "react";
import {api} from "../account/api";
import {libraryOf} from "../content/validation";
import {artworkMap} from "../assets/references";
import {CardPresentation} from "../ui/cards/CardPresentation";
import CollectibleCard from "../ui/cards/CollectibleCard";
import CardInspection from "../ui/cards/CardInspection";
import GeneralizedBattle from "./GeneralizedBattle";
import {GENERALIZED_FAMILY} from "../multiplayer/execution-policy";
import "./private-observation.css";

function ClassicObservation({value}:{value:any}){
  const library=useMemo(()=>libraryOf(value.content),[value.content]),art=useMemo(()=>artworkMap(value.content),[value.content]),[inspect,setInspect]=useState<any>(null);
  const presentation=(owner:number)=>value.participantPresentations[owner]??{};
  return <section className="player-panel" aria-label="Read-only Classic battlefield"><h2>Recorded Classic battlefield</h2><p>Turn {value.turn} · {value.status} · {value.score.totals.join(" / ")}</p>
    <p>{value.participants.map((p:any)=>`${p.displayName}: hand ${value.players[p.seat].handCount}, deck ${value.players[p.seat].drawCount}`).join(" · ")}</p>
    {value.lifecycleEnding&&<p role="status">This match ended through {value.lifecycleEnding.result.reason}. The final lifecycle event is separate from the engine replay.</p>}
    <p>Scroll the recorded battlefield horizontally to reach every column. Tile borders identify the captured territory owner.</p>
    <div className="observed-classic-scroll" role="region" aria-label="Scrollable recorded Classic board" tabIndex={0}><div className="observed-classic-grid" style={{gridTemplateColumns:`repeat(${value.configuration.battlefield.cols},minmax(100px,1fr))`,minWidth:value.configuration.battlefield.cols*110}}>{value.board.map((cell:any)=><article className="observed-classic-tile" data-owner={cell.owner??"neutral"} key={`${cell.row}:${cell.col}`}><small>{String.fromCharCode(65+cell.row)}{cell.col+1} · {cell.tokens} tokens</small>{cell.creature?<CardPresentation value={presentation(cell.creature.owner)}><small>Recorded power {cell.creature.power}</small><button className="trading-card-button" aria-label={`Inspect recorded ${library[cell.creature.definitionId]?.name}`} onClick={()=>setInspect(cell.creature)}><CollectibleCard card={library[cell.creature.definitionId]} library={library} artwork={art[cell.creature.definitionId]} scale="battlefield" player={cell.creature.owner}/></button></CardPresentation>:<p>Empty tile</p>}</article>)}</div></div>
    {value.hand.length>0&&<details><summary>Your recorded hand</summary><div className="player-replay-cards">{value.hand.map((card:any)=><CardPresentation key={card.id} value={presentation(card.owner)}><CollectibleCard card={library[card.definitionId]} library={library} artwork={art[card.definitionId]} scale="hand" player={card.owner}/></CardPresentation>)}</div></details>}
    {inspect&&<CardPresentation value={presentation(inspect.owner)}><CardInspection card={library[inspect.definitionId]} library={library} artwork={art[inspect.definitionId]} player={inspect.owner} context={`Read-only historical perspective; recorded power ${inspect.power}. Printed statistics remain unchanged.`} onClose={()=>setInspect(null)}/></CardPresentation>}
  </section>;
}
export default function PrivateObservation({id,replay=false,onExit}:{id:string;replay?:boolean;onExit:()=>void}){
  const [value,setValue]=useState<any>(null),[frame,setFrame]=useState<any>(null),[index,setIndex]=useState(0),[mode,setMode]=useState(replay?"replay":"live"),[error,setError]=useState(""),[busy,setBusy]=useState(false),generation=useRef(0);
  useEffect(()=>{let live=true,reading=false;setValue(null);const ticket=++generation.current;
    async function load(){if(reading||document.hidden)return;reading=true;setBusy(true);try{const data=await api(`/multiplayer/matches/${id}/${mode==="replay"?`replay?index=${index}`:"observe"}`);if(live&&ticket===generation.current){setValue(mode==="replay"?data.view:data);setFrame(mode==="replay"?data:null);setError("");}}catch(e){if(live){setValue(null);setError((e as Error).message);}}finally{reading=false;if(live)setBusy(false);}}
    void load();const timer=setInterval(()=>void load(),mode==="live"?2000:30000);return()=>{live=false;clearInterval(timer);};
  },[id,mode,index]);
  return <div className="player-app private-observation"><header className="player-header"><h1>Private match observation</h1><button onClick={onExit}>Return to private play</button></header><main className="player-main">
    <p>Read-only {value?.observationRole??"authorized"} perspective. Opposing hands, deck order and hidden randomness remain private, including after completion. Spectator permission may be withdrawn at any time.</p>
    <div className="button-row"><button aria-pressed={mode==="live"} onClick={()=>setMode("live")}>Watch saved live position</button><button aria-pressed={mode==="replay"} onClick={()=>{setIndex(0);setMode("replay");}}>Watch full replay</button></div>
    {error&&<p role="alert">{error}</p>}{busy&&!value&&<p role="status">Loading permitted position…</p>}
    {mode==="replay"&&frame&&<section className="player-panel" aria-label="Replay navigation"><p>Action {frame.index} / {frame.last} · {frame.action}</p><div className="button-row"><button disabled={busy||!index} onClick={()=>setIndex(i=>i-1)}>Previous recorded action</button><button disabled={busy||index>=frame.last} onClick={()=>setIndex(i=>i+1)}>Next recorded action</button><button disabled={busy||index===frame.last} onClick={()=>setIndex(frame.last)}>Final recorded position</button></div></section>}
    {value&&(value.family===GENERALIZED_FAMILY?<GeneralizedBattle value={value} readOnly paused onAction={async()=>{throw Error("Observation grants no gameplay actions.");}} onExit={onExit} exitLabel="Return to private play"/>:<ClassicObservation value={value}/>)}
  </main></div>;
}
