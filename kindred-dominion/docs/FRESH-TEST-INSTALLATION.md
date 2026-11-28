# Fresh installation rehearsal and future TEST reset

2026-11-28, V1.6I.13. The completed rehearsal uses a newly created, registered PostgreSQL 18 **integration** database on the owned loopback-only cluster. It does not reset normal DEV, hosted TEST, production, or another application. Hosted execution remains with the owner and Ember.

## Repeat the isolated Windows rehearsal

From `D:\kindereddominion\kindred-dominion` with the existing isolated cluster running:

```powershell
node scripts/pg-isolate.mjs create-db
# Copy the environmentFile printed above exactly; do not use server/.env.local.
$env:KINDRED_ENV_FILE = '.local/v1.3d/kd_test_<new-id>.env'
npm run db:migrate
npm run db:seed
npm run backend:build
npm run build:player
npm run build:control
npm run build
node node_modules/tsx/dist/cli.mjs scripts/validate-v16-browser.mts --env $env:KINDRED_ENV_FILE --only=fresh-installation
```

The placeholder must be replaced with the actual newly printed file. The harness verifies the registered cluster, token, role, database and non-5432 port before starting owned services. The seven-case suite requires zero players and zero active configurations, seeds all 150 permanent cards, registers an administrator through the player UI and promotes that synthetic account through the compiled trusted CLI. It publishes Shop, Economy, Starters, Trading, Limited and disabled Commerce through guided setup in the real dependency order. Its explicit starter approval is labelled **isolated DEV fixture only**, not a real hosted owner approval. Five ordinary accounts each receive the approved 30-identity/40-copy starter policy, save a legal 15-card custom deck and complete a legitimate rewarded match. All services stop after the run. A failed target is preserved; repeat against a new database rather than resetting it.

For manual isolated play, select a new registered environment file, migrate/seed it, then run `npm run dev:all` and open `http://127.0.0.1:5173`. Use the API port from that private file. The general DEV launch may otherwise select the owner's existing `server/.env.local`; keep `KINDRED_ENV_FILE` explicit when testing an isolated installation. Never paste secrets into terminal commands or reports.

## Ordinary hosted updates remain one command

```bash
sudo kindred-update
```

No routine reinstallation, SHA, GitHub login, manual approval or separate rehearsal is introduced. Exact-commit CI, the fixed TEST identity, verified self-update, read-only/networkless validation, backup, isolated restoration/migration rehearsal, preservation comparison, health and recovery safeguards remain in force. Production and live payments remain disabled. See [operations](V1.5-OPERATIONS.md) and [PostgreSQL prerequisites](V1.5A-POSTGRES-REHEARSAL.md).

## Future clean hosted TEST reset: separate owner authorization required

**Do not execute this procedure as part of an update.** It intentionally starts a new TEST population. Obtain explicit approval of the exact target, archive name, downtime, tester reconciliation and limited-edition policy first. This session has not connected to homeserver and has not executed these commands there.

The accepted operator target is homeserver / `10.0.0.242`, local PostgreSQL 18 port 5432, database **`kindred_dominion_test`**, migration role **`kindred_test_migrator`**, runtime role **`kindred_test_runtime`**. Stop if current private operator configuration, both private environment files, PostgreSQL identity and `kd.environment_guard` disagree. Do not adapt TEST policies to a production database. Secrets stay in `/etc/kindred-dominion/test/backend.env` and `migrations.env`; never source or print them.

### 1. Preserve evidence before downtime

1. Deploy an eligible validated release normally, then run `sudo kindred-status` and record its healthy exact SHA and database identity privately.
2. Follow [tester preservation](ALPHA-TESTER-PRESERVATION.md): export the private roster, preserve registered-tester evidence, original account references, review history and historical award markers. Do not issue Founder cards.
3. Download saved active configuration documents/digests/approvals and required Studio backups. Preserve committed original artwork and runtime revisions through the paired source bundle. Keep private source material outside Git.
4. Run `sudo kindred-backup`. Require the command's completed verified backup receipt and isolated restoration proof, not merely a dump filename. Retain checksum-verified `database.dump`, snapshot, source bundle, selected image/revision receipts and encrypted private environment backup. Make a second private off-server copy.
5. Preserve the complete global edition ledger: definitions, caps, issued/retired serials, allocations, transfers and awards. A clean database must not restart an already issued edition's counters. There is no standalone importer for a partial historical edition ledger. Either retain/restore the authoritative complete ledger through a separately reviewed preservation operation, or leave old editions disabled and use distinct explicitly approved TEST-only edition identities. Reusing an existing edition namespace without its full history is blocked.

