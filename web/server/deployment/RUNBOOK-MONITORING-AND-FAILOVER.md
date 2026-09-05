# RUNBOOK: Production Monitoring, Alert Thresholds & Failover

**System**: Account Manager Production Web Service  
**Hosting**: Render (Singapore) + Cloudflare Edge + Supabase PostgreSQL  
**Classification**: Operational Runbook  
**Last Updated**: 2026-09-05 (Phase 14D)  

---

## 1. Monitoring Architecture & Observability Overview

Account Manager production utilizes a layered observability model:

1. **Edge Layer (Cloudflare)**:
   - HTTPS traffic, HTTP/2 & HTTP/3 metrics, SSL handshake times.
   - WAF events, DDoS mitigations, rate limit triggers.
   - Cache hit ratios on public assets and release artifacts.

2. **Application Layer (Render Container)**:
   - Node.js runtime process metrics (CPU usage, memory RSS, event loop lag).
   - HTTP response codes (2xx, 4xx, 5xx) and throughput.
   - Health probes:
     - Liveness: `GET /api/v1/health`
     - Readiness: `GET /api/v1/health/ready` (bounded `SELECT 1` probe)
   - Authenticated Admin Diagnostics: `GET /api/v1/admin/diagnostics`

3. **Database Layer (Supabase PostgreSQL)**:
   - Supabase Session Pooler connection counts and active client threads.
   - Query response times, disk I/O, cache hit ratios.

> [!NOTE]
> **Alert Delivery Disclosure**: Automated webhook/pager alert delivery (e.g. PagerDuty, Opsgenie, Datadog) is not currently connected to an external SaaS notification provider. Health monitoring is performed via Cloudflare health checks, Render automatic container restart on liveness failure, and manual operator inspection of `/api/v1/health/ready`.

---

## 2. Operational Thresholds & Action Matrix

| Metric | Warning Threshold | Critical Threshold | Automated Action | Operator Response Action |
|---|---|---|---|---|
| **HTTP 5xx Error Rate** | > 1% for 5 mins | > 5% for 2 mins | Cloudflare rate-limits anomalies | Inspect Render container logs for uncaught exceptions; check DB connectivity. |
| **Readiness Probe** | Failure (1 poll) | Failure (3 consecutive polls) | Render marks instance unready | Check Supabase database status, verify pooler port, check credentials. |
| **API Latency (p95)** | > 500ms | > 1500ms | None | Check for slow queries in Postgres logs; inspect database connection pool. |
| **DB Pool Waiting** | `waitingCount > 0` | `waitingCount > 5` | None | Scale up `DATABASE_POOL_MAX` if Supabase pooler allows, or investigate unreleased clients. |
| **Container Memory** | > 70% of limit | > 85% of limit | Render restarts container if OOM | Profile memory in diagnostics; restart container during low-traffic window. |
| **Supabase Pause** | Low activity alert | Project Paused | Service returns 503 | Log in to Supabase Console and click **Restore project**. |

---

## 3. Connection Pool Starvation & Exhaustion Troubleshooting

If `GET /api/v1/admin/diagnostics` reports `pool.waiting > 0` or readiness fails with `DATABASE_UNAVAILABLE`:

1. **Check Pool Stats**:
   Query the diagnostics endpoint:
   ```bash
   curl -s -H "Authorization: Bearer [ADMIN_TOKEN]" https://accountmanager.my.id/api/v1/admin/diagnostics
   ```
   Inspect:
   ```json
   {
     "pool": {
       "total": 5,
       "idle": 0,
       "waiting": 3,
       "inUse": 5
     }
   }
   ```

2. **Remediation Steps**:
   - Verify Supabase Session Pooler: Ensure the database URL points to the pooler hostname on port `5432` or `6543` (transaction mode), rather than direct connection (`db.[project].supabase.co`).
   - If Render container has low connection limits, adjust `DATABASE_POOL_MAX` in Render environment:
     ```
     DATABASE_POOL_MAX=10
     ```
   - Restart the Render web service to flush hanging connection handles.

---

## 4. Cloudflare Edge Rate Limiting & DDoS Controls

If the service experiences malicious traffic spikes or brute-force attempts:
1. **Cloudflare Security > WAF**:
   - Verify that Cloudflare Edge Rate Limiting is active.
   - For `/api/v1/web-auth/*` and `/api/v1/licenses/activate`, enforce rate limiting of max 10 requests per minute per IP.
2. **Under Attack Mode**:
   - In Cloudflare Dashboard, toggle **Under Attack Mode** to present managed challenges if a distributed flood threatens container capacity.
