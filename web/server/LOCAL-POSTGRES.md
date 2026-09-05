# Isolated local PostgreSQL for Phase 13.5B

This setup is **test infrastructure only**, not a backend engine switch or a completed Phase 13.5B implementation. It does not open/migrate `web/server/database/platform.db`, modify Desktop `Data/`, or contact Supabase.

## Layout and target

- Official EDB Windows x64 binaries: PostgreSQL 17.11 (archive revision 3).
- Local files: `.local-postgres/` at the repository root, excluded from version control.
- Cluster: `.local-postgres/cluster/` (not Desktop `Data/`).
- Endpoint: `127.0.0.1:55432` only.
- Database: `account_manager_test`.
- Test owner: `am_test_owner`, not superuser, no role/database creation privilege. This local role owns the disposable test database and can create test schemas; it is not a proposed production runtime role.
- Authentication: SCRAM-SHA-256 with generated passwords. TLS disabled only for this loopback test endpoint.
- Server timezone: UTC; max_connections=20 for this small test cluster.
- Credentials: `.local-postgres/private/connection.json`, current Windows user access only. Never paste this file into a report, commit it, or copy it into frontend configuration. The local setup administrator password is in the same protected directory for maintenance.

No global PATH changes, Windows service installation, automatic startup or firewall opening. Server can remain running after the terminal exits, and must be started again after a reboot when needed.

## Controls (PowerShell 7, repository root)

```powershell
pwsh -NoProfile -File web/server/scripts/local-postgres.ps1 status
pwsh -NoProfile -File web/server/scripts/local-postgres.ps1 start
pwsh -NoProfile -File web/server/scripts/local-postgres.ps1 stop
node tests/check-local-postgres.cjs
```

`setup` is a one-time action after extracting official binaries to `.local-postgres/pgsql/`. It refuses completed credential files and never reinitializes an existing cluster; it can resume an incomplete setup only with its saved local administrator credential. `start` uses the exact test cluster and fixed loopback port; it will not kill a conflicting server. `stop` performs PostgreSQL fast shutdown on this cluster, rolling back open test transactions. Use the same Windows user that owns the cluster. In Codex, operations require approved execution outside the restricted sandbox; this is not a Windows service installation.

The connection probe reads only the guarded local target, tests parameterized SQL and rollback using a temporary table, checks role privileges, closes its pool, and never prints passwords. It is **not** the future 52-case persistence/business acceptance suite. No application baseline or production customer rows are loaded by this setup.

## Source and compatibility

The PostgreSQL project's [Windows download page](https://www.postgresql.org/download/windows/) links to EDB's [binary archives](https://www.enterprisedb.com/download-postgresql-binaries). The selected official archive is `postgresql-17.11-3-windows-x64-binaries.zip`. Source transport is HTTPS; a locally recorded SHA-256 is a reproducibility record, not an independently published signature verification.

PostgreSQL 17 is a local test choice, not a claim about the eventual Supabase project's version. Match the selected production major/version and networking in later integration verification. Do not point existing SQLite `DATABASE_URL` handling at a PostgreSQL URI. Phase 13.5B still needs its pool, baseline, async persistence and concurrency/API regression implementation before an engine switch can be tested.

## Verified setup — 2026-09-04

Official archive length: 341325378 bytes. Locally calculated SHA-256: `4B8DB0930C38F6EF845DB919551DEDDA3B6B845AEB0927B3D79A6E8E9E4537CF`.

PostgreSQL 17.11 starts/stops successfully under Windows user Saya. Connection, parameterized query, temporary-table rollback and non-superuser privileges pass. No application tables/customer rows imported; this is not completion of Phase 13.5B.

The initial sandbox-owned empty cluster could initialize but could not start. It was moved, not deleted, to `.local-postgres/failed-sandbox-cluster/`, with its local credential directory at `.local-postgres/failed-sandbox-private/`. Those are failed setup artifacts only, not user application data. Archive/binaries and these artifacts remain ignored locally; no cleanup of application data was performed.