### 2. Stop writers and archive, without deleting data

Run `sudo kindred-stop`, verify no application/maintenance/administrative writers remain, and arrange exclusive DBA control. Hold `/srv/kindred-dominion/state/operator.lock` using `flock` during the manual cutover; do not invoke a permanent operator command while holding that same lock. If any other process writes this database, stop and identify it. Never terminate unrelated database sessions.

The owner must choose a unique, approved archive name such as `kindred_dominion_test_preserved_20261128T150000`. Validate the name and retain it in a private reset receipt. The following example is deliberately a **manual future operation** using the maintenance database, not the database being renamed:

```bash
sudo -i
exec 9>/srv/kindred-dominion/state/operator.lock
flock -n 9 || exit 1
# Replace only with the separately owner-approved unused archive name.
archive=kindred_dominion_test_preserved_20261128t150000
[[ "$archive" =~ ^kindred_dominion_test_preserved_[a-z0-9_]+$ ]] || exit 1
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d postgres -v archive="$archive" <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_database WHERE datname='kindred_dominion_test')
     OR EXISTS (SELECT FROM pg_stat_activity WHERE datname='kindred_dominion_test')
  THEN RAISE EXCEPTION 'Expected TEST database missing or clients remain; stop before archive'; END IF;
END $$;
SELECT format('ALTER DATABASE %I ALLOW_CONNECTIONS false', 'kindred_dominion_test') \gexec
SELECT format('ALTER DATABASE %I RENAME TO %I', 'kindred_dominion_test', :'archive') \gexec
CREATE DATABASE kindred_dominion_test OWNER kindred_test_migrator TEMPLATE template0 ENCODING 'UTF8';
REVOKE ALL ON DATABASE kindred_dominion_test FROM PUBLIC;
GRANT CONNECT ON DATABASE kindred_dominion_test TO kindred_test_migrator,kindred_test_runtime;
SQL
```

