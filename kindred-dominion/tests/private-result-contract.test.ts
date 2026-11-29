import {describe,it,expect} from "vitest";
import {privateLifecyclePolicy,untimedPrivateLifecyclePolicy,privateLifecyclePolicySchema,privateResultEligibility} from "../src/multiplayer/lifecycle-policy";

describe("private lifecycle and settlement boundary",()=>{
  it("rejects policy documents that try to enable rewards, ratings or AI takeover",()=>{
    const policy=privateLifecyclePolicy();for(const key of ["rewardsEligible","ratingsEligible","aiTakeover"] as const)
      expect(privateLifecyclePolicySchema.safeParse({...policy,[key]:true}).success).toBe(false);
    expect(privateLifecyclePolicySchema.safeParse({...policy,classification:"competitive"}).success).toBe(false);
  });
  it("keeps complete independent results ineligible and records incomplete or repeated-account evidence",()=>{
    expect(privateResultEligibility(["account-a","account-b"],true)).toMatchObject({eligible:false,engineComplete:true,distinctAccounts:2,currency:false,ownership:false,achievements:false,ratings:false,penalties:false});
    expect(privateResultEligibility(["account-a","account-a"],false).flags).toEqual(["private-development","insufficient-accounts","repeated-account","engine-record-incomplete"]);
  });
  it("defines casual play with absent deadlines and no automatic timeout outcomes",()=>{
    const casual=untimedPrivateLifecyclePolicy();expect(casual).toMatchObject({turnSeconds:null,openingSeconds:null,reconnectSeconds:null,abandonSeconds:null,timeoutAction:"none",disconnectedOutcome:"resume-when-ready",bothAbsentOutcome:"retain-until-explicit-end"});
    expect(privateLifecyclePolicySchema.safeParse({...casual,turnSeconds:30}).success).toBe(false);expect(privateLifecyclePolicySchema.safeParse({...casual,timeoutAction:"legal-pass"}).success).toBe(false);
  });
  it("reads previously captured timed policies unchanged instead of converting existing matches",()=>{
    const existing=privateLifecyclePolicy({turnSeconds:60,openingSeconds:90,reconnectSeconds:120,abandonSeconds:300});
    expect(privateLifecyclePolicySchema.parse(JSON.parse(JSON.stringify(existing)))).toEqual(existing);expect(existing.id).not.toBe(untimedPrivateLifecyclePolicy().id);
  });
});
