# Phase 13.5B — implementation progress (not closure)

Status: PARTIAL. Not ready for Phase 13.5C or production cutover.

## Implemented and verified

- `src/db/postgres.ts`: async query/pool/transaction boundary and timestamp helpers.
- `src/db/migrations/001_baseline.sql`: 16 audited runtime tables, 158 columns,
  49 PostgreSQL indexes (22 explicitly named audit indexes). PostgreSQL adds an
  actual index for the migrations identity primary key; SQLite INTEGER PRIMARY
  KEY used its rowid and was not counted as an index in the 48-index audit.
- `src/db/migrations.ts`: explicit initialization, transaction-scoped advisory
  lock, baseline checksum embedded in migration name, rejects nonempty foreign
  schemas and mismatched migration history. Does not import or seed real data.
- `src/db/repositories/webSessionRepository.ts`: async session persistence.
- `src/db/repositories/webOAuthStateRepository.ts`: row-locked one-time state
  consumption. Google exchange, encryption and cookie behavior are not changed.

The PostgreSQL repositories are **not yet wired into HTTP services or routes**.
The baseline is schema-only: reference plan/channel/settings initialization still
requires integration. It must not be treated as a ready application install.

## Verification in this continuation

`RUN_LOCAL_POSTGRES_TESTS=1 npx vitest run tests/phase13_5b_postgres_baseline.test.ts tests/phase13_5b_postgres_live.test.ts tests/phase13_5b_postgres_config.test.ts`

Result: 3 files / 24 tests PASS against local PostgreSQL 17.11.

- Baseline: 10 tests, including schema/index/type parity, initialization race,
  FK/check enforcement, allocation unique constraint inspection, absence of a
  partial unique claim constraint, OAuth consumption race, session persistence.
- Configuration: 13 tests.
- Live transaction boundary: 1 test.
- Server TypeScript: PASS.

Constraint inspection is not a substitute for the outstanding concurrent license
allocation business test. OAuth race coverage is not license/device race coverage.

Tests use synthetic data and a generated `am_test_<32 hex>` schema in the guarded
loopback-only `account_manager_test` database. Cleanup validates that exact name
and removes only that test schema; all pools close. Temporary-table probe state
is connection-local. See LOCAL-POSTGRES.md for environment control.

## Remaining required work

1. Port the remaining repositories and transaction services with explicit SQL,
   async callers, epoch-ms API mapping and deterministic pagination.
2. Implement shared lock ordering for claim, activation, capacity, release,
   revoke/restore, suspension, allocations and Founder reconciliation.
3. Wire async auth/session middleware and all API routes; preserve contracts.
4. Implement explicit PostgreSQL runtime selection, startup initialization,
   controlled readiness/error mapping and graceful shutdown. Keep SQLite default.
5. Provide reference-data initialization consistent with existing behavior.
6. Verify real license/device/Founder/batch concurrency and rollback invariants.
7. Run all requested business, UI/build and Desktop contract regressions with
   portable test storage isolated outside user Data/.
8. Complete the Product Owner's 59-section implementation report with actual
   results; do not mark COMPLETE until all acceptance criteria pass.

## Safety and compatibility

No production startup files or existing SQLite repositories changed in this
continuation. No platform.db or root Data/ reads/writes, customer import,
production Supabase contact, license consumption or cutover performed.

No one-unstarted-claim unique constraint added. Legacy licenses.activation_limit
remains unconstrained as audited; batches retain the safe 1–999 CHECK.
TIMESTAMPTZ(3), seven native boolean columns and existing FK delete actions are
preserved. JSON-like fields remain TEXT. better-sqlite3 remains installed.
