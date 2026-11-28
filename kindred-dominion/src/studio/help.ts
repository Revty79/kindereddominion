export const studioHelp=[
  {
    "id": "Overview",
    "section": "Overview",
    "title": "Private server workspaces",
    "body": "Open the protected control application as a developer or administrator. Initialize once from bundled content. Each acknowledged save increments the private workspace revision. Ordinary players cannot read it. Commercial drafts use the existing configuration services; they do not alter gameplay drafts."
  },
  {
    "id": "Card creation",
    "section": "Card Editor",
    "title": "Create a permanent card",
    "body": "Create an unnumbered card or duplicate a card in Card Library. Choose a new stable ID, name and Kindred. Configure placement rank/type, influence, supported abilities, printed power, copy limit, rarity and text. For official content assign a new permanent number, set, expansion, edition and artwork identity. Saving does not reserve a number. Review and register it in the repository before official publication; published identities cannot be reused."
  },
  {
    "id": "Library",
    "section": "Card Library",
    "title": "Browse and preserve cards",
    "body": "Search, filter, inspect and duplicate definitions. Archive instead of deleting referenced cards. Changes affect only the working draft. Artwork-first previews use the shared player renderer."
  },
  {
    "id": "Evolution",
    "section": "Card Editor",
    "title": "Configure an evolution",
    "body": "Choose evolution placement, evolution rank and eligible prerequisite definitions/tags/power. Use only supported abilities and mechanics. Check the evolution graph in Collection Manager, both orientations in the preview and legal/illegal hosts in a saved scenario."
  },
  {
    "id": "Kindreds",
    "section": "Collection Manager",
    "title": "Create a Kindred",
    "body": "The historical Collection Manager defines design Kindreds and their color, glyph and card target. It is distinct from acquisition collections. Add a future Kindred here, then assign draft cards. Do not reassign an established published identity to another Kindred."
  },
  {
    "id": "Expansions",
    "section": "Product and Collection Designer",
    "title": "Create an expansion collection",
    "body": "Create a shop configuration draft and open Collection membership and expansion drafts. Choose a new permanent collection ID, classification, acquisition policy, membership and status. Gameplay cards must first be registered and published through the repository. Tournament classification describes a future reward destination, not a running tournament engine. Founding free paths are validated and cannot be removed."
  },
  {
    "id": "Artwork",
    "section": "Artwork Studio",
    "title": "Upload and package artwork",
    "body": "Choose a portable stable artwork ID and purpose. Upload PNG, JPEG, WebP or safe SVG. The original is retained; a WebP preview is generated. Inspect dimensions and shared player previews. Explicitly approve a revision, validate its manifest and export a reviewed artwork package. Experimental files and unsupported effects are excluded. Import with npm run content:import -- package.zip --validate-only, then the same command without --validate-only. Commit runtime files, masters, manifest and associated definitions together."
  },
  {
    "id": "Alternate art",
    "section": "Artwork Studio",
    "title": "Create a cosmetic",
    "body": "Package approved alternate art/card-back/battlefield images. In Product Designer create an appearance product; set the exact asset ID/revision and underlying card where required. Border cosmetics use implemented metallic, holographic or edge treatments. Image-driven/animated effects are future drafts only. Preview and publish the underlying cosmetic before its limited edition."
  },
  {
    "id": "Decks",
    "section": "Deck Builder and Tester",
    "title": "Test a battle deck",
    "body": "Build private decks and inspect copy counts, prerequisite chains, validation and recommended recipes. This does not modify a player collection or approved starter deck. Test the actual deck in the Battle Laboratory."
  },
  {
    "id": "Rulesets",
    "section": "Tactical Ruleset Editor",
    "title": "Publish a private tactical ruleset",
    "body": "Choose board dimensions, supported starting tokens, scoring and deck settings. Validate and save. Publish a new immutable testing revision; old revisions remain available. The current engine supports two participants. Larger participant counts and new rules need a separate engine assignment."
  },
  {
    "id": "Scenarios",
    "section": "Battlefield Sandbox",
    "title": "Build a reproducible test",
    "body": "Choose content and a tactical ruleset. Construct a board, hands, decks, ownership, tokens, powers and statuses. Save a named artificial or production-representative scenario with a seed, expected result and optional intended action. Execute through the shared Battle Laboratory with manual participants or a computer. Laboratory undo is private diagnostic recovery, not a gameplay undo or reward source."
  },
  {
    "id": "Simulation",
    "section": "Match Simulator",
    "title": "Simulate gameplay and balance",
    "body": "Choose configurations, decks, seeds and sample counts. Run bounded simulations, inspect faults/outcomes and open saved example replays. Export reports. Simulations are evidence for owner decisions, not authority to change card balance."
  },
  {
    "id": "Replay",
    "section": "Match Replay and Diagnostics",
    "title": "Inspect past actions",
    "body": "Open saved replay records, step actions, inspect traces, scoring, ownership and ability resolution. Full diagnostics can be captured from the Sandbox. Imported laboratory records cannot claim legitimate match rewards."
  },
  {
    "id": "Booster",
    "section": "Product and Collection Designer",
    "title": "Create a booster",
    "body": "Create a shop draft from current settings. Choose Gold first-copy or sandbox premium booster. Set eligible pools, slot probabilities totaling 10000, depletion behavior, quantities, currency, price, schedule, limits and packaging reference. Run deterministic preview and diagnostics. Simulation grants nothing. Gold founding boosters preserve lifetime guaranteed-new acquisition."
  },
  {
    "id": "Fixed collection",
    "section": "Product and Collection Designer",
    "title": "Create a fixed-content product",
    "body": "Create a fixed set, completion set or additional-copy bundle. Choose exact membership, per-card quantities, pricing, discounts, acquisition mode and artwork. Direct singles have separate first/additional price controls. Deluxe products must reference an owner-approved recipe; editing a product cannot approve one."
  },
  {
    "id": "Commercial",
    "section": "Sandbox Commercial Products",
    "title": "Prepare Aether products",
    "body": "Use the authoritative commerce draft editor. Configure only supported sandbox products, prices and delivery definitions. Preview publication dependencies. Developer drafts cannot enable payments; administrator publication and secure environment configuration remain required. Live payments are disabled."
  },
  {
    "id": "Limited",
    "section": "Limited Edition Workshop",
    "title": "Create a serialized edition",
    "body": "Create a new edition identity and choose an implemented gameplay/cosmetic component. Specify immutable lifetime maximum, numbering, cohort, exact components and reserved allocations. Configure availability, per-account limits, methods, tradeability, formats and artwork. Create a disabled linked shop draft for its price. All channels share the existing global ledger. Supply and serials cannot be recycled."
  },
  {
    "id": "Future distributions",
    "section": "Limited Edition Workshop",
    "title": "Prepare future tournament/redemption rewards",
    "body": "Record tournament or redemption methods and reserve named lifetime quotas in an edition draft. These are extension points only. Do not claim tournament or physical redemption services exist. Promotions and achievement integration use existing supported services; tester awards use reviewed recognition and reserved promotion supply."
  },
  {
    "id": "Alpha testers",
    "section": "Limited Edition Workshop",
    "title": "Prepare Founder’s Legacy recognition",
    "body": "Administrators review private tester evidence and an actual registered active account; an invitation alone is not eligibility. Inspect private recognition history before approval. No five-card set is fabricated. Before an authorized TEST reset export recognition privately and verify its checksum against a trusted original. Version 2 retains an opaque archived account reference, never credentials. Import creates unverified, unlinked records and prior-award markers only. Explicitly reconcile a returning person to the verified new account while retaining the original reference. Supply/inventory and complete review-history restoration require a database backup; recognition import never mints replacement serials."
  },
  {
    "id": "Publication",
    "section": "Content Versions and Backups",
    "title": "Validate, review and publish",
    "body": "Checkpoint the private draft; inspect errors and differences. Export an explicitly reviewed portable package. Validate/import using the repository command. Register new permanent identities using scripts/register-content.mjs before official backend publication. Review Git diff, validate assets and builds, then commit approved files. Commercial configurations publish separately through Administration in dependency order. Studio does not bypass approvals."
  },
  {
    "id": "History",
    "section": "Content Versions and Backups",
    "title": "Review historical revisions",
    "body": "Inspect checkpoints, exports, active/testing versions and differences. Commercial editors expose immutable publication history and individual values. Tactical ruleset revisions and asset references remain immutable. Restore a previous version as a new draft; administrator rollback is explicit and audited."
  },
  {
    "id": "Recovery",
    "section": "Content Versions and Backups",
    "title": "Recover an authoring error",
    "body": "Download a full private backup before import/recovery. Failed validation writes nothing. On a revision conflict preserve/export the draft and reload; never overwrite another editor silently. Use a new publication ID/revision for corrections. Keep repository artwork masters and database backups separately. Partial commercial setup resumes from existing saved drafts."
  }
] as const;
