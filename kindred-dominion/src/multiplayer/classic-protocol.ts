import {z} from "zod";
import {participantId} from "./identifiers";

/** Versioned Classic wire data; this does not dispatch the private N-player model. */
export const classicActionInputFor=(openingHand:number)=>z.discriminatedUnion("type",[
  z.object({type:z.literal("play"),card:z.string().min(1).max(80),row:z.number().int().min(0).max(19),col:z.number().int().min(0).max(19)}).strict(),
  z.object({type:z.literal("mulligan"),cards:z.array(z.string().max(80)).max(openingHand)}).strict(),
  z.object({type:z.literal("pass")}).strict(),z.object({type:z.literal("surrender")}).strict(),
]);
export const classicCommandInput=z.object({schema:z.literal(1),participantId:participantId.and(z.string().uuid()).transform(v=>participantId.parse(v.toLowerCase())),
  requestId:z.string().min(8).max(100).regex(/^[a-zA-Z0-9:_-]+$/),expectedRevision:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),action:z.unknown()}).strict();
export type ClassicCommand=z.infer<typeof classicCommandInput>;
/** External private termination is distinct from the unchanged Classic action set. */
export const privateNetworkActionInputFor=(openingHand:number)=>z.union([classicActionInputFor(openingHand),z.object({type:z.literal("forfeit")}).strict()]);
