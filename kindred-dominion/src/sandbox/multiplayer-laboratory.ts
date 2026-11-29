/** Isolated Studio fixtures over the actual versioned executor. No account or economic calls. */
import {z} from "zod";
import type {ContentPack,Ruleset,RulesetVersion} from "../content/types";
import {ID} from "../content/ids";
import {safeTree} from "../content/import-safety";
import {validatePack,libraryOf} from "../content/validation";
import {constructionIssues} from "../content/deck-construction";
import type {EligibilityCatalog} from "../content/eligibility";
import {multiplayerRulesetIssues,multiplayerAuthoringBudget} from "../multiplayer/ruleset";
import {bindPrivateTemplate,type ExecutionMember} from "../multiplayer/template";
import {participantId,type ModelLimits,type DeckPolicy} from "../multiplayer/foundation";
import {createPrivateExecution,executePrivateAction,executionActionSchema,executionScore,type ExecutionAction,type ExecutionState,type PrivateDeal} from "../multiplayer/engine-v1";
import {newPrivateRecord,appendPrivateRecord,executionSignature,executionCanonical,type PrivateExecutionRecord} from "../multiplayer/replay-v1";
import {participantObservation,choosePrivateBasicAi} from "../multiplayer/observation-v1";

const checksum=z.string().regex(/^[a-f0-9]{64}$/),natural=z.number().int().nonnegative(),commandSchema=z.object({actor:participantId,action:executionActionSchema}).strict();
const scenarioSchema=z.object({format:z.literal("kindred-multiplayer-laboratory"),schema:z.literal(1),id:z.string().regex(ID),name:z.string().trim().min(1).max(120),
  classification:z.enum(["artificial","production-representative"]),savedAt:z.iso.datetime({offset:true}),content:z.unknown(),contentChecksum:checksum,rule:z.unknown(),authoringRevision:z.unknown().optional(),
  seed:z.number().int().min(1).max(0xffffffff),shuffle:z.boolean(),decks:z.array(z.array(z.string().regex(ID))),openingHands:z.array(natural).optional(),
  eligibility:z.object({collections:z.array(z.object({id:z.string().regex(ID),name:z.string().optional(),status:z.enum(["draft","published","archived"]),cards:z.array(z.string().regex(ID))}).strict()),rarities:z.record(z.string().regex(ID),z.string())}).strict().optional(),
  eligibilityContext:z.object({kind:z.enum(["published","private-shop-draft"]),id:z.string().uuid().optional(),revision:natural.positive().optional()}).strict().optional(),
  prelude:z.array(commandSchema).max(2000),intended:commandSchema.optional(),
  expected:z.object({stateSignature:checksum.optional(),phase:z.enum(["mulligan","playing","finished"]).optional(),winner:z.string().nullable().optional(),minimumPlacements:natural.optional()}).strict().optional(),
}).strict();
export type MultiplayerScenario=Omit<z.infer<typeof scenarioSchema>,"content"|"rule"|"authoringRevision"|"eligibility">&{content:ContentPack;rule:Ruleset;authoringRevision?:RulesetVersion;eligibility?:LaboratoryEligibility};
export type LaboratoryEligibility=Pick<EligibilityCatalog,"collections"|"rarities">;
export const laboratoryParticipant=(slot:number)=>participantId.parse(`lab-slot:${slot}`);
const jsonValue=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
export const rulesetExecutionDefinition=(rule:Pick<Ruleset,"config"|"construction"|"multiplayer"|"multiplayerEngine"|"completion">)=>jsonValue({config:rule.config,construction:rule.construction,multiplayer:rule.multiplayer,multiplayerEngine:rule.multiplayerEngine,completion:rule.completion});

/** Synchronous import boundary. Actual construction/checksums are also verified before execution or server persistence. */
export function validateMultiplayerScenario(value:unknown,limits:ModelLimits=multiplayerAuthoringBudget):asserts value is MultiplayerScenario{
  safeTree(value);if(new TextEncoder().encode(JSON.stringify(value)).length>16*1024*1024)throw Error("Private scenario exceeds its workspace byte budget.");
  const parsed=scenarioSchema.parse(value),s=parsed as MultiplayerScenario;
  if(!s.content||validatePack(s.content).some(i=>i.severity==="error"&&!(s.content.kind==="draft"&&i.path==="evolution")))throw Error("The captured scenario content is invalid.");
  if(!s.rule||!s.rule.multiplayer||!s.rule.construction||multiplayerRulesetIssues(s.rule,limits).length)throw Error("The captured scenario ruleset is unsupported.");
  if(!s.content.rulesets.some(r=>r.id===s.rule.id&&executionCanonical(jsonValue(r))===executionCanonical(jsonValue(s.rule))))throw Error("Scenario ruleset differs from its captured content.");
  if(s.decks.length!==s.rule.multiplayer.participantCount||s.decks.some(d=>d.length<1||d.length>limits.maxDeckSize)||s.decks.reduce((n,d)=>n+d.length,0)>limits.maxTotalCards)throw Error("Scenario decks exceed this operation's configured roster/card budget.");
  if(s.openingHands&&(s.classification!=="artificial"||s.openingHands.length!==s.decks.length))throw Error("Opening overrides are explicit artificial fixtures only.");
  if(s.classification==="production-representative"){
    const v=s.authoringRevision;
    if(!v||v.classification!=="private-testing"||v.id!==s.rule.id||!Number.isSafeInteger(v.revision)||v.revision<1||executionCanonical(rulesetExecutionDefinition(v))!==executionCanonical(rulesetExecutionDefinition(s.rule)))throw Error("Representative scenarios require a matching immutable private authoring revision.");
  }
}

