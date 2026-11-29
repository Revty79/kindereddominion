import {describe,it,expect} from "vitest";
import {createPrivateExecution,executePrivateAction,executionLegalPlays,executionPlacementIssue,assertExecutionInvariants,executionScore,type ExecutionState} from "../src/multiplayer/engine-v1";
import {generalizedCardIssues,generalizedDeckCapabilityIssues,executionPolicyReferences} from "../src/multiplayer/execution-policy";
import {currentOwnerContent} from "../src/content/current";
import {createMatch,act,legalPlays} from "../src/engine/game";
import {DEFAULT_CONFIG} from "../src/engine/config";
import {scoreGame} from "../src/engine/scoring";
import {executionFixture} from "./helpers/multiplayer-execution";

function opening(s:ExecutionState){for(const p of s.initialization.model.participants)s=executePrivateAction(s,p.id,{type:"mulligan",cards:[]});return s;}
function simulate(s:ExecutionState){let steps=0,placements=0;while(s.phase!=="finished"&&steps++<2000){const move=executionLegalPlays(s)[0];if(move)placements++;s=executePrivateAction(s,s.active,move??{type:"pass"});}expect(s.phase).toBe("finished");assertExecutionInvariants(s);return {s,steps,placements};}

describe("private generalized executable scenarios; these simulations do not establish browser capacity",()=>{
  const basicCards=currentOwnerContent().cards.filter(c=>generalizedCardIssues(c).length===0);
  it.each([[2,3,5,0],[4,3,5,2],[4,5,9,2],[6,5,9,0],[10,10,10,0],[20,15,15,0]])("completes %i participants on %ix%i with %i team affiliations",(count,rows,cols,teams)=>{
    const {setup}=executionFixture(count,rows,cols,teams),initial=createPrivateExecution(setup),ready=opening(initial),a=simulate(ready),b=simulate(ready);
    expect(a.s).toEqual(b.s);expect(a.placements).toBeGreaterThan(0);expect(a.s.result?.eligibility).toBe("private-development");expect(initial.phase).toBe("mulligan");expect(initial.revision).toBe(0);
    expect(Object.values(a.s.cards).every(c=>c.owner===c.originalParticipantId&&c.controller===c.owner)).toBe(true);
  });
  it("uses teammate-opened territory while retaining individual card ownership",()=>{
    let s=opening(createPrivateExecution(executionFixture(4,3,5,2).setup));
    for(let n=0;n<2;n++)s=executePrivateAction(s,s.active,executionLegalPlays(s).find(m=>m.row===0&&m.col===(n?4:0))!);
    const actor=s.active,source=s.board.find(c=>c.openedBy==="p-0"&&!c.creature&&c.tokens>0)!,move=executionLegalPlays(s).find(m=>m.row===source.row&&m.col===source.col)!;
    expect(actor).toBe("p-2");expect(move).toBeTruthy();const next=executePrivateAction(s,actor,move),card=next.cards[next.board.find(c=>c.row===move.row&&c.col===move.col)!.creature!];
    expect(card.owner).toBe("p-2");expect(card.originalParticipantId).toBe("p-2");expect(source.holder).toEqual({kind:"team",id:"t-0"});expect(s.cards[move.card].location).toBe("hand");
  });
  it("denies allied individual territory when shared placement is not selected",()=>{
    const f=executionFixture(4,3,5,2);f.policy.territory="individual-v1";f.input.policies=structuredClone(executionPolicyReferences(f.policy)) as typeof f.input.policies;
    f.topology.starts=f.topology.starts.map((t,i)=>({...t,holder:{kind:"participant",id:f.input.participants[i].id}}));f.input.initialTerritory=f.topology.starts.map((t,i)=>({position:{...t.position},holder:{kind:"participant",participantId:f.input.participants[i].id}}));f.setup.modelJson=JSON.stringify(f.input);
    let s=opening(createPrivateExecution(f.setup));for(let n=0;n<2;n++)s=executePrivateAction(s,s.active,executionLegalPlays(s)[0]);const tile=s.board.find(c=>c.openedBy==="p-0"&&!c.creature)!;
    expect(executionPlacementIssue(s,s.active,s.participants[s.active].hand[0],tile.row,tile.col)).toMatch(/territory/);
  });
  it("retains eliminated cards, neutralizes inactive territory and completes the last affiliation once",()=>{
    let s=opening(createPrivateExecution(executionFixture(4,3,5,2).setup));s=executePrivateAction(s,s.active,executionLegalPlays(s)[0]);const owned=Object.values(s.cards).filter(c=>c.owner==="p-0").map(c=>c.id);
    s=executePrivateAction(s,"p-0",{type:"surrender"});expect(s.phase).toBe("playing");expect(s.board.some(c=>c.creature&&s.cards[c.creature].owner==="p-0")).toBe(true);expect(executionScore(s).individualPower["p-0"]).toBe(0);
    s=executePrivateAction(s,"p-2",{type:"surrender"});expect(s.result?.winner).toBe("team:t-1");expect(Object.values(s.cards).filter(c=>c.owner==="p-0").map(c=>c.id)).toEqual(owned);expect(s.events.filter(e=>e.type==="completed")).toHaveLength(1);expect(()=>executePrivateAction(s,"p-1",{type:"pass"})).toThrow();
  });
  it("rejects foreign cards, out-of-turn play, malformed opening choices and unsupported timed policies atomically",()=>{
    const f=executionFixture(4,3,5,2),initial=createPrivateExecution(f.setup),s=opening(initial),before=JSON.stringify(s);
    expect(()=>executePrivateAction(s,"p-1",{type:"play",card:s.participants["p-1"].hand[0],row:0,col:4})).toThrow(/turn/);
    expect(()=>executePrivateAction(s,"p-0",{type:"play",card:s.participants["p-1"].hand[0],row:0,col:0})).toThrow(/own hand/);
    expect(()=>executePrivateAction(initial,"p-0",{type:"mulligan",cards:[initial.participants["p-1"].hand[0]]})).toThrow(/another/);
    expect(()=>executePrivateAction(s,"p-0",{type:"pass",score:999})).toThrow();expect(JSON.stringify(s)).toBe(before);
    expect(()=>createPrivateExecution({...f.setup,policy:{...f.policy,timing:"timed-v1"}})).toThrow();
  });
  it("rejects unsupported ability definitions without dropping printed effects, including future runtime content",()=>{
    const cards=currentOwnerContent().cards,supported=cards.filter(c=>generalizedCardIssues(c).length===0);expect(cards).toHaveLength(150);expect(supported).toHaveLength(36);
    const f=executionFixture(),advanced=cards.find(c=>c.abilities.length>0)!;f.input.participants[0].deck[0]=advanced.id;f.setup.modelJson=JSON.stringify(f.input);expect(()=>createPrivateExecution(f.setup)).toThrow(/compatibility/);
    const runtime={...structuredClone(f.library.n001),id:"disposable-new-runtime-basic",name:"Private synthetic future card"};expect(generalizedDeckCapabilityIssues([runtime.id],{[runtime.id]:runtime})).toEqual([]);
    expect(generalizedCardIssues({...runtime,unknownMechanic:true} as typeof runtime)).toContain("Unsupported definition field unknownMechanic.");
  });
  it("pins definitions, ownership and private deal plans against later caller edits",()=>{
    const f=executionFixture(),initial=createPrivateExecution(f.setup),power=initial.definitions.n001.power,first=initial.participants["p-0"].hand[0];f.library.n001.power=999;f.deals["p-0"].instances[0]="changed";expect(initial.definitions.n001.power).toBe(power);expect(initial.participants["p-0"].hand[0]).toBe(first);expect(Object.isFrozen(initial)).toBe(true);expect(Object.isFrozen(initial.definitions.n001)).toBe(true);
  });
  it("validates independent opaque instance/deal plans and preserves quantities through a complete mulligan",()=>{
    const f=executionFixture();f.deals["p-0"].openingOrder.reverse();const s=createPrivateExecution(f.setup),ids=[...s.participants["p-0"].hand],next=executePrivateAction(s,"p-0",{type:"mulligan",cards:ids});expect(next.participants["p-0"].hand).toHaveLength(ids.length);expect(next.participants["p-0"].hand.some(id=>ids.includes(id))).toBe(false);expect(Object.keys(next.cards)).toHaveLength(30);
    const bad=executionFixture();bad.deals["p-1"].instances[0]=bad.deals["p-0"].instances[0];expect(()=>createPrivateExecution(bad.setup)).toThrow(/duplicate/);
    const badOrder=executionFixture();badOrder.deals["p-0"].initialOrder[0]=99;expect(()=>createPrivateExecution(badOrder.setup)).toThrow(/deal plan/);
  });
  it("requires explicit frozen policy, assignment and orientation references",()=>{
    const f=executionFixture();f.input.policies.scoring.id="unknown";f.setup.modelJson=JSON.stringify(f.input);expect(()=>createPrivateExecution(f.setup)).toThrow(/policy reference/);
    const g=executionFixture();g.input.starts.assignments[0].orientation.id="unknown";g.setup.modelJson=JSON.stringify(g.input);expect(()=>createPrivateExecution(g.setup)).toThrow(/orientation reference/);
  });
  it.each([1,14,127,96537])("matches original basic Classic transitions with an identical captured private deal (seed %i)",seed=>{
    const f=executionFixture(),deck=f.input.participants[0].deck,config={...structuredClone(DEFAULT_CONFIG),collection:"Nature"};
    let classic=createMatch([[...deck],[...deck]],f.library,config,seed,0);
    for(const p of [0,1] as const){const ids=deck.map((_,n)=>`c${n+1+p*deck.length}`),order=[...classic.players[p].hand,...classic.players[p].draw].map(id=>ids.indexOf(id));f.deals[`p-${p}`].instances=ids;f.deals[`p-${p}`].initialOrder=order;}
    for(const p of [0,1] as const){const before=[...classic.players[p].draw];classic=act(classic,{type:"mulligan",player:p,cards:[]},f.library);f.deals[`p-${p}`].openingOrder=classic.players[p].draw.map(id=>before.indexOf(id));}
    let generalized=opening(createPrivateExecution(f.setup)),steps=0;
    while(classic.phase!=="finished"&&steps++<200){
      expect(generalized.active).toBe(`p-${classic.active}`);
      expect(executionLegalPlays(generalized)).toEqual(legalPlays(classic,f.library).map(({player:_player,...move})=>move));
      const move=legalPlays(classic,f.library)[0]??{type:"pass" as const,player:classic.active},actor=generalized.active,{player:_player,...action}=move;
      classic=act(classic,move,f.library);generalized=executePrivateAction(generalized,actor,action);
      expect(generalized.board.map(c=>({row:c.row,col:c.col,owner:c.holder?.kind==="participant"?Number(c.holder.id.slice(2)):null,tokens:c.tokens,fortification:c.fortification,creature:c.creature}))).toEqual(classic.board);
      for(const p of [0,1] as const){expect(generalized.participants[`p-${p}`].hand).toEqual(classic.players[p].hand);expect(generalized.participants[`p-${p}`].draw).toEqual(classic.players[p].draw);}
    }
    expect(classic.phase).toBe("finished");expect(generalized.phase).toBe("finished");expect([executionScore(generalized).groups["participant:p-0"],executionScore(generalized).groups["participant:p-1"]]).toEqual(scoreGame(classic,f.library).totals);
  });
  it.each(basicCards.flatMap(c=>[false,true].map(friendly=>({id:c.id,name:c.name,friendly}))))("preserves $name ($id) basic influence against friendly=$friendly territory",({id,friendly})=>{
    const f=executionFixture(),center={row:1,col:2},fillers=basicCards.filter(c=>c.rank===1&&c.id!==id).flatMap(c=>[c.id,c.id]).slice(0,14);
    f.input.participants[0].deck=[...fillers.slice(0,2),id,...fillers.slice(2)];
    f.topology.seats[0].position={...center};f.input.starts.assignments[0].position={...center};
    f.topology.starts=Array.from({length:15},(_,n)=>{const position={row:Math.floor(n/5),col:n%5},own=position.row===center.row&&position.col===center.col||friendly&&n!==4;
      return {position,holder:{kind:"participant" as const,id:own?"p-0":"p-1"},tokens:position.row===center.row&&position.col===center.col?3:1,fortification:own?0:2};});
    f.input.initialTerritory=f.topology.starts.map(t=>({position:{...t.position},holder:{kind:"participant",participantId:t.holder.kind==="participant"?t.holder.id:"invalid"}}));f.setup.modelJson=JSON.stringify(f.input);
    const config={...structuredClone(DEFAULT_CONFIG),collection:"mixed",battlefield:{...structuredClone(DEFAULT_CONFIG.battlefield),starts:f.topology.starts.map(t=>({player:(t.holder.kind==="participant"&&t.holder.id==="p-0"?0:1) as 0|1,positions:[{...t.position}],tokens:t.tokens,fortification:t.fortification}))}};
    const decks=f.input.participants.map(p=>[...p.deck]) as [string[],string[]];let classic=createMatch(decks,f.library,config,1,0);
    // This declared deterministic unit seed deals the third deck slot. No hand or printed definition edits.
    expect(classic.players[0].hand).toContain("c3");
    for(const p of [0,1] as const){const ids=decks[p].map((_,n)=>`c${n+1+p*15}`);f.deals[`p-${p}`].instances=ids;f.deals[`p-${p}`].initialOrder=[...classic.players[p].hand,...classic.players[p].draw].map(card=>ids.indexOf(card));}
    for(const p of [0,1] as const){const before=[...classic.players[p].draw];classic=act(classic,{type:"mulligan",player:p,cards:[]},f.library);f.deals[`p-${p}`].openingOrder=classic.players[p].draw.map(card=>before.indexOf(card));}
    let generalized=opening(createPrivateExecution(f.setup));classic=act(classic,{type:"play",player:0,card:"c3",...center},f.library);generalized=executePrivateAction(generalized,"p-0",{type:"play",card:"c3",...center});
    expect(generalized.board.map(c=>({row:c.row,col:c.col,owner:c.holder?.kind==="participant"?Number(c.holder.id.slice(2)):null,tokens:c.tokens,fortification:c.fortification,creature:c.creature}))).toEqual(classic.board);
    expect(generalized.cards.c3.owner).toBe("p-0");expect(generalized.definitions[id]).toEqual(f.library[id]);
  });
});
