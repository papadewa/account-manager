# Phase 12.5 — Public Website & User Portal Audit

## Current readiness

| Capability | Endpoint | Status for public web |
| --- | --- | --- |
| Plan entitlements | `GET /api/v1/plans` | Ready; public and read-only |
| Latest desktop release | `GET /api/v1/versions/latest` | Ready; public and read-only |
| Google OAuth configuration | `GET /api/v1/auth/google/config` | Ready for discovery |
| Current user | `GET /api/v1/auth/me` | Desktop Bearer JWT only |
| User licenses | `GET /api/v1/licenses/me`, `/my` | Protected; contract exists |
| User devices | `GET /api/v1/devices` | Protected; contract exists |
| Deactivate device | `POST /api/v1/devices/:id/deactivate` | Protected; contract exists |

## Security boundary before enabling portal login

The desktop OAuth exchange currently returns a Bearer JWT. A public browser portal must not copy that token into `localStorage`. Phase 12.5B must add:

- Secure, HttpOnly, SameSite session cookies for the web portal.
- Explicit logout and session refresh/expiry behavior.
- CSRF protection for state-changing portal requests.
- A verified web redirect and Google callback contract.
- Middleware that accepts the portal cookie without changing the desktop Bearer flow.

Recommended API surface:

- `POST /api/v1/web-auth/google/exchange`
- `GET /api/v1/web-auth/session`
- `POST /api/v1/web-auth/logout`
- `GET /api/v1/web-auth/csrf`

## Product gaps intentionally deferred

- Plans currently contain entitlements, but no price or currency fields. Paid pricing and transactions belong to Phase 13.
- The download CTA is enabled only when a published version supplies a trusted HTTPS download URL.
- Portal account, license, and device screens remain a preview until the secure web session is implemented.
