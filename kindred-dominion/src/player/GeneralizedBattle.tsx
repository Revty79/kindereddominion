import {useEffect,useMemo,useRef,useState,type CSSProperties} from "react";
import {libraryOf} from "../content/validation";
import {artworkMap} from "../assets/references";
import CollectibleCard from "../ui/cards/CollectibleCard";
import CardInspection from "../ui/cards/CardInspection";
import {CardPresentation} from "../ui/cards/CardPresentation";
import {CosmeticBack,CosmeticBattlefield} from "./CosmeticVisuals";
import type {ExecutionAction} from "../multiplayer/engine-v1";
import type {ParticipantObservation} from "../multiplayer/observation-v1";
import "./generalized-battle.css";

type View=Omit<ParticipantObservation,"participants"|"participantId">&{participantId:string|null;id:string;content:any;participants:(ParticipantObservation["participants"][number]&{displayName:string;seat:number;controller:string})[];participantPresentations:Record<string,any>;teams:{id:string;label:string}[]};
export default function GeneralizedBattle({value,paused,onAction,onExit,studio=false,readOnly=false,exitLabel="Save and return to private lobbies"}:{value:View;paused:boolean;onAction:(action:ExecutionAction,revision:number)=>Promise<unknown>;onExit:()=>void;studio?:boolean;readOnly?:boolean;exitLabel?:string}){
  const library=useMemo(()=>libraryOf(value.content),[value.content]),art=useMemo(()=>artworkMap(value.content),[value.content]),me=value.participants.find(p=>p.id===value.participantId),busyRef=useRef(false);
  const [selected,setSelected]=useState<string|null>(null),[exchange,setExchange]=useState<string[]>([]),[inspect,setInspect]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[withdraw,setWithdraw]=useState<number|null>(null),[tileSize,setTileSize]=useState(112);
  const name=(id:string)=>value.participants.find(p=>p.id===id)?.displayName??id,teamName=(id:string)=>value.teams?.find(t=>t.id===id)?.label??"Private team",
    holder=(h:any)=>h===null?"Neutral":h.kind==="team"?teamName(h.id):name(h.id),affiliation=(id:string)=>id.startsWith("team:")?teamName(id.slice(5)):name(id.slice(12)),
    appearance=(id:string)=>value.participantPresentations[id]??{},orientation=(id:string)=>value.participants.find(p=>p.id===id)?.orientation,
    myTurn=value.status==="playing"&&value.activeParticipantId===me?.id,finished=value.status==="finished",locked=readOnly||paused||busy||me?.status!=="active"||finished,
    legal=new Set(value.legalActions.filter(a=>a.card===selected).map(a=>`${a.row}:${a.col}`));
  useEffect(()=>{setSelected(null);setExchange([]);setWithdraw(null);},[value.revision]);
  async function send(action:ExecutionAction,revision=value.revision){if(locked||busyRef.current)return;busyRef.current=true;setBusy(true);setError("");try{await onAction(action,revision);}catch(e){setError(e instanceof Error?e.message:"The command needs recovery.");}finally{busyRef.current=false;setBusy(false);}}
  function face(card:{definitionId:string;owner:string},scale:"hand"|"battlefield"){const definition=library[card.definitionId];return definition?<CardPresentation value={appearance(card.owner)}><CollectibleCard card={definition} library={library} artwork={art[definition.id]} scale={scale} orientation={orientation(card.owner)}/></CardPresentation>:<span>Unavailable immutable card</span>;}
  return <div className="player-app generalized-battle" data-generalized-family={value.family}>
    <header className="player-header"><strong>Kindred Dominion · {studio?"Private Laboratory":"Private battle"}</strong><button onClick={onExit}>{exitLabel}</button></header>
    <main className="generalized-main"><section className="player-panel generalized-summary" aria-label="Generalized match status">
      <p className="player-eyebrow">PROVISIONAL PRIVATE RULES · NO REWARDS OR RATINGS</p><h1>{readOnly?"Private match observation":finished?"Private match complete":value.status==="mulligan"?"Choose your opening hand":`${name(value.activeParticipantId)}’s turn`}</h1>
      <p><strong>Casual — no time limits or timeouts.</strong> {studio?"Save explicitly in Laboratory controls to preserve this private position.":"This match stays saved through disconnections."} Turn {value.turn} · {studio?"local":"saved"} revision {value.revision}.</p>
      <p>{value.configuration.battlefield.rows} × {value.configuration.battlefield.cols} · {value.participants.length} participants · {value.policy.territory==="shared-team-v1"?"Shared team placement; independent ownership and hands":"Individual territory and hands"}</p>
      {finished&&<p role="status">{value.result?.winner?`${affiliation(value.result.winner)} wins`:`Draw${value.result?.tied.length?": "+value.result.tied.map(affiliation).join(", "):""}`} · {value.result?.reason=== "passes"?"Every remaining participant passed consecutively":"Last remaining affiliation"}.</p>}
      {error&&<p role="alert">{error}</p>}
      <details><summary>Captured private policies and scores</summary><p>Sequential captured turn order; row power aggregates by affiliation. Tied rows score zero. A complete active-participant cycle of passes ends play. Surrender retains individual card ownership and removes the inactive participant’s scoring. Individual territory becomes neutral; shared territory remains until the team is eliminated.</p>
        <ol>{value.policy.turnOrder.map(id=><li key={id}>{name(id)}{id===value.activeParticipantId?" · current":""}</li>)}</ol>
        <ul>{Object.entries(value.scores.groups).map(([id,score])=><li key={id}>{affiliation(id)}: {score}</li>)}</ul>
      </details>
    </section>
    <section className="generalized-roster" aria-label="Private battle participants">{value.participants.map(p=><article key={p.id} data-roster-participant={p.id} className={p.id===value.activeParticipantId?"is-active":""}><strong>{p.displayName}{p.id===me?.id?" · You":""}</strong><span>{p.teamId?teamName(p.teamId):"Independent"} · {p.controller} · {p.status}</span><span>Hand {p.handCount} · deck {p.drawCount} · discarded {p.graveyard.length}</span>{p.id!==me?.id&&p.handCount>0&&<CosmeticBack value={appearance(p.id).personalCosmetics?.card_back} concealed/>}</article>)}</section>
    <section className="player-panel generalized-hand" aria-label="Your private hand"><h2>{me?readOnly?"Your recorded hand":"Your hand":"Concealed hands"}</h2><p>{readOnly?"Read-only perspective. Opposing hands and deck order remain private.":value.status==="mulligan"?(value.openingDone?"Your opening choice is saved. Waiting for the other participants.":"Select any cards to exchange, or keep your complete hand."):myTurn?"Select a card, then an outlined legal tile to place it.":finished?"The completed position is preserved.":me?.status!=="active"?"You have withdrawn; the saved battlefield remains visible.":"Waiting for the current participant. You can inspect your cards."}</p>
      <div className="generalized-hand-list">{value.ownHand.map(card=><article key={card.id} data-own-instance={card.id} className={selected===card.id||exchange.includes(card.id)?"is-selected":""}>
        <button className="generalized-hand-face" aria-label={`${value.status==="mulligan"?"Exchange":"Select"} ${library[card.definitionId]?.name??card.definitionId}`} aria-pressed={value.status==="mulligan"?exchange.includes(card.id):selected===card.id} disabled={locked||value.status==="mulligan"&&value.openingDone||value.status==="playing"&&!myTurn}
          onClick={()=>value.status==="mulligan"?setExchange(old=>old.includes(card.id)?old.filter(id=>id!==card.id):[...old,card.id]):setSelected(old=>old===card.id?null:card.id)}>{face(card,"hand")}</button>
        <button onClick={()=>setInspect(card)}>Inspect {library[card.definitionId]?.name??card.definitionId}</button>
      </article>)}</div>
      <div className="button-row">{!readOnly&&value.status==="mulligan"&&!value.openingDone&&<button className="primary" disabled={locked} onClick={()=>void send({type:"mulligan",cards:exchange})}>{exchange.length?`Exchange ${exchange.length} selected cards`:"Keep opening hand"}</button>}
        {!readOnly&&myTurn&&<button disabled={locked} onClick={()=>void send({type:"pass"})}>Pass turn</button>}
        {!readOnly&&!finished&&me?.status==="active"&&(withdraw===null?<button disabled={locked} onClick={()=>setWithdraw(value.revision)}>Review surrender</button>:<><p>Surrender your seat at revision {withdraw}? Your cards remain yours. This private match grants no rewards or penalties.</p><button disabled={locked||withdraw!==value.revision} onClick={()=>void send({type:"surrender"},withdraw)}>Confirm private surrender</button><button onClick={()=>setWithdraw(null)}>Keep playing</button></>)}
      </div>
    </section>
    <section className="player-panel generalized-field" aria-label="Generalized battlefield"><header><h2>Battlefield</h2><label>Tile size<input aria-label="Battlefield tile size" type="range" min={80} max={180} step={4} value={tileSize} onChange={e=>setTileSize(Number(e.target.value))}/></label></header><p>Coordinates follow the saved board orientation. Scroll to reach every tile. Card diagrams use each owner’s captured orientation.</p>
      <div className="generalized-board-scroll" tabIndex={0} role="region" aria-label="Scrollable battlefield"><div className="generalized-board" style={{"--tile-size":`${tileSize}px`,gridTemplateColumns:`repeat(${value.configuration.battlefield.cols},var(--tile-size))`} as CSSProperties}>
        <CosmeticBattlefield value={appearance(me?.id??"").personalCosmetics?.battlefield}/>
        {value.board.map(cell=><article key={`${cell.row}:${cell.col}`} className={`generalized-tile ${cell.blocked?"is-blocked":""} ${legal.has(`${cell.row}:${cell.col}`)?"is-legal":""}`} data-row={cell.row} data-col={cell.col} data-holder-kind={cell.holder?.kind??"neutral"} data-holder-id={cell.holder?.id??""} data-opened-by={cell.openedBy??""} data-creature-owner={cell.creature?.owner??""}>
          <header><b>{cell.row+1},{cell.col+1}</b><small>{cell.tokens} tokens · {cell.fortification} guard</small></header><span className="generalized-holder">{cell.blocked?"Blocked":holder(cell.holder)}</span>
          <button className="generalized-tile-face" aria-label={cell.creature?`Inspect ${library[cell.creature.definitionId]?.name??cell.creature.definitionId} at ${cell.row+1},${cell.col+1}`:`Place selected card at ${cell.row+1},${cell.col+1}`} disabled={!cell.creature&&(locked||!selected||!legal.has(`${cell.row}:${cell.col}`))} onClick={()=>cell.creature?setInspect(cell.creature):selected&&void send({type:"play",card:selected,row:cell.row,col:cell.col})}>
            {cell.creature?face(cell.creature,"battlefield"):<span>{cell.blocked?"Unavailable":legal.has(`${cell.row}:${cell.col}`)?"Place card here":"Empty tile"}</span>}
          </button>{cell.creature&&<small>Card: {name(cell.creature.owner)} · power {cell.creature.power}</small>}
        </article>)}
      </div></div>
    </section>
    <details className="player-panel generalized-events"><summary>Recent public battle events</summary><ol>{value.events.map(event=><li key={event.sequence}>Revision {event.revision}: {event.actor?name(event.actor)+" · ":""}{event.type}</li>)}</ol><p>Only permitted public events appear here. Full replay navigation follows its separate roadmap checkpoint.</p></details>
    </main>
    {inspect&&library[inspect.definitionId]&&<CardPresentation value={appearance(inspect.owner)}><CardInspection card={library[inspect.definitionId]} library={library} artwork={art[inspect.definitionId]} orientation={orientation(inspect.owner)} context={`Individually owned by ${name(inspect.owner)}`} details={<p>This provisional private format permits shared team placement where configured. Individual card ownership remains unchanged.</p>} onClose={()=>setInspect(null)}/></CardPresentation>}
  </div>;
}
