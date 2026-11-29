/** The existing content ruleset carries its immutable, supported execution declaration. */
import type {Ruleset} from "../content/types";
import {constructionSchema} from "../content/deck-construction";
import {readPrivateTemplate} from "./template";
import type {ModelLimits} from "./foundation";
import {GENERALIZED_ENGINE} from "./execution-policy";

/** Private authoring envelope; live admission uses the server's separately configured budget. */
export const multiplayerAuthoringBudget:ModelLimits={maxModelBytes:1000000,maxParticipants:20,maxTeams:20,maxBoardCells:225,maxDeckSize:250,maxTotalCards:5000};
type Declaration=Pick<Ruleset,"completion"|"construction"|"multiplayer"|"multiplayerEngine"|"availability">;
export function multiplayerRulesetIssues(rule:Declaration,limits:ModelLimits=multiplayerAuthoringBudget):string[]{
  const issues:string[]=[];
  if(rule.availability!==undefined&&!["available","retired"].includes(rule.availability))issues.push("Unsupported ruleset availability.");
  if(rule.multiplayer===undefined){
    if(rule.completion!=="twoPasses")issues.push("A participant completion policy requires a captured multiplayer declaration.");
    if(rule.multiplayerEngine!==undefined)issues.push("A multiplayer engine requirement needs its captured declaration.");
    return issues;
  }
  if(rule.completion!=="participant-policy")issues.push("Multiplayer completion must reference its captured participant policy.");
  if(rule.multiplayerEngine!==GENERALIZED_ENGINE)issues.push("This multiplayer revision requires a supported exact engine version.");
  const parsed=constructionSchema.safeParse(rule.construction);
  if(!parsed.success||parsed.data.execution!=="generalized-private")issues.push("A multiplayer declaration requires valid private generalized deck construction.");
  else if(parsed.data.capability?.engine!==GENERALIZED_ENGINE)issues.push("Multiplayer deck construction must pin the same supported engine capability.");
  try{
    const template=readPrivateTemplate(rule.multiplayer,limits);
    if(parsed.success){const maximum=parsed.data.size.kind==="exact"?parsed.data.size.count:parsed.data.size.maximum;
      if(maximum>limits.maxDeckSize||maximum*template.participantCount>limits.maxTotalCards)
        issues.push("The maximum accepted decks exceed this operation's configured card budget.");
    }
  }catch(error){issues.push(error instanceof Error?error.message:"The captured multiplayer template is unsupported.");}
  return [...new Set(issues)];
}
