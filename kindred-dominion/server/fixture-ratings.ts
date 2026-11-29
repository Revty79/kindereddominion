import crypto from "node:crypto";
import type {PoolClient} from "pg";
import {digest} from "./security";
import {reject} from "./errors";
import {verifiedPrivateResult} from "./competitive-results";
import {fixtureRatingObservation,fixtureRatingPolicySchema} from "../src/multiplayer/competitive";

async function lockedPolicy(c:PoolClient,id:string){
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["fixture-rating-policy:"+id]);
  const row=(await c.query("SELECT * FROM kd.fixture_rating_policy WHERE id=$1",[id])).rows[0];
  if(!row)reject(404,"fixture_policy_missing","The isolated rating fixture was not found.");
  const definition=fixtureRatingPolicySchema.parse(row.definition);if(digest(definition)!==row.checksum)throw Error("Isolated rating policy checksum differs.");
  return definition;
}
export async function observeFixtureResult(c:PoolClient,policyId:string,matchId:string,actorId:string,reason:string,maxEntities:number){
  const policy=await lockedPolicy(c,policyId),verified=await verifiedPrivateResult(c,matchId),contract=verified.contract,checksum=digest(contract),
    prior=(await c.query("SELECT id,result_checksum FROM kd.fixture_rating_settlement WHERE policy_id=$1 AND match_id=$2 AND kind='observation'",[policyId,matchId])).rows[0];
  if(prior){if(prior.result_checksum!==checksum)throw Error("The verified result differs from its immutable fixture observation.");return {id:prior.id,policyId,matchId,alreadyObserved:true,actualRatings:false};}
  const accounts=verified.members.map(p=>p.player_id).filter(Boolean).sort(),rosterKey=digest(accounts);
  if(new Set(accounts).size!==contract.participants.length)reject(400,"fixture_ineligible","Only distinct authenticated human accounts can enter this provisional adapter.");
  // Conservative DEV-only farming guard, never a public competitive policy.
  if((await c.query("SELECT 1 FROM kd.fixture_rating_settlement WHERE policy_id=$1 AND kind='observation' AND contract->>'rosterKey'=$2",[policyId,rosterKey])).rowCount)
    reject(409,"fixture_repeated_roster","This provisional fixture accepts one result per account roster and policy. Repeated pairings require a separately reviewed adapter.");
  const subjectFor=(affiliation:string)=>{
    if(affiliation.startsWith("participant:")){const p=verified.members.find(p=>"participant:"+p.id===affiliation);if(!p?.player_id)throw Error("Missing verified account binding.");return "account:"+p.player_id;}
    const team=affiliation.slice(5),members=verified.members.filter(p=>p.team_id===team).map(p=>p.player_id).sort();if(!members.length)throw Error("Missing verified team binding.");
    return "adhoc-team-v1:"+digest(members);
  };
  const subjects=Object.fromEntries(contract.outcomes.map(o=>[o.affiliation,subjectFor(o.affiliation)])),heads=(await c.query("SELECT * FROM kd.fixture_rating_head WHERE policy_id=$1 AND subject=ANY($2::text[]) ORDER BY subject FOR UPDATE",[policyId,Object.values(subjects)])).rows,
    ratings=Object.fromEntries(contract.outcomes.map(o=>[o.affiliation,heads.find(h=>h.subject===subjects[o.affiliation])?.rating??policy.initialRating]));
  let observation:ReturnType<typeof fixtureRatingObservation>;
  try{observation=fixtureRatingObservation(policy,contract,ratings,{maxEntities,maxPairs:maxEntities*(maxEntities-1)/2});}catch{reject(400,"fixture_ineligible","The verified result does not satisfy this explicit provisional adapter, ruleset, competition or operation budget.");}
  const id=crypto.randomUUID();await c.query("INSERT INTO kd.fixture_rating_settlement(id,policy_id,match_id,kind,result_checksum,contract,actor_id,reason) VALUES($1,$2,$3,'observation',$4,$5,$6,$7)",[id,policyId,matchId,checksum,{result:contract,subjects,rosterKey,actualRatings:false},actorId,reason]);
  for(const entry of observation.entries){const subject=subjects[entry.id],revision=(heads.find(h=>h.subject===subject)?.revision??0)+1;
    await appendFixtureEntry(c,policyId,id,subject,entry.before,entry.delta,entry.after,revision);
  }
  return {id,policyId,matchId,alreadyObserved:false,actualRatings:false};
}
async function appendFixtureEntry(c:PoolClient,policyId:string,settlement:string,subject:string,before:number,delta:number,after:number,revision:number){
  if(![before,delta,after].every(Number.isFinite))reject(400,"fixture_numeric_range","The fixture adjustment exceeds representable numeric values.");
  await c.query("INSERT INTO kd.fixture_rating_entry(settlement_id,subject,before_value,delta,after_value,revision) VALUES($1,$2,$3,$4,$5,$6)",[settlement,subject,before,delta,after,revision]);
  await c.query("INSERT INTO kd.fixture_rating_head(policy_id,subject,rating,revision) VALUES($1,$2,$3,$4) ON CONFLICT(policy_id,subject) DO UPDATE SET rating=excluded.rating,revision=excluded.revision,updated_at=clock_timestamp()",[policyId,subject,after,revision]);
}
export async function correctFixtureResult(c:PoolClient,policyId:string,correctsId:string,actorId:string,reason:string,entries:{subject:string;delta:number}[],maxEntities:number){
  await lockedPolicy(c,policyId);
  const corrected=(await c.query("SELECT id FROM kd.fixture_rating_settlement WHERE id=$1 AND policy_id=$2",[correctsId,policyId])).rows[0];
  if(!corrected)reject(404,"fixture_settlement_missing","The fixture correction target was not found.");
  if((await c.query("SELECT 1 FROM kd.fixture_rating_settlement WHERE corrects_id=$1",[correctsId])).rowCount)reject(409,"fixture_already_corrected","This entry already has a correction. Review and reference the correction history explicitly.");
  const allowed=(await c.query("SELECT subject FROM kd.fixture_rating_entry WHERE settlement_id=$1",[correctsId])).rows.map(r=>r.subject);
  if(entries.length>maxEntities||new Set(entries.map(e=>e.subject)).size!==entries.length||entries.some(e=>!allowed.includes(e.subject)))reject(400,"fixture_subject","Correction subjects must be unique members of the referenced immutable entry and within this operation's budget.");
  const id=crypto.randomUUID();await c.query("INSERT INTO kd.fixture_rating_settlement(id,policy_id,kind,corrects_id,actor_id,reason) VALUES($1,$2,'correction',$3,$4,$5)",[id,policyId,correctsId,actorId,reason]);
  for(const e of [...entries].sort((a,b)=>a.subject.localeCompare(b.subject))){const h=(await c.query("SELECT * FROM kd.fixture_rating_head WHERE policy_id=$1 AND subject=$2 FOR UPDATE",[policyId,e.subject])).rows[0];
    if(!h)throw Error("The fixture projection is missing; reconcile before correction.");await appendFixtureEntry(c,policyId,id,e.subject,h.rating,e.delta,h.rating+e.delta,h.revision+1);
  }
  return {id,policyId,correctsId,actualRatings:false};
}
export async function reconcileFixtureRatings(c:PoolClient,policyId:string){
  const row=(await c.query("SELECT definition,checksum FROM kd.fixture_rating_policy WHERE id=$1",[policyId])).rows[0];if(!row)reject(404,"fixture_policy_missing","The isolated rating fixture was not found.");
  const policy=fixtureRatingPolicySchema.parse(row.definition),entries=(await c.query("SELECT e.*,s.kind,s.contract,s.result_checksum FROM kd.fixture_rating_entry e JOIN kd.fixture_rating_settlement s ON s.id=e.settlement_id WHERE s.policy_id=$1 ORDER BY e.subject,e.revision LIMIT 10001",[policyId])).rows,
    heads=(await c.query("SELECT * FROM kd.fixture_rating_head WHERE policy_id=$1 ORDER BY subject",[policyId])).rows;
  if(entries.length>10000)return {ok:false,budgetExceeded:true,actualRatings:false};
  const values=new Map<string,{rating:number;revision:number}>();let ok=digest(policy)===row.checksum;
  for(const e of entries){const before=values.get(e.subject)??{rating:policy.initialRating,revision:0};
    if(e.before_value!==before.rating||e.revision!==before.revision+1||e.after_value!==e.before_value+e.delta||e.kind==="observation"&&digest(e.contract.result)!==e.result_checksum)ok=false;
    values.set(e.subject,{rating:e.after_value,revision:e.revision});
  }
  if(heads.length!==values.size||heads.some(h=>h.rating!==values.get(h.subject)?.rating||h.revision!==values.get(h.subject)?.revision))ok=false;
  const settlements=(await c.query("SELECT * FROM kd.fixture_rating_settlement WHERE policy_id=$1 ORDER BY created_at,id LIMIT 10001",[policyId])).rows;
  if(settlements.length>10000)return {ok:false,budgetExceeded:true,actualRatings:false};
  const rosters=new Set<string>(),corrections=new Set<string>();
  for(const settlement of settlements){
    const captured=entries.filter(e=>e.settlement_id===settlement.id);if(!captured.length)ok=false;
    if(settlement.kind==="observation"){
      const verified=await verifiedPrivateResult(c,settlement.match_id),contract=verified.contract,stored=settlement.contract;
      if(digest(contract)!==settlement.result_checksum||digest(stored.result)!==settlement.result_checksum||stored.actualRatings!==false)ok=false;
      const rosterKey=digest(verified.members.map(p=>p.player_id).filter(Boolean).sort());
      if(rosters.has(rosterKey)||stored.rosterKey!==rosterKey)ok=false;rosters.add(rosterKey);
      for(const outcome of contract.outcomes){const group=verified.members.filter(p=>outcome.affiliation===(p.team_id?"team:"+p.team_id:"participant:"+p.id)),
        expected=outcome.affiliation.startsWith("team:")?"adhoc-team-v1:"+digest(group.map(p=>p.player_id).sort()):"account:"+group[0]?.player_id;
        if(stored.subjects[outcome.affiliation]!==expected)ok=false;
      }
      const before=Object.fromEntries(contract.outcomes.map(o=>[o.affiliation,captured.find(e=>e.subject===stored.subjects[o.affiliation])?.before_value]));
      const observation=fixtureRatingObservation(policy,contract,before,{maxEntities:contract.participants.length,maxPairs:contract.participants.length*(contract.participants.length-1)/2});
      if(captured.length!==observation.entries.length||observation.entries.some(e=>{const actual=captured.find(a=>a.subject===stored.subjects[e.id]);return !actual||actual.before_value!==e.before||actual.delta!==e.delta||actual.after_value!==e.after;}))ok=false;
    }else{
      const target=settlements.find(s=>s.id===settlement.corrects_id),subjects=entries.filter(e=>e.settlement_id===target?.id).map(e=>e.subject);
      if(!target||target.created_at>settlement.created_at||corrections.has(target.id)||captured.some(e=>!subjects.includes(e.subject)))ok=false;
      corrections.add(settlement.corrects_id);
    }
  }
  return {ok,subjects:heads.length,entries:entries.length,actualRatings:false};
}
