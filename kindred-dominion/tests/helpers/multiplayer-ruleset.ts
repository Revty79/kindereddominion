/** Private authoring fixture only; never an official competitive format. */
import {currentOwnerContent} from "../../src/content/current";
import {privateExecutionTemplate} from "./private-execution-template";
import type {Ruleset} from "../../src/content/types";
export function privateAuthoredRuleset(count=4,rows=3,cols=5,teams=2):Ruleset{
  return {...structuredClone(currentOwnerContent().rulesets[0]),id:"private-authoring-format",revision:1,name:"Artificial authoring fixture",completion:"participant-policy",
    construction:{schema:1,size:{kind:"exact",count:15},openingHand:5,maxCopies:2,cardLimits:{},kindreds:[],collections:[],excludeCards:[],mixed:true,execution:"generalized-private",capability:{family:"generalized-private-v1",engine:"1.7.0-private.1"}},
    multiplayer:privateExecutionTemplate(count,rows,cols,teams),multiplayerEngine:"1.7.0-private.1"};
}
