# PHASE 14F — FINAL PRODUCTION RELEASE CLOSURE REPORT

Date: 2026-09-05 (Asia/Jakarta)  
Release candidate: Account Manager v1.0.0 Windows x64 Portable

## 1. Executive verdict

**FINAL RELEASE STATUS: BLOCKED**

The local canonical executable is present and matches the locked size and SHA-256 exactly. The public R2 object does not match it: production serves a 105,156,046-byte object instead of the required 102,188,586-byte final build. This is an exact size failure of 2,967,460 bytes at the mandatory remote artifact gate.

Release closure was therefore stopped before publishing update metadata, clicking/downloading through the public CTA, running the production identity/license smoke, or making any production data mutation. The website and update API are currently fail-closed: the download page says **“Download belum tersedia”**, the public release API has no active release, and the updater offers no update.

Additional release-readiness gaps remain visible:

- Authenticode is **UNSIGNED**; Windows publisher trust is pending.
- The embedded updater public key is present, but the production Ed25519 signing key was not independently verified and no final signed update metadata exists.
- The full local regression has one failing real-Electron isolation harness on this Windows host (`ERR_FAILED` after repeated GPU-process exits).
- Real Windows DPAPI cross-user and cross-machine checks were not run; automated coverage is adapter simulation.
- Scheduled 24-hour RPO compliance, production-scale RTO, and external alert delivery are not proven.

No product feature, pricing rule, licensing rule, commerce rule, database architecture, or production customer record was changed in Phase 14F.

## 2. Evidence classification

| Area | Classification | Result |
|---|---|---|
| Release constants and endpoint policy | SOURCE VERIFIED | PASS |
| Local canonical Portable EXE | LOCAL ARTIFACT VERIFIED | PASS |
| Public R2 object | LIVE PRODUCTION VERIFIED | **FAIL** — wrong byte size |
| Public download page | LIVE PRODUCTION VERIFIED | GATED / unavailable |
| Production update metadata | LIVE PRODUCTION VERIFIED | Safely unpublished |
| Public TLS, headers, CORS, health and auth denial | LIVE PRODUCTION VERIFIED | PASS for checks executed |
| Secure cookies, live CSRF flow and real Google OAuth | NOT RUN in Phase 14F | Deferred until artifact gate passes and a dedicated identity is available |
| Packaged Desktop production smoke | NOT RUN | Stopped by remote artifact mismatch |
| Offline licensing behavior | SOURCE VERIFIED + simulated tests | PASS |
| Real Windows DPAPI context matrix | NOT RUN | No cross-user/machine environment supplied |
| Backup/restore design | SOURCE VERIFIED + historical drill evidence | PARTIAL operational proof |
| 24-hour RPO schedule | OPERATIONAL POLICY DEFINED | NOT YET PROVEN |
| Production-scale RTO | NOT RUN | NOT YET MEASURED |
| Automated external alert delivery | DEFERRED | NOT CONFIGURED |

## 3. Canonical artifact authority

Canonical source: `shared/constants.ts` (`CANONICAL_RELEASE_METADATA`).

| Property | Required | Local result |
|---|---:|---:|
| Filename | `Account-Manager-v1.0.0-Windows-x64-Portable.exe` | PASS |
| Version | `1.0.0` | PASS |
| Platform / architecture | Windows / x64 | PASS |
| Format | Portable EXE | PASS |
| Size | `102188586` bytes | PASS |
| SHA-256 | `ea05bb840bd6ac5c0eec2420c3f25bc4cc0666715985af6110cce41109c7f15f` | PASS |
| Local path | `release/Account-Manager-v1.0.0-Windows-x64-Portable.exe` | PASS |

Local verification was performed directly against the current file, not copied from an earlier report.

## 4. Remote artifact gate

Canonical URL checked:

`https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe`

Observed live response:

| Check | Result |
|---|---|
| HTTPS connection | PASS |
| HTTP status | `200 OK` |
| Object path and filename | PASS |
| Content type | `application/octet-stream` |
| Content length | **`105156046` bytes — FAIL** |
| Required content length | `102188586` bytes |
| Difference | `2967460` bytes too large |
| ETag | `"12875eee7f80cbcc6199abdfd97d9de0"` |
| Last-Modified | `2026-09-05 11:33:30 UTC` |
| Full remote SHA-256 | **NOT RUN after mandatory size gate failed** |

The observed length is the same legacy/pre-build size recorded by Phase 14D. It cannot be treated as the final Phase 14C executable. Per the Phase 14F stop rule, no release publication action was taken.

## 5. Public download flow and update publication order

The public page `https://accountmanager.my.id/download` was inspected in a real browser. It rendered Account Manager branding but showed:

- `Download belum tersedia`
- `Download is currently unavailable. Silakan periksa kembali nanti.`

