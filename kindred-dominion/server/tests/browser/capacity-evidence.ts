/** Isolated acceptance instrumentation; no application endpoints or private payload logs. */
import {performance} from "node:perf_hooks";
import {execFile} from "node:child_process";
import type {Page,Request,Response,CDPSession} from "@playwright/test";
import type {DB} from "../../db";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const percentile=(values:number[],fraction:number)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?sorted[Math.max(0,Math.ceil(sorted.length*fraction)-1)]:null;};
export function distribution(values:number[]){return {samples:values.length,min:values.length?Math.min(...values):null,p50:percentile(values,.5),p95:percentile(values,.95),p99:percentile(values,.99),max:values.length?Math.max(...values):null};}
const route=(url:string)=>new URL(url).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,":id").replace(/\/social\/profiles\/[^/]+/,"/social/profiles/:username").replace(/\/assets\/[^/]+/,"/assets/:file");
type Bucket={requests:number;responses:number;bytes:number;failures:number;teardownAborts:number;latencies:number[];statuses:Record<string,number>};
type OwnProjection={page:Page;actor:string;matchId:string|null;participantId:string|null;view:any};

/** Persist aggregate metadata only. Private projections remain volatile per-page. */
export class CapacityTraffic{
  phase="setup";
  private requests=new WeakMap<Request,{start:number;phase:string;route:string}>();
  private buckets=new Map<string,Bucket>();
  private pages=new Map<Page,OwnProjection>();
  private pending=new Set<Promise<void>>();
  private started=performance.now();
  private phaseStarted=this.started;
  private windows:{phase:string;milliseconds:number}[]=[];
  private closed=false;
  commands:{actor:string;phase:string;revision:number;replayed:boolean;firstByteMilliseconds:number;responseMilliseconds:number;responseBytes:number}[]=[];
  attach(page:Page,actor:string){
    this.pages.set(page,{page,actor,matchId:null,participantId:null,view:null});
    page.on("request",request=>{const key=request.method()+" "+route(request.url()),tag=this.phase+" "+key,b=this.buckets.get(tag)??{requests:0,responses:0,bytes:0,failures:0,teardownAborts:0,latencies:[],statuses:{}};b.requests++;this.buckets.set(tag,b);this.requests.set(request,{start:performance.now(),phase:this.phase,route:key});});
    page.on("requestfailed",request=>{const tag=this.requests.get(request);if(tag){const b=this.buckets.get(tag.phase+" "+tag.route);if(b){if(this.closed)b.teardownAborts++;else b.failures++;}}});
    page.on("response",response=>{const task=this.response(page,response).catch(()=>{const tag=this.requests.get(response.request());if(tag){const b=this.buckets.get(tag.phase+" "+tag.route);if(b){if(this.closed)b.teardownAborts++;else b.failures++;}}}).finally(()=>this.pending.delete(task));this.pending.add(task);});
  }
  private async response(page:Page,response:Response){
    const tag=this.requests.get(response.request());if(!tag)return;const firstByte=performance.now()-tag.start,b=this.buckets.get(tag.phase+" "+tag.route)!;
    const body=await response.body(),bytes=body.byteLength,elapsed=performance.now()-tag.start;b.responses++;b.bytes+=bytes;b.latencies.push(elapsed);b.statuses[response.status()]=(b.statuses[response.status()]??0)+1;
    const member=this.pages.get(page)!;
    if(response.ok()&&/^\/api\/multiplayer\/matches\/[0-9a-f-]+(?:\/actions)?$/i.test(new URL(response.url()).pathname)){
      const value=JSON.parse(body.toString("utf8"));
      if(value.network===true&&typeof value.participantId==="string"&&value.unchanged!==true){
        if(member.matchId&&member.matchId!==value.id)return;if(member.participantId&&member.participantId!==value.participantId)throw Error("A page changed participant identity unexpectedly.");
        if(!member.view||value.revision>=member.view.revision){member.matchId=value.id;member.participantId=value.participantId;member.view={...value,content:value.content??member.view?.content};}
        if(value.ack)this.commands.push({actor:member.actor,phase:tag.phase,revision:value.ack.acceptedRevision,replayed:value.ack.replayed===true,firstByteMilliseconds:firstByte,responseMilliseconds:elapsed,responseBytes:bytes});
      }
    }
  }
  own(page:Page){const p=this.pages.get(page);if(!p?.view)throw Error("The page has not received its own authenticated projection.");return p.view;}
  begin(phase:string){const now=performance.now();this.windows.push({phase:this.phase,milliseconds:now-this.phaseStarted});this.phase=phase;this.phaseStarted=now;}
  async settle(){await Promise.all([...this.pending]);}
  finish(){this.closed=true;this.begin("teardown");}
  report(){return {elapsedMilliseconds:performance.now()-this.started,windows:[...this.windows,{phase:this.phase,milliseconds:performance.now()-this.phaseStarted}],bodyByteMeaning:"decoded response bodies; no private bodies retained",routes:[...this.buckets].map(([route,b])=>({route,requests:b.requests,responses:b.responses,bodyBytes:b.bytes,bodyFailures:b.failures,teardownAborts:b.teardownAborts,statuses:b.statuses,latencyMilliseconds:distribution(b.latencies)})),commands:this.commands};}
}

