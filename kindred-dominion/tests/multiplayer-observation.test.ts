import {describe,it,expect} from "vitest";
import {createPrivateExecution,executePrivateAction,executionLegalPlays,type ExecutionState} from "../src/multiplayer/engine-v1";
import {participantObservation,publicObservation,choosePrivateBasicAi} from "../src/multiplayer/observation-v1";
import {executionFixture} from "./helpers/multiplayer-execution";

function opening(s:ExecutionState){for(const p of s.initialization.model.participants)s=executePrivateAction(s,p.id,{type:"mulligan",cards:[]});return s;}
describe("closed generalized observations and private basic AI",()=>{
  it.each([2,4,6,10,20])("builds a public-only %i-participant model projection without impersonation or a capacity claim",count=>{
    let state=opening(createPrivateExecution(executionFixture(count,count>4?10:3,count>4?10:5,count===4?2:0).setup));
    const move=executionLegalPlays(state)[0];state=executePrivateAction(state,state.active,move);const view=publicObservation(state),body=JSON.stringify(view);
    expect(view.participantId).toBeNull();expect(view.ownHand).toEqual([]);expect(view.legalActions).toEqual([]);expect(view.board.some(c=>c.creature?.id===move.card)).toBe(true);
    for(const player of Object.values(state.participants))for(const id of [...player.hand,...player.draw])expect(body).not.toContain(id);
    for(const field of ["initialization","deals","definitions","seed","rng","record"])expect(view).not.toHaveProperty(field);expect(body).not.toContain("account-");
  });
  it("conceals allied and opposing hands, draw order, deals and account references",()=>{
    const s=createPrivateExecution(executionFixture(4,3,5,2).setup),view=participantObservation(s,"p-0"),body=JSON.stringify(view);
    expect(view.ownHand.map(c=>c.id)).toEqual(s.participants["p-0"].hand);
    for(const p of Object.values(s.participants).filter(p=>p.id!=="p-0"))for(const id of [...p.hand,...p.draw])expect(body).not.toContain(id);
    for(const field of ["deals","definitions","initialization","seed","rng","record"])expect(view).not.toHaveProperty(field);
    expect(body).not.toContain("account-");expect(view.participants.every(p=>p.handCount===5&&p.drawCount===10)).toBe(true);
  });
  it("reveals an observed placement while keeping every other hand instance private",()=>{
    let s=opening(createPrivateExecution(executionFixture(4,3,5,2).setup));const move=executionLegalPlays(s)[0];s=executePrivateAction(s,s.active,move);
    const body=JSON.stringify(participantObservation(s,"p-1"));expect(body).toContain(move.card);
    for(const id of [...s.participants["p-0"].hand,...s.participants["p-0"].draw])expect(body).not.toContain(id);
  });
  it("drops unknown diagnostics and extra secret fields from known public events",()=>{
    const s=createPrivateExecution(executionFixture(4,3,5,2).setup),probe={...s,events:[...s.events,
      {sequence:999,revision:0,type:"private-diagnostic",actor:s.participants["p-1"].id,data:{secret:"should-never-leak",hand:s.participants["p-1"].hand}},
      {sequence:1000,revision:0,type:"draw",actor:s.participants["p-1"].id,data:{count:2,secret:"should-never-leak",hiddenDeal:s.deals["p-1"]}}]},
      view=participantObservation(probe,"p-0");
    expect(JSON.stringify(view)).not.toContain("should-never-leak");expect(view.events.map(e=>String(e.type))).not.toContain("private-diagnostic");expect(view.events.at(-1)?.data).toEqual({count:2});
  });
  it("does not change an AI choice when only an opponent's hidden permutation changes",()=>{
    const a=executionFixture(),b=executionFixture();b.deals["p-1"].initialOrder.reverse();const av=participantObservation(opening(createPrivateExecution(a.setup)),"p-0"),bv=participantObservation(opening(createPrivateExecution(b.setup)),"p-0");
    expect(av).toEqual(bv);expect(choosePrivateBasicAi(av)).toEqual(choosePrivateBasicAi(bv));
  });
  it("completes an isolated automatic four-participant scenario using only per-actor observations",()=>{
    let s=createPrivateExecution(executionFixture(4,3,5,2).setup);
    for(const p of s.initialization.model.participants){const choice=choosePrivateBasicAi(participantObservation(s,p.id));expect(choice).toBeTruthy();s=executePrivateAction(s,p.id,choice);}
    let steps=0;while(s.phase!=="finished"&&steps++<1000){const choice=choosePrivateBasicAi(participantObservation(s,s.active));expect(choice).toBeTruthy();s=executePrivateAction(s,s.active,choice);}
    expect(s.phase).toBe("finished");expect(s.result?.eligibility).toBe("private-development");expect(choosePrivateBasicAi(participantObservation(s,"p-0"))).toBeNull();
  });
  it("rejects unknown perspectives and keeps eliminated actors from issuing decisions",()=>{
    let s=opening(createPrivateExecution(executionFixture(4,3,5,2).setup));expect(()=>participantObservation(s,"outsider")).toThrow(/outside/);
    s=executePrivateAction(s,"p-0",{type:"surrender"});const view=participantObservation(s,"p-0");expect(view.legalActions).toEqual([]);expect(choosePrivateBasicAi(view)).toBeNull();
  });
});
