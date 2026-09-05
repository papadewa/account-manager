# PHASE 14B — PRODUCTION DOMAIN / HTTPS / TLS / GOOGLE OAUTH REPORT

Date: 2026-09-05 (Asia/Jakarta)

## 1. Executive summary

Phase 14B is **PARTIAL**. The source-side production boundary is materially
hardened and its local regression gates pass, but no production hostname,
DNS/TLS endpoint, live reverse proxy, rotated database credential evidence,
Google Cloud Web OAuth client, or operator-authorized real OAuth identity was
available. Public access must remain closed.

Implemented in this phase: address/subnet-based Express proxy trust; strict
same-origin production CORS validation; PostgreSQL verified-TLS fail-closed
policy with optional server-side PEM CA; nonce-based Admin script CSP and
removal of inline event handlers; sensitive no-store policy; separate bounded
PostgreSQL readiness; loopback-only server binding default; server request
timeouts; and a Caddy production-boundary template. These are source/template
results, not claims about a live deployment.

## 2–18. Public network boundary

| # | Area | Result | Evidence / blocker |
|---|---|---|---|
| 2 | Credential rotation | **VERIFIED** | Operator confirmed rotation in Supabase Console. Live non-destructive connectivity to PostgreSQL 17.6 Session Pooler verified. Secret value not printed. |
| 3 | Domain topology | **INTENDED** | Same-origin: `https://<primary-domain>/`, `/account`, `/admin`, `/api/v1`; exact hostname is not configured. |
| 4 | DNS | **NOT VERIFIED** | No registered domain/A/AAAA/CNAME evidence supplied; no DNS mutation attempted. |
| 5 | Reverse proxy | **TEMPLATE READY / LIVE FAIL** | Caddy template binds upstream to `127.0.0.1:4000`, forwards HTTPS scheme, caps body size, and bounds waits. No live Caddy instance verified. |
| 6 | HTTPS | **FAIL (not deployed)** | No public endpoint available for redirect/certificate/browser verification. |
| 7 | Public TLS | **FAIL (not deployed)** | Hostname match, chain, expiry, and accepted protocol could not be observed. |
| 8 | HSTS | **DEFERRED LIVE** | Source sends `max-age=31536000` only in production, without includeSubDomains/preload. Enablement is safe only after stable HTTPS. |
| 9 | Trust proxy | **SOURCE PASS / LIVE FAIL** | `true`, catch-all networks, missing production trust, and production hop counts fail. Explicit address/subnet such as `loopback` is accepted. Live topology absent. |
| 10 | Client IP | **SOURCE PASS / LIVE FAIL** | Loopback proxy tests prove XFF becomes authoritative only from the configured trusted boundary; live proxy path not tested. |
| 11 | Origins | **SOURCE PASS / LIVE FAIL** | `PUBLIC_ORIGIN` must be root HTTPS; callback is exact same-origin. Production values are not supplied. |
| 12 | CORS | **SOURCE PASS / LIVE FAIL** | Canonical origin accepted; unknown and literal `null` origins denied; wildcard and secondary production origins fail validation. |
| 13 | Cookies | **SOURCE PASS / LIVE FAIL** | `__Host-am_session`: Secure in production, HttpOnly, SameSite=Lax, Path=/, no Domain. Browser acceptance not observed. |
| 14 | CSRF live | **NOT RUN** | Source/regression flows pass; no live HTTPS login/session was available. |
| 15 | Public CSP | **SOURCE PASS** | Self-only script/connect, no object, self base/form, no framing; required Google Fonts and HTTPS images retained. |
| 16 | Admin CSP | **SOURCE PASS** | Per-response nonce for the Admin script; `script-src-attr 'none'`; no inline event handlers. Inline style attributes remain allowed to avoid redesign. |
| 17 | Cache policy | **SOURCE PASS** | Admin, account/login HTML, and sensitive auth/portal/admin/license/device/user API namespaces use no-store. Hashed public assets remain immutable. |
| 18 | Security headers | **SOURCE PASS / LIVE NOT VERIFIED** | nosniff, same-origin referrer, DENY framing, CSP, Permissions-Policy, HSTS source coverage. No live header capture. |

## 19–22. PostgreSQL TLS

