import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import {stripeSettings} from "./stripe-configuration";
import {privateLifecyclePolicy} from "../src/multiplayer/lifecycle-policy";
export type BackendConfig = ReturnType<typeof readConfig>;
export function readConfig() {
  const file=process.env.KINDRED_ENV_FILE??"server/.env.local";
  // Explicit private file wins over stale shell PG variables for repeatable target checks.
  const env={...process.env,...(fs.existsSync(file)?parseEnv(fs.readFileSync(file,"utf8")): {})};
  const required=(key:string)=>{const value=env[key];if(!value||value.startsWith("replace-"))throw Error(`Configure ${key} privately in the backend environment.`);return value;};
  const environment=required("APP_ENV");
  if(!["dev","integration","test","prod"].includes(environment))throw Error("Invalid APP_ENV");
  const integer=(key:string,fallback:number,min:number,max:number)=>{const n=Number(env[key]??fallback);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error(`Invalid ${key}`);return n;};
  const host=required("PGHOST"),port=integer("PGPORT",5432,1,65535),database=required("PGDATABASE"),user=required("PGUSER");
  if(!/^[a-z][a-z0-9_]{0,62}$/.test(database)||!/^[a-z][a-z0-9_]{0,62}$/.test(user))throw Error("Use portable PostgreSQL database and role identifiers.");
  const sessionSecret=required("SESSION_SECRET");if(sessionSecret.length<43)throw Error("SESSION_SECRET requires at least 32 random bytes encoded as base64url.");
  const origin=new URL(required("FRONTEND_ORIGIN")).origin;
  const secure=env.COOKIE_SECURE==="true",registration=env.REGISTRATION_MODE??"invite";
  if(!["local","invite","closed"].includes(registration))throw Error("Invalid REGISTRATION_MODE");
  if((environment==="prod"||environment==="test")&&(!secure||!origin.startsWith("https:")||registration==="local"))throw Error("Hosted environments require HTTPS, secure cookies and closed/invite registration.");
  if(registration==="local"&&!['dev','integration'].includes(environment))throw Error("Local registration is development-only.");
  if(environment==="dev"&&(host!=="127.0.0.1"||port!==5432||database!=="kindred_dominion_dev"||user!=="kindred_dev"))throw Error("DEV target must exactly match the owner's authorized local database.");
  if(environment==="integration") {
    const m=JSON.parse(fs.readFileSync(path.resolve(".local/v1.3d/postgres/instance.json"),"utf8"));
    if(host!==m.host||port!==m.port||database!==m.database&&![...(m.restoreDatabases??[]),...(m.testDatabases??[])].includes(database)||user!=="kindred_test"||env.ISOLATION_TOKEN!==m.instanceId)throw Error("Integration configuration does not match the owned isolated PostgreSQL instance.");
  }
  const localTestingAcquisition=env.LOCAL_TEST_ACQUISITION==="true";
  if(localTestingAcquisition&&!["dev","integration"].includes(environment))throw Error("Testing acquisition cannot be enabled in hosted environments.");
  const testingPackCards=(env.LOCAL_TEST_PACK_CARDS??"a001,m001,c001").split(",").map(x=>x.trim());
  if(!testingPackCards.length||testingPackCards.length>10||testingPackCards.some(id=>!/^([a-z][a-z0-9_-]{0,79})$/.test(id)))throw Error("Configure one to ten portable published card IDs for the local testing sampler.");
  const economyEnabled=env.ECONOMY_ENABLED===undefined?["dev","integration"].includes(environment):env.ECONOMY_ENABLED==="true";
  const privateMultiplayer=env.PRIVATE_MULTIPLAYER_ENABLED==="true";
  if(env.PRIVATE_MULTIPLAYER_ENABLED!==undefined&&!['true','false'].includes(env.PRIVATE_MULTIPLAYER_ENABLED))throw Error('Invalid PRIVATE_MULTIPLAYER_ENABLED');
  if(privateMultiplayer&&!['dev','integration'].includes(environment))throw Error('Private multiplayer is limited to isolated development pending owner acceptance.');
  if(environment==="prod"&&economyEnabled)throw Error("Production economy activation requires separate authorization.");
  const commerceMode=env.COMMERCE_MODE??"disabled";if(!["disabled","simulation","stripe_sandbox"].includes(commerceMode)||environment==="prod"&&commerceMode!=="disabled")throw Error("Commercial mode must be disabled in production; live payments are not supported.");
  return {environment,host,port,database,user,password:required("PGPASSWORD"),sessionSecret,origin,secure,registration,economyEnabled,commerceMode,stripe:stripeSettings(env),
    localTestingAcquisition,testingPackCards,privateMultiplayer,
    // Configurable admission guards; increasing them does not establish playable capacity.
    privateModelLimits:{maxModelBytes:integer("PRIVATE_MULTIPLAYER_MODEL_BYTES",200000,1024,16000000),
      maxParticipants:integer("PRIVATE_MULTIPLAYER_MAX_PARTICIPANTS",10,2,1000000),maxTeams:integer("PRIVATE_MULTIPLAYER_MAX_TEAMS",10,0,1000000),
      maxBoardCells:integer("PRIVATE_MULTIPLAYER_BOARD_CELLS",100,2,1000000),maxDeckSize:integer("PRIVATE_MULTIPLAYER_DECK_SIZE",250,1,1000000),
      maxTotalCards:integer("PRIVATE_MULTIPLAYER_TOTAL_CARDS",2500,2,1000000)},
    privateLifecycle:privateLifecyclePolicy({turnSeconds:integer("PRIVATE_MATCH_TURN_SECONDS",300,5,86400),openingSeconds:integer("PRIVATE_MATCH_OPENING_SECONDS",300,5,86400),reconnectSeconds:integer("PRIVATE_MATCH_RECONNECT_SECONDS",120,5,86400),abandonSeconds:integer("PRIVATE_MATCH_ABANDON_SECONDS",600,5,86400)}),
    deckCapacity:integer("DECK_STORAGE_CARD_BUDGET",250,1,1000000),
    sessionHours:integer("SESSION_HOURS",168,1,720),registrationLimit:integer("REGISTRATION_PER_HOUR",10,1,100),apiHost:env.API_HOST??"127.0.0.1",apiPort:integer("API_PORT",3001,1,65535),
    controlDirectory:path.resolve(env.CONTROL_APP_DIR??"dist-control"),logLevel:env.LOG_LEVEL??"info",isolationToken:env.ISOLATION_TOKEN??"",root:path.resolve(process.env.KINDRED_ROOT??".")};
}
