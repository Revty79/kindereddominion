import crypto from "node:crypto";
import type {PoolClient} from "pg";
import {reject} from "./errors";

export async function blockedPlayers(c:PoolClient,a:string,b:string){return !!(await c.query(
  "SELECT 1 FROM kd.trading_block WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)",[a,b])).rowCount;}
export async function friends(c:PoolClient,a:string,b:string){return !!(await c.query(
  "SELECT 1 FROM kd.friendship WHERE player_low=least($1::uuid,$2::uuid) AND player_high=greatest($1::uuid,$2::uuid)",[a,b])).rowCount;}
export async function socialPreference(c:PoolClient,id:string){
  return (await c.query("SELECT visibility,friend_requests AS \"friendRequests\",direct_invites AS \"directInvites\",revision FROM kd.social_preference WHERE player_id=$1",[id])).rows[0]
    ??{visibility:"known-username",friendRequests:true,directInvites:"everyone",revision:0};
}
export async function lockSocialAccounts(c:PoolClient,ids:string[]){
  const rows=(await c.query("SELECT id,status FROM kd.player WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[[...new Set(ids)]])).rows;
  if(rows.length!==new Set(ids).size||rows.some(r=>r.status!=="active"))reject(400,"player_unavailable","This private player interaction is unavailable.");
}
export async function allowedDirectInvitation(c:PoolClient,sender:string,recipient:string){
  if(sender===recipient||await blockedPlayers(c,sender,recipient))return false;
  const pref=await socialPreference(c,recipient);return pref.directInvites==="everyone"||pref.directInvites==="friends"&&await friends(c,sender,recipient);
}
export async function networkNotice(c:PoolClient,playerId:string,key:string,kind:string,title:string,body:string,refs:{requestId?:string;lobbyId?:string;matchId?:string}={}){
  if(["friend-request","friend-response","match-invitation","spectator-invitation"].includes(kind)){
    const preference=(await c.query("SELECT mute_friend_notices,mute_match_notices FROM kd.social_preference WHERE player_id=$1",[playerId])).rows[0];
    if(kind.startsWith("friend-")?preference?.mute_friend_notices:preference?.mute_match_notices)return;
  }
  await c.query("INSERT INTO kd.network_notification(id,player_id,event_key,kind,title,body,friend_request_id,lobby_id,match_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(player_id,event_key) DO NOTHING",
    [crypto.randomUUID(),playerId,key,kind,title,body,refs.requestId??null,refs.lobbyId??null,refs.matchId??null]);
}
/** Called under the canonical block service's ordered player locks. */
export async function closeBlockedRelationships(c:PoolClient,a:string,b:string){
  await c.query("DELETE FROM kd.friendship WHERE player_low=least($1::uuid,$2::uuid) AND player_high=greatest($1::uuid,$2::uuid)",[a,b]);
  await c.query("UPDATE kd.friend_request SET status='blocked',responded_at=clock_timestamp() WHERE status='pending' AND ((sender_id=$1 AND recipient_id=$2) OR (sender_id=$2 AND recipient_id=$1))",[a,b]);
  await c.query("UPDATE kd.match_invitation SET status='cancelled',responded_at=clock_timestamp() WHERE status='pending' AND ((sender_id=$1 AND recipient_id=$2) OR (sender_id=$2 AND recipient_id=$1))",[a,b]);
  // Searching entries remain recoverable; pairing checks the canonical block again.
}
