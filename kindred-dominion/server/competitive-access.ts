import type {FastifyRequest} from "fastify";
import type {DB} from "./db";
import type {BackendConfig} from "./config";
import type {Authentication} from "./auth";
import {reject} from "./errors";
import {rateLimit,keyed} from "./security";
export function privateSafetyAccess(pool:DB,config:BackendConfig,auth:Authentication){
  return async(req:FastifyRequest,write=false,admin=false)=>{
    if(!config.privateMultiplayer)reject(404,"private_multiplayer_disabled","Private multiplayer services are disabled on this server.");
    if(req.headers.origin&&req.headers.origin!==config.origin||req.headers["sec-fetch-site"]==="cross-site")reject(403,"origin_rejected","Request origin is not permitted.");
    const actor=await auth.actor(req,admin?["administrator"]:undefined);
    await rateLimit(pool,(write?"private-safety-write:":"private-safety-read:")+keyed(actor.id,config),write?30:120,60);
    return actor;
  };
}
