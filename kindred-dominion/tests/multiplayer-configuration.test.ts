import {describe,it,expect} from "vitest";
import {readPrivateModel,participantId,rosterRelationship} from "../src/multiplayer/foundation";
import {initializeMatchModel,validateTopology,assignStartingSeats,transformedOffset,commandSchema,evaluateRelationship,validateEventContinuation} from "../src/multiplayer/configuration";
import {modelBudget,multiplayerFixture} from "./helpers/multiplayer-model";
import {constructionSchema,constructionIssues,constructionConfig,constructionBaseIssues,rulesetDeckIssues,rulesetRefSchema,type DeckConstruction} from "../src/content/deck-construction";
import {currentOwnerContent} from "../src/content/current";
import {libraryOf,validatePack} from "../src/content/validation";
import {DEFAULT_CONFIG} from "../src/engine/config";
import {validateDeck} from "../src/engine/game";
import {analyzeDeck,emptyEligibility} from "../src/player/deck-analysis";
import {validDeckDocument} from "../src/player/deck-recovery";

describe("versioned roster, topology and seat initialization",()=>{
  it.each([2,4,6,10,20])("initializes %i stable participants without binary seats or executable claims",count=>{
    const {input,topology}=multiplayerFixture(count,10,10,count===4?2:0),state=initializeMatchModel(JSON.stringify(input),topology,modelBudget,{kind:"registration-order"});
    expect(state.model.participants).toHaveLength(count);expect(state.seats.map(s=>s.participantId)).toEqual(input.participants.map(p=>p.id));
    expect(state.phase).toBe("initialized");expect(state.events).toEqual([{schema:1,family:"generalized-private-v1",sequence:0,revision:0,type:"initialized",actor:null,requestId:null}]);
    expect(state.rosterLocked).toBe(true);expect(rosterRelationship(state.model,state.model.participants[0].id,state.model.participants[1].id)).toBe("other");
  });
  it.each([[3,5],[3,7],[5,7],[5,9],[10,10],[15,15]])("validates a connected %ix%i engineering topology",(rows,cols)=>{
    const {input,topology}=multiplayerFixture(4,rows,cols,2),model=readPrivateModel(JSON.stringify(input),modelBudget);
    expect(validateTopology(topology,model,modelBudget)).toEqual(topology);
  });
  it("permits blocked tiles only when the remaining topology is connected and starts are playable",()=>{
    const {input,topology}=multiplayerFixture(2,5,7),model=readPrivateModel(JSON.stringify(input),modelBudget);
    topology.blocked=[{row:4,col:6}];expect(validateTopology(topology,model,modelBudget).blocked).toHaveLength(1);
    topology.blocked=Array.from({length:7},(_,col)=>({row:2,col}));expect(()=>validateTopology(topology,model,modelBudget)).toThrow(/unreachable/);
  });
  it.each([
    ["overlapping starts",(b:ReturnType<typeof multiplayerFixture>["topology"])=>b.starts.push(structuredClone(b.starts[0]))],
    ["overlapping seats",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.seats[1].position={...b.seats[0].position};}],
    ["unknown owner",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.starts[0].holder={kind:"participant",id:"unknown"};}],
    ["unknown team",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.starts[0].holder={kind:"team",id:"unknown"};}],
    ["blocked start",(b:ReturnType<typeof multiplayerFixture>["topology"])=>b.blocked.push({row:0,col:0})],
    ["invalid tokens",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.starts[0].tokens=4;}],
    ["neutral resources",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.starts[0].holder={kind:"neutral"};}],
    ["off-board seat",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.seats[0].position.row=30;}],
    ["duplicate blocked tile",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.blocked=[{row:2,col:2},{row:2,col:2}];}],
    ["invalid orientation",(b:ReturnType<typeof multiplayerFixture>["topology"])=>{b.seats[0].orientation.xx=0;}],
  ] as const)("rejects %s",(_name,change)=>{
    const {input,topology}=multiplayerFixture(4),model=readPrivateModel(JSON.stringify(input),modelBudget);change(topology);expect(()=>validateTopology(topology,model,modelBudget)).toThrow();
  });
  it("uses explicit registration order instead of mutable array order",()=>{
    const {input,topology}=multiplayerFixture(10,10,10);input.participants.reverse();
    const state=initializeMatchModel(JSON.stringify(input),topology,modelBudget,{kind:"registration-order"});expect(state.seats[0].participantId).toBe("p-0");
    expect(()=>assignStartingSeats(state.model,topology,{kind:"registration-order"},"active")).toThrow(/locked/);
    expect(()=>assignStartingSeats(state.model,topology,{kind:"player-selected"},"lobby")).toThrow(/not operational/);
  });
  it("repeats deterministic random assignments and records their algorithm and entropy",()=>{
    const {input,topology}=multiplayerFixture(10,10,10),create=(seed:number)=>initializeMatchModel(JSON.stringify(input),topology,modelBudget,{kind:"deterministic-random",seed});
    expect(create(77)).toEqual(create(77));expect(create(77).seats).not.toEqual(create(78).seats);
    expect(create(77).assignment).toMatchObject({algorithm:"xorshift32-v1",seed:77});expect(()=>create(0)).toThrow(/entropy/);
  });
  it("accepts explicit seed ranks and administrative maps and rejects ambiguous assignments",()=>{
    const {input,topology}=multiplayerFixture(4),model=readPrivateModel(JSON.stringify(input),modelBudget);
    const ranks=new Map(model.participants.map((p,i)=>[p.id,4-i]));
    expect(assignStartingSeats(model,topology,{kind:"competitive-seeding",ranks},"lobby")[0].participantId).toBe("p-3");
    ranks.set(model.participants[0].id,1);expect(()=>assignStartingSeats(model,topology,{kind:"competitive-seeding",ranks},"lobby")).toThrow();
    const seats=new Map(model.participants.map((p,i)=>[p.id,`seat-${3-i}`]));
    expect(assignStartingSeats(model,topology,{kind:"administrator",seats},"lobby")[0].seatId).toBe("seat-3");
    seats.set(participantId.parse("p-0"),"seat-0");expect(()=>assignStartingSeats(model,topology,{kind:"administrator",seats},"lobby")).toThrow(/overlap/);
  });
  it.each([
    [{xx:1,xy:0,yx:0,yy:1},{x:2,y:1}], [{xx:-1,xy:0,yx:0,yy:1},{x:-2,y:1}],
    [{xx:0,xy:-1,yx:1,yy:0},{x:-1,y:2}], [{xx:0,xy:1,yx:-1,yy:0},{x:1,y:-2}],
    [{xx:-1,xy:0,yx:0,yy:-1},{x:-2,y:-1}], [{xx:1,xy:0,yx:0,yy:-1},{x:2,y:-1}],
    [{xx:0,xy:1,yx:1,yy:0},{x:1,y:2}], [{xx:0,xy:-1,yx:-1,yy:0},{x:-1,y:-2}],
  ])("transforms patterns with an explicit grid orientation",(orientation,expected)=>expect(transformedOffset(2,1,orientation)).toEqual(expected));
  it("rejects binary actors, foreign command versions and unbounded command fields",()=>{
    const command={schema:1,family:"generalized-private-v1",actor:"p-0",requestId:"request-1",expectedRevision:0,action:{type:"play",card:"instance-1",row:1,col:2}};
    expect(commandSchema.parse(command)).toEqual(command);
    for(const invalid of [{...command,actor:0},{...command,schema:2},{...command,rewards:100},{...command,expectedRevision:-1},{...command,action:{...command.action,owner:"p-1"}}])expect(()=>commandSchema.parse(invalid)).toThrow();
  });
  it("requires explicit relationship policy and validates private ordered event envelopes",()=>{
    const {input,topology}=multiplayerFixture(4,3,5,2),state=initializeMatchModel(JSON.stringify(input),topology,modelBudget,{kind:"registration-order"}),[a,b,c]=state.model.participants;
    expect(evaluateRelationship(state.model,a.id,c.id,{teammate:"ally",other:"opponent"})).toBe("ally");
    expect(evaluateRelationship(state.model,a.id,b.id,{teammate:"ally",other:"neutral"})).toBe("neutral");
    expect(Object.isFrozen(state.events)).toBe(true);
    const event={schema:1,family:"generalized-private-v1",sequence:1,revision:1,type:"command-accepted",actor:a.id,requestId:"request-1"};
    expect(validateEventContinuation([event],state.model,{sequence:0,revision:0})).toEqual([event]);
    for(const bad of [{...event,sequence:3},{...event,revision:0},{...event,actor:"unknown"},{...event,requestId:null},{...event,hand:["hidden-card"]}])
      expect(()=>validateEventContinuation([bad],state.model,{sequence:0,revision:1})).toThrow();
  });
});

