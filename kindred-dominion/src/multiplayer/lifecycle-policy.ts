import {z} from "zod";

const seconds=z.number().int().min(5).max(86400);
/** Operational private fixtures only; no competitive policy is approved here. */
const timedPrivateLifecyclePolicySchema=z.object({
  schema:z.literal(1),id:z.literal("private-classic-lifecycle-v1"),classification:z.literal("private-provisional"),
  turnSeconds:seconds,openingSeconds:seconds,reconnectSeconds:seconds,abandonSeconds:seconds,
  timeoutAction:z.literal("legal-pass"),disconnectedOutcome:z.literal("private-forfeit"),
  bothAbsentOutcome:z.literal("private-abandonment"),serviceOutage:z.literal("pause-deadlines"),
  rewardsEligible:z.literal(false),ratingsEligible:z.literal(false),aiTakeover:z.literal(false),
}).strict();
const untimedPrivateLifecyclePolicySchema=z.object({
  schema:z.literal(1),id:z.literal("private-classic-untimed-v1"),classification:z.literal("private-provisional"),
  turnSeconds:z.null(),openingSeconds:z.null(),reconnectSeconds:z.null(),abandonSeconds:z.null(),
  timeoutAction:z.literal("none"),disconnectedOutcome:z.literal("resume-when-ready"),bothAbsentOutcome:z.literal("retain-until-explicit-end"),serviceOutage:z.literal("no-deadlines"),
  rewardsEligible:z.literal(false),ratingsEligible:z.literal(false),aiTakeover:z.literal(false),
}).strict();
export const privateLifecyclePolicySchema=z.union([timedPrivateLifecyclePolicySchema,untimedPrivateLifecyclePolicySchema]);
export type PrivateLifecyclePolicy=z.infer<typeof privateLifecyclePolicySchema>;
export type TimedPrivateLifecyclePolicy=z.infer<typeof timedPrivateLifecyclePolicySchema>;
export function privateLifecyclePolicy(overrides:Partial<Pick<TimedPrivateLifecyclePolicy,"turnSeconds"|"openingSeconds"|"reconnectSeconds"|"abandonSeconds">>={}):TimedPrivateLifecyclePolicy{
  return timedPrivateLifecyclePolicySchema.parse({schema:1,id:"private-classic-lifecycle-v1",classification:"private-provisional",
    turnSeconds:300,openingSeconds:300,reconnectSeconds:120,abandonSeconds:600,...overrides,
    timeoutAction:"legal-pass",disconnectedOutcome:"private-forfeit",bothAbsentOutcome:"private-abandonment",
    serviceOutage:"pause-deadlines",rewardsEligible:false,ratingsEligible:false,aiTakeover:false});
}
export function untimedPrivateLifecyclePolicy(){return untimedPrivateLifecyclePolicySchema.parse({
  schema:1,id:"private-classic-untimed-v1",classification:"private-provisional",turnSeconds:null,openingSeconds:null,reconnectSeconds:null,abandonSeconds:null,
  timeoutAction:"none",disconnectedOutcome:"resume-when-ready",bothAbsentOutcome:"retain-until-explicit-end",serviceOutage:"no-deadlines",
  rewardsEligible:false,ratingsEligible:false,aiTakeover:false,
});}

/** Eligibility evidence, not permission to mutate an economy or rating service. */
export function privateResultEligibility(accountIds:readonly string[],engineComplete:boolean){
  const distinct=new Set(accountIds);
  return {schema:1,eligible:false,classification:"private-development",engineComplete,
    distinctAccounts:distinct.size,flags:["private-development",...(distinct.size<2?["insufficient-accounts"]:[]),...(distinct.size!==accountIds.length?["repeated-account"]:[]),...(engineComplete?[]:["engine-record-incomplete"])],
    currency:false,ownership:false,achievements:false,ratings:false,penalties:false};
}
