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
| V1.7A §1 complete engine dependency map | Implemented; final gate pending | `V1.7A-ENGINE-AUDIT.md`: engine, ownership/territory, targeting, turns, scoring, AI, projections, SQL/decks/replay, shared tools and rewards |
| V1.7A §§2–4 general model, future configurations, compatibility | Implemented; final gate pending | `V1.7A-MULTIPLAYER-ARCHITECTURE.md`; private versioned variable model, preserved legacy engines/records, required configurations and explicit capacity boundary |
| V1.7A §§5–7 shared Studio/decks/networking integration | Implemented; final gate pending | Shared integration/network membership/revision/privacy/recovery design; private exact/range/copy/collection/owned inspection reuses canonical identity and format services; live integration remains future work |
| V1.7A §8 owner decisions | Documented; unresolved | `V1.7A-OWNER-DESIGN-DECISIONS.md`; all gameplay choices retained for review, private references confer no approval |
| V1.7A §9 foundations/2,4,6,10,20 model validation | Focused pass; final gate pending | 54 cases including required sizes, 24-participant raised-budget model, invalid references/budgets, privacy boundary and Classic replay/validator parity; model coverage is not playable capacity |
| Later authorized assignments through V1.7Q | Queued; awaiting briefs | Save each supplied brief verbatim, audit reuse, implement/validate/document/commit sequentially; stop after Q |
