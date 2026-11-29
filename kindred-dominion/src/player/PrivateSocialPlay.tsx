import {useEffect,useState} from "react";
import {api} from "../account/api";
import PlayerReport from "./PlayerReport";
import PrivateNotificationPreferences from "./PrivateNotificationPreferences";
import {notificationsChanged} from "./Notifications";

export default function PrivateSocialPlay({onChallenge}:{onChallenge:(username:string)=>Promise<void>}){
  const [value,setValue]=useState<any>(null),[page,setPage]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),
    [name,setName]=useState(""),[person,setPerson]=useState<any>(null),[privacy,setPrivacy]=useState<any>(null),[blocks,setBlocks]=useState<any>(null),[blockPage,setBlockPage]=useState(0);
  async function load(){setValue(await api(`/social?page=${page}`));setBlocks(await api(`/trading/blocks?page=${blockPage}`));}
  useEffect(()=>{let live=true;void api(`/social?page=${page}`).then(v=>{if(live){setValue(v);setPrivacy((old:any)=>old??v.preferences);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[page]);
  useEffect(()=>{let live=true;void api(`/trading/blocks?page=${blockPage}`).then(v=>{if(live)setBlocks(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[blockPage]);
  async function run(action:()=>Promise<unknown>){if(busy)return;setBusy(true);setError("");try{await action();await load();notificationsChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const request=(path:string,body:object={})=>api(path,"POST",{requestId:crypto.randomUUID(),...body});
  async function block(id:string,blocked:boolean){await api(`/trading/blocks/${id}`,"POST",{blocked,idempotencyKey:crypto.randomUUID()});setPerson(null);}
  return <section className="player-panel private-social" aria-label="Private social play"><h2>Friends and private challenges</h2>
    <p>Profiles use exact shared usernames. There is no chat or private messaging. Your email, collection and decks are private.</p>
    {error&&<p role="alert">{error}</p>}<button disabled={busy} onClick={()=>void run(load)}>Refresh friends and requests</button>
    {!value?<p role="status">Loading private relationships…</p>:<>
      <form onSubmit={e=>{e.preventDefault();setPerson(null);void run(async()=>setPerson(await api(`/social/profiles/${encodeURIComponent(name)}`)));}}>
        <label>Shared player username<input aria-label="Social player username" value={name} onChange={e=>setName(e.target.value)} required minLength={3} maxLength={32}/></label><button disabled={busy}>Review player profile</button><button type="button" disabled={busy||name.length<3} onClick={()=>void run(()=>request("/social/requests",{username:name}))}>Request friendship by username</button>
      </form>
      {person&&<article aria-label="Reviewed player profile"><h3>{person.displayName}</h3><p>@{person.username}{person.friend?" · accepted friend":""}</p>{!person.self&&<div className="button-row">
        <button disabled={busy||!person.friendRequestAllowed} onClick={()=>void run(()=>request("/social/requests",{username:person.username}))}>Send friend request</button>
        <button disabled={busy||!person.directInvitationAllowed} onClick={()=>void run(()=>onChallenge(person.username))}>Challenge reviewed player</button>
        <button disabled={busy} onClick={()=>void run(()=>block(person.id,true))}>Block reviewed player</button>
      </div>}{!person.self&&<PlayerReport key={person.id} context="profile" reportedId={person.id}/>}</article>}
      <PrivateNotificationPreferences key={value.preferences.revision} onChanged={async()=>{await load();const fresh=await api("/social");setPrivacy(fresh.preferences);}}/><h3>Accepted friends</h3>{!value.friends.length&&<p>No accepted friends.</p>}
      <div className="network-social-list">{value.friends.map((p:any)=><article key={p.id} data-friend-id={p.id}><strong>{p.displayName}</strong><span>@{p.username}</span><div className="button-row">
        <button disabled={busy} onClick={()=>void run(()=>onChallenge(p.username))}>Challenge {p.displayName}</button>
        <button disabled={busy} onClick={()=>void run(()=>request(`/social/friends/${p.id}/remove`))}>Remove {p.displayName}</button>
        <button disabled={busy} onClick={()=>void run(()=>block(p.id,true))}>Block {p.displayName}</button>
      </div></article>)}</div>
      <h3>Friend request history</h3>{!value.requests.length&&<p>No private friend requests.</p>}
      <div className="network-social-list">{value.requests.map((r:any)=><article key={r.id} data-friend-request-id={r.id}><strong>{r.displayName}</strong><p>{r.incoming?"Received":"Sent"} · {r.status}</p>
        {r.status==="pending"&&<div className="button-row">{r.incoming?<>
          <button disabled={busy} onClick={()=>void run(()=>request(`/social/requests/${r.id}/respond`,{accept:true}))}>Accept friend request</button>
          <button disabled={busy} onClick={()=>void run(()=>request(`/social/requests/${r.id}/respond`,{accept:false}))}>Decline friend request</button>
        </>:<button disabled={busy} onClick={()=>void run(()=>request(`/social/requests/${r.id}/cancel`))}>Cancel friend request</button>}</div>}
      </article>)}</div><div className="button-row"><button disabled={busy||!page} onClick={()=>setPage(p=>p-1)}>Previous relationships</button><button disabled={busy||!value.moreFriends&&!value.moreRequests} onClick={()=>setPage(p=>p+1)}>More relationships</button></div>
      <details><summary>Private profile and invitation preferences</summary>{privacy&&<form onSubmit={e=>{e.preventDefault();void run(async()=>{const saved=await request("/social/preferences",privacy);setPrivacy(saved.preferences);});}}>
        <label>Profile visibility<select aria-label="Private profile visibility" value={privacy.visibility} onChange={e=>setPrivacy({...privacy,visibility:e.target.value})}><option value="known-username">Exact shared username</option><option value="friends">Accepted friends only</option><option value="private">Private</option></select></label>
        <label><input type="checkbox" checked={privacy.friendRequests} onChange={e=>setPrivacy({...privacy,friendRequests:e.target.checked})}/>Allow private friend requests</label>
        <label>Direct invitations<select aria-label="Private direct invitation policy" value={privacy.directInvites} onChange={e=>setPrivacy({...privacy,directInvites:e.target.value})}><option value="everyone">Known players</option><option value="friends">Accepted friends only</option><option value="none">No direct invitations</option></select></label>
        <button disabled={busy}>Save private preferences</button><button type="button" disabled={busy} onClick={()=>void run(async()=>{const saved=await api("/social");setPrivacy(saved.preferences);})}>Reload saved private preferences</button>
      </form>}</details>
    </>}
    <details><summary>Blocked players</summary>{blocks?.blocks.map((p:any)=><article key={p.id}><strong>{p.displayName}</strong><button disabled={busy} onClick={()=>void run(()=>block(p.id,false))}>Unblock {p.displayName}</button></article>)}
      {blocks&&!blocks.blocks.length&&<p>No blocked players on this page.</p>}<div className="button-row"><button disabled={busy||!blockPage} onClick={()=>setBlockPage(p=>p-1)}>Previous blocked players</button><button disabled={busy||!blocks?.hasMore} onClick={()=>setBlockPage(p=>p+1)}>More blocked players</button></div>
    </details>
  </section>;
}
