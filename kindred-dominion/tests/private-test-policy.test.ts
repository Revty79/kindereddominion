import {describe,it,expect} from "vitest";
import {privateMultiplayerEnvironmentPolicy as policy} from "../server/private-multiplayer-policy";
describe("default-off private TEST operator review",()=>{
  it.each(["dev","integration","test","prod"])("keeps %s disabled by default",environment=>expect(policy(environment,undefined,undefined)).toEqual({enabled:false,testReviewed:false}));
  it.each(["dev","integration"])("preserves explicitly enabled private %s",environment=>expect(policy(environment,"true",undefined)).toEqual({enabled:true,testReviewed:false}));
  it("requires both explicit TEST settings without enabling an economy or public policy",()=>{expect(()=>policy("test","true",undefined)).toThrow(/review/);expect(()=>policy("test","true","false")).toThrow(/review/);expect(policy("test","true","true")).toEqual({enabled:true,testReviewed:true});expect(policy("test","false","true").enabled).toBe(false);});
  it("rejects production activation, misplaced review and malformed flags",()=>{expect(()=>policy("prod","true","false")).toThrow(/production/);for(const env of ["prod","dev","integration"])expect(()=>policy(env,"false","true")).toThrow(/only to TEST/);for(const flag of ["1","yes","TRUE",""])expect(()=>policy("test",flag,"true")).toThrow(/Invalid/);expect(()=>policy("test","true","yes")).toThrow(/Invalid/);});
});
