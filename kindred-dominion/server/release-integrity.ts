import {digest} from "./security";
import {economyDigest} from "./economy-hash";
import type {ContentDatabase} from "./content-assets";
import {isMultiplayerLaboratory,verifyMultiplayerLaboratoryReceipt} from "./multiplayer-release-laboratory";
export async function verifyReleaseStorage(c:ContentDatabase){
  if(!(await c.query("SELECT to_regclass('kd.content_release') AS relation")).rows[0].relation)return {releases:0,schedules:0};
  const ids=(await c.query("SELECT id FROM kd.content_release ORDER BY id")).rows;
  for(const {id} of ids){
    const r=(await c.query("SELECT r.payload,r.digest,s.status,s.approval_id,s.run_at,s.result,a.digest AS approval_digest,a.release_id AS approved_release,a.content_approval FROM kd.content_release r JOIN kd.content_release_state s ON s.release_id=r.id LEFT JOIN kd.content_release_approval a ON a.id=s.approval_id WHERE r.id=$1",[id])).rows[0];
    if(!r||digest(r.payload)!==r.digest||r.approval_id&&(r.approval_digest!==r.digest||r.approved_release!==id))throw Error("Restored release approval integrity failed");
    if(r.status==="scheduled"&&new Date(r.payload.availableAt).getTime()!==new Date(r.run_at).getTime())throw Error("Restored schedule differs from its approved release");
    if(r.status==="published"){
      for(const step of r.result.configurations??[]){const row=(await c.query("SELECT document,digest FROM kd.configuration_version WHERE id=$1 AND domain=$2",[step.version,step.domain])).rows[0];if(!row||economyDigest(row.document)!==row.digest)throw Error("Restored release configuration reference failed");}
      if(r.payload.content){const row=(await c.query("SELECT approval_id FROM kd.content_publication WHERE draft_id=$1",[r.payload.content.id])).rows[0];if(!row||row.approval_id!==r.content_approval)throw Error("Restored coordinated content approval failed");}
    }
  }
  const labs=(await c.query("SELECT id FROM kd.content_release_lab ORDER BY id")).rows;
  for(const {id} of labs){const row=(await c.query("SELECT scenario,scenario_digest,report,draft_digest,d.payload_digest,d.payload FROM kd.content_release_lab l JOIN kd.content_publication_draft d ON d.id=l.draft_id WHERE l.id=$1",[id])).rows[0];if(digest(row.scenario)!==row.scenario_digest||row.report.scenarioJSON&&digest(JSON.parse(row.report.scenarioJSON))!==row.scenario_digest||row.draft_digest!==row.payload_digest)throw Error("Restored release laboratory evidence failed");
    if(isMultiplayerLaboratory(row.scenario))await verifyMultiplayerLaboratoryReceipt(row,row.payload.pack);
    else if(row.scenario?.format!==undefined)throw Error("Restored laboratory receipt family is unsupported.");
  }
  return {releases:ids.length,schedules:(await c.query("SELECT count(*)::int AS n FROM kd.content_release_state WHERE status='scheduled'")).rows[0].n};
}
