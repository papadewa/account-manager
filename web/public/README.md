# Account Manager Public Website

Phase 12.5 is delivered in bounded slices so the public experience can ship without weakening the desktop security baseline.

## Local development

```bash
npm run public:dev
```

The site runs at `http://127.0.0.1:4173` and proxies `/api` to the platform server at `http://127.0.0.1:4000`.

```bash
npm run public:build
```

The production bundle is written to `web/public/dist`. When present, the Express platform server serves it at `/` while preserving `/api` and `/admin`.

## Delivery slices

- **12.5A — Public foundation:** responsive landing page, plan entitlements, release-aware download CTA, and transparent portal preview.
- **12.5B — Secure web session:** HttpOnly cookie session, CSRF protection, logout/refresh, and Google web callback contract.
- **12.5C — User portal:** license status, device management, and verified release downloads.
- **12.5D — Production hardening:** accessibility, security headers, telemetry policy, deployment, and operational verification.

See `PHASE12.5-AUDIT.md` for the current API readiness and security boundary.
