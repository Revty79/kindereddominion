import {z} from "zod";
import {rulesetRefSchema} from "../src/content/deck-construction";
export const configInput=z.object({scoring:z.enum(["classic","domination"]).default("classic"),mode:z.enum(["standard","free"]).default("standard"),collection:z.string().min(1).max(80).default("mixed")}).strict();
const formatId=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/).nullable();
// Default is an operational storage budget, independently configurable by the server.
export const deckDocumentFor=(capacity:number)=>z.object({name:z.string().trim().min(1).max(80),cards:z.array(z.string().min(1).max(80)).max(capacity),config:configInput,testingAccess:z.boolean().default(false),formatId:formatId.default(null),rulesetRef:rulesetRefSchema.nullable().optional()}).strict();
export const deckDocument=deckDocumentFor(250);
export const deckInputFor=(capacity:number)=>deckDocumentFor(capacity).extend({draft:z.boolean().default(false),formatId:formatId.optional(),revision:z.number().int().positive().optional(),workspaceRevision:z.number().int().min(0).optional()}).strict();
export const deckInput=deckInputFor(250);
// Transient blank names are recoverable while typing; publication still needs a name.
export const workspaceDocument=deckDocument.extend({name:z.string().max(80)}).strict();
export const workspaceDocumentFor=(capacity:number)=>deckDocumentFor(capacity).extend({name:z.string().max(80)}).strict();
export const documentOf=(d:any)=>({name:d.name,cards:d.cards,config:{scoring:d.config.scoring,mode:d.config.mode,collection:d.config.collection},formatId:d.formatId??null,testingAccess:!!d.testingAccess,...(d.rulesetRef!==undefined?{rulesetRef:d.rulesetRef}:{})});
