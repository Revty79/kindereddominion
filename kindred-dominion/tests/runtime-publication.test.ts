import {describe,it,expect} from "vitest";
import {baselineContent} from "../src/content/baseline";
import {mergePublication,noExecutableFields} from "../server/runtime-publication";

describe("runtime publication boundaries",()=>{
  it("preserves unrelated definitions and match configuration when merging selected content",()=>{
    const base=baselineContent(), before=structuredClone(base), next=structuredClone(base);
    next.id="reviewed-revision";
    next.cards=next.cards.slice(0,1);
    next.metadata=Object.fromEntries(next.cards.map(c=>[c.id,next.metadata[c.id]]));
    next.decks=[];next.rulesets=[];
    const merged=mergePublication(base,next);
    expect(merged.cards).toEqual(base.cards);
    expect(merged.decks).toEqual(base.decks);
    expect(merged.rulesets).toEqual(base.rulesets);
    expect(merged.id).toBe(next.id);
    expect(base).toEqual(before);
  });
  it("rejects incompatible deployed mechanics versions",()=>{
    const base=baselineContent(),next={...base,id:"incompatible",engineVersion:"unapproved-engine"};
    expect(()=>mergePublication(base,next)).toThrow(/engine version/);
  });
  for(const key of ["__proto__","constructor","script","javascript","html","eval"]){
    it(`rejects nested ${key} payload fields`,()=>{
      expect(()=>noExecutableFields(JSON.parse(`{"cards":[{"${key}":"value"}]}`))).toThrow(/Executable/);
    });
  }
  it("bounds adversarial nesting before publication",()=>{
    let nested:unknown={name:"ordinary metadata"};for(let i=0;i<66;i++)nested={next:nested};
    expect(()=>noExecutableFields(nested)).toThrow(/bounds/);
    expect(()=>noExecutableFields({cards:[{name:"An ordinary card",ability:{description:"Safe plain text"}}]})).not.toThrow();
  });
});