/** Numeric OS samples for owned roots/descendants; never command lines or env. */
export function sampleOwnedWindowsProcesses(roots:number[]){
  if(roots.some(p=>!Number.isSafeInteger(p)||p<=0||p>0x7fffffff))throw Error("Invalid owned process identifier.");
  if(process.platform!=="win32")return Promise.resolve({available:false,reason:"Windows process sampler is unavailable on this platform",processes:[]});
  const script=`$rootIds=@(${roots.join(",")});$all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId;$parents=@{};foreach($p in $all){$parents[[int]$p.ProcessId]=[int]$p.ParentProcessId};$ids=[System.Collections.Generic.HashSet[int]]::new();foreach($n in $rootIds){[void]$ids.Add([int]$n)};do{$added=$false;foreach($p in $all){if($ids.Contains([int]$p.ParentProcessId)-and !$ids.Contains([int]$p.ProcessId)){[void]$ids.Add([int]$p.ProcessId);$added=$true}}}while($added);$out=@(Get-Process -Id @($ids) -ErrorAction SilentlyContinue | Select-Object @{n='pid';e={$_.Id}},@{n='parentPid';e={$parents[[int]$_.Id]}},@{n='cpuSeconds';e={$_.CPU}},@{n='workingSetBytes';e={$_.WorkingSet64}},@{n='privateBytes';e={$_.PrivateMemorySize64}},@{n='threads';e={$_.Threads.Count}});ConvertTo-Json -InputObject $out -Compress`;
  return new Promise<{available:boolean;reason?:string;processes:any[]}>((resolve)=>execFile("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command",script],{windowsHide:true,timeout:10000,maxBuffer:1000000},(error,stdout)=>{
    if(error){resolve({available:false,reason:"Owned numeric process sample failed",processes:[]});return;}
    try{const rows=JSON.parse(stdout);resolve({available:true,processes:Array.isArray(rows)?rows:[rows]});}catch{resolve({available:false,reason:"Owned numeric sample was malformed",processes:[]});}
  }));
}

/** All counters are from the configured disposable database; no query text. */
export async function databaseSample(pool:DB){
  const stats=(await pool.query("SELECT xact_commit,xact_rollback,blks_read,blks_hit,tup_returned,tup_fetched,tup_inserted,tup_updated,tup_deleted,temp_files,temp_bytes,deadlocks,blk_read_time,blk_write_time,pg_database_size(datname) database_bytes FROM pg_stat_database WHERE datname=current_database()")).rows[0],
    waits=(await pool.query("SELECT state,wait_event_type,count(*)::int count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() GROUP BY state,wait_event_type ORDER BY state,wait_event_type")).rows,
    locks=(await pool.query("SELECT granted,count(*)::int count FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) GROUP BY granted ORDER BY granted")).rows,
    io=(await pool.query("SHOW track_io_timing")).rows[0].track_io_timing;
  return {stats,waits,locks,ioTimingEnabled:io==="on"};
}
const browserCounters=new WeakMap<Page,CDPSession>();
export async function installBrowserCounters(page:Page){
  if(!browserCounters.has(page)){const session=await page.context().newCDPSession(page);await session.send("Performance.enable");browserCounters.set(page,session);}
  await page.addInitScript(()=>{const state={longTasks:0,longTaskMilliseconds:0,maxLongTaskMilliseconds:0};(globalThis as any).__kindredCapacity=state;
    if(typeof PerformanceObserver!=="undefined")try{new PerformanceObserver(list=>{for(const entry of list.getEntries()){state.longTasks++;state.longTaskMilliseconds+=entry.duration;state.maxLongTaskMilliseconds=Math.max(state.maxLongTaskMilliseconds,entry.duration);}}).observe({type:"longtask",buffered:true});}catch{/* Record unavailable separately. */}
  });
}
export async function browserSample(page:Page){
  const existing=browserCounters.get(page),session=existing??await page.context().newCDPSession(page);try{if(!existing)await session.send("Performance.enable");const metrics=await session.send("Performance.getMetrics"),wanted=["TaskDuration","ScriptDuration","LayoutDuration","RecalcStyleDuration","JSHeapUsedSize","JSHeapTotalSize","Nodes"];
    return {counterScope:existing?"enabled-before-navigation":"end-snapshot-only",metrics:Object.fromEntries(metrics.metrics.filter(m=>wanted.includes(m.name)).map(m=>[m.name,m.value])),viewport:await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth,longTasks:(globalThis as any).__kindredCapacity??null}))};
  }finally{browserCounters.delete(page);await session.detach();}
}

