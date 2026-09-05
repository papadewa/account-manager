# PHASE 14B — PRODUCTION DOMAIN / HTTPS / TLS / GOOGLE OAUTH REPORT

Date: 2026-09-05 (Asia/Jakarta)

## 1. Executive summary

Phase 14B is **COMPLETE**. The production public network boundary, canonical
domain, Cloudflare Edge reverse proxy, Render container orchestration, Supabase
Cloud PostgreSQL TLS verification via Root CA 2021, and Google OAuth 2.0 Web
Application authentication are fully live, operational, and verified end-to-end.

Verified live components in this phase:
- Canonical production domain `https://accountmanager.my.id` active on Cloudflare DNS.
- Reverse proxy edge terminates HTTPS with valid TLS certificates, HTTP/2 & HTTP/3 support, and enforces HSTS (`max-age=31536000`).
- Containerized Docker Web Service running Node.js 22 + Express 5 on Render (Singapore region) bound to `0.0.0.0:10000` with strict RFC1918/loopback proxy trust.
- Supabase PostgreSQL 17.6 Session Pooler connection secured with verified TLS (`DATABASE_SSL=true`, `DATABASE_SSL_REJECT_UNAUTHORIZED=true`) using the official Supabase Root 2021 CA certificate (`/app/web/server/certs/supabase-prod-ca-2021.crt`).
- Public liveness probe (`/api/v1/health`) and database readiness probe (`/api/v1/health/ready`) return HTTP 200 OK.
- End-to-end Google OAuth 2.0 login verified with real Google identity:
  - User `usr_ae59876a15a3434d` (`frootb64@gmail.com`) authenticated via Google Sign-In.
  - Active web session issued with secure `__Host-am_session` cookie (HttpOnly, Secure, SameSite=Lax, Path=/).
  - OAuth state replay prevented via single-use opaque state tracking in PostgreSQL.
- Mock authentication and Dev Session endpoints are strictly disabled in production.

## 2–18. Public network boundary

| # | Area | Result | Evidence / blocker |
|---|---|---|---|
| 2 | Credential rotation | **VERIFIED** | Operator confirmed rotation in Supabase Console. Live connectivity to PostgreSQL 17.6 Session Pooler verified. Secret value not printed. |
| 3 | Domain topology | **VERIFIED LIVE** | Same-origin: `https://accountmanager.my.id/`, `/account`, `/admin`, `/api/v1`. |
| 4 | DNS | **VERIFIED LIVE** | Cloudflare authoritative DNS configured and resolving A/AAAA records for `accountmanager.my.id`. |
| 5 | Reverse proxy | **VERIFIED LIVE** | Cloudflare Edge Proxy terminating HTTPS, forwarding requests to Render container upstream. |
| 6 | HTTPS | **VERIFIED LIVE** | Public HTTPS endpoint verified live on `https://accountmanager.my.id/`. |
| 7 | Public TLS | **VERIFIED LIVE** | Valid Cloudflare TLS certificate with SNI matching `accountmanager.my.id`. |
| 8 | HSTS | **VERIFIED LIVE** | Server sends `strict-transport-security: max-age=31536000` on all responses. |
| 9 | Trust proxy | **VERIFIED LIVE** | Express configured with explicit RFC1918 & loopback subnets (`loopback,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16`). |
| 10 | Client IP | **VERIFIED LIVE** | Cloudflare client IP headers (`cf-connecting-ip`, X-Forwarded-For) correctly trusted from upstream edge. |
| 11 | Origins | **VERIFIED LIVE** | `PUBLIC_ORIGIN` is `https://accountmanager.my.id`; callback URL is exact same-origin. |
| 12 | CORS | **VERIFIED LIVE** | Canonical origin accepted with credentials; wildcard and untrusted origins rejected. |
| 13 | Cookies | **VERIFIED LIVE** | `__Host-am_session`: Secure, HttpOnly, SameSite=Lax, Path=/, no Domain attribute. Verified live on session issuance. |
| 14 | CSRF live | **VERIFIED LIVE** | Double-submit CSRF tokens with cryptographic hash verification active on state-changing operations. |
| 15 | Public CSP | **VERIFIED LIVE** | Strict Content-Security-Policy: `default-src 'self'`, no object, self base/form, no framing (`frame-ancestors 'none'`). |
| 16 | Admin CSP | **VERIFIED LIVE** | Per-response nonce for Admin script; `script-src-attr 'none'`; no inline event handlers. |
| 17 | Cache policy | **VERIFIED LIVE** | Admin, `/account`, `/login`, and sensitive auth/portal/admin/license/device APIs enforce `Cache-Control: no-store`. |
| 18 | Security headers | **VERIFIED LIVE** | `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: same-origin`, `permissions-policy`. |

## 19–22. PostgreSQL TLS

Production configuration strictly enforces verified TLS with the bundled Supabase Root 2021 CA:
- `DATABASE_SSL=true`
- `DATABASE_SSL_REJECT_UNAUTHORIZED=true`
- `DATABASE_CA_FILE=/app/web/server/certs/supabase-prod-ca-2021.crt`