/** Deterministic private test entropy; live servers retain their cryptographic independent deals. */
function deterministicDeals(members:readonly ExecutionMember[],seed:number,shuffle:boolean){
  let rng=seed>>>0;const order=(n:number)=>{const a=Array.from({length:n},(_,i)=>i);if(shuffle)for(let i=n-1;i>0;i--){rng=(Math.imul(rng,1664525)+1013904223)>>>0;const j=Math.floor(rng/0x100000000*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
  return Object.fromEntries(members.map(p=>[p.id,{instances:p.deck.map((_,i)=>`lab:${p.id}:${i}`),initialOrder:order(p.deck.length),openingOrder:order(p.deck.length-p.deckPolicy.openingHand)} satisfies PrivateDeal]));
}
async function initialState(s:MultiplayerScenario,eligibility:LaboratoryEligibility,limits:ModelLimits){
  const rule=s.rule,template=rule.multiplayer!,construction=rule.construction!,library=libraryOf(s.content),teamIds=new Map(template.teams.map(t=>[t.id,`lab-team:${t.id}`]));
  if(s.contentChecksum!==await executionSignature(s.content))throw Error("Scenario content checksum differs from its captured revision.");
  const members:ExecutionMember[]=s.decks.map((deck,slot)=>{
    const errors=s.classification==="production-representative"?constructionIssues(deck,library,rule.config,construction,eligibility):[];
    if(errors.length)throw Error(`Roster slot ${slot+1}: ${errors.join(" ")}`);
    const artificial=s.classification==="artificial",opening=s.openingHands?.[slot]??construction.openingHand;
    const policy:DeckPolicy={id:`lab-deck:${slot}`,size:artificial?{kind:"exact",count:deck.length}:structuredClone(construction.size),openingHand:opening,maxCopies:artificial?deck.length:construction.maxCopies,cardLimits:artificial?{}:{...construction.cardLimits},formatId:null};
    return {id:laboratoryParticipant(slot),seat:slot,registrationOrder:slot,controller:template.controllers[slot]==="human"?{kind:"human",accountRef:`lab-account:${slot}`}:{kind:"computer",profile:{id:"private-first-legal-v1",revision:1}},
      teamId:teamIds.get(template.teams.find(t=>t.slots.includes(slot))?.id??"")??null,deck,deckPolicy:policy};
  });
  const bound=bindPrivateTemplate(template,members,{content:{version:s.content.id,checksum:s.contentChecksum},ruleset:{id:rule.id,revision:rule.revision??1},teamIds},limits);
  return createPrivateExecution({...bound,library,deals:deterministicDeals(members,s.seed,s.shuffle)});
}
export async function makeMultiplayerScenario(content:ContentPack,rule:Ruleset,decks:string[][],options:{name?:string;seed?:number;shuffle?:boolean;classification?:MultiplayerScenario["classification"];authoringRevision?:RulesetVersion;openingHands?:number[];eligibility?:LaboratoryEligibility;eligibilityContext?:MultiplayerScenario["eligibilityContext"];limits?:ModelLimits}={}){
  safeTree(content);safeTree(rule);const captured=jsonValue(content);
  const scenario:MultiplayerScenario={format:"kindred-multiplayer-laboratory",schema:1,id:"scenario-"+crypto.randomUUID(),name:options.name??"Private multiplayer scenario",classification:options.classification??"artificial",savedAt:new Date().toISOString(),
    content:captured,contentChecksum:await executionSignature(captured),rule:jsonValue(rule),seed:options.seed??1,shuffle:options.shuffle??true,decks:structuredClone(decks),prelude:[],
    ...(options.authoringRevision?{authoringRevision:structuredClone(options.authoringRevision)}:{}),...(options.openingHands?{openingHands:[...options.openingHands]}:{}),...(options.eligibility?{eligibility:jsonValue(options.eligibility)}:{}),...(options.eligibilityContext?{eligibilityContext:jsonValue(options.eligibilityContext)}:{})};
  await MultiplayerLaboratorySession.create(scenario,options.eligibility,options.limits);return scenario;
}
export class MultiplayerLaboratorySession{
  state:ExecutionState;record:PrivateExecutionRecord;readonly scenario:MultiplayerScenario;
  private executing=false;
  private constructor(s:MultiplayerScenario,state:ExecutionState,record:PrivateExecutionRecord){this.scenario=structuredClone(s);this.state=state;this.record=record;}
  static async create(value:unknown,eligibility?:LaboratoryEligibility,limits:ModelLimits=multiplayerAuthoringBudget){
    validateMultiplayerScenario(value,limits);const state=await initialState(value,eligibility??value.eligibility??{collections:[],rarities:{}},limits),session=new MultiplayerLaboratorySession(value,state,await newPrivateRecord(state));
    for(const step of value.prelude)await session.execute(step.actor,step.action);return session;
  }
  async execute(actor:string,action:ExecutionAction,expectedRevision=this.state.revision){
    if(this.executing)throw Error("A laboratory action is already resolving. Review its saved revision before retrying.");
    if(expectedRevision!==this.state.revision)throw Error("The private laboratory position changed. Review its current revision.");
    this.executing=true;try{const before=this.state,next=executePrivateAction(before,actor,action);this.record=await appendPrivateRecord(this.record,before,actor,action,next);this.state=next;return next;}finally{this.executing=false;}
  }
  capture(){return {...structuredClone(this.scenario),savedAt:new Date().toISOString(),prelude:this.record.actions.map(a=>({actor:a.actor,action:executionActionSchema.parse(a.action)})),intended:undefined,expected:undefined} as MultiplayerScenario;}
}
export const laboratoryStateSignature=(s:ExecutionState)=>executionSignature({revision:s.revision,phase:s.phase,active:s.active,turn:s.turn,passed:s.passed,participants:s.participants,cards:s.cards,board:s.board,result:s.result});
export async function multiplayerRegression(value:unknown,eligibility?:LaboratoryEligibility,limits?:ModelLimits){
  const session=await MultiplayerLaboratorySession.create(value,eligibility,limits),scenario=session.scenario;
  if(!scenario.intended)throw Error("Save an intended legal action before running a format regression.");
  await session.execute(scenario.intended.actor,scenario.intended.action);const state=session.state,signature=await laboratoryStateSignature(state),expected=scenario.expected,
    placements=state.events.filter(e=>e.type==="placed").length;
  const passed=(!expected?.stateSignature||expected.stateSignature===signature)&&(!expected?.phase||expected.phase===state.phase)&&
    (expected?.winner===undefined||expected.winner===(state.result?.winner??null))&&(expected?.minimumPlacements===undefined||placements>=expected.minimumPlacements);
  return {family:state.family,engineVersion:state.engineVersion,passed,stateSignature:signature,phase:state.phase,scores:state.result?.scores??{},placements,
    ruleId:scenario.rule.id,ruleRevision:scenario.rule.revision??1,rulesetSignature:await executionSignature(rulesetExecutionDefinition(scenario.rule)),
    covered:scenario.intended.action.type==="play"?[state.cards[scenario.intended.action.card].definitionId]:[],coveredRules:scenario.intended.action.type==="play"?[scenario.rule.id]:[],
    classification:scenario.classification,competitive:false,rewardsGranted:false};
}
export async function simulateMultiplayerScenario(value:unknown,options:{maxActions?:number;signal?:AbortSignal;eligibility?:LaboratoryEligibility;limits?:ModelLimits}={}){
  const maximum=options.maxActions??2000;if(!Number.isSafeInteger(maximum)||maximum<1||maximum>20000)throw Error("Use a bounded private simulation action budget.");
  const session=await MultiplayerLaboratorySession.create(value,options.eligibility,options.limits);let steps=0;
  while(session.state.phase!=="finished"&&steps<maximum){
    if(options.signal?.aborted)break;const state=session.state,actor=state.phase==="mulligan"?Object.keys(state.participants).find(id=>!state.participants[id].openingDone)!:state.active,
      action=choosePrivateBasicAi(participantObservation(state,actor));
    if(!action)throw Error("The observation-only simulation actor has no supported action.");
    await session.execute(actor,action);steps++;if(steps%8===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  const cardPlays:Record<string,number>=Object.create(null);for(const event of session.state.events)if(event.type==="placed"&&event.revision>session.scenario.prelude.length){const id=(event.data as {definitionId:string}).definitionId;cardPlays[id]=(cardPlays[id]??0)+1;}
  return {completed:session.state.phase==="finished",cancelled:!!options.signal?.aborted,actions:steps,placements:session.state.events.filter(e=>e.type==="placed").length,cardPlays,individualPower:{...executionScore(session.state).individualPower},
    result:session.state.result,signature:await laboratoryStateSignature(session.state),record:session.record,privateOnly:true,rewardsGranted:false};
}