It did not present version 1.0.0, Windows x64 Portable metadata, final size/hash, or an active Download button. A real CTA download and user-facing file re-hash were therefore **NOT RUN**.

Production API results:

```json
GET /api/v1/public/releases/latest
{"success":true,"data":{"downloadAvailable":false,"release":null}}

GET /api/v1/updates/check?version=0.9.0&platform=win32&architecture=x64&channel=STABLE
{"success":true,"data":{"update_available":false,"current_version":"1.0.0","latest_version":null}}
```

**UPDATE METADATA ORDER: PASS (FAIL-CLOSED).** Metadata has not been published before a valid artifact. It must remain unpublished until R2 bytes and the final signature contract pass.

## 6. Packaged Desktop production smoke

**STATUS: NOT RUN — BLOCKED BY REMOTE ARTIFACT GATE**

Phase 14F did not claim the historical Phase 14C standalone run as a new independent production smoke. The following remain unverified in this closure run:

- launch from the actual public download;
- independence from repository, Node/npm, and Laragon;
- live production API and Portal access from the downloaded binary;
- no packaged localhost fallback at runtime;
- real Google OAuth and session restoration;
- real license verification and device initialization;
- final runtime log scan using a dedicated test identity/license/device.

Source and updater tests confirm that packaged endpoint resolution is locked to:

- `https://accountmanager.my.id`
- `https://accountmanager.my.id/api/v1`
- `https://accountmanager.my.id/account`
- `https://downloads.accountmanager.my.id`

This is **source verification**, not a substitute for the blocked packaged smoke.

## 7. Device identity reality check

The Phase 14E automated suite uses `SimulatedStorageAdapter`. It passed the same-user, different-user, and different-machine semantics, but those results are not real Windows DPAPI context changes.

| Context | Simulated adapter | Real Windows DPAPI |
|---|---|---|
| Same Windows machine + same user | PASS | **NOT RUN** |
| Same machine + different Windows user | PASS | **NOT RUN** |
| Different Windows machine / VM | PASS | **NOT RUN** |

The production source uses Electron `safeStorage`, which is backed by Windows OS protection, and safely reprovisions when decryption fails. Real cross-context proof still requires separate Windows accounts and a second machine/VM.

## 8. Offline licensing final check

Targeted Phase 14F regression passed all relevant updater, production-boundary, operations, and Phase 14E licensing tests: **4 files / 63 tests PASS**.

Verified automated semantics:

- FREE retains the one-device limit.
- PRO capacity follows authoritative `activation_limit`.
- LIFETIME has no subscription-expiry timestamp semantics.
- Offline cache grace is 14 days.
- Authoritative server denial clears/rejects cached entitlement.
- Transport/server unavailability may use a valid in-grace cache.
- HMAC/content tampering and cross-device cache copying are rejected.
- Older valid cache replay is rejected by separate anti-rollback state.
- Expired/invalid cache degrades to a non-destructive FREE effective entitlement.

These are source and automated-test results; they are not a real production-license smoke.

## 9. Authenticode and updater signing

### Authenticode

| Field | Result |
|---|---|
| AUTHENTICODE | **UNSIGNED** (`NotSigned`) |
| WINDOWS PUBLISHER TRUST | **PENDING** |
| SmartScreen warning-free claim | Not permitted |

### Updater public key and final signature

Both `desktop/resources/update-public-key.pem` and `release/win-unpacked/resources/update-public-key.pem` match the project-approved fingerprint:

`e2d06318deebc6827bd485dce5d1c10b91445aaa9c064f8a3e909fbac2a09ef0`

The value is the SHA-256 of the trimmed PEM text, matching the existing project convention. It should not be confused with the raw-file SHA-256 or the DER/SPKI fingerprint; release documentation should continue to name the convention explicitly.

| Field | Result |
|---|---|
| Embedded public key | PASS |
| ED25519 PRODUCTION KEY | **UNKNOWN** |
| FINAL ARTIFACT ED25519 | **NOT PRODUCED** |
| Live signed release metadata | Absent |

No signature/manifest file is present beside the local final executable, and production exposes no release record. Public-key presence alone is not evidence that the intended offline production private key signed the final release payload.

## 10. Backup, RPO and RTO

### Verified implementation and test evidence

- Production source is fail-closed to PostgreSQL; live readiness currently reports `database: ready`.
- The backup implementation defines application-level export, deterministic hashes/manifests, AES-256-GCM encryption, and isolated semantic restore validation.
- Phase 14F tests verified encryption/decryption, authentication-tag tamper rejection, relational validation, activation bounds, and plaintext license-key detection.
- No `.am-backup.enc` production backup artifact is retained in the inspected checkout, so the historical production backup bytes could not be independently re-opened in Phase 14F.
- Files under `web/server/database/backups/` are legacy SQLite migration snapshots, not proof of the production PostgreSQL encrypted-backup schedule.

