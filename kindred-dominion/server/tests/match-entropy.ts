import crypto from "node:crypto";
import {vi} from "vitest";

// Scope deterministic entropy to one synthetic API match creation. Other random
// byte lengths, registration/session entropy and production APIs are unchanged.
// The caller must supply an explicit opponent rather than random selection.
export async function withMatchEntropy<T>(seed:number,startingPlayer:0|1,create:()=>Promise<T>):Promise<T>{
 const originalBytes=crypto.randomBytes,originalInt=crypto.randomInt,bytes=Buffer.alloc(4);bytes.writeUInt32LE(seed);
 const byteSpy=vi.spyOn(crypto,"randomBytes").mockImplementation(((...args:any[])=>args.length===1&&args[0]===4?Buffer.from(bytes):(originalBytes as any)(...args)) as any);
 const intSpy=vi.spyOn(crypto,"randomInt").mockImplementation(((...args:any[])=>args.length===1&&args[0]===2?startingPlayer:(originalInt as any)(...args)) as any);
 try{return await create();}finally{byteSpy.mockRestore();intSpy.mockRestore();}
}
