import {useState} from "react";

export default function PrivateMatchTiming({value,paused,onForfeit}:{value:any;paused:boolean;onForfeit:(revision:number)=>Promise<unknown>}){
  const [review,setReview]=useState<number|null>(null),life=value.lifecycle;
  if(!life)return <p>This original private match retains its untimed Classic behavior.</p>;
  const casual=life.policy.id==="private-classic-untimed-v1";
  return <section aria-label="Private match timing" className="private-match-timing"><h3>Private match timing</h3>
    {casual?<p><strong>Casual — no time limits or timeouts.</strong> Play at your own pace. Disconnected games stay saved and can be resumed whenever the players are ready.</p>:<p>Timed private test. Turn {life.policy.turnSeconds}s · opening {life.policy.openingSeconds}s · reconnect {life.policy.reconnectSeconds}s · abandonment {life.policy.abandonSeconds}s. These competitive timing choices remain provisional.</p>}
    <p>This private match awards no ratings, currency or penalties.</p>
    {value.status!=="finished"&&<>
      {!casual&&<p>{life.turnDeadline?"Turn deadline":"Opening deadline"}: <time dateTime={life.turnDeadline??life.openingDeadline}>{new Date(life.turnDeadline??life.openingDeadline).toLocaleString()}</time>. The server decides expiration.</p>}
      <ul>{life.presence.map((p:any)=><li key={p.participantId}>{value.participants.find((m:any)=>m.id===p.participantId)?.displayName??"Participant"}: {p.connected?"connected":casual?"away — resume whenever ready":"reconnecting"}</li>)}</ul>
      {review===null?<button disabled={paused} onClick={()=>setReview(value.revision)}>Review private forfeit</button>:<div role="group" aria-label="Confirm private forfeit">
        <p>End your current private match under its captured policy. This preserves the play record and awards no currency or rating.</p>
        {review!==value.revision&&<p>The match advanced. Review the current position again.</p>}
        <button disabled={paused||review!==value.revision} onClick={()=>void onForfeit(review).then(()=>setReview(null)).catch(()=>undefined)}>Confirm private forfeit</button>
        {review!==value.revision&&<button onClick={()=>setReview(value.revision)}>Review current private position</button>}
        <button onClick={()=>setReview(null)}>Keep playing</button>
      </div>}
    </>}
    {life.terminal&&<p>{life.engineRecordComplete?"The original engine completed this match.":"The private lifecycle ended this match. Its original engine record remains an unchanged partial play history."}</p>}
  </section>;
}
