/** Explicit legacy bridge for metadata/deck inspection only. No record/state conversion. */
import {validateDeck} from "../engine/game";
import type {CardLibrary,GameConfig,Player} from "../engine/types";
import {participantId,type ParticipantId} from "./identifiers";

export function classicSeats(ids:readonly string[]):ReadonlyMap<ParticipantId,Player>{
  if(ids.length!==2)throw Error("Classic Duel requires exactly two explicit participant identities.");
  const parsed=ids.map(value=>participantId.parse(value));
  if(parsed[0]===parsed[1])throw Error("Classic participant identities must be distinct.");
  // Return a detached lookup, never infer seats from account/team/registration order.
  return new Map([[parsed[0],0],[parsed[1],1]]);
}

export function inspectClassicDeck(cards:readonly string[],library:CardLibrary,pinnedConfig:GameConfig):string[]{
  return validateDeck([...cards],library,pinnedConfig);
}
