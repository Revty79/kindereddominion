import {createContext,useContext} from "react";
import {api} from "../account/api";
export const AuthoringConnection=createContext<typeof api>(api);
export const useAuthoringConnection=()=>useContext(AuthoringConnection);
export const studioRequest:typeof api=(path,method,body)=>api(path.replace(/^\/admin\/setup\/([^/]+)\/validate$/, "/developer/configuration/$1/validate").replace(/^\/admin\//,"/developer/"),method,body);
