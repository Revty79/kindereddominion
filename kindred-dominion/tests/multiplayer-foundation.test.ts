import {describe,it,expect} from "vitest";
import {readPrivateModel,participantId,rosterRelationship,readCardControl,assertExecutableModel,
  type PrivateModelInput,type ModelLimits,type DeckPolicy} from "../src/multiplayer/foundation";
import {inspectPrivateDeck,type DeckSnapshot} from "../src/multiplayer/deck-policy";
import {classicSeats,inspectClassicDeck} from "../src/multiplayer/classic-compatibility";
import {currentOwnerContent} from "../src/content/current";
import {libraryOf} from "../src/content/validation";
import {validateRulesetVersion} from "../src/content/rulesets";
import {DEFAULT_CONFIG} from "../src/engine/config";
import {createMatch,act,validateDeck} from "../src/engine/game";
import {SUPPORTED_ENGINES} from "../src/engine/versions";
import {newRecord,appendRecord,replayAt,signature,validateRecord} from "../src/replay/record";
import type {PlayingFormat} from "../src/content/eligibility";

// Capacity for these data-model fixtures only. No playable or hosted capacity claim.
const budget:ModelLimits={maxModelBytes:200_000,maxParticipants:20,maxTeams:20,maxBoardCells:400,maxDeckSize:80,maxTotalCards:1600};
const ref=(id:string)=>({id:`private-fixture:${id}`,revision:1});
const exact:DeckPolicy={id:"fixture-deck",size:{kind:"exact",count:15},openingHand:5,maxCopies:2,cardLimits:{},formatId:null};
function fixture(count:number,teams=0):PrivateModelInput{
  return {
    format:"kindred-private-multiplayer-model",schema:1,classification:"private-provisional",
    content:{version:"fixture-content",checksum:"a".repeat(64)},ruleset:ref("rules"),
    teams:Array.from({length:teams},(_,i)=>({id:`team-${i}`})),
    participants:Array.from({length:count},(_,i)=>({id:`participant-${i}`,registrationOrder:i,
      controller:i%3===0?{kind:"computer" as const,profile:ref("ai")}:{kind:"human" as const,accountRef:`account-${i}`},
      teamId:teams?`team-${i%teams}`:null,deckPolicyId:exact.id,deck:Array.from({length:15},(_,n)=>`card-${n}`)})),
    battlefield:{rows:10,cols:10},deckPolicies:[structuredClone(exact)],
    starts:{method:"registration-order",policy:ref("start-layout"),seed:null,
      assignments:Array.from({length:count},(_,i)=>({participantId:`participant-${i}`,position:{row:Math.floor(i/10),col:i%10},orientation:ref(`orientation-${i}`)}))},
    initialTerritory:[{position:{row:0,col:0},holder:teams?{kind:"team",teamId:"team-0"}:{kind:"participant",participantId:"participant-0"}}],
    policies:{relationships:ref("relationships"),placement:ref("placement"),targeting:ref("targeting"),territory:ref("territory"),
      turns:ref("turns"),scoring:ref("scoring"),completion:ref("completion")},
  };
}
const read=(model:PrivateModelInput,limits=budget)=>readPrivateModel(JSON.stringify(model),limits);
const p=(id:number)=>participantId.parse(`participant-${id}`);