export class CapacityResources{
  private phase="setup";
  private start=performance.now();
  private timer:ReturnType<typeof setInterval>|null=null;
  private running:Promise<void>|null=null;
  private previous=new Map<number,number>();
  samples:any[]=[];
  private pgPid:number;
  constructor(private pool:DB,private children:()=>number[]){
    const manifest=JSON.parse(fs.readFileSync(".local/v1.3d/postgres/instance.json","utf8"));
    if(manifest.host!=="127.0.0.1"||manifest.port===5432||path.resolve(manifest.data)!==path.resolve(".local/v1.3d/postgres/data"))throw Error("Capacity sampling requires the owned isolated PostgreSQL instance.");
    this.pgPid=Number(fs.readFileSync(path.join(manifest.data,"postmaster.pid"),"utf8").split(/\r?\n/)[0]);
    if(!Number.isSafeInteger(this.pgPid)||this.pgPid<=0)throw Error("Owned PostgreSQL process identity is unavailable.");
  }
  async begin(phase:string){if(this.running)await this.running;await this.sample();this.phase=phase;}
  async startSampling(){await this.sample();this.timer=setInterval(()=>{if(!this.running)this.running=this.sample().finally(()=>{this.running=null;});},2000);}
  private async sample(){
    const started=performance.now(),phase=this.phase,children=this.children(),roots=[...children,this.pgPid],processes=await sampleOwnedWindowsProcesses(roots),db=await databaseSample(this.pool),groups:Record<string,{cpuSeconds:number;workingSetBytes:number;privateBytes:number;processes:number}>={};
    const map=new Map(processes.processes.map(p=>[p.pid,p]));
    for(const p of processes.processes){let current=p.pid,group="unattributed";const visited=new Set<number>();
      while(current&&!visited.has(current)){visited.add(current);if(current===this.pgPid){group="postgres-owned-cluster";break;}const index=children.indexOf(current);if(index>=0){group=index===0?"backend":"frontend";break;}current=map.get(current)?.parentPid??0;}
      const g=groups[group]??{cpuSeconds:0,workingSetBytes:0,privateBytes:0,processes:0},previous=this.previous.get(p.pid);g.cpuSeconds+=previous===undefined?(this.samples.length?p.cpuSeconds:0):Math.max(0,p.cpuSeconds-previous);g.workingSetBytes+=p.workingSetBytes;g.privateBytes+=p.privateBytes;g.processes++;this.previous.set(p.pid,p.cpuSeconds);groups[group]=g;
    }
    this.samples.push({elapsedMilliseconds:performance.now()-this.start,sampleMilliseconds:performance.now()-started,phase,processSamplingAvailable:processes.available,groups,database:db});
  }
  async stop(){if(this.timer)clearInterval(this.timer);this.timer=null;if(this.running)await this.running;await this.sample();}
  report(){
    const phases=[...new Set(this.samples.map(s=>s.phase))],summary=phases.map(phase=>{const samples=this.samples.filter(s=>s.phase===phase),names=[...new Set(samples.flatMap(s=>Object.keys(s.groups)))];
      return {phase,samples:samples.length,availableProcessSamples:samples.filter(s=>s.processSamplingAvailable).length,groups:Object.fromEntries(names.map(name=>[name,{cpuSeconds:samples.reduce((n,s)=>n+(s.groups[name]?.cpuSeconds??0),0),observedPeakWorkingSetBytes:Math.max(...samples.map(s=>s.groups[name]?.workingSetBytes??0)),observedPeakPrivateBytes:Math.max(...samples.map(s=>s.groups[name]?.privateBytes??0))}])),samplingMilliseconds:distribution(samples.map(s=>s.sampleMilliseconds))};});
    return {hardware:{platform:process.platform,architecture:process.arch,node:process.version,logicalCpuCount:os.cpus().length,cpuModels:[...new Set(os.cpus().map(c=>c.model))],totalMemoryBytes:os.totalmem()},method:"Two-second numeric owned-process/descendant samples; PG includes its owned cluster, not other PostgreSQL services. Sampled peaks and monitoring overhead are explicit.",summary,samples:this.samples};
  }
}
