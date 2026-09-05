# Production network and authentication boundary

This directory is a deployment template, not evidence of a live deployment.
The intended topology is one canonical HTTPS origin:

```text
Internet -> Caddy :443 -> 127.0.0.1:4000 Express
  /             Public website
  /account/*    Portal
  /admin/*      Admin shell (authorization remains server-side)
  /api/v1/*     API
```

## Required operator configuration

1. Point the chosen hostname's A/AAAA records to the production host.
2. Set `PRIMARY_DOMAIN` and `ACME_EMAIL` for Caddy. Caddy owns public TLS,
   HTTP-to-HTTPS redirects, and automatic certificate renewal.
3. Keep Express bound to `HOST=127.0.0.1`; do not expose port 4000 publicly.
4. Set `TRUST_PROXY=loopback`. This makes only the loopback proxy authoritative
   for `X-Forwarded-For` and `X-Forwarded-Proto`; production hop counts and
   blanket `true` are rejected by startup validation.
5. Set `PUBLIC_ORIGIN=https://<hostname>`. Set `CORS_ORIGIN` to that exact value
   or omit it for same-origin browser use.
6. Set the Google Web Application callback to exactly
   `https://<hostname>/api/v1/web-auth/google/callback` in both the deployment
   environment and Google Cloud Console.
7. Set `DB_ENGINE=postgres`, `DB_SCOPE=production`, `DATABASE_SSL=true`, and
   `DATABASE_SSL_REJECT_UNAUTHORIZED=true`. If the platform chain is not in the
   Node trust store, set `DATABASE_CA_FILE` to an absolute server-side PEM path
   or configure `NODE_EXTRA_CA_CERTS` before starting Node.

The Caddy template caps request bodies at 1 MB and bounds upstream connection
and response-header waits. WebSocket proxying is intentionally absent because
the application does not use WebSockets.

## Deployment environment authority

Production values must come from the process manager or hosting platform.
The server deliberately does not load checkout `.env` files when
`NODE_ENV=production`. Repository `.env` and `web/server/.env` files are local
developer inputs only and must not be copied to the production host.

## Gates that require the live operator environment

Before opening public access, verify credential rotation, DNS, the public
certificate/hostname/expiry, observed headers, cookie acceptance, Google
Console publishing/test-user state, a real operator-authorized OAuth flow, and
the database CA chain. Source tests cannot substitute for these observations.
