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

export async function projectedNetworkAppearances(c:PoolClient,matchId:string,members:any[],viewerId:string){
  const publicRows=(await c.query("SELECT participant_id,kind,cosmetic_id,card_id FROM kd.network_public_appearance WHERE match_id=$1",[matchId])).rows;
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
export async function networkAppearanceAccess(c:DB|PoolClient,playerId:string,id:string,revision:string){
  return !!(await c.query(`SELECT 1 WHERE EXISTS(
    SELECT 1 FROM kd.match_participant p CROSS JOIN LATERAL jsonb_each(coalesce(p.presentation->'appearanceAssets','{}'::jsonb)) a
    WHERE p.player_id=$1 AND p.match_id IS NOT NULL AND a.value->'asset'->>'id'=$2 AND a.value->'asset'->>'revision'=$3
  ) OR EXISTS(
    SELECT 1 FROM kd.match_participant p CROSS JOIN LATERAL jsonb_each(coalesce(p.presentation->'personalCosmetics','{}'::jsonb)) a
    WHERE p.player_id=$1 AND p.match_id IS NOT NULL AND a.value->'asset'->>'id'=$2 AND a.value->'asset'->>'revision'=$3
  ) OR EXISTS(
    SELECT 1 FROM kd.network_public_appearance a JOIN kd.match_participant viewer ON viewer.match_id=a.match_id
    WHERE viewer.player_id=$1 AND a.asset_id=$2 AND a.asset_revision=$3
  )`,[playerId,id,revision])).rowCount;
}
