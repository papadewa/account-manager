# Account Manager web production topology

The public website, user portal, and API are designed for one HTTPS origin:

```text
Reverse proxy / TLS termination
  -> Express
     /                 public React application
      /account/*        authenticated portal shell
      /api/v1/*         API
      /atur/*           independent admin application (legacy /admin/* returns 404)
```

## Required production configuration

- `PUBLIC_ORIGIN` is the root HTTPS origin, without a path, query, or fragment.
- `GOOGLE_WEB_REDIRECT_URI` uses the same origin and exactly `/api/v1/web-auth/google/callback`.
- `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_WEB_CLIENT_SECRET` belong to a Google Web Application client, not the Desktop client.
- `JWT_SECRET` and `WEB_SESSION_SECRET` are distinct random secrets of at least 32 characters.
- `TRUST_PROXY` is an explicit trusted proxy address/subnet (for a same-host
  loopback-only Caddy upstream, use `loopback`). Production hop counts and the
  value `true` are rejected.
- The reverse proxy forwards the original HTTPS scheme so Express can reason correctly about secure requests.
- `RELEASE_DOWNLOAD_ORIGIN` may optionally lock downloads to one HTTPS artifact/CDN origin.
- PostgreSQL production startup requires `DATABASE_SSL=true` and
  `DATABASE_SSL_REJECT_UNAUTHORIZED=true`. `DATABASE_CA_FILE` may point to an
  absolute server-side PEM bundle when the provider chain is not in Node's
  trust store.

## Release delivery

Release binaries belong in HTTPS object storage or a CDN. Its URL, SHA-256,
signature metadata, architecture, channel, and version are recorded once in
`application_versions`. The public download API, portal history, and Desktop
updater all read that record. The website does not maintain a second version
catalog.

## Caching and indexing

- Hashed Vite JavaScript and CSS assets are immutable for one year.
- HTML revalidates and is not stored as an immutable document.
- Browser session and portal API responses use `Cache-Control: no-store`.
- Admin HTML and sensitive API namespaces use `Cache-Control: no-store`.
- Admin JavaScript is authorized with a per-response CSP nonce; inline event
  handlers are prohibited. Inline style attributes remain temporarily allowed.
- Public plan/release metadata uses short revalidation windows.
- `/account/*`, `/atur/*`, `/api/*`, and `/login` are excluded from indexing
  through response headers and page metadata. Authentication remains the real
  access-control boundary. The retired `/admin/*` path returns 404.

HSTS is intentionally limited to the configured host. Subdomain and preload
directives should be considered only after ownership of every subdomain is
confirmed.

`/api/v1/health` is process liveness only. `/api/v1/health/ready` performs a
bounded PostgreSQL query and returns 503 without database details when the
database is unavailable.

The deployable Caddy boundary template and operator checklist live in
`web/server/deployment/`. Their presence does not prove DNS, TLS, or OAuth has
been configured on a live host.
