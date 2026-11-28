import {it,expect,beforeAll} from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {registerContent} from "../scripts/register-content.mjs";
import {currentOwnerContent} from "../src/content/current";
import {duplicateCard,saveCard} from "../src/content/operations";
let root:string,original:any;
beforeAll(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),"kindred-authoring-registry-"));await fs.mkdir(path.join(root,"src/content"),{recursive:true});original=JSON.parse(await fs.readFile("src/content/collectible-registry.json","utf8"));await fs.writeFile(path.join(root,"src/content/collectible-registry.json"),JSON.stringify(original));});
function candidate(){const pack=currentOwnerContent(),{card,metadata}=duplicateCard(pack,"n003","n031");card.collectible={number:"N031",gameplayId:"n031",setId:"isolated-expansion",expansionId:"isolated-expansion",edition:"standard",definitionRevision:1,artworkId:"art-n031"};return saveCard(pack,card,metadata,null);}
it("reviews registration without changing any assignments",async()=>{const r=await registerContent(candidate(),{root});expect(r).toMatchObject({validated:true,applied:false,previousAssignmentsPreserved:true});expect(r.added).toHaveLength(1);expect(JSON.parse(await fs.readFile(path.join(root,"src/content/collectible-registry.json"),"utf8"))).toEqual(original);});
it("applies one reviewed addition atomically and is idempotent",async()=>{const r=await registerContent(candidate(),{root,apply:true});expect(r.added).toHaveLength(1);const next=JSON.parse(await fs.readFile(path.join(root,"src/content/collectible-registry.json"),"utf8"));expect(next.entries.slice(0,150)).toEqual(original.entries);expect((await registerContent(candidate(),{root,apply:true})).added).toEqual([]);});
it("rejects reusing a number for another expansion without changing the registry",async()=>{const pack=candidate();pack.cards.at(-1)!.collectible!.expansionId="other-expansion";const before=await fs.readFile(path.join(root,"src/content/collectible-registry.json"),"utf8");await expect(registerContent(pack,{root,apply:true})).rejects.toThrow(/cannot be repurposed/);expect(await fs.readFile(path.join(root,"src/content/collectible-registry.json"),"utf8")).toBe(before);});
it("rejects Kindred namespace reassignment and unnumbered official definitions",async()=>{const pack=candidate();pack.cards.at(-1)!.kindred="Mythical";await expect(registerContent(pack,{root})).rejects.toThrow(/namespace/);delete pack.cards.at(-1)!.collectible;await expect(registerContent(pack,{root})).rejects.toThrow(/permanent number/);});