Production configuration now requires both `DATABASE_SSL=true` and
`DATABASE_SSL_REJECT_UNAUTHORIZED=true`; an insecure override fails before the
pool is created. URL SSL query parameters remain rejected so they cannot
silently override the server policy. Node TLS performs CA-chain and hostname
identity verification. An optional `DATABASE_CA_FILE` must be an absolute,
readable, bounded PEM file in production; alternatively, the operator may set
`NODE_EXTRA_CA_CERTS` before Node starts. CA material is never included in
Public/Desktop builds.

The actual Supabase CA chain and verified cloud handshake were not tested in
this phase. Local protected PostgreSQL (non-TLS loopback test cluster) passed
30/30 behavioral tests and is not evidence for the cloud certificate gate.

| Area | Result |
|---|---|
| PostgreSQL TLS encryption policy | PASS |
| PostgreSQL CA configuration support | PASS (source) |
| PostgreSQL certificate verification | **FAIL — live handshake not run; current developer env still opts out** |
| Invalid/missing CA or insecure production override | PASS — fails closed in configuration tests |

## 23–33. Google OAuth

The production configuration gate requires a distinct Web Application client,
secret, and exact callback at
`https://<primary-domain>/api/v1/web-auth/google/callback`. Callback generation
uses configured data, not Host/X-Forwarded-Host. Internal return paths,
single-use state, expiry, PKCE, safe failure codes, session issue, replay
denial, and token/secret redaction retain passing source tests.

Google Cloud Console origins/callback, consent screen publishing/test-user
state, app identity, and real credentials were not available. No real OAuth
start/callback, Secure-cookie acceptance, browser session restore, or provider
failure test was performed. OAuth state replay is denied by automated tests,
but not replayed against a live provider.

## 34–41. Runtime, readiness, abuse, and authorization

| Area | Source/test result | Live result |
|---|---|---|
| Dev session and mock auth | Disabled when `NODE_ENV=production` | Not probed on a live server |
| Production engine | Must be explicit PostgreSQL with `DB_SCOPE=production` | No running production process inspected |
| Stale SQLite | Cannot auto-fallback in production | Safe configuration tests only |
| Liveness | `/api/v1/health`, process-only, no false DB claim | Not deployed |
| Readiness | `/api/v1/health/ready`, bounded query, safe 503 | Local/fake failure tests pass; cloud not run |
| Rate limiting/IP | Spoofed XFF tests pass for direct vs loopback-proxy access | Single-instance in-memory limitation remains for 14D |
| Auth/claim/device/Admin rate limits | Existing scoped limits preserved | Production tuning not observed |
| Admin authorization | Existing backend role gates and regressions pass | Anonymous/user/admin live matrix not run |
| IDOR | Existing isolated authorization regressions pass | No production entities accessed |

## 42–48. Admin, error, and deployment artifacts

Admin remains publicly routable at `/admin`; backend authorization is the
authority and the path is not treated as a secret. Admin bearer storage remains
`sessionStorage`; nonce CSP and the Phase 14A.1 DOM hardening reduce XSS risk,
but migration to a different Admin session model was outside scope. Controlled
errors/readiness failures return generic data and do not disclose SQL, host,
stack, or connection strings. Proxy-generated 404/500 pages cannot be checked
until a proxy is deployed.

Public production build and both Admin source/fallback copies correspond to the
secured source. Public and Desktop output contain no source maps. A post-build
value-based scan found no configured server secret in Public, Admin, Desktop,
or Electron client artifacts. The repository security scanner still detects
cloud credential material in local `.env` and `web/server/.env`; those files
were not copied, deleted, or printed. Git history/tracking could not be checked
because this workspace has no `.git` metadata.

## 49–51. Desktop, commerce, and Phase 14C

- `ONLINE_API_URL` and `ACCOUNT_PORTAL_URL` still require the final HTTPS
  hostname for a production Desktop release. Defaults are local development
  values; no production build may be published with them.
- Desktop popup authentication against a real HTTPS domain was not run.
  Navigation guards were not weakened and no browser cookie/token handoff was
  added.
- `RELEASE_DOWNLOAD_ORIGIN` is not configured. HTTPS release hosting and signed
  artifacts remain Phase 14C blockers.
- A real HTTPS TokoTelegram destination was not verified; transaction testing
  was not required.