The archive cannot be reused or dropped. A rename failure leaves the old database preserved; if connections were disabled, a trusted DBA may re-enable **that exact existing database** after reviewing the failure. Never issue `DROP DATABASE`, `pg_restore --clean`, a hosted `reset-dev`, or a broad session-termination command. PostgreSQL requires a maintenance connection and appropriate ownership/DBA privileges for [database rename and connection controls](https://www.postgresql.org/docs/18/sql-alterdatabase.html).

### 3. Initialize with the already installed pinned maintenance image

Keep the application stopped and the manual lock held. In the same root shell, derive only non-secret values from existing private receipts; do not fetch an arbitrary branch or run mutable source as root:

```bash
state=/srv/kindred-dominion/state
repo=/srv/kindred-dominion/source/repository
private=/etc/kindred-dominion/test
app=$(python3 -c 'import json; print(json.load(open("/srv/kindred-dominion/state/current.json"))["applicationDir"])')
rev=$(python3 -c 'import json; print(json.load(open("/srv/kindred-dominion/state/current.json"))["revision"])')
content=$(python3 -c 'import json; print(json.load(open("/etc/kindred-dominion/test/operator.json"))["publishedContent"])')
[[ "$rev" =~ ^[a-f0-9]{40}$ && -f "$state/images-$rev.json" && -f "$app/compose.yaml" ]] || exit 1
export KINDRED_REVISION="$rev" KINDRED_PORT=18083 KINDRED_BIND=127.0.0.1
export KINDRED_BACKEND_ENV_FILE="$private/backend.env"
export KINDRED_MIGRATION_ENV_FILE="$private/migrations.env" KINDRED_CONTENT_ID="$content"
dc() { docker compose --project-name kindred-dominion --env-file "$repo/kindred-dominion/.env" -f "$app/compose.yaml" -f "$private/compose.network.yaml" -f "$state/images-$rev.json" "$@"; }
cd "$app"
dc --profile maintenance run --rm --no-deps maintenance migrate --allow-environment=test
dc --profile maintenance run --rm --no-deps maintenance seed --source-archive --allow-environment=test
dc --profile maintenance run --rm --no-deps maintenance seed --source-archive --activate "--file=src/content/published/$content.json" --allow-environment=test
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d kindred_dominion_test <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA kd TO kindred_test_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA kd TO kindred_test_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA kd TO kindred_test_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE kindred_test_migrator IN SCHEMA kd GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO kindred_test_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE kindred_test_migrator IN SCHEMA kd GRANT USAGE,SELECT ON SEQUENCES TO kindred_test_runtime;
SELECT environment,disposable FROM kd.environment_guard;
SQL
flock -u 9
kindred-start
kindred-status
```

Require guard `test / false`, correct current schema/content and healthy application. `kindred-start` runs only after releasing the manual lock and retains the operator's runtime/security checks. Any failed initialization leaves the archive intact; do not start an incompatible release or erase deployment journals.

### 4. Trusted administrator, setup and returning players

Use the existing invitation and trusted CLI promotion, not an unauthenticated administrator endpoint. The example `dc` function above uses the installed pinned maintenance image. To preserve an invite generated in the maintenance container's ephemeral storage, use a narrow private export mount; do not print the token:

```bash
install -d -m 700 -o 1000 -g 1000 /etc/kindred-dominion/test/bootstrap-invites
dc --profile maintenance run --rm --no-deps --volume /etc/kindred-dominion/test/bootstrap-invites:/app/.local/v1.3d/invites:rw maintenance invite --allow-environment=test
# Read the generated .private file privately on the server; enter it in HTTPS registration.
# After registering the intended owner account:
read -r -p "Registered owner username: " owner_username
dc --profile maintenance run --rm --no-deps maintenance role "--username=$owner_username" --role=administrator "--confirm-user=$owner_username" --allow-environment=test
```

Confirm the exact registered username before trusted promotion. Preserve secure cookies, HTTPS, invite/closed registration, session secrets and `COMMERCE_MODE=disabled`. Remove access to the used private invitation through a reviewed local operation; retain the audit receipt rather than the token in reports.

Sign in as that administrator, open Setup and readiness, inspect existing content and publish reviewed drafts in dependency order: Shop / required edition infrastructure, Economy, Starters, Trading, disabled Commerce. Supply actual owner-reviewed starter recipe approval/digest; a DEV fixture reference is not approval. Optional cosmetics, editions and sandbox purchases may remain disabled. Import/reconcile the private tester roster explicitly. Do not restore old sessions into the fresh population. Archived Studio workspaces and protected configuration histories remain recoverable from the full backup; importing selected content is explicit and reviewed.

Verify ordinary registration, each Kindred's approved starter/deck, a legitimate match, persisted rewards, ownership and ledger reconciliation, shop/trading policy, inspect/replay/touch presentation, private Studio, logout/recovery and service restart. Run `sudo kindred-backup` again for the new population and preserve the separate old archive and reset receipt. Later routine updates return to **`sudo kindred-update`** alone.

## Failure and recovery

Before archive cutover, a failed check means stop and keep the existing installation. After archive cutover, preserve both databases, all receipts and new transactions; investigate using a separate restored copy. Reconnecting the archived database requires explicit owner/DBA approval, confirming its matching images/schema, re-enabling only that archive and an exact-name maintenance rename while writers are stopped. Never overwrite new player activity. The existing `kindred-rollback --prepare-recovery ... --reviewed` and reviewed separate-database cutover in [operations](V1.5-OPERATIONS.md) remain the supported updater recovery workflow.

This document is a future operator runbook, not evidence of Ubuntu execution or hosted owner acceptance. Windows compiled/PG18 proof and exact-commit Ubuntu CI are reported separately in [final validation](V1.6I-VALIDATION.md).
