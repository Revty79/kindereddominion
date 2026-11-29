/** Versioned private result contracts and isolated provisional computations. */
import {z} from "zod";
import {participantId,teamId} from "./identifiers";
import {rulesetRefSchema} from "../content/deck-construction";
import {GENERALIZED_FAMILY} from "./execution-policy";

const checksum=z.string().regex(/^[a-f0-9]{64}$/),nonnegative=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const observedResultSchema=z.object({
  schema:z.literal(1),matchId:z.uuid(),classification:z.literal("private-development"),
  engine:z.object({family:z.enum(["classic-v1",GENERALIZED_FAMILY]),version:z.string().min(1).max(80)}).strict(),
  ruleset:rulesetRefSchema,contentChecksum:checksum,recordChecksum:checksum,resultReceipt:checksum,
  revision:nonnegative,commands:nonnegative,source:z.enum(["engine","lifecycle"]),engineRecordComplete:z.boolean(),
  participants:z.array(z.object({id:participantId,teamId:teamId.nullable(),controller:z.enum(["human","computer"])}).strict()).min(2),
  teams:z.array(teamId),outcomes:z.array(z.object({affiliation:z.string().min(1).max(220),score:z.number().finite()}).strict()).min(2),
  disposition:z.enum(["decisive","draw","no-contest"]),winner:z.string().min(1).max(220).nullable(),reason:z.string().min(1).max(80),
  effects:z.object({currency:z.literal(false),ownership:z.literal(false),rewards:z.literal(false),ratings:z.literal(false),penalties:z.literal(false),progression:z.literal(false),achievements:z.literal(false)}).strict(),
}).strict().superRefine((value,c)=>{
  const error=(message:string)=>c.addIssue({code:"custom",message}),ids=new Set(value.participants.map(p=>p.id)),teams=new Set(value.teams),affiliations=new Set(value.participants.map(p=>p.teamId?"team:"+p.teamId:"participant:"+p.id)),outcomes=new Set(value.outcomes.map(o=>o.affiliation));
  if(ids.size!==value.participants.length||teams.size!==value.teams.length||outcomes.size!==value.outcomes.length)error("Result identities and outcome affiliations must be unique.");
  if(value.participants.some(p=>p.teamId&&!teams.has(p.teamId))||value.teams.some(id=>!value.participants.some(p=>p.teamId===id)))error("Result team membership is outside the captured roster.");
  if(outcomes.size!==affiliations.size||value.outcomes.some(o=>!affiliations.has(o.affiliation))||value.winner&&!outcomes.has(value.winner))error("Outcomes must cover every frozen affiliation and the winner must belong to them.");
  if((value.disposition==="decisive")!==(value.winner!==null))error("Decisive results require one recorded winner; draws and no-contests do not.");
  if(value.source==="engine"&&!value.engineRecordComplete||value.source==="lifecycle"&&value.engineRecordComplete)error("Engine completion and lifecycle termination must remain distinct.");
});
export type ObservedResult=z.infer<typeof observedResultSchema>;

export const fixtureRatingPolicySchema=z.object({
  schema:z.literal(1),classification:z.literal("isolated-development"),adapter:z.literal("pairwise-provisional-v1"),
  ruleset:rulesetRefSchema,competition:z.enum(["individual","team"]),seasonKey:z.string().min(1).max(80),
  initialRating:z.number().finite(),kFactor:z.number().positive().finite(),scale:z.number().positive().finite(),
  rankPolicy:z.literal("declared-winner-then-score-v1"),engineCompleteOnly:z.literal(true),humanOnly:z.literal(true),actualRatings:z.literal(false),
}).strict();
export type FixtureRatingPolicy=z.infer<typeof fixtureRatingPolicySchema>;
export type RatingWorkBudget={maxEntities:number;maxPairs:number};

/** Pure, explicitly provisional math. Its caller must verify persisted authority first. */
export function fixtureRatingObservation(policyValue:unknown,resultValue:unknown,ratings:Readonly<Record<string,number>>,budget:RatingWorkBudget){
  const policy=fixtureRatingPolicySchema.parse(policyValue),result=observedResultSchema.parse(resultValue);
  if(Object.keys(policy.ruleset).some(k=>policy.ruleset[k as keyof typeof policy.ruleset]!==result.ruleset[k as keyof typeof result.ruleset]))throw Error("The observation belongs to another immutable ruleset.");
  if(result.source!=="engine"||!result.engineRecordComplete||result.disposition==="no-contest")throw Error("This fixture adapter accepts verified engine completion only.");
  if(result.participants.some(p=>p.controller!=="human"))throw Error("Computer results are outside this provisional rating adapter.");
  if(result.teams.length&&result.participants.some(p=>p.teamId===null))throw Error("Mixed team and independent rating identities need a separate reviewed adapter.");
  if(policy.competition!==(result.teams.length?"team":"individual"))throw Error("Individual and team observation partitions cannot be combined.");
  const outcomes=[...result.outcomes].sort((a,b)=>a.affiliation<b.affiliation?-1:a.affiliation>b.affiliation?1:0),n=outcomes.length,pairs=n*(n-1)/2;
  if(!Number.isSafeInteger(budget.maxEntities)||!Number.isSafeInteger(budget.maxPairs)||budget.maxEntities<2||budget.maxPairs<1||n>budget.maxEntities||pairs>budget.maxPairs)throw Error("The observation exceeds this operation's configured work budget.");
  if(Object.keys(ratings).some(id=>!outcomes.some(o=>o.affiliation===id)))throw Error("A rating subject is outside the verified outcome.");
  const entries=outcomes.map(o=>({id:o.affiliation,before:ratings[o.affiliation]??policy.initialRating,delta:0,after:0}));
  if(entries.some(e=>!Number.isFinite(e.before)))throw Error("Fixture ratings must be finite.");
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    const a=outcomes[i],b=outcomes[j],observed=result.winner===a.affiliation?1:result.winner===b.affiliation?0:a.score===b.score?0.5:a.score>b.score?1:0,
      exponent=Math.max(-40,Math.min(40,(entries[j].before-entries[i].before)/policy.scale)),expected=1/(1+10**exponent),delta=policy.kFactor/(n-1)*(observed-expected);
    entries[i].delta+=delta;entries[j].delta-=delta;
  }
  for(const entry of entries){entry.delta=Number(entry.delta.toFixed(9));entry.after=entry.before+entry.delta;if(!Number.isFinite(entry.delta)||!Number.isFinite(entry.after))throw Error("This fixture adapter cannot represent the requested numeric range.");}
  return {schema:1,adapter:policy.adapter,classification:policy.classification,actualRatings:false,entries};
}