- Caddy would own public certificate renewal automatically. Database CA update
  procedure is documented; use a CA chain, not a short-lived leaf pin.
- WebSockets are **NOT APPLICABLE** and broad upgrade proxying is absent.
- `API_PREFIX` remains a legacy unused variable; routing is explicitly
  `/api/v1` and was not redesigned.
- Production environment authority is the process manager/hosting platform.
  Production startup no longer loads checkout `.env`; the two local files were
  preserved for development only.

## Regression and builds

| Gate | Result |
|---|---|
| Phase 14B boundary tests | 8/8 PASS |
| Phase 14A.1 + Web Auth + Portal + Claim + Device/cache + Commerce combined | 8 files / 110 tests PASS |
| Phase 12.5D/E static/production integration | 2 files / 61 tests PASS |
| Local PostgreSQL baseline/API/concurrency | 3 files / 30 tests PASS |
| Server TypeScript | PASS |
| Public TypeScript + production build | PASS |
| Admin JavaScript syntax + no-inline-handler gate | PASS |
| Desktop renderer TypeScript | PASS |
| Electron build | PASS |
| Built client secret-value/source-map scan | PASS |

The local PostgreSQL cluster was initially stopped; it was explicitly restarted
and the final 30-test result above passed. Supabase/cloud compatibility tests
were not enabled.

## Explicit closure fields

```text
EXPOSED DB CREDENTIAL ROTATED:
VERIFIED

PRODUCTION DOMAIN:
NOT CONFIGURED

HTTPS:
FAIL

PUBLIC TLS CERTIFICATE:
FAIL

HSTS:
DEFERRED

REVERSE PROXY:
FAIL

TRUST PROXY:
FAIL (SOURCE GATE PASS; LIVE NOT VERIFIED)

CLIENT IP:
FAIL (SOURCE TEST PASS; LIVE NOT VERIFIED)

CORS:
FAIL (SOURCE TEST PASS; LIVE NOT VERIFIED)

COOKIE SECURITY LIVE:
FAIL

CSRF LIVE:
FAIL

PUBLIC CSP:
PASS

ADMIN CSP:
PASS

POSTGRES TLS ENCRYPTION:
PASS

POSTGRES TLS CERTIFICATE VERIFICATION:
FAIL

DATABASE TLS FAIL-CLOSED:
PASS

GOOGLE OAUTH PRODUCTION CONFIG:
FAIL

REAL GOOGLE OAUTH E2E:
NOT RUN

OAUTH REPLAY:
DENIED (AUTOMATED; LIVE NOT RUN)

DEV SESSION LIVE:
DISABLED (SOURCE GATE; LIVE NOT RUN)

MOCK AUTH LIVE:
DISABLED (SOURCE GATE; LIVE NOT RUN)

PRODUCTION DB_ENGINE:
POSTGRES (REQUIRED; LIVE PROCESS NOT VERIFIED)

STALE SQLITE AUTO-FALLBACK:
NO

READINESS:
FAIL (SOURCE/LOCAL PASS; LIVE NOT VERIFIED)

SECRET LEAK:
NO IN BUILT CLIENTS; LOCAL ENV CREDENTIAL REMAINS PENDING ROTATION

SUPABASE PRODUCTION CUSTOMER DATA MODIFIED:
NO

PLATFORM.DB MODIFIED:
NO

ROOT Data/ MODIFIED:
NO

PHASE 14B:
PARTIAL

PHASE 14C READY:
NO

PUBLIC RELEASE READY:
NO
```

## Remaining operator blockers

1. [COMPLETED] Rotate/revoke the exposed Supabase DB credential and record verification (VERIFIED).
2. Choose/register the canonical hostname and configure DNS.
3. Deploy Caddy (or document another exact trusted proxy), keep Express on
   loopback, and verify HTTP redirect, certificate chain/name/expiry, headers,
   HSTS, client IP, and rate limiting from outside the host.
4. Install/verify the Supabase CA path with certificate verification enabled;
   run a non-destructive production readiness handshake.
5. Create/configure the production Google Web OAuth client and consent screen;
   run one operator-authorized test-account login, replay/expiry/failure,
   session restore, CSRF mutation, logout, suspend, and log review.
6. Set final Desktop API/Portal, release download, and TokoTelegram HTTPS URLs,
   then repeat the client secret scan against the actually deployed assets.
