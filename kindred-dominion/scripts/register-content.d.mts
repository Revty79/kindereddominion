import type {ContentPack} from "../src/content/types";
export function registerContent(pack:ContentPack,options?:{root?:string;apply?:boolean}):Promise<{validated:true;applied:boolean;added:{number:string;gameplayId:string;kindred:string;originalName:string;setId:string;expansionId:string;retired:boolean}[];previousAssignmentsPreserved:true}>;