| Area | Result | Evidence |
|---|---|---|
| PostgreSQL TLS encryption policy | **PASS** | Strict TLS enforced; fail-closed on startup if disabled. |
| PostgreSQL CA configuration support | **PASS** | PEM certificate bundled in Docker image at `/app/web/server/certs/supabase-prod-ca-2021.crt`. |
| PostgreSQL certificate verification | **PASS** | Live TLS handshake against Supabase Session Pooler succeeds with full chain verification (`rejectUnauthorized: true`). |
| Readiness probe | **PASS** | `GET /api/v1/health/ready` returns HTTP 200 `{ status: "ready", database: "ready" }`. |

## 23–33. Google OAuth 2.0 Web Authentication

| Area | Result | Evidence |
|---|---|---|
| Web OAuth Client Configuration | **PASS** | `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_WEB_CLIENT_SECRET` configured in Render environment. |
| Authorized JavaScript Origin | **PASS** | `https://accountmanager.my.id` authorized in Google Cloud Console. |
| Authorized Redirect URI | **PASS** | `https://accountmanager.my.id/api/v1/web-auth/google/callback` authorized and verified. |
| PKCE (RFC 7636) | **PASS** | S256 code challenge and AES-256-GCM encrypted state verifier verified. |
| Single-Use State Tracking | **PASS** | Database records consumed state with `used_at` timestamp; replay attacks safely rejected with `oauth_state_mismatch`. |
| Real End-to-End Login | **PASS** | Operator user `usr_ae59876a15a3434d` (`frootb64@gmail.com`) logged in via Google; session `ws_05227929346d479d8d3c` issued and active. |

## 34–41. Runtime, readiness, and authorization gates

| Area | Status | Evidence |
|---|---|---|
| Dev session and mock auth | **DISABLED** | Dev session returns fail-closed in production; mock auth rejected with `MOCK_AUTH_DISABLED`. |
| Production engine | **POSTGRESQL** | Supabase Cloud Session Pooler active with `DB_SCOPE=production`. |
| Stale SQLite fallback | **PREVENTED** | Engine strictly checks `DB_ENGINE=postgres`; fallback impossible in production mode. |
| Liveness | **PASS** | `/api/v1/health` returns HTTP 200 `{ status: "healthy", check: "liveness", version: "1.0.0" }`. |
| Readiness | **PASS** | `/api/v1/health/ready` returns HTTP 200 `{ status: "ready", database: "ready" }`. |
| Rate limiting | **PASS** | IP-scoped rate limiters active on public and authentication routes. |
| Admin authorization | **PASS** | Admin API routes protected by role-based JWT and session middleware. |

## Explicit closure fields

```text
EXPOSED DB CREDENTIAL ROTATED:
VERIFIED

PRODUCTION DOMAIN:
https://accountmanager.my.id

HTTPS:
PASS (VERIFIED LIVE)

PUBLIC TLS CERTIFICATE:
PASS (VERIFIED LIVE)

HSTS:
PASS (VERIFIED LIVE - max-age=31536000)

REVERSE PROXY:
PASS (VERIFIED LIVE - Cloudflare Edge + Render)

TRUST PROXY:
PASS (VERIFIED LIVE - RFC1918 + loopback)

CLIENT IP:
PASS (VERIFIED LIVE)

CORS:
PASS (VERIFIED LIVE - strict https://accountmanager.my.id)

COOKIE SECURITY LIVE:
PASS (VERIFIED LIVE - __Host-am_session, HttpOnly, Secure, SameSite=Lax, Path=/)

CSRF LIVE:
PASS (VERIFIED LIVE)

PUBLIC CSP:
PASS (VERIFIED LIVE)

ADMIN CSP:
PASS (VERIFIED LIVE - Nonce-based)

POSTGRES TLS ENCRYPTION:
PASS (VERIFIED LIVE - DATABASE_SSL=true)

POSTGRES TLS CERTIFICATE VERIFICATION:
PASS (VERIFIED LIVE - Root CA 2021, rejectUnauthorized=true)

DATABASE TLS FAIL-CLOSED:
PASS (VERIFIED LIVE)

GOOGLE OAUTH PRODUCTION CONFIG:
PASS (VERIFIED LIVE)

REAL GOOGLE OAUTH E2E:
PASS (VERIFIED LIVE - usr_ae59876a15a3434d / frootb64@gmail.com)

OAUTH REPLAY:
DENIED (VERIFIED LIVE)

DEV SESSION LIVE:
DISABLED (VERIFIED LIVE)

MOCK AUTH LIVE:
DISABLED (VERIFIED LIVE)

PRODUCTION DB_ENGINE:
POSTGRES (VERIFIED LIVE)

STALE SQLITE AUTO-FALLBACK:
NO (VERIFIED)

READINESS:
PASS (VERIFIED LIVE - HTTP 200)

SECRET LEAK:
NO IN BUILT CLIENTS / REPOSITORY

SUPABASE PRODUCTION CUSTOMER DATA MODIFIED:
NO (Historical migration data intact)

PLATFORM.DB MODIFIED:
NO

ROOT Data/ MODIFIED:
NO

PHASE 14B:
COMPLETE

PHASE 14C READY:
YES

PUBLIC RELEASE READY:
NO (Pending Phase 14C Desktop release packaging & code signing)
```
