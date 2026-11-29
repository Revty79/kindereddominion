import {createContext,useContext,type ReactNode} from "react";
import type {PersonalCosmetics} from "../../shop/cosmetic-types";
type ParticipantPresentation={cosmetics?:Record<string,string>;personalCosmetics?:PersonalCosmetics};
type Presentation=ParticipantPresentation&{rarities?:Record<string,string>;viewer?:number;participantPresentations?:Record<number,ParticipantPresentation>};
const Context=createContext<Presentation>({});
export function CardPresentation({value,children}:{value:Presentation;children:ReactNode}){return <Context.Provider value={value}>{children}</Context.Provider>;}
export const useCardPresentation=()=>useContext(Context);
