import {it,expect} from "vitest";
import {awaitLatestRefresh} from "../src/player/refresh-barrier";
function deferred(){let resolve!:()=>void,reject!:(error:Error)=>void;const promise=new Promise<void>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
it("does not finish a saved write when its read was superseded by a still-pending refresh",async()=>{
  const old=deferred(),next=deferred();let latest=old.promise,finished=false;
  const waiting=awaitLatestRefresh(old.promise,()=>latest).then(()=>{finished=true;});latest=next.promise;old.resolve();await tick();expect(finished).toBe(false);
  next.resolve();await waiting;expect(finished).toBe(true);
});
it("follows another newer read while the second refresh is in flight",async()=>{
  const first=deferred(),second=deferred(),third=deferred();let latest=first.promise,finished=false;
  const waiting=awaitLatestRefresh(first.promise,()=>latest).then(()=>{finished=true;});latest=second.promise;first.resolve();await tick();latest=third.promise;second.resolve();await tick();expect(finished).toBe(false);third.resolve();await waiting;expect(finished).toBe(true);
});
it("uses a newer successful read after an obsolete read fails",async()=>{
  const first=deferred(),second=deferred();let latest=first.promise;
  const waiting=awaitLatestRefresh(first.promise,()=>latest);latest=second.promise;first.reject(Error("Obsolete network failure"));await tick();second.resolve();await expect(waiting).resolves.toBeUndefined();
});
it("retains the current read failure so the caller can explain that saving succeeded but refresh failed",async()=>{
  const first=deferred(),latest=first.promise,waiting=awaitLatestRefresh(first.promise,()=>latest);
  const checked=expect(waiting).rejects.toThrow("Current network failure");first.reject(Error("Current network failure"));await checked;
});
