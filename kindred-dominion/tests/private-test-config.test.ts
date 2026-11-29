import {afterAll,describe,it,expect} from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {readConfig} from "../server/config";
const directory=fs.mkdtempSync(path.join(os.tmpdir(),"kindred-private-policy-")),file=path.join(directory,"fixture.env"),original=process.env.KINDRED_ENV_FILE;
const base={APP_ENV:"test",PGHOST:"127.0.0.1",PGPORT:"57555",PGDATABASE:"kd_private_policy_fixture",PGUSER:"kindred_test",PGPASSWORD:"unit-fixture-does-not-connect",SESSION_SECRET:"unit-fixture-not-an-operational-key-".repeat(2),FRONTEND_ORIGIN:"https://kindred-private.invalid",COOKIE_SECURE:"true",REGISTRATION_MODE:"closed",LOCAL_TEST_ACQUISITION:"false",ECONOMY_ENABLED:"false",COMMERCE_MODE:"disabled",PRIVATE_MULTIPLAYER_ENABLED:"true",PRIVATE_MULTIPLAYER_TEST_REVIEWED:"true",STRIPE_SECRET_KEY:"",STRIPE_PUBLISHABLE_KEY:"",STRIPE_WEBHOOK_SECRET:"",STRIPE_ACCOUNT_ID:"",STRIPE_CATALOG_SECRET_KEY:""};
function config(patch:Partial<typeof base>={}){fs.writeFileSync(file,Object.entries({...base,...patch}).map(([k,v])=>k+"="+v).join("\n"));process.env.KINDRED_ENV_FILE=file;try{return readConfig();}finally{if(original===undefined)delete process.env.KINDRED_ENV_FILE;else process.env.KINDRED_ENV_FILE=original;}}
afterAll(()=>{fs.unlinkSync(file);fs.rmdirSync(directory);});
describe("private TEST preserves the complete hosted configuration boundary without a database connection",()=>{
  it("accepts explicit reviewed private TEST while keeping economy, local grants and commerce disabled",()=>{const c=config();expect(c.privateMultiplayer).toBe(true);expect(c.privateMultiplayerTestReviewed).toBe(true);expect(c.economyEnabled).toBe(false);expect(c.localTestingAcquisition).toBe(false);expect(c.commerceMode).toBe("disabled");});
  it("still requires HTTPS, secure cookies and closed/invited registration",()=>{for(const patch of [{FRONTEND_ORIGIN:"http://kindred-private.invalid"},{COOKIE_SECURE:"false"},{REGISTRATION_MODE:"local"}])expect(()=>config(patch)).toThrow(/Hosted environments/);});
  it("does not turn review into local acquisition or production permission",()=>{expect(()=>config({LOCAL_TEST_ACQUISITION:"true"})).toThrow(/Testing acquisition/);expect(()=>config({APP_ENV:"prod"})).toThrow(/production/);});
  it("fails closed when review is missing or malformed",()=>{expect(()=>config({PRIVATE_MULTIPLAYER_TEST_REVIEWED:"false"})).toThrow(/operator review/);expect(()=>config({PRIVATE_MULTIPLAYER_TEST_REVIEWED:"yes"})).toThrow(/Invalid/);});
});