describe("private variable-roster model",()=>{
  it.each([[2,0],[4,2],[6,3],[10,0],[20,2]])("models %i participants / %i teams without executing a battle",(count,teams)=>{
    const input=fixture(count,teams),model=read(input);
    expect(model.participants).toHaveLength(count);expect(model.teams).toHaveLength(teams);
    expect(model.battlefield).toEqual({rows:10,cols:10});
    expect(()=>assertExecutableModel(model)).toThrow(/no executable engine/);
    // Deliberately exercise the runtime boundary with a structurally foreign document.
    expect(()=>validateRulesetVersion(model as unknown as Parameters<typeof validateRulesetVersion>[0])).toThrow();
    expect(()=>validateRecord(model)).toThrow();
    expect(SUPPORTED_ENGINES).not.toContain(model.format);
  });
  it("preserves stable identity, explicit registration order, AI and team assignments when arrays reorder",()=>{
    const input=fixture(6,3),a=read(input);input.participants.reverse();input.teams.reverse();input.starts.assignments.reverse();
    const b=read(input);
    expect(b.participants.find(x=>x.id===p(0))).toEqual(a.participants.find(x=>x.id===p(0)));
    expect(b.starts.assignments.find(x=>x.participantId===p(3))).toEqual(a.starts.assignments.find(x=>x.participantId===p(3)));
    expect(rosterRelationship(b,p(0),p(0))).toBe("self");
    expect(rosterRelationship(b,p(0),p(3))).toBe("teammate");
    expect(rosterRelationship(b,p(0),p(1))).toBe("other");
    expect(rosterRelationship(read(fixture(2)),p(0),p(1))).toBe("other");
    expect(()=>rosterRelationship(b,p(0),p(99))).toThrow(/Unknown/);
  });
  it("does not impose a permanent twenty-player or board-size ceiling",()=>{
    const input=fixture(24,4);input.battlefield={rows:25,cols:30};
    expect(()=>read(input)).toThrow();
    const model=read(input,{...budget,maxParticipants:24,maxBoardCells:750});
    expect(model.participants).toHaveLength(24);expect(model.battlefield.cols).toBe(30);
  });
  it.each(["manual","registration-order","seeded","random"] as const)("retains resolved %s starts without selecting an algorithm",method=>{
    const input=fixture(10);input.starts.method=method;input.starts.seed=method==="seeded"||method==="random"?"recorded-entropy":null;
    expect(read(input).starts).toEqual(input.starts);
    input.starts.seed=input.starts.seed===null?"unexpected":"";
    expect(()=>read(input)).toThrow();
  });
  it("supports asymmetric deck sizes, separate orientations and shared/neutral/individual territory",()=>{
    const input=fixture(20,2);
    input.deckPolicies.push({...exact,id:"large-ai-deck",size:{kind:"range",minimum:30,maximum:80},openingHand:12});
    input.participants[0].deckPolicyId="large-ai-deck";input.participants[0].deck=Array(40).fill("fixture-card");
    input.initialTerritory.push({position:{row:1,col:1},holder:{kind:"neutral"}},
      {position:{row:1,col:2},holder:{kind:"participant",participantId:"participant-2"}});
    const model=read(input);expect(model.participants[0].deck).toHaveLength(40);
    const binding=readCardControl({instanceId:"instance-1",definitionId:"n001",originalParticipantId:p(0),owner:p(0),controller:p(1)},model);
    expect(binding.owner).toBe(p(0));expect(binding.controller).toBe(p(1));expect(model.initialTerritory[0].holder.kind).toBe("team");
    expect(()=>readCardControl({...binding,owner:"team-0"},model)).toThrow(/individual/);
    expect(()=>readCardControl({...binding,teamId:"team-0"},model)).toThrow();
  });
  it.each([
    ["participant identity",(x:PrivateModelInput)=>{x.participants[1].id=x.participants[0].id;}],
    ["registration order",(x:PrivateModelInput)=>{x.participants[1].registrationOrder=0;}],
    ["team identity",(x:PrivateModelInput)=>{x.teams.push({...x.teams[0]});}],
    ["team reference",(x:PrivateModelInput)=>{x.participants[0].teamId="absent";}],
    ["policy identity",(x:PrivateModelInput)=>{x.deckPolicies.push({...x.deckPolicies[0]});}],
    ["policy reference",(x:PrivateModelInput)=>{x.participants[0].deckPolicyId="absent";}],
    ["deck size",(x:PrivateModelInput)=>{x.participants[0].deck.pop();}],
    ["start identity",(x:PrivateModelInput)=>{x.starts.assignments[0].participantId="absent";}],
    ["duplicate start",(x:PrivateModelInput)=>{x.starts.assignments[1].participantId="participant-0";}],
    ["missing start",(x:PrivateModelInput)=>{x.starts.assignments.pop();}],
    ["off-board start",(x:PrivateModelInput)=>{x.starts.assignments[0].position.col=10;}],
    ["territory reference",(x:PrivateModelInput)=>{x.initialTerritory[0].holder={kind:"team",teamId:"absent"};}],
    ["duplicate territory",(x:PrivateModelInput)=>{x.initialTerritory.push(structuredClone(x.initialTerritory[0]));}],
    ["off-board territory",(x:PrivateModelInput)=>{x.initialTerritory[0].position.row=10;}],
    ["policy revision",(x:PrivateModelInput)=>{x.policies.turns.revision=0;}],
    ["inverted deck range",(x:PrivateModelInput)=>{x.deckPolicies[0].size={kind:"range",minimum:20,maximum:10};}],
    ["opening hand",(x:PrivateModelInput)=>{x.deckPolicies[0].openingHand=16;}],
  ] as const)("rejects invalid %s",(_label,mutate)=>{const input=fixture(4,2);mutate(input);expect(()=>read(input)).toThrow();});
  it("freezes parsed data and leaves caller data detached",()=>{
    const input=fixture(2),model=read(input);input.participants[0].deck[0]="changed";
    expect(model.participants[0].deck[0]).toBe("card-0");
    expect(()=>{(model.participants[0].deck as string[]).push("changed");}).toThrow();
    expect(Object.isFrozen(model.policies.turns)).toBe(true);
  });
  it.each([
    {maxModelBytes:10},{maxParticipants:1},{maxTeams:1},{maxBoardCells:99},
    {maxDeckSize:14},{maxTotalCards:29},{maxParticipants:0},{maxBoardCells:Number.MAX_SAFE_INTEGER+1},
  ])("enforces explicit workload budget %j",change=>expect(()=>read(fixture(2,2),{...budget,...change})).toThrow());
  it("rejects unsafe geometry products, foreign envelopes and malformed JSON",()=>{
    const input=fixture(2);input.battlefield={rows:Number.MAX_SAFE_INTEGER,cols:2};
    expect(()=>read(input,{...budget,maxBoardCells:Number.MAX_SAFE_INTEGER})).toThrow(/cell budget/);
    for(const value of ["{",JSON.stringify({...fixture(2),classification:"approved"}),JSON.stringify({...fixture(2),execute:true})])
      expect(()=>readPrivateModel(value,budget)).toThrow();
  });
});

