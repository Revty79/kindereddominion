export type StudioHelpTopic={id:string;section:string;title:string;body:string;steps?:string[];image?:string;imageAlt?:string};
const trainingImages={
 spectator:new URL("../../docs/images/v1.7/spectator-classic-touch.png",import.meta.url).href,
 moderation:new URL("../../docs/images/v1.7/moderation-fixture.png",import.meta.url).href,
 multiplayerRules:new URL("../../docs/images/v1.7/ruleset-authoring.png",import.meta.url).href,
 multiplayerLab:new URL("../../docs/images/v1.7/laboratory-perspective.png",import.meta.url).href,
 multiplayerSimulation:new URL("../../docs/images/v1.7/simulation-replay.png",import.meta.url).href,
 back:new URL("../../docs/images/v1.6j/artwork-back.png",import.meta.url).href,
 field:new URL("../../docs/images/v1.6j/artwork-field.png",import.meta.url).href,
 alternate:new URL("../../docs/images/v1.6j/cosmetic-alternate.png",import.meta.url).href,
 pack:new URL("../../docs/images/v1.6j/artwork-pack.png",import.meta.url).href,
 booster:new URL("../../docs/images/v1.6j/booster-authoring.png",import.meta.url).href,
 limited:new URL("../../docs/images/v1.6j/limited-product.png",import.meta.url).href,
 promotion:new URL("../../docs/images/v1.6j/promotion-training.png",import.meta.url).href,
 publication:new URL("../../docs/images/v1.6j/release-review-training.png",import.meta.url).href,
 export:new URL("../../docs/images/v1.6j/portable-export-training.png",import.meta.url).href,
 gameplay:new URL("../../docs/images/v1.6j/gameplay-card-training.png",import.meta.url).href,
 expansion:new URL("../../docs/images/v1.6j/expansion-training.png",import.meta.url).href,
 schedule:new URL("../../docs/images/v1.6j/schedule-training.png",import.meta.url).href,
};
export const studioHelp:StudioHelpTopic[]=[
  {id:"Private capacity and casual choices",section:"Multiplayer safety",title:"Choose untimed casual play and review tested private capacity",image:trainingImages.multiplayerLab,imageAlt:"Private Laboratory participant and battlefield configuration",body:"Private play offers Casual — no time limits or timeouts. Its opening choices, turns and disconnected games stay saved until players explicitly finish them; timed private tests are a separate reviewed choice. Published multiplayer formats retain their own immutable participant, territory, deck and battlefield rules. A valid model or successful simulation does not establish browser or hosted capacity. Review the V1.7 Capacity and Owner Acceptance documents for measured fixtures and known limits. Only supported basic generalized abilities execute; unresolved advanced cards are rejected, while original Classic remains available. Private TEST access requires the existing operator's explicit reviewed configuration; it never enables public competition, real rewards, ratings or live payments."},
  {id:"Private observation and replay",section:"Multiplayer safety",title:"Manage invited spectators and protected match replays",image:trainingImages.spectator,imageAlt:"Actual disposable touch spectator view with concealed hands and a scrollable Classic board",body:"In Private play, choose Spectators, replay and safety beside a saved match. Every human independently chooses Allow invited spectators before the host can Invite public-only spectator with an explicit expiry. The recipient uses Your spectator invitations. Watch full replay navigates only the authorized own perspective or public information; opposing hands, deck order and hidden randomness remain concealed after completion. Withdraw my spectator consent, host revocation, expiration and canonical blocks stop new spectator reads. Public and delayed spectating remain unavailable. Studio diagnostics remain private developer tools."},
  {id:"Player safety and provisional ratings",section:"Multiplayer safety",title:"Review private reports and isolated rating fixtures",image:trainingImages.moderation,imageAlt:"Actual isolated administrator report review, retention hold and provisional fixture correction",body:"Administrators use Player safety and competition in the protected Administration application. Review restricted report opens bounded public evidence with audited access. Append private review and Append retention decision preserve history; a report is an allegation, not a finding. Retention hooks do not delete evidence. Isolated provisional rating fixtures require an explicit DEV/integration policy and actual verified human match result. They never change legitimate ratings, rewards, penalties, ownership or currency. Permanent competitive formulas, starting ratings, teams and seasons remain unapproved. Original trade moderation, blocking and optional invitation-notice mutes remain authoritative. No chat or messaging is introduced."},
  {
    id:"Multiplayer ruleset authoring",section:"Tactical Ruleset Editor",title:"Create and publish a private multiplayer format",
    body:"Use the existing editor and Publication Center. Private generalized formats currently use independent owned decks, sequential turns, supported basic influence and casual play without time limits or timeouts. Public competition, rewards and ratings remain disabled.",
    image:trainingImages.multiplayerRules,imageAlt:"Actual private ruleset and deck construction controls",
    steps:["Duplicate ruleset and give the experiment a name. Choose Configure multiplayer execution.","Review participants, teams, controller types, terrain, orientations and starting assignment. Suggest perimeter positions explicitly replaces geometry. Advanced topology and starting resources exposes the strict supported declaration; scripts and unsupported policies are rejected.","Use reviewed multiplayer declaration. Set exact or minimum/maximum deck size, opening hand, copy limits, Kindreds, acquisition collection IDs and individual restrictions. Exclude definitions with unsupported multiplayer mechanics when appropriate.","Save experimental ruleset, then Publish private ruleset revision. This immutable private revision is Laboratory evidence, not administrative publication.","Run a representative intended placement in Multiplayer policies laboratory and save it. In Publication Center explicitly select the tactical ruleset and Prepare saved workspace publication.","Run exact candidate laboratory regression and select its passing evidence. Coordinate any new Shop collection dependency using the same exact saved Shop draft.","Prepare coordinated release, Preview complete release dependencies and inspect the declaration. An administrator records separate approval and publishes or schedules the exact release.","Players inspect the published format in Private play, copy a saved deck into its ruleset and select compatible owned cards. Existing matches and original decks retain their references."]
  },
  {
    id:"Multiplayer laboratory",section:"Battlefield Sandbox",title:"Capture a multiplayer regression",
    body:"Multiplayer policies laboratory reuses the actual generalized engine and battle presentation. All cards, accounts and results in these fixtures are virtual. Privileged perspective switching and raw diagnostics remain private Studio tools.",
    image:trainingImages.multiplayerLab,imageAlt:"Actual isolated multiplayer Laboratory and participant perspective controls",
    steps:["Select a saved multiplayer declaration with a matching private revision. Choose representative construction for publication evidence; artificial overrides cannot approve a format.","Choose published acquisition membership or the exact private Shop draft used by the release. Suggest supported independent decks, review each virtual deck and the deterministic seed, then Create captured multiplayer scenario.","Open multiplayer battlefield. Preview each roster slot, make opening choices and execute legal actions with the normal card and tile controls.","Return to multiplayer laboratory controls and Capture current multiplayer position. Choose an intended legal placement, Capture multiplayer expected result, inspect assertions and Run multiplayer placement regression.","Save captured multiplayer scenario. Export multiplayer regression fixture for a separate artifact; a direct fixture import becomes an unsaved artificial copy. Complete Studio backups preserve immutable private history."]
  },
  {
    id:"Multiplayer simulations",section:"Match Simulator",title:"Simulate and inspect private multiplayer outcomes",
    body:"Multiplayer simulations drives every virtual slot using the shared observation-only baseline AI. Reports retain completed outcomes, work-budget stops, faults and cancellation. These observations neither establish network capacity nor authorize balance changes, ratings or rewards.",
    image:trainingImages.multiplayerSimulation,imageAlt:"Actual read-only private multiplayer diagnostic replay",
    steps:["Choose a saved multiplayer scenario, simulation count and bounded action budget. Repeat exact captured position preserves its seed and prelude.","For an initial fixture without construction actions, Vary initial private deals permits a new seed sequence. Starting-position comparisons additionally require deterministic-random assignment and create explicit artificial forks.","Run private multiplayer simulations. Inspect affiliation scores, participant power and card play observations. Stops and faults remain in the report.","Save private multiplayer report or export it. Open private multiplayer diagnostic replay for a verified example; step actions, jump to the final position and inspect permitted Studio perspectives.","Use Content Versions and Backups to export complete Studio backup, scenarios or reports. Import requires an explicit validated review and never grants player ownership."]
  },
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
    "body": "Create privately with the existing Card Editor. New permanent numbers are registered atomically only when an administrator publishes the exact reviewed release. Existing identities and mechanics cannot be silently replaced.",
    "steps": [
      "Choose Card Library ? Create card, or duplicate an existing definition into a new identity.",
      "Set the stable card identifier, permanent collectible number, set, expansion, name and Kindred. Use only supported placement, influence, abilities and evolution requirements.",
      "Upload original artwork, retain its master and explicitly review Artwork approval and Development status before Save card.",
      "In Publication Center select the card and Prepare saved workspace publication. Saving alone does not reserve its permanent number.",
      "Save a legal intended-action regression in Battlefield Sandbox, capture its expected result and run the exact candidate laboratory regression.",
      "Coordinate acquisition, explicit rarity and eligible formats; preview, approve and publish. Existing battles keep their snapshots."
    ],
    "image": trainingImages.gameplay,
    "imageAlt": "Verified disposable DEV interface: Create a permanent card"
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
    "body": "Design Kindreds and acquisition collections remain distinct. Prepare new gameplay cards privately, then coordinate their publication with the acquisition collection, rarity, offers and eligibility in one reviewed release. Founding free acquisition paths remain protected.",
    "steps": [
      "Prepare the exact gameplay/artwork candidate in Publication Center.",
      "Open Product and Collection Designer and Create draft from current settings.",
      "Open Collection membership and expansion drafts ? enter a new collection identity ? Create private collection.",
      "Review classification, acquisition and status; Choose collection membership visually from the prepared candidate.",
      "Configure explicit new-card rarities, products and Competitive eligibility draft. Validate and save draft.",
      "Select this Shop draft with the content candidate in Publication Center. Review and activate the complete release together."
    ],
    "image": trainingImages.expansion,
    "imageAlt": "Verified disposable DEV interface: Create an expansion collection"
  },
  {
    "id": "Artwork",
    "section": "Artwork Studio",
    "title": "Upload and package artwork",
    "body": "Import original PNG, JPEG, WebP or safe SVG files in Artwork Studio. Separate original masters are retained. Explicit production review and Publication Center make supported images available at runtime; portable ZIP export remains available for independent repository archives."
  },
  {
    "id": "Alternate art",
    "section": "Artwork Studio",
    "title": "Create a cosmetic",
    "body": "Cosmetic licenses remain separate from gameplay identities and power. Use implemented card backs, battlefields, alternate artwork or metallic, holographic and edge treatments. New artwork can be selected visually from the exact private publication candidate; unsupported animated effects stay drafts."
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
    "body": "Choose board dimensions, supported starting tokens, scoring and deck settings. Validate and save. Publish a new immutable testing revision; old revisions remain available. Classic retains its original two-participant executor. Configure multiplayer execution captures supported private teams, independent participants, topology and starting policies for the versioned generalized executor. Unsupported mechanics reject with reasons; authoring model sizes do not establish playable capacity."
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
    "body": "Create a shop draft from current settings. Choose Gold first-copy or sandbox premium booster. Set eligible pools, slot probabilities totaling 10000, depletion behavior, quantities, currency, price, schedule, limits and packaging reference. Run deterministic preview and diagnostics. Simulation grants nothing. Gold founding boosters preserve lifetime guaranteed-new acquisition.",
    "steps": [
      "Create a Shop draft in Product and Collection Designer. Choose a new product identity and Gold first-copy booster or another authorized supported purpose.",
      "Set the eligible collections/cards and each slot?s weights totaling 10000. Review duplicates, depleted-pool behavior, currency, price, quantities and purchase limits.",
      "Choose product artwork visually from the exact prepared packaging candidate.",
      "Run Validate and preview product draft and Simulate private booster draft. Candidate previews roll back and grant no cards or stock.",
      "Validate and save draft; include it with its packaging/content candidate in Publication Center.",
      "After exact administrator approval, publish. Players review exact purchase terms and can recover settled pack reveals from My settled packs."
    ],
    "image": trainingImages.booster,
    "imageAlt": "Verified disposable DEV interface: Create a booster"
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
    "body": "Create a new edition identity and choose an implemented gameplay/cosmetic component. Specify immutable lifetime maximum, numbering, cohort, exact components and reserved allocations. Configure availability, per-account limits, methods, tradeability, formats and artwork. Create a disabled linked shop draft for its price. All channels share the existing global ledger. Supply and serials cannot be recycled.",
    "steps": [
      "Open Limited Edition Workshop ? Create draft from current settings. Enter a new edition ID, select an implemented Edition template and Add private edition template.",
      "Review immutable lifetime issuance, numbering, exact components, ordinary/sandbox cohort and any reserved reward allocations. These promises lock on first publication.",
      "Set operational availability, supported distribution methods, account limits and permitted trading. Unsupported effects and future distribution services remain inactive.",
      "Configure a linked fixed-content Shop product with the exact edition identity and matching contents, quantity, currency and cohort. Save both drafts.",
      "For new cosmetics/editions, select the explicit Shop prerequisite in Publication Center: underlying cosmetics, edition, then final Shop all commit together.",
      "Review all prerequisites and approve/publish the exact release. Retirement stops future acquisition while existing ownership, original serials and lifetime issuance remain intact."
    ],
    "image": trainingImages.limited,
    "imageAlt": "Verified disposable DEV interface: Create a serialized edition"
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
    "section": "Publication Center",
    "title": "Validate, review and publish",
    "body": "Publication Center coordinates reviewed gameplay, artwork and the existing commercial publishers. Private preparation and rolled-back previews grant nothing. An administrator separately approves the exact checksum and activates the complete release. Routine publication needs no repository import, application rebuild or deployment.",
    "steps": [
      "Prepare an immutable private content/artwork candidate and applicable saved laboratory evidence.",
      "Select exact saved Shop, Limited, economy and commerce drafts. Include only explicitly reviewed prerequisite snapshots.",
      "Prepare coordinated release and inspect its permanent identities, artwork, before/after definitions, prices and availability.",
      "Preview complete release dependencies runs the real publishers in a transaction that is always rolled back. Correct blocked dependencies rather than bypassing them.",
      "An administrator records the Release approval reason, acknowledges the exact review and chooses Approve exact coordinated release.",
      "Choose Publish approved coordinated release or Activate approved availability. Review the saved receipt/history. Refresh the player catalog or navigate to the appropriate destination."
    ],
    "image": trainingImages.publication,
    "imageAlt": "Verified disposable DEV interface: Validate, review and publish"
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
  },
  {
    "id": "Card backs",
    "section": "Artwork Studio",
    "title": "Create a card back",
    "body": "A supported 3:4 portrait image is independent of gameplay rules and hidden card faces.",
    "steps": [
      "In Artwork Studio enter a distinct New artwork identity and choose Artwork purpose ? card-back.",
      "Import original artwork. Review the preserved master and optimized preview; set Artwork approval ? production.",
      "Validate source and runtime revision, then prepare the explicitly selected artwork in Publication Center.",
      "In Product and Collection Designer create a Card-back product. Select its cosmetic definition, choose the exact image visually, set its reviewed status and availability, then save the private Shop draft.",
      "Coordinate the image and Shop draft in Publication Center. Preview, separately approve and publish.",
      "After ordinary acquisition, use Customization ? Card back ? Save appearances. Opponent hidden information remains concealed."
    ],
    "image": trainingImages.back,
    "imageAlt": "Verified disposable DEV interface: Create a card back"
  },
  {
    "id": "Battlefields",
    "section": "Artwork Studio",
    "title": "Create a battlefield",
    "body": "Battlefield images remain cosmetic and do not change tile geometry, ownership or scoring.",
    "steps": [
      "Choose a new artwork identity and Artwork purpose ? battlefield. Import and inspect the original and optimized image.",
      "Explicitly approve production artwork and validate the immutable revision.",
      "Prepare the artwork candidate in Publication Center. Create a Battlefield product and select its exact image in the matching cosmetic definition.",
      "Validate/save and coordinate the artwork and acquisition configuration. Review and publish the complete release.",
      "After acquisition choose Customization ? Battlefield ? Save appearances. Verify the image in an actual battle.",
      "Always use the neutral battlefield remains available in Presentation settings; fallback and reduced-motion preferences remain supported."
    ],
    "image": trainingImages.field,
    "imageAlt": "Verified disposable DEV interface: Create a battlefield"
  },
  {
    "id": "Alternate illustration",
    "section": "Artwork Studio",
    "title": "Create alternate creature artwork",
    "body": "Alternate artwork preserves the permanent card identity, printed mechanics and ownership quantities.",
    "steps": [
      "Choose Artwork purpose ? alternate-art and import an independent original illustration with 3:4 portrait proportions.",
      "Review production approval, source master and immutable runtime revision.",
      "Prepare the artwork in Publication Center; create an Alternate artwork product in Product and Collection Designer.",
      "Use the visual underlying-card selector and exact cosmetic artwork revision. Do not edit card statistics or replace its permanent ID.",
      "Save the Shop draft, coordinate it with the image candidate and conduct exact administrator review/publication.",
      "Acquire the license and choose My alternate artwork ? Equip artwork. Inspect collection, hand, battlefield and saved preferences."
    ],
    "image": trainingImages.alternate,
    "imageAlt": "Verified disposable DEV interface: Create alternate creature artwork"
  },
  {
    "id": "Packaging",
    "section": "Artwork Studio",
    "title": "Create booster packaging",
    "body": "Packaging is a product image, separate from the executable booster definition and its probabilities.",
    "steps": [
      "Enter a new artwork identity in Artwork Studio and select Artwork purpose ? booster.",
      "Import original artwork and inspect the product preview. Preserve the separate original master.",
      "Record production approval and Validate source and runtime revision.",
      "In Publication Center include explicitly production-approved Artwork Studio library revisions and prepare the private candidate.",
      "In the booster?s Product artwork section use the visual selector for that exact identity/revision.",
      "Coordinate packaging and the saved booster draft, then preview, review, approve and publish. Portable export retains the original source."
    ],
    "image": trainingImages.pack,
    "imageAlt": "Verified disposable DEV interface: Create booster packaging"
  },
  {
    "id": "Promotional rewards",
    "section": "Reward and Promotion Designer",
    "title": "Prepare a promotional reward",
    "body": "Only administrators edit reward policy. Preparing a private draft never grants assets or fabricates an approval.",
    "steps": [
      "Open Reward and Promotion Designer and create a draft from current settings.",
      "Open Achievement, challenge and promotion authoring. Create a reusable reward bundle and review integer currencies, XP, mastery, card modes and supported entitlements.",
      "For limited rewards choose the exact already configured reserved allocation; every channel shares lifetime supply.",
      "Create a private promotion, select its bundle, review its UTC availability and any mastery Kindred. New promotions start disabled.",
      "Validate and save draft. Coordinate dependent Shop/edition drafts before final economy publication.",
      "An administrator explicitly reviews enabling and availability before approval/publication. Tutorial and other one-time reward provenance remain protected."
    ],
    "image": trainingImages.promotion,
    "imageAlt": "Verified disposable DEV interface: Prepare a promotional reward"
  },
  {
    "id": "Scheduling",
    "section": "Publication Center",
    "title": "Schedule an approved release",
    "body": "Schedules survive restarts and activate idempotently using authoritative server time.",
    "steps": [
      "Prepare the complete private release and its exact dependencies.",
      "Set Approved availability time (your local time; blank for immediate). Review the displayed time and target environment.",
      "Preview dependencies, record the exact approval reason and separately approve the release.",
      "Choose Activate approved availability. Confirm scheduled status in Release history.",
      "The server rechecks dependencies and the approving administrator when due. Review the published receipt or an explicit failure.",
      "Cancel uncommitted release before activation when needed. A changed dependency needs a fresh reviewed release; copying a database does not activate its source schedules."
    ],
    "image": trainingImages.schedule,
    "imageAlt": "Verified disposable DEV interface: Schedule an approved release"
  },
  {
    "id": "Content backup",
    "section": "Publication Center",
    "title": "Export and back up content",
    "body": "Portable content archives and full operational backups serve different purposes.",
    "steps": [
      "Review the coordinated release and Export coordinated content and artwork dependencies. This includes original masters and existing artwork referenced by its acquisition configuration; the standalone revision export remains available.",
      "Export configuration plan from the coordinated release. Keep both files in the approved backup location.",
      "Content Versions and Backups also retains private workspace/version exports; download a private backup before recovery/import.",
      "At a destination import the portable ZIP and configuration plan as fresh private drafts, select local references, then perform a new local administrator review.",
      "Content promotion does not transfer accounts, balances, ownership or issued serial histories. Published edition configuration imports require the destination?s existing lifetime history; restore verified history rather than recreating supply.",
      "Use the existing verified operator database/source backup and isolated restoration process for complete disaster recovery. Test restoration before relying on a backup."
    ],
    "image": trainingImages.export,
    "imageAlt": "Verified disposable DEV interface: Export and back up content"
  }
];
