import {createContext,useContext,useEffect,useMemo,useState,type ReactNode} from "react";
import type {ContentPack} from "../content/types";
import type {OfficialAsset} from "../assets/types";
import {api} from "../account/api";
import {libraryOf} from "../content/validation";
import {artworkMap} from "../assets/references";
import CollectibleCard from "../ui/cards/CollectibleCard";

type AssetChoice=OfficialAsset&{previewUrl:string|null};
type Design={content:ContentPack;assets:AssetChoice[];candidateId:string;onNavigate?:(section:string)=>void};
const Context=createContext<Design|null>(null);
export const usePublicationDesign=()=>useContext(Context);
export function PublicationDesignProvider({content,candidateId,onNavigate,children}:{content:ContentPack;candidateId:string;onNavigate?:(section:string)=>void;children:ReactNode}){
  const[assets,setAssets]=useState<AssetChoice[]>([]),[available,setAvailable]=useState(content);
  useEffect(()=>{let active=true;setAvailable(content);void(async()=>{
    const [data,published,candidate]=await Promise.all([api("/developer/publication-center"),api("/catalog"),candidateId?api("/developer/publication-center/content/"+candidateId):Promise.resolve(null)]);
    if(!active)return;
    const allAssets=[...new Map<string,AssetChoice>([...data.artwork,...(candidate?.assets??[])].map((a:AssetChoice)=>[a.id+"@"+a.revision,a])).values()];
    setAssets(allAssets);
    setAvailable({...content,cards:[...new Map([...published.content.cards,...content.cards,...(candidate?.cards??[])].map((c:any)=>[c.id,c])).values()] as ContentPack["cards"],metadata:{...published.content.metadata,...content.metadata,...candidate?.metadata},collections:[...new Map([...published.content.collections,...content.collections,...(candidate?.collections??[])].map((k:any)=>[k.id,k])).values()] as ContentPack["collections"],assets:allAssets as ContentPack["assets"]});
  })().catch(()=>{if(active)setAssets([]);});return()=>{active=false;};},[candidateId,content]);
  return <Context.Provider value={{content:available,assets,candidateId,onNavigate}}>{children}</Context.Provider>;
}
export function DesignCards({label,values,onChange,disabled=false,single=false}:{label:string;values:string[];onChange:(ids:string[])=>void;disabled?:boolean;single?:boolean}){
  const design=usePublicationDesign(),[query,setQuery]=useState(""),[page,setPage]=useState(0);
  const library=useMemo(()=>design?libraryOf(design.content):{},[design?.content]),art=useMemo(()=>{if(!design)return {};const values=artworkMap(design.content);for(const card of design.content.cards){const ref=design.content.metadata[card.id]?.artworkRef,image=ref&&design.assets.find(a=>a.id===ref.id&&a.revision===ref.revision);if(image?.previewUrl)values[card.id]=image.previewUrl;}return values;},[design?.content,design?.assets]);
  if(!design)return null;
  const choices=design.content.cards.filter(c=>`${c.name} ${c.collectible?.number??c.id} ${c.kindred}`.toLowerCase().includes(query.toLowerCase())),pages=Math.max(1,Math.ceil(choices.length/8)),current=Math.min(page,pages-1),shown=choices.slice(current*8,current*8+8);
  return <details className="design-card-choice"><summary>Choose {label.toLowerCase()} visually</summary><label>Find {label.toLowerCase()}<input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label><div className="design-choice-grid">{shown.map(c=><button type="button" key={c.id} disabled={disabled} aria-pressed={values.includes(c.id)} aria-label={`Select ${c.collectible?.number??c.id} ${c.name} for ${label.toLowerCase()}`} onClick={()=>onChange(single?[c.id]:values.includes(c.id)?values.filter(id=>id!==c.id):[...values,c.id])}><CollectibleCard card={c} library={library} artwork={art[c.id]} scale="battlefield"/><span>{c.collectible?.number??c.id} · {c.name}</span><small>{values.includes(c.id)?"Selected":"Choose card"}</small></button>)}</div><div className="button-row"><button disabled={!current} onClick={()=>setPage(current-1)}>Previous {label.toLowerCase()}</button><button disabled={current>=pages-1} onClick={()=>setPage(current+1)}>More {label.toLowerCase()}</button></div><p>{values.length} selected. Private candidates become available only after reviewed content publication.</p></details>;
}
export function DesignArtwork({label,value,onChange,categories}:{label:string;value?:{id:string;revision:string};onChange:(ref:{id:string;revision:string})=>void;categories?:string[]}){
  const design=usePublicationDesign(),[query,setQuery]=useState(""),[page,setPage]=useState(0);if(!design)return null;
  const choices=design.assets.filter(a=>(!categories||categories.includes(a.category))&&`${a.id} ${a.category}`.toLowerCase().includes(query.toLowerCase())),pages=Math.max(1,Math.ceil(choices.length/8)),current=Math.min(page,pages-1);
  return <details className="design-art-choice"><summary>Choose {label.toLowerCase()} visually</summary><label>Find {label.toLowerCase()}<input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label><div className="design-choice-grid">{choices.slice(current*8,current*8+8).map(a=><button type="button" key={a.id+"@"+a.revision} aria-pressed={value?.id===a.id&&value?.revision===a.revision} aria-label={`Select artwork ${a.id} revision ${a.revision} for ${label.toLowerCase()}`} onClick={()=>onChange({id:a.id,revision:a.revision})}>{a.previewUrl&&<img loading="lazy" src={a.previewUrl} alt={a.id}/>}<span>{a.id}</span><small>{a.revision} · {a.width} × {a.height}</small></button>)}</div><div className="button-row"><button disabled={!current} onClick={()=>setPage(current-1)}>Previous {label.toLowerCase()}</button><button disabled={current>=pages-1} onClick={()=>setPage(current+1)}>More {label.toLowerCase()}</button></div>{!design.candidateId&&<p>Prepare the private artwork draft in Publication Center to include new unpublished image revisions here.</p>}{design.onNavigate&&<button onClick={()=>design.onNavigate?.("Publication Center")}>Open artwork publication preparation</button>}</details>;
}