const content=currentOwnerContent(),library=libraryOf(content),owned=new Map(content.cards.map(c=>[c.id,6]));
const policy:DeckConstruction={schema:1,size:{kind:"range",minimum:20,maximum:40},openingHand:7,maxCopies:2,cardLimits:{},kindreds:[],collections:[],excludeCards:[],mixed:true,execution:"generalized-private"};
const cards=Array.from({length:25},(_,i)=>"n"+String(i+1).padStart(3,"0"));
describe("shared ruleset deck construction",()=>{
  it("validates exact/range sizes and opening hands independently of Classic fifteen",()=>{
    expect(constructionIssues(cards,library,DEFAULT_CONFIG,policy,undefined,owned)).toEqual([]);
    expect(constructionIssues(cards.slice(0,19),library,DEFAULT_CONFIG,policy).join(" ")).toContain("20–40");
    expect(constructionIssues(cards,library,DEFAULT_CONFIG,{...policy,size:{kind:"exact",count:25}})).toEqual([]);
    expect(()=>constructionSchema.parse({...policy,openingHand:21})).toThrow();expect(()=>constructionSchema.parse({...policy,size:{kind:"range",minimum:40,maximum:20}})).toThrow();
  });
  it("preserves printed copy overrides and applies canonical ruleset restrictions across artwork",()=>{
    const mouse=["n001","n001","n001"],short={...policy,size:{kind:"exact" as const,count:3},openingHand:1};
    expect(constructionIssues(mouse,library,DEFAULT_CONFIG,short)).toEqual(validateDeck(mouse,library,{...DEFAULT_CONFIG,deckSize:3}));
    const alternate={...structuredClone(library.n002),id:"alt"},lib={...library,alt:alternate};
    expect(constructionIssues(["n002","alt"],lib,DEFAULT_CONFIG,{...short,size:{kind:"exact",count:2},cardLimits:{n002:1}}).join(" ")).toContain("ruleset limit of 1");
    expect(constructionIssues(["n001"],library,DEFAULT_CONFIG,{...short,size:{kind:"exact",count:1},cardLimits:{unknown:0}}).join(" ")).toContain("unknown permanent identity");
  });
  it("reuses eligibility memberships, Kindred restrictions and actual canonical quantities",()=>{
    const p={...policy,kindreds:["Nature"],collections:["expansion"],excludeCards:["n002"],mixed:false};
    const eligibility={collections:[{id:"expansion",status:"published",cards:["n001"]}],rarities:{}};
    const issues=constructionIssues(["n001","n002","m001"],library,DEFAULT_CONFIG,p,eligibility,new Map([["n001",0]]));
    for(const text of ["owned 0","excluded","pure single-Kindred","allowed collections","Kindred not permitted"])expect(issues.join(" ")).toContain(text);
  });
  it("returns the same deck policy from the real player's preview without truncation",()=>{
    const pack=structuredClone(content);pack.rulesets.push({id:"range-fixture",name:"Private range fixture",description:"",config:structuredClone(DEFAULT_CONFIG),completion:"twoPasses",revision:1,construction:policy});
    const doc={name:"Range deck",cards,config:{mode:"standard" as const,scoring:"classic" as const,collection:"mixed"},formatId:null,testingAccess:false,rulesetRef:{contentVersion:pack.id,id:"range-fixture",revision:1}};
    const result=analyzeDeck(doc,pack,owned,emptyEligibility);expect(result.errors).toEqual([]);expect(result.sizeLabel).toBe("20–40");expect(result.openingHand).toBe(7);expect(doc.cards).toEqual(cards);
    expect(validDeckDocument(doc)).toBe(true);expect(validatePack(pack).filter(i=>i.severity==="error")).toEqual([]);
    expect(analyzeDeck({...doc,rulesetRef:{...doc.rulesetRef,revision:2}},pack,owned).errors.join(" ")).toContain("exact saved ruleset revision");
    expect(rulesetDeckIssues(cards,library,constructionConfig(DEFAULT_CONFIG,policy,cards.length),policy)).toEqual(result.errors);
  });
  it("keeps unsupported Classic settings explicit and larger private policies structurally available",()=>{
    expect(()=>constructionSchema.parse({...policy,execution:"classic-compatible",size:{kind:"exact",count:60}})).toThrow(/Classic validation/);
    expect(constructionSchema.parse({...policy,size:{kind:"exact",count:120},openingHand:30}).size).toEqual({kind:"exact",count:120});
    const config=constructionConfig(DEFAULT_CONFIG,policy,25);expect(config.deckSize).toBe(25);expect(config.openingHand).toBe(7);expect(DEFAULT_CONFIG.deckSize).toBe(15);
  });
  it("rejects unsupported engine fields instead of silently ignoring them",()=>{
    expect(constructionBaseIssues(DEFAULT_CONFIG)).toEqual([]);
    for(const config of [{...DEFAULT_CONFIG,simultaneous:true},{...DEFAULT_CONFIG,battlefield:{...DEFAULT_CONFIG.battlefield,blocked:[{row:1,col:1}]}},
      {...DEFAULT_CONFIG,safeguards:{...DEFAULT_CONFIG.safeguards,unlimited:true}}])expect(constructionBaseIssues(config).join(" ")).toContain("Unsupported ruleset setting");
  });
  it("retains the established case-sensitive content/ruleset identifier namespace",()=>{
    expect(rulesetRefSchema.parse({contentVersion:"Published_Content",id:"Private_Rule",revision:1})).toEqual({contentVersion:"Published_Content",id:"Private_Rule",revision:1});
    expect(()=>rulesetRefSchema.parse({contentVersion:"../private",id:"rule",revision:1})).toThrow();
  });
});
