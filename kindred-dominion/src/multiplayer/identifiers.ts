import {z} from "zod";

export const stableId=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const participantId=stableId.brand<"ParticipantId">();
export const teamId=stableId.brand<"TeamId">();
export type ParticipantId=z.infer<typeof participantId>;
export type TeamId=z.infer<typeof teamId>;
