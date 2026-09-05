# PHASE 14B.1 — LIVE PRODUCTION BOUNDARY VERIFICATION REPORT

Date: 2026-09-05 (Asia/Jakarta)

## Executive summary

**Deployment stopped at the mandatory credential-incident gate.** No operator
evidence was supplied that the previously exposed Supabase database credential
has been rotated/revoked. No canonical production hostname was supplied either.
Per Phase 14B.1, public exposure, cloud handshake, DNS/proxy mutation, Google
OAuth configuration, and live identity tests were not attempted.

The inspected checkout is a developer environment, not a live production
boundary: both local environment files declare `NODE_ENV=development`, lack
public origin/proxy/Google Web OAuth/CA/Desktop production endpoints, and still
configure PostgreSQL certificate verification off. Caddy is not installed on
this host and no listener was observed on ports 80, 443, or 4000. Values of
credentials and connection strings were not printed.

Phase 14B source hardening and its previously completed regression evidence
remain valid. No production deployment values were committed and no source
architecture was changed in Phase 14B.1.

## Mandatory preflight findings

| Gate | Result | Evidence / action required |
|---|---|---|
| Credential rotation | **PENDING — STOP** | Operator must rotate/revoke the exposed Supabase DB credential and attest completion without sharing the value. |
| Canonical hostname | **NOT PROVIDED** | Operator must approve the exact hostname; it will define Public, Portal, Admin, API, cookie, CORS, OAuth, and Desktop origins. |
| DNS | **NOT RUN** | Cannot resolve or compare ingress without a hostname. No DNS change authorized. |
| Reverse proxy | **NOT DEPLOYED HERE** | Caddy command not installed; the repository template remains only a template. |
| Backend listener | **NONE OBSERVED** | No local listener observed on 80/443/4000. This is not proof about another production host. |
| Production runtime | **ABSENT** | Local checkout reports development mode; no live process/environment was available. |
| Database verified TLS | **NOT RUN** | Local configuration still opts out of certificate verification and has no CA file. Source production startup would reject it. |
| Google Web OAuth | **NOT CONFIGURED** | No production Web client ID/secret/callback in the inspected deployment environment. |
| Desktop production origins | **PENDING** | `ONLINE_API_URL` and `ACCOUNT_PORTAL_URL` are unset. |
| Commerce/release origins | **PENDING** | TokoTelegram and release origins are unset. |

## Live tests deliberately not performed

Because the first mandatory gate failed, the following were not simulated or
inferred from source: external HTTP-to-HTTPS, public certificate and HSTS,
proxy/XFF/client IP, Host header, live CORS and headers, browser Admin CSP,
cookie acceptance, CSRF rotation/mutation/logout, Supabase TLS handshake and
negative CA handshake, production dev/mock-auth denial, live readiness, Google
Console state, real OAuth, state replay/expiry, provider failures, Admin role
matrix, IDOR, proxy errors, Desktop popup auth, and live log review.

No test identity or business entity was created. No customer record, Supabase
row, SQLite database, or Desktop storage was accessed or modified.

## Existing source evidence carried forward from Phase 14B

- Production configuration requires PostgreSQL, production DB scope, verified
  TLS, same-origin CORS, explicit trusted proxy address/subnet, HTTPS public
  origin, exact OAuth callback, and strong secrets.
- Admin CSP uses a per-response nonce and prohibits inline script attributes.
- Sensitive routes use no-store; readiness performs a bounded database query.
- The Caddy template targets a loopback Express backend and does not enable
  WebSocket proxying.
- Previous final gates: Phase 14B boundary 8/8; cross-phase regression 110/110;
  Phase 12.5D/E 61/61; local PostgreSQL 30/30; all requested typechecks/builds
  and client secret scan passed.

No regression was rerun for Phase 14B.1 because no product/config source was
changed after those results; only this operational report was added.

## Exact closure fields

```text
EXPOSED DB CREDENTIAL ROTATED:
PENDING

CANONICAL DOMAIN:
NOT PROVIDED

DNS:
FAIL

HTTPS:
FAIL

PUBLIC TLS:
FAIL

HTTP TO HTTPS:
FAIL

HSTS:
DEFERRED

REVERSE PROXY:
FAIL

BACKEND PUBLICLY DIRECTLY REACHABLE:
NO LISTENER OBSERVED; EXTERNAL HOST NOT VERIFIED

TRUST PROXY:
FAIL

CLIENT IP:
FAIL

SPOOFED XFF:
NOT RUN

CORS:
FAIL (LIVE NOT RUN)

COOKIE SECURITY LIVE:
FAIL

CSRF LIVE:
FAIL

ADMIN CSP LIVE:
FAIL

POSTGRES TLS ENCRYPTION:
NOT VERIFIED LIVE

POSTGRES TLS CERTIFICATE VERIFICATION:
FAIL

POSTGRES TLS HOSTNAME VERIFICATION:
FAIL

DATABASE TLS FAIL-CLOSED:
PASS (SOURCE TEST)

PRODUCTION NODE_ENV:
OTHER (NO PRODUCTION PROCESS; LOCAL CONFIG IS DEVELOPMENT)

PRODUCTION DB_ENGINE:
OTHER (NO PRODUCTION PROCESS)

DEV SESSION LIVE:
NOT RUN

MOCK AUTH LIVE:
NOT RUN

READINESS LIVE:
FAIL

GOOGLE OAUTH PRODUCTION CONFIG:
FAIL

REAL GOOGLE OAUTH:
NOT RUN

OAUTH REPLAY:
NOT RUN LIVE

SESSION COOKIE:
NOT RUN

SESSION RESTORE:
NOT RUN

CSRF ROTATION:
NOT RUN

LOGOUT:
NOT RUN

ADMIN AUTH LIVE:
NOT RUN

IDOR TARGETED:
NOT RUN

SECRET LOG LEAK:
NO LIVE TEST LOGS PRODUCED; NOT VERIFIED

CLIENT BUILD SECRET LEAK:
NO (PREVIOUS PHASE 14B SCAN)

DESKTOP ONLINE_API_URL:
PENDING

DESKTOP ACCOUNT_PORTAL_URL:
PENDING

DESKTOP REAL POPUP AUTH:
NOT RUN

TOKOTELEGRAM URL:
PENDING

RELEASE_DOWNLOAD_ORIGIN:
PENDING 14C

CUSTOMER DATA MODIFIED BY TEST:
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

## Inputs required to resume

1. Operator statement that the exposed database credential has been
   rotated/revoked (**do not provide the credential**).
2. Exact approved canonical hostname and where it is hosted.
3. Authorized access path to the production host/proxy and its DNS provider,
   or operator-run command outputs for verification.
4. Confirmation that the Supabase server CA has been downloaded from the
   project dashboard and installed server-side.
5. Confirmation that a Google Web Application OAuth client and a dedicated
   operator test identity are ready for the real browser flow.

Only after items 1–2 are available should DNS/public exposure work begin.