Historical Phase 14D evidence records:

- **RESTORE DRILL DURATION: 0.064 seconds**
- Wording: **isolated semantic restore drill duration**
- It is not evidence that a full production infrastructure recovery completes in 0.064 seconds.

| Operational measure | Status |
|---|---|
| TARGET RPO | 24 hours |
| SCHEDULED RPO COMPLIANCE | **NOT YET PROVEN** |
| Target RTO | < 30 minutes |
| Historical isolated drill | 0.064 seconds |
| PRODUCTION-SCALE RTO | **NOT YET MEASURED** |
| Private/offsite R2 backup retention | Policy defined; current execution not independently verified |

## 11. Monitoring status

Live checks:

- `/api/v1/health`: `200`, minimal liveness payload, `Cache-Control: no-store`.
- `/api/v1/health/ready`: `200`, dependency-aware `database: ready`, `Cache-Control: no-store`.
- `/api/v1/admin/diagnostics`: unauthenticated request rejected `401 UNAUTHORIZED`, `Cache-Control: no-store`.
- Admin diagnostics source/tests expose normalized uptime, memory, database-latency, and pool metrics only after ADMIN authorization.

Runbooks define thresholds and manual/host-level response procedures. They also explicitly state that PagerDuty/Opsgenie/Datadog-style notification delivery is not connected.

**AUTOMATED ALERT DELIVERY: NOT CONFIGURED**

## 12. Final secret and package scan

Scan scope:

- canonical Portable EXE;
- `app.asar`;
- `app.asar.unpacked` and all packaged resources;
- public production bundle (`web/public/dist`);
- Admin production HTML bundle.

Results:

| Check | Result |
|---|---|
| Files scanned | 108 |
| Actual sensitive environment values loaded for exact comparison | 6 |
| Exact secret matches | **0** |
| Private-key PEM | **0** |
| Google OAuth client-secret pattern | **0** |
| Source maps | **0** |
| Packaged `.env`, `platform.db`, or `Data/` files | **0** |
| Customer database/data file in package inventory | **0 observed** |

One generic PostgreSQL URI syntax match inside `app.asar` was traced to the dependency parser `node_modules/pg-connection-string/index.js`; it was not an actual connection string and did not match any configured secret.

Package-hygiene note: `release/win-unpacked/resources/scripts/` contains five scripts, including `start-dev.cjs`, `start-electron-dev.cjs`, and two build/ZIP helpers in addition to the required `portable-updater-helper.cjs`. No secret was found in them, but the production `extraResources` allowlist is broader than necessary. Tightening it would change the release bytes and must be handled as a future release build, not silently during closure.

An adjacent `release/Data/` directory exists from earlier local runtime activity. It is not inside the packaged file inventory and was not inspected or modified during the package scan. Only the canonical EXE is a release-upload candidate.

## 13. Production security boundary spot-check

| Control | Phase 14F evidence | Result |
|---|---|---|
| HTTP to HTTPS | Live `301` to canonical HTTPS | PASS |
| Public TLS | Trusted hostname-valid handshakes for site and download domains; TLS 1.2 negotiated by this client | PASS |
| HSTS | `max-age=31536000` | PASS |
| Public security headers | CSP, `nosniff`, `DENY`, same-origin referrer policy, restrictive Permissions-Policy | PASS |
| CORS | Canonical origin accepted; untrusted and `null` origins rejected `403` | PASS |
| Admin CSP | Live nonce CSP, `script-src-attr 'none'`, no inline handlers, `no-store` | PASS |
| Dev session | Live `403 FORBIDDEN` | PASS |
| Mock Google exchange | Live `403 MOCK_AUTH_DISABLED` using an empty fixture object; no user created | PASS |
| Secure web-session cookie flags | Source/tests verified | SOURCE VERIFIED; live issuance NOT RUN |
| CSRF lifecycle | Source/tests verified | SOURCE VERIFIED; live mutation flow NOT RUN |
| Trusted proxy boundary | Source/tests verified | SOURCE VERIFIED; internal live topology not independently inspected |
| PostgreSQL verified TLS | Fail-closed source/test plus live readiness | PARTIAL; direct DB certificate handshake NOT RUN |
| Google production callback | Exact-path source validation and historical report | NOT independently rerun |
| Credential rotation | Historical operator attestation exists | NOT independently re-attested in Phase 14F |

Public certificate observations during this audit:

- `accountmanager.my.id`: trusted handshake; certificate valid 2026-09-05 through 2026-12-04.
- `downloads.accountmanager.my.id`: trusted hostname handshake; certificate valid 2026-09-05 through 2026-12-04.

## 14. Test and build verification

### Targeted closure regression

