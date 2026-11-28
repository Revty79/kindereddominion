# Original tester roster, backup and reconciliation

V1.6I.13, 2026-11-28. The roster is private administrative data. This delivery issues no Founder cards and makes no automatic eligibility decisions about real people.

## Eligibility and evidence

Use Administration / Developer Studio **Limited Editions > Tester recognition** as an administrator. An invitation, message, or proposed display name alone is insufficient: review evidence that the original person actually registered and met the owner's testing criteria. Record a stable recognition key, display reference, registration/eligibility evidence and a private reason. The system requires a real registered active account before approving recognition. A prospect may remain unverified until evidence exists. Never invent historical registration, participation, approvals or awards.

Inspect a roster entry's private review history before approving, revoking, importing or reconciling it. The inspection route is administrator-only; ordinary players and developer accounts cannot read it. Reasons and review/award histories remain auditable. A currently bound account cannot silently be replaced by another account.

## Portable export version 2

The private recognition export includes the recognition key, cohort and evidence reference, an opaque original account UUID (`accountReference`), eligibility status and historical award markers. `source_account_ref` preserves that UUID independently of the current account foreign key. Migration `1798300000000_tester_account_reference.cjs` backfills the reference only from an actual existing linked player; no prospective person is fabricated.

It contains no password, email, session, payment credential, player inventory or card grants. The opaque UUID and evidence are still private personal references: keep exports in access-controlled encrypted backups, outside Git and public reports. Export schema 1 remains importable; it has no original account reference. Schema 2 exports require the explicit UUID-or-null field and strict validation.

Imports preserve original references and historical award markers but deliberately remain **unverified and unlinked**, even if a matching UUID happens to exist. The archive reference never authorizes sign-in or account matching. Restore the full database to recover complete event history; a portable export is a reconciliation aid, not a substitute for the database backup.

## Before any future TEST reset

1. Obtain a current, verified full database/source backup using `sudo kindred-backup`; retain its private receipt and isolated restoration proof.
2. Privately inspect registered original testers; create/review the roster from actual evidence. Do not equate invitation creation with registration.
3. Download the current private tester recognition export. Preserve its checksum and a second encrypted copy separately from the server. Preserve original registration/review evidence and the full audit history in the verified database archive.
4. Preserve limited-edition issuance, serials, supply promises, quotas, historical awards and configuration versions with the same archive. Do not re-create a previously issued edition with a restarted serial counter.
5. Follow [fresh TEST installation](FRESH-TEST-INSTALLATION.md); this session does not execute a reset.

## Reconcile a returning original tester

After the owner separately authorizes a clean TEST reset, import the private roster through the existing reviewed administrator UI. A returning person registers a new account normally. Inspect the archived account reference and evidence, verify identity through the owner's trusted process, and explicitly approve/link that real new account. The original archived UUID remains intact alongside the new current account binding. Retain a reason for the decision; don't match solely on a reused username.

Historical award markers survive export/import and reconciliation. A prior award remains a prior award when the person's current account changes; retrying an issuance cannot create another serialized asset. Concurrent requests retain the existing transactional uniqueness and supply checks. Any future five-Founder-card recognition distribution still requires the separately approved edition, eligibility and issuance policy. **No such distribution is performed here.**

## Restoration and validation

Restore the full archive to a separate isolated database first; verify checksums, migration ledger, original row/column preservation, inventory and financial reconciliation, roster/history and edition serial uniqueness. Never restore an old dump over a newer active database. Review differences before an owner-authorized cutover.

Regression coverage uses actual PostgreSQL 18: invitation-only rejection, registered evidence, administrator-only history, cross-role/origin rejection, schema 1 compatibility, schema 2 strictness, conflict/corrupt atomic rejection, explicit reconciliation to a new account, immutable current binding, disabled-account rejection, historical award deduplication, and service-restart persistence. Synthetic fixtures are not an original-tester roster and confer no real entitlement.
