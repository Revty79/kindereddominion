import type {PoolClient} from "pg";
import {reject} from "./errors";
import {digest} from "./security";
import {validateStoredMatchReplay} from "./replay-integrity";
import {observedResultSchema} from "../src/multiplayer/competitive";
import {GENERALIZED_FAMILY} from "../src/multiplayer/execution-policy";
import {privateClassicResultProvenance} from "../src/multiplayer/classic-result";

/** Internal verified authority. HTTP callers supply a match ID, never an outcome. */
export async function verifiedPrivateResult(c:PoolClient,id:string){
  const row=(await c.query("SELECT m.*,n.engine_family,n.ruleset_ref,n.initialization FROM kd.match m JOIN kd.network_match n ON n.match_id=m.id WHERE m.id=$1",[id])).rows[0];
  if(!row||row.status!=="finished")reject(409,"result_unavailable","A completed private match is required.");
  await validateStoredMatchReplay(c,row);
  const members=(await c.query("SELECT id,player_id,team_id,controller FROM kd.match_participant WHERE match_id=$1 ORDER BY seat",[id])).rows,
    receipt=(await c.query("SELECT result,fingerprint FROM kd.network_result WHERE match_id=$1",[id])).rows[0],generalized=row.engine_family===GENERALIZED_FAMILY,
    provenance=generalized?{source:receipt.result.source,engineRecordComplete:receipt.result.engineRecordComplete}:privateClassicResultProvenance(row.initialization,receipt.result),
    affiliations=members.map(p=>p.team_id?"team:"+p.team_id:"participant:"+p.id),raw=row.result,
    winner=generalized?raw.winner:raw.winner===null?null:affiliations[raw.winner],
    outcomes=generalized?Object.entries(raw.scores).map(([affiliation,score])=>({affiliation,score})):affiliations.map((affiliation,i)=>({affiliation,score:raw.scores[i]}));
  const contract=observedResultSchema.parse({schema:1,matchId:id,classification:"private-development",engine:{family:row.engine_family,version:row.engine_version},ruleset:row.ruleset_ref,
    contentChecksum:row.initialization.contentChecksum,recordChecksum:digest(row.record),resultReceipt:receipt.fingerprint,revision:row.revision,commands:row.record.actions.length,
    source:provenance.source,engineRecordComplete:provenance.engineRecordComplete,
    participants:members.map(p=>({id:p.id,teamId:p.team_id,controller:p.controller})),teams:[...new Set(members.flatMap(p=>p.team_id?[p.team_id]:[]))],outcomes,
    disposition:raw.reason==="abandoned"||raw.reason==="all-eliminated"?"no-contest":winner===null?"draw":"decisive",winner,reason:raw.reason,
    effects:{currency:false,ownership:false,rewards:false,ratings:false,penalties:false,progression:false,achievements:false}});
  return {contract,members,eligibility:{eligible:false,classification:"private-development",reasons:["private-development","unapproved-competitive-policy",
    ...(provenance.source!=="engine"?["lifecycle-incomplete-engine-record"]:[]),...(members.some(p=>p.controller!=="human")?["computer-participant"]:[]),
    ...(new Set(members.filter(p=>p.player_id).map(p=>p.player_id)).size!==members.length?["non-distinct-human-accounts"]:[])],actualRatings:false,rewards:false}};
}
