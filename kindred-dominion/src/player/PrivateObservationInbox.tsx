import {useEffect,useState} from "react";
import {api} from "../account/api";
export default function PrivateObservationInbox({onOpen}:{onOpen:(id:string,replay:boolean)=>void}){
  const [value,setValue]=useState<any>(null),[page,setPage]=useState(0),[error,setError]=useState("");
  async function load(){try{setValue(await api(`/multiplayer/observations?page=${page}`));setError("");}catch(e){setError((e as Error).message);}}
  useEffect(()=>{let live=true;void api(`/multiplayer/observations?page=${page}`).then(v=>{if(live)setValue(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[page]);
  return <section className="player-panel" aria-label="Spectator invitations"><h2>Your spectator invitations</h2><p>Invitations allow a public-only view while every human participant consents. They do not add you to a match roster.</p><button onClick={()=>void load()}>Refresh spectator invitations</button>{error&&<p role="alert">{error}</p>}{value&&<>
    {!value.observations.length&&<p>No spectator invitations.</p>}{value.observations.map((g:any)=><article key={g.id} data-observation-match={g.match_id}><p>{g.host_name} · {g.ruleset_name??"Private match"} · {g.status} · invited {new Date(g.created_at).toLocaleString()} · expires {new Date(g.expires_at).toLocaleString()}</p><div className="button-row"><button disabled={g.status!=="active"} onClick={()=>onOpen(g.match_id,false)}>Watch invited match</button><button disabled={g.status!=="active"} onClick={()=>onOpen(g.match_id,true)}>Replay invited match</button></div></article>)}
    <button disabled={!page} onClick={()=>setPage(p=>p-1)}>Newer spectator invitations</button><button disabled={!value.hasMore} onClick={()=>setPage(p=>p+1)}>Older spectator invitations</button>
  </>}</section>;
}
