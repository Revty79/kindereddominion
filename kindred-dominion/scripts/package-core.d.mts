import type {ContentPack} from "../src/content/types";
import type {AssetManifest,PublicationManifest} from "../src/assets/types";
export function digest(bytes:Uint8Array):string;
export function safePath(value:string):string;
export function validateImage(bytes:Uint8Array,mime:string,filename:string|undefined,helpers:any):Promise<{width:number;height:number}>;
export function readPackageBytes(bytes:Uint8Array,helpers:any):Promise<{files:Record<string,Uint8Array>;content:ContentPack;manifest:AssetManifest;publication:PublicationManifest}>;
