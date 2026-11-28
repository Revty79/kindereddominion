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
| J.1 §6 portable exports, masters and reviewed import | Partial final acceptance | Original importer retained; recovered independent-database browser promotion; coordinated dependency export/edition-history guards uncommitted |
| J.1 §7 persistence and updater integrity | Partial final acceptance | J.1/J.2 exact-commit operator CI; recovered J.3 app/DB restarts and verified 140-table restore; J.3 paired committed-source backup/CI pending |
| J.1 §8 compiled browser/PostgreSQL regression | Verified J.1 checkpoint | `80719ae` CI 46171258694; final cross-phase regression pending |
| J.2 §1 ten-stage guided review | Verified checkpoint; recovered integrated pass | Existing Publication Center, RuntimePublishing, Laboratory, PublicationDesign and administrator approvals |
| J.2 §2 acquisition destinations | Verified checkpoint | Existing shop/economy/limited configuration editors; future tournaments/physical redemption remain unavailable; reward drafts grant nothing |
| J.2 §3 coordinated dependencies and atomic activation | Verified checkpoint | `publication-center`, `release-plan`, transactional configuration publishers; failure/concurrency/retry cases |
| J.2 §4 commercial approvals/founding safeguards | Verified checkpoint | Existing shop/economy/commerce/limited publishers, safe previews; private candidate preview enhancement in interrupted J.3 |
| J.2 §5 cosmetics in actual gameplay and sessions | Recovered pass | Commercial acceptance cases cover back, battlefield, alternate illustration, edge treatment, concealment, equipment/restart |
| J.2 §6 durable approved schedules and cancellation | Verified checkpoint; recovered browser pass | Server timestamps, persisted releases, idempotency, dependency/failure checks; scheduled activation after service restart |
| J.2 §7 history and safe future-acquisition retirement | Verified checkpoint | Release events/approvals and separately reviewed retirement; existing ownership/equipment/issued history retained |
| J.2 §8 immediate player availability / pinned active matches | Verified checkpoint; recovered pass | Runtime catalog refresh, ordinary acquisition/deck/battle, persisted immutable match versions |
| J.3 §1 complete new card journey | Recovered pass | Six compiled center cases; no intermediate repository import/build/deployment |
| J.3 §2 all nine commercial journeys | Recovered pass | Seven commercial cases plus scheduled center case; original synthetic art, ordinary accounts and actual engine battle |
| J.3 §3 pending-purchase explanation and recovery | Partial — newly supplied requirement | Audit existing Shop operation persistence/quotes/receipts first; implement banner/resume/safe cancellation/expiration/recovery and compiled interruption/retry cases |
| J.3 §4 future five-card tester recognition | Recovered pass | Existing recognition/award provenance and concurrent disposable five-component reserved bundle; no official cards created or granted |
| J.3 §5 security, founding identities and broad regression | Verified locally | Full 436 PostgreSQL, 1,239 unit and 108 compiled browser cases pass; deterministic synthetic outcome fixture and presentation edit race corrected; policies/assertions/time budgets retained |
| J.3 §6 restart/update/backup/promotion/updater | Partial final acceptance | 140 tables/5,636 rows preserved in isolated restoration; 16 artwork/master pairs, 7 drafts, 4 content publications, 4 releases; source untouched; paired committed-source backup and exact-commit CI pending |
| J.3 §7 twelve searchable illustrated workflows | Recovered pass | Existing `StudioHelp`, `help.ts`, `DEVELOPER-STUDIO-GUIDE.md`, twelve screenshots and 10 compiled authoring cases; ordinary access denied |
| J.3 delivery/builds/preservation/CI | Local verification complete; final gate pending | Validation, owner acceptance, illustrated guide, matrix and ledger updated; all builds/isolation checks pass; initial CI failed one participation fixture; shared request-scoped entropy correction passes 29 affected cases; new commit/paired source backup/CI before A |
| V1.7A §1 complete engine dependency map | Queued | Audit binary/two-side assumptions across engine, projection, replay, services and rewards after J.3 |
| V1.7A §§2–4 general model, future configurations, compatibility | Queued | Document versioned strategy; preserve Classic Duel and history; do not approve future formats |
| V1.7A §§5–7 shared Studio/decks/networking integration | Queued | Reuse registry, ruleset, deck ownership and publication services; private foundation only |
| V1.7A §8 owner decisions | Queued | Preserve all listed unresolved policies explicitly; provisional private fixtures only |
| V1.7A §9 foundations/2,4,6,10,20 model validation | Queued | Model coverage must not be called playable capacity; all unfinished execution paths private |
| Later authorized assignments through V1.7Q | Queued; awaiting briefs | Save each supplied brief verbatim, audit reuse, implement/validate/document/commit sequentially; stop after Q |