const content=currentOwnerContent(),library=libraryOf(content);
const snapshot=():DeckSnapshot=>({contentVersion:content.id,library:structuredClone(library),
  eligibility:{version:"eligibility-fixture-1",defaultFormat:null,formats:[],collections:[],rarities:{},retired:[]},
  owned:new Map(content.cards.map(c=>[c.collectible?.gameplayId??c.id,5]))});
const expected={contentVersion:content.id,eligibilityVersion:"eligibility-fixture-1"};
const range:DeckPolicy={...exact,size:{kind:"range",minimum:2,maximum:30},openingHand:2};
const inspect=(cards:string[],policy=range,s=snapshot())=>inspectPrivateDeck(cards,policy,s,expected,budget);

describe("private ruleset-defined deck rehearsal",()=>{
  it("accepts exact and range sizes with a variable opening hand without mutating ownership",()=>{
    const s=snapshot();expect(inspect(["n001","n002"],range,s)).toEqual([]);
    expect(inspect(["n001"],range)).toContain("Deck size is outside its ruleset policy.");
    expect(inspect(content.decks[0].cards,exact)).toEqual([]);
    expect(inspect(["n001","n002"],exact)).not.toEqual([]);expect(s.owned.get("n001")).toBe(5);
  });
  it("groups artwork variants by permanent gameplay identity for copies and owned quantities",()=>{
    const s=snapshot();s.library["alternate-n002"]={...structuredClone(s.library.n002),id:"alternate-n002"};
    expect(inspect(["n002","alternate-n002","n002"],range,s)).toContain("n002: copy limit exceeded.");
    s.owned=new Map([["n002",1]]);
    expect(inspect(["n002","alternate-n002"],range,s)).toContain("n002: insufficient authoritative owned copies.");
  });
  it("retains printed copy restrictions, ruleset caps and canonical exclusions",()=>{
    const s=snapshot();s.library.n002.maxCopies=1;
    expect(inspect(["n002","n002"],range,s)).toContain("n002: copy limit exceeded.");
    expect(inspect(["n002","n003"],{...range,cardLimits:{n002:0}})).toContain("n002: copy limit exceeded.");
    expect(inspect(["n002","n002"],{...range,maxCopies:1})).toContain("n002: copy limit exceeded.");
  });
  it("requires known, current, owned identities and valid snapshot revisions",()=>{
    const s=snapshot();s.eligibility.retired=["n002"];s.owned=new Map([["n003",NaN]]);
    const issues=inspect(["n002","n003","absent","toString"],range,s);
    expect(issues).toContain("n002: retired identity.");expect(issues).toContain("absent: unknown definition.");
    expect(issues).toContain("toString: unknown definition.");expect(issues).toContain("n003: insufficient authoritative owned copies.");
    s.contentVersion="different";expect(inspect(["n002","n003"],range,s)).toEqual(["Content or eligibility snapshot revision differs from the pinned model."]);
    const t=snapshot();t.eligibility.version="different";expect(inspect(["n002","n003"],range,t)[0]).toMatch(/snapshot revision/);
  });
  it("reuses authoritative format collection, rarity, Kindred, pool and exclusion checks",()=>{
    const s=snapshot(),format:PlayingFormat={id:"private-format",name:"Provisional fixture",description:"Not published",enabled:true,
      collections:["expansion"],excludeCollections:[],kindreds:["Nature"],excludeCards:["n002"],rarities:["rare"],
      deckSize:15,maxCopies:2,cardLimits:{},standardArtwork:false,eventPool:["n001","n002"]};
    s.eligibility.formats=[format];s.eligibility.collections=[{id:"expansion",status:"published",cards:["n001","n002"]}];s.eligibility.rarities={n001:"rare",n002:"rare"};
    const policy={...range,formatId:format.id};
    expect(inspect(["n001","n001"],policy,s)).toEqual([]);
    expect(inspect(["n001","n002"],policy,s).some(x=>x.includes("excluded"))).toBe(true);
    const issues=inspect(["n001","m001"],policy,s).join(" ");
    for(const text of ["allowed collections","Kindred not permitted","rarity not permitted","outside the event pool"])expect(issues).toContain(text);
    format.enabled=false;expect(inspect(["n001","n001"],policy,s)).toContain("This event format is not active.");
    expect(inspect(["n001","n001"],{...policy,formatId:"missing"},s)).toContain("Pinned playing format is unavailable.");
  });
  it("also combines format copy limits across artwork variants",()=>{
    const s=snapshot();s.library.alt={...structuredClone(s.library.n002),id:"alt"};
    s.eligibility.formats=[{id:"format",name:"fixture",description:"private",enabled:true,collections:[],excludeCollections:[],kindreds:[],excludeCards:[],
      rarities:[],deckSize:15,maxCopies:1,cardLimits:{},standardArtwork:false,eventPool:[]}];
    expect(inspect(["n002","alt"],{...range,formatId:"format"},s)).toContain("n002: format copy limit exceeded.");
  });
  it("bounds rehearsal work independently of competitive deck rules",()=>{
    expect(inspectPrivateDeck(Array(81).fill("n001"),range,snapshot(),expected,budget)).toEqual(["Deck exceeds operational size budget."]);
    expect(inspectPrivateDeck(["n001","n002"],{...range,size:{kind:"range",minimum:2,maximum:81}},snapshot(),expected,budget)).toEqual(["Deck policy exceeds operational size budget."]);
  });
});

