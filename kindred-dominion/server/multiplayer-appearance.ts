import type {PoolClient} from "pg";
import type {DB} from "./db";
import type {GameState} from "../src/engine/types";
import type {ExecutionState} from "../src/multiplayer/engine-v1";

/** Visibility ledger, not ownership: only observed public faces and card backs. */
export async function recordPublicNetworkAppearances(c:PoolClient,matchId:string,members:any[],states:readonly (GameState|ExecutionState)[],revision:number){
  const visible=new Map<string,Set<string>>();
  for(const state of states){
    const generalized="family" in state;
    const ids=[...state.board.flatMap(cell=>cell.creature?[cell.creature]:[]),...(generalized?Object.values(state.participants).flatMap(p=>[...p.graveyard]):state.players.flatMap(p=>[...p.graveyard,...p.exile]))];
    for(const id of ids){const card=state.cards[id];if(!card)continue;const owner=generalized?String(card.owner):members.find(m=>m.seat===card.owner)?.id;if(!owner)continue;
      let definitions=visible.get(owner);if(!definitions){definitions=new Set();visible.set(owner,definitions);}definitions.add(card.definitionId);}
  }
  for(const member of members){
    const presentation=member.presentation??{},personal=presentation.personalCosmetics??{},definitions=visible.get(member.id)??new Set<string>();
    const remember=async(kind:string,cosmeticId:string,cardId:string,asset?:{id:string;revision:string})=>c.query(
      "INSERT INTO kd.network_public_appearance(match_id,participant_id,kind,cosmetic_id,card_id,asset_id,asset_revision,first_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING",
      [matchId,member.id,kind,cosmeticId,cardId,asset?.id??null,asset?.revision??null,revision]);
    const back=personal.card_back;if(back?.asset&&!back.testing)await remember("card_back",back.cosmeticId,"",back.asset);
    for(const [cardId,appearance] of Object.entries(presentation.appearanceAssets??{}) as [string,any][])
      if(definitions.has(cardId)&&appearance.asset&&!appearance.testing)await remember("alternate_art",appearance.cosmeticId,cardId,appearance.asset);
    const treatment=personal.treatment;if(definitions.size&&treatment&&!treatment.testing)await remember("treatment",treatment.cosmeticId,"");
  }
}

export async function projectedNetworkAppearances(c:PoolClient,matchId:string,members:any[],viewerId:string|null,atRevision=Number.MAX_SAFE_INTEGER){
  const publicRows=(await c.query("SELECT participant_id,kind,cosmetic_id,card_id FROM kd.network_public_appearance WHERE match_id=$1 AND first_revision::bigint<=$2::bigint",[matchId,atRevision])).rows;
  return Object.fromEntries(members.map(member=>{
    const p=member.presentation??{};
    if(member.id===viewerId)return [member.seat,{cosmetics:p.cosmetics??{},personalCosmetics:p.personalCosmetics??{}}];
    const allowed=publicRows.filter(r=>r.participant_id===member.id),cosmetics:Record<string,string>={},personalCosmetics:Record<string,unknown>={};
    for(const row of allowed){
      if(row.kind==="alternate_art"&&p.cosmetics?.[row.card_id])cosmetics[row.card_id]=p.cosmetics[row.card_id];
      else if(row.kind==="card_back"&&p.personalCosmetics?.card_back?.cosmeticId===row.cosmetic_id)personalCosmetics.card_back=p.personalCosmetics.card_back;
      else if(row.kind==="treatment"&&p.personalCosmetics?.treatment?.cosmeticId===row.cosmetic_id)personalCosmetics.treatment=p.personalCosmetics.treatment;
    }
    return [member.seat,{cosmetics,personalCosmetics}];
  }));
}

/** Retained appearance references use the existing checkedArtwork byte service. */
export async function networkAppearanceAccess(c:DB|PoolClient,playerId:string,id:string,revision:string,spectators=false){
  return !!(await c.query(`SELECT 1 WHERE EXISTS(
    SELECT 1 FROM kd.match_participant p CROSS JOIN LATERAL jsonb_each(coalesce(p.presentation->'appearanceAssets','{}'::jsonb)) a
    WHERE p.player_id=$1 AND p.match_id IS NOT NULL AND a.value->'asset'->>'id'=$2 AND a.value->'asset'->>'revision'=$3
  ) OR EXISTS(
    SELECT 1 FROM kd.match_participant p CROSS JOIN LATERAL jsonb_each(coalesce(p.presentation->'personalCosmetics','{}'::jsonb)) a
    WHERE p.player_id=$1 AND p.match_id IS NOT NULL AND a.value->'asset'->>'id'=$2 AND a.value->'asset'->>'revision'=$3
  ) OR EXISTS(
    SELECT 1 FROM kd.network_public_appearance a JOIN kd.match_participant viewer ON viewer.match_id=a.match_id
    WHERE viewer.player_id=$1 AND a.asset_id=$2 AND a.asset_revision=$3
  ) OR ($4 AND EXISTS(
    SELECT 1 FROM kd.network_public_appearance a JOIN kd.network_observer_grant g ON g.match_id=a.match_id
    WHERE g.player_id=$1 AND g.status='active' AND g.expires_at>clock_timestamp() AND a.asset_id=$2 AND a.asset_revision=$3
    AND NOT EXISTS(SELECT 1 FROM kd.match_participant p LEFT JOIN kd.network_observer_consent s ON s.match_id=p.match_id AND s.participant_id=p.id WHERE p.match_id=a.match_id AND p.controller='human' AND NOT coalesce(s.allowed,false))
    AND NOT EXISTS(SELECT 1 FROM kd.match_participant p JOIN kd.trading_block b ON (b.blocker_id=p.player_id AND b.blocked_id=$1) OR (b.blocked_id=p.player_id AND b.blocker_id=$1) WHERE p.match_id=a.match_id)
  ))`,[playerId,id,revision,spectators])).rowCount;
}
