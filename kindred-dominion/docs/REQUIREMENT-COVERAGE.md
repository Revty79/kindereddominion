# Requirement coverage matrix

Status terms: **verified checkpoint** has committed implementation and exact-commit
CI; **recovered pass** identifies preserved local evidence requiring final source
validation; **partial** has outstanding work; **queued** is not started. Local passes still require the final commit/CI gate.
Hosted owner acceptance is pending separately throughout. See the
[progress ledger](DEVELOPMENT-PROGRESS.md) and exact supplied briefs in `briefs/`.

| Requirement | State | Implementation reused / evidence / remaining work |
| --- | --- | --- |
| J.1 §1 architecture audit | Verified checkpoint | `V1.6J-PUBLICATION-ARCHITECTURE.md`; `catalog`, `runtime-publication`, `configuration`, artwork registry and operator infrastructure |
| J.1 §2 supported runtime definitions, Kindreds, collections and artwork purposes | Verified checkpoint; integrated recovered pass | Existing Studio authoring, immutable catalog and runtime assets; six direct-publication and seven commercial browser cases; no engine development implied |
| J.1 §3 permanent identity registration, retired namespaces and concurrency | Verified checkpoint | Registry constraints/transaction lock and `runtime-publication.integration.ts`; no parallel registry |
| J.1 §4 immutable revisions, approvals, checksums and historic snapshots | Verified checkpoint; strengthened J.3 persisted-state assertion | Versioned catalog/asset revisions, `release-integrity`, real stored match/record comparison |
| J.1 §5 private authoring, administrative publication, upload validation | Verified checkpoint | Existing auth/CSRF, safe bounded importer/image validation, runtime-publication/native/browser cases; no command or filesystem execution endpoint |
| J.1 §6 portable exports, masters and reviewed import | Verified checkpoint | Original importer retained; independent-database browser promotion; coordinated dependency export and edition-history guards committed in J.3 |
| J.1 §7 persistence and updater integrity | Verified checkpoint | Accepted `5650054`, CI 46189393801; paired committed-source backup, isolated full-column restore and original-source preservation verified |
| J.1 §8 compiled browser/PostgreSQL regression | Verified checkpoint | J.1 `80719ae` CI 46171258694 and accepted cross-phase J.3 regression |
| J.2 §1 ten-stage guided review | Verified checkpoint; recovered integrated pass | Existing Publication Center, RuntimePublishing, Laboratory, PublicationDesign and administrator approvals |
| J.2 §2 acquisition destinations | Verified checkpoint | Existing shop/economy/limited configuration editors; future tournaments/physical redemption remain unavailable; reward drafts grant nothing |
| J.2 §3 coordinated dependencies and atomic activation | Verified checkpoint | `publication-center`, `release-plan`, transactional configuration publishers; failure/concurrency/retry cases |
| J.2 §4 commercial approvals/founding safeguards | Verified checkpoint | Existing shop/economy/commerce/limited publishers, safe previews; private candidate preview enhancement in interrupted J.3 |
| J.2 §5 cosmetics in actual gameplay and sessions | Verified checkpoint | Commercial acceptance cases cover back, battlefield, alternate illustration, edge treatment, concealment, equipment/restart |
| J.2 §6 durable approved schedules and cancellation | Verified checkpoint; recovered browser pass | Server timestamps, persisted releases, idempotency, dependency/failure checks; scheduled activation after service restart |
| J.2 §7 history and safe future-acquisition retirement | Verified checkpoint | Release events/approvals and separately reviewed retirement; existing ownership/equipment/issued history retained |
| J.2 §8 immediate player availability / pinned active matches | Verified checkpoint; recovered pass | Runtime catalog refresh, ordinary acquisition/deck/battle, persisted immutable match versions |
| J.3 §1 complete new card journey | Verified checkpoint | Six compiled center cases; no intermediate repository import/build/deployment |
| J.3 §2 all nine commercial journeys | Verified checkpoint | Seven commercial cases plus scheduled center case; original synthetic art, ordinary accounts and actual engine battle |
| J.3 §3 pending-purchase explanation and recovery | Verified checkpoint | Six compiled recovery cases: prominent notice, resume/cancel, real expiry/fresh quote, persisted-before-submit, lost request/response, legacy uncertainty, storage failure and stale-tab protection; original receipt/idempotency architecture |
| J.3 §4 future five-card tester recognition | Verified checkpoint | Existing recognition/award provenance and concurrent disposable five-component reserved bundle; no official cards created or granted |
| J.3 §5 security, founding identities and broad regression | Verified checkpoint | 436 PostgreSQL, 1,239 unit and 108 compiled browser cases pass; all 57 operator cases on Ubuntu; no policies/assertions/time budgets weakened |
| J.3 §6 restart/update/backup/promotion/updater | Verified checkpoint | Original 140-table/5,636-row preservation; accepted source archive 140 tables/2,366 rows, six artwork/master pairs, three publications/releases; isolated source unchanged and bundle verified |
| J.3 §7 twelve searchable illustrated workflows | Verified checkpoint | Existing `StudioHelp`, `help.ts`, `DEVELOPER-STUDIO-GUIDE.md`, twelve screenshots and 10 compiled authoring cases; ordinary access denied |
| J.3 delivery/builds/preservation/CI | Verified checkpoint | `5650054`, exact CI 46189393801; all builds/isolation, paired archive, release eligibility accepted; initial failed CI retained, common request-entropy fixture correction verified |
| V1.7A §1 complete engine dependency map | Verified checkpoint | `39ba309`, CI 46192535126; engine, ownership/territory, targeting, turns, scoring, AI, projections, SQL/decks/replay, shared tools and rewards |
| V1.7A §§2–4 general model, future configurations, compatibility | Verified checkpoint | Private versioned variable model, preserved legacy engines/records, required configurations and explicit capacity boundary; paired exact-source preservation verified |
| V1.7A §§5–7 shared Studio/decks/networking integration | Verified checkpoint | Shared integration/network membership/revision/privacy/recovery design; private exact/range/copy/collection/owned inspection reuses canonical identity and format services; live integration remains future work |
| V1.7A §8 owner decisions | Documented; unresolved | `V1.7A-OWNER-DESIGN-DECISIONS.md`; all gameplay choices retained for review, private references confer no approval |
| V1.7A §9 foundations/2,4,6,10,20 model validation | Verified checkpoint | 54 focused cases, 1,293 units, 436 native PostgreSQL and 57 Ubuntu operator cases; model coverage is not playable capacity |
| V1.7B–C §1 participant/team/versioned model | Verified checkpoint | `f9315c3`, exact CI 46202806235; frozen initialization, explicit relationships, versioned commands/events and unchanged Classic bridge |
| V1.7B–C §§2–3 topology/orientation/start assignment | Verified checkpoint | Connected topology, blocked/owned/token validation, eight transforms, registration/random/seed/admin interfaces, explicit player-selection rejection and active-roster lock |
| V1.7B–C §4 real Deck Builder | Verified checkpoint | Variable sizes/openings/copy/collection/ownership, immutable binding, copy without source mutation, offline/server recovery; real seven-card exchange/replay and lower-storage-budget restart preserve accepted hand |
| V1.7B–C §5 shared ruleset validation | Verified checkpoint | Shared player/server/Studio/AI/lab/simulation validator; original format/limited/ownership services retained; unsupported execution rejects |
| V1.7B–C §6 representative configurations | Verified model checkpoint | 2/4/6/10/20 roster and six board sizes; variable hands and 120/250-card storage; no playable capacity claim |
| V1.7B–C §7 preservation/delivery | Verified checkpoint | 1,339 units, 442 native, 57 Ubuntu operator cases; five distinct compiled journeys; all builds/isolation. Final paired exact-source restore preserves 140 tables/15,245 rows, 22 bound decks, 250-card storage and three pinned matches; A upgrade preserves six runtime/master pairs. Failed/superseded receipts retained separately |
| V1.7D–E §§1–3 authority/privacy/persistence | Verified checkpoint | Accepted `0a90967`, exact CI 46210511122; original Classic engine, explicit actors/revisions, atomic receipts, frozen roster/decks, filtered projections and public-appearance history; native concurrency/restart/security cases |
| V1.7D–E §§4–5 lobbies and actual two-account play | Verified checkpoint | Accepted `0a90967`; three distinct compiled journeys: desktop/touch completion, lost-response restart/tab recovery, storage/offline/session recovery; independent authenticated ordinary accounts, genuine signed replay and one private result |
| V1.7D–E §6 security/delivery | Verified checkpoint | Accepted `0a90967`, exact CI 46210511122 and paired source restoration; 453 native, 1,344 unit, 19 distinct compiled browser cases; 55 operator passes/two Windows skips; builds/types and isolation pass. `V1.7DE-NETWORKING.md` protocol, authorization matrix and instructions; public activation disabled |
| V1.7F–H §§1–2 social/privacy/queues | Verified checkpoint | Accepted `34dbfe7`, exact CI 46219639202; Canonical blocks, private notifications, reviewed friend/invite workflows, minimal profiles, atomic owned-deck queue acceptance, timing buckets, races/cancellation/history |
| V1.7F–H §§3–4 lifecycle/results and owner casual instruction | Verified checkpoint | Accepted `34dbfe7`, exact CI 46219639202; Untimed casual default with no automatic outcomes; optional captured timed fixture, restart-paused deadlines, durable exact retries, explicit reviewed forfeit, immutable partial-engine provenance, no legitimate rewards/ratings/penalties |
| V1.7F–H §5 validation/delivery | Verified checkpoint | Accepted `34dbfe7`, exact CI 46219639202 and paired source/cold-database/browser restoration; 1,349 units, 474 native cases/42 files, 27 distinct compiled cases, 55 operator passes/two Windows skips, all builds/types; schema-39 column-preserving upgrades; illustrated milestone instructions |
| V1.7I–K executable teams/FFA and full Classic preservation | Accepted checkpoint | `3d73953`, exact CI 46233208300; actual 4/6/10-account and human/AI browser matches, complete results, strict replay and paired cold preservation; 114 advanced definitions explicitly rejected by generalized execution |
| V1.7L shared ruleset authoring/laboratory/publication | Accepted checkpoint | `d80599c`, exact CI 46244290569; 1,496 units, 498 PostgreSQL cases, 58 Ubuntu operators, 27 compiled cases, immutable browser-authored release and lower-admission historical reads; paired exact-source restore |
| V1.7M–O results, observations, replay and safety | Verified checkpoint | `f9ab2c2`, exact CI 46252905095; additive migration 41, shared verified results, consensual public-only spectating, protected replay, bounded reports/admin review and isolated fixture corrections; 1,514 units, 503 PostgreSQL cases and 58 Ubuntu operators; paired source/data/artwork and cold recovery pass |
| V1.7P–Q capacity and private TEST preparation | Local technical acceptance complete; exact-main CI remains the release authority | Seven measured browser workloads/eight completed matches, six deterministic simulation workloads and dense original Classic diagnostic; guarded reviewed TLS TEST opt-in; exact-version response hint; no raised request limits; evidence classes and configurable guards documented |
| V1.7P–Q preservation and readiness | Local technical acceptance complete; exact-main CI remains the release authority | Fresh installation, rich commerce/trading/synthetic recognition upgrades, paired runtime masters/rulesets/safety restoration, fifteen-database cold verification and actual DEV 22-to-41 preservation; 1,526 units, 505 PostgreSQL cases and seven build/type steps; V1.8 contracts only |


## V1.7 final acceptance tracking

M-O is accepted at `f9ab2c2d5575b7d327520b203012769da77444c2`, exact CI
46252905095. P-Q local acceptance is complete; exact release CI/updater status is
recorded in the final handoff and generated private CI receipt. Details are in
[the final validation ledger](V1.7-VALIDATION.md),
[capacity evidence](V1.7-CAPACITY.md), [owner acceptance](V1.7-OWNER-ACCEPTANCE.md)
and [V1.8 readiness contracts](V1.8-TOURNAMENT-READINESS.md). Larger model validation
is separate from actual browser execution. No public, ranked, commercial or hosted
activation is inferred. Development stops after Q.
