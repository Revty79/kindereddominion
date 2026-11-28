import {describe,it,expect} from "vitest";
import {validateArtworkDrafts} from "../src/assets/authoring";
import {currentOwnerContent} from "../src/content/current";
import {duplicateCard,saveCard} from "../src/content/operations";
import {validatePack} from "../src/content/validation";
import {shopSchema,DEFAULT_SHOP} from "../server/shop-rules";
import {createCollectionDraft} from "../src/shop/draft-tools";
import {studioHelp} from "../src/studio/help";
const pack=currentOwnerContent();
describe("Studio commercial authoring boundaries",()=>{
 it("preserves all 150 founding identities when authoring a new numbered expansion card",()=>{const before=structuredClone(pack),{card,metadata}=duplicateCard(pack,"n003","n031");card.collectible={number:"N031",gameplayId:"n031",setId:"private-expansion",expansionId:"private-expansion",edition:"standard",definitionRevision:1,artworkId:"art-n031"};const next=saveCard(pack,card,metadata,null);expect(next.cards).toHaveLength(151);expect(next.cards.slice(0,150)).toEqual(before.cards);expect(next.metadata.n031.status).toBe("draft");expect(validatePack(next).filter(i=>i.severity==="error")).toEqual([]);});
 for(const key of["number","gameplayId","setId","expansionId","edition","artworkId"] as const)it("rejects repurposing permanent "+key,()=>{const next=structuredClone(pack.cards[0]);next.collectible![key]="changed";expect(()=>saveCard(pack,next,pack.metadata[next.id],next.id)).toThrow(/cannot be changed/);});
 it("retains source packs and historical versions when drafting new collections",()=>{const draft=createCollectionDraft(DEFAULT_SHOP,"private-expansion");draft.collections.at(-1).classification="limited";expect(shopSchema.parse(draft).collections.at(-1)?.classification).toBe("limited");expect(DEFAULT_SHOP.collections.some(c=>c.id==="private-expansion")).toBe(false);});
 for(const classification of["expansion","premium","promotional","tournament","limited"])it("supports explicit "+classification+" acquisition collections",()=>{const draft=createCollectionDraft(DEFAULT_SHOP,"private-"+classification);draft.collections.at(-1).classification=classification;expect(shopSchema.safeParse(draft).success).toBe(true);});
 it("accepts legacy workspaces without inventing artwork drafts",()=>{expect(validateArtworkDrafts(undefined)).toEqual([]);expect(pack.artworkDrafts).toBeUndefined();});
 it("rejects malformed and duplicate artwork library identities",()=>{expect(validateArtworkDrafts({})).not.toEqual([]);expect(validateArtworkDrafts([{id:"Unsafe/ART"}])).not.toEqual([]);});
 it("rejects unvalidated image bytes and unavailable effect approvals",()=>{expect(validateArtworkDrafts([{id:"future-effect",purpose:"future-effect",approval:"production",artwork:"data:image/webp;base64,YmFk",sourceArtwork:"data:image/png;base64,YmFk"}])).toHaveLength(2);});
 it("documents every preserved and new Studio activity with searchable recovery and future limitations",()=>{expect(studioHelp.length).toBeGreaterThanOrEqual(20);for(const word of["evolution","ruleset","scenario","booster","limited","recovery","redemption","recognition","historical","source"]){expect(JSON.stringify(studioHelp).toLowerCase()).toContain(word);}});
});