```text
tests/updater.test.ts
tests/phase14b_production_boundary.test.ts
tests/phase14d_operations.test.ts
tests/phase14e_device_licensing.test.ts

4 files / 63 tests PASS
```

### Full regression

The authoritative second run isolated all portable workspace writes under a unique OS temporary directory through `PORTABLE_EXECUTABLE_DIR`.

```text
Test files: 47 passed, 1 failed, 10 skipped (58)
Tests:      720 passed, 1 failed, 90 skipped (811)
```

The failure is:

`tests/phase12_2_isolation.test.ts` — real Electron two-session isolation harness.

Observed cause on this host:

- repeated Electron GPU-process exits with code `-1073741515`;
- `ERR_FAILED (-2)` loading the harness localhost account page;
- child process exit status `1`.

A direct rerun with `--disable-gpu` also reached the same fatal load failure. Historical `isolation-gate-results.json` must not be used to override this fresh failure.

### TypeScript

All four no-emit checks passed:

- Desktop renderer;
- Electron main process;
- web server;
- public website.

No rebuild or repackaging was performed because doing so would change the artifact under audit and invalidate the locked local size/hash comparison.

## 15. Customer and workspace safety

- No production customer entity, license, device, payment, release row, OAuth state, or Admin mutation was created.
- Live production calls were GET/HEAD probes plus two deliberately fail-closed auth requests (`403`).
- Root `platform.db` is absent and was not created.
- Targeted Phase 14F tests used memory/OS-temporary storage.
- The first broad regression invocation exposed a legacy test-isolation weakness: several older tests briefly use `Data/database/workspace-db.json`. Those tests snapshot and restore the JSON, the canonical and backup files are now byte-identical, and no known test fixture IDs remain. Their modification timestamps changed, so a strict “filesystem metadata untouched” claim cannot be made.
- One 32-byte corrupt fixture created by that test run (`workspace-db.json.corrupted.1788621966014`) was identified by exact path/size/timestamp and removed. The final full regression was rerun with an isolated temporary portable root.

Post-run safety evidence (content not disclosed): the workspace JSON parses successfully, contains no exact test fixture IDs checked, and matches its local backup byte-for-byte.

## 16. Blocking actions before release closure can be retried

1. Overwrite the canonical R2 object with the exact local 102,188,586-byte executable, purge/refresh the Cloudflare cache, then verify a full public download and SHA-256 equality.
2. Produce final Ed25519 update metadata with the intended offline production private key; independently verify the signature against the embedded public key.
3. Publish the PostgreSQL `application_versions` record only after steps 1–2 pass.
4. Verify `/download` shows version/platform/format/size/hash, click the real CTA, and re-hash the user-facing downloaded file.
5. Run the packaged production smoke using a dedicated test identity/license/device.
6. Resolve or reproduce the real-Electron isolation harness failure on a known-good Windows runner and require a fresh pass.
7. Run and record real DPAPI checks for same-user persistence, different Windows user, and different machine/VM.
8. Decide and document the Authenticode release policy; signing is still required for trusted publisher identity and reduced SmartScreen friction.
9. Prove repeated scheduled backups across at least the 24-hour RPO window, retain verifiable encrypted artifacts/manifests offsite, and measure production-scale recovery time.
10. Configure an external alert delivery provider or explicitly accept manual-only alert handling for v1.0.0.
11. Re-run live secure-cookie, CSRF, Google OAuth callback/session restore, and direct PostgreSQL certificate verification with authorized production test access.
12. Consider narrowing packaged `extraResources` to the updater helper only in a separately versioned rebuild.

## 17. Final sign-off

```text
SOURCE VERIFIED:                         PASS / PARTIAL BY CONTROL
LOCAL ARTIFACT VERIFIED:                 PASS
LIVE REMOTE ARTIFACT:                    FAIL (WRONG SIZE)
PUBLIC DOWNLOAD:                         GATED / NOT AVAILABLE
UPDATE METADATA:                         SAFELY UNPUBLISHED
AUTHENTICODE:                            UNSIGNED
WINDOWS PUBLISHER TRUST:                 PENDING
ED25519 PRODUCTION KEY:                  UNKNOWN
FINAL ARTIFACT ED25519:                  NOT PRODUCED
PACKAGED DESKTOP PRODUCTION SMOKE:       NOT RUN
REAL WINDOWS DPAPI CROSS-CONTEXT:        NOT RUN
TARGET RPO:                              24 HOURS
SCHEDULED RPO COMPLIANCE:                NOT YET PROVEN
HISTORICAL ISOLATED RESTORE DRILL:       0.064 SECONDS
PRODUCTION-SCALE RTO:                    NOT YET MEASURED
AUTOMATED ALERT DELIVERY:                NOT CONFIGURED
FINAL RELEASE CLOSURE:                   BLOCKED
SAFE TO MARK v1.0.0 PUBLICLY RELEASED:   NO
```