describe("Classic Duel compatibility boundary",()=>{
  it("requires two explicit stable identities without deriving them from teams/accounts",()=>{
    expect([...classicSeats(["participant-B","participant-A"])].map(([id,seat])=>[id,seat])).toEqual([["participant-B",0],["participant-A",1]]);
    for(const ids of [[],["a"],["a","a"],["a","b","c"],["../a","b"]])expect(()=>classicSeats(ids)).toThrow();
  });
  it.each(["valid","short","unknown","copies","kindred","free"])("delegates %s deck validation to the unchanged Classic engine",kind=>{
    const config=structuredClone(DEFAULT_CONFIG),cards=[...content.decks[0].cards];
    if(kind==="short")cards.pop();if(kind==="unknown")cards[0]="unknown";
    if(kind==="copies")cards.fill("n002");if(kind==="kindred")config.collection="Mythical";
    if(kind==="free"){config.mode="free";cards.fill("n002");}
    const before=JSON.stringify({config,cards,library});
    expect(inspectClassicDeck(cards,library,config)).toEqual(validateDeck(cards,library,config));
    expect(JSON.stringify({config,cards,library})).toBe(before);
  });
  it("retains a genuine Classic record, action sequence, signatures and version through model inspection",()=>{
    const decks:[string[],string[]]=[content.decks[0].cards,content.decks[1].cards];
    let state=createMatch(decks,library,structuredClone(DEFAULT_CONFIG),163400,0),record=newRecord(state,library,decks,content.id);
    for(const player of [0,1] as const){const action={type:"mulligan" as const,player,cards:[]};state=act(state,action,library);record=appendRecord(record,action,state);}
    const original=JSON.stringify(record),hash=signature(state);
    classicSeats(["p0","p1"]);inspectClassicDeck(decks[0],library,record.config);read(fixture(10));
    validateRecord(record);expect(signature(replayAt(record,record.actions.length).state)).toBe(hash);
    expect(JSON.stringify(record)).toBe(original);expect(record.schema).toBe(1);expect(record.engineVersion).toBe("1.3.1");
  });
});
