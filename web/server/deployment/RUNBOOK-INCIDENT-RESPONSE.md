# RUNBOOK: Production Security Incident Response & Credential Rotation

**System**: Account Manager Production Infrastructure  
**Classification**: High-Priority Operational Runbook  
**Last Updated**: 2026-09-05 (Phase 14D)  

---

## 1. Incident Classification & Severity Levels

| Level | Severity | Description | Response Time |
|---|---|---|---|
| **SEV-1** | **CRITICAL** | Production credential leak (DB password, JWT secret, session secret, Google OAuth secret), active unauthorized database access, or ransomware/tampering. | **Immediate (< 15 mins)** |
| **SEV-2** | **HIGH** | Production service unavailable, repeated readiness failure (503), persistent pool exhaustion, or elevated 5xx error rate (> 5%). | **< 1 hour** |
| **SEV-3** | **MEDIUM** | Degraded performance, elevated latency (> 1s), partial endpoint failure, or isolated rate-limiting anomalies. | **< 4 hours** |
| **SEV-4** | **LOW** | Cosmetic frontend bug, minor non-security log warning, non-critical telemetry issue. | **Next business day** |

---

## 2. SEV-1: Emergency Credential Rotation Procedures

### A. Supabase PostgreSQL Password Compromise
If the PostgreSQL password is leaked or suspected compromised:
1. **Rotate Password in Supabase Dashboard**:
   - Navigate to: **Project Settings > Database > Database Password**.
   - Generate a new, strong 32+ character password.
   - Click **Reset Database Password**.
2. **Update Web Service Environment on Render**:
   - Navigate to Render Dashboard > Web Service `account-manager-web` > **Environment**.
   - Update `DATABASE_URL` with the new password.
   - Click **Save Changes** (triggers an automated zero-downtime rolling restart).
3. **Verify Health & Connectivity**:
   ```bash
   curl -I https://accountmanager.my.id/api/v1/health/ready
   # Expected: HTTP 200 OK {"status":"ready","database":"ready"}
   ```

---

### B. Session Secret & JWT Secret Compromise
If `WEB_SESSION_SECRET` or `JWT_SECRET` is compromised:
1. **Generate New Cryptographic Secrets**:
   ```bash
   node -e "console.log('WEB_SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
   node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
   ```
2. **Update Render Environment**:
   - Replace `WEB_SESSION_SECRET` and `JWT_SECRET` in Render Environment variables.
   - Trigger deploy/restart.
3. **Invalidate All Historical Sessions in PostgreSQL**:
   - Connect to database and execute:
     ```sql
     UPDATE web_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL;
     ```
   - This immediately revokes all existing web cookies, forcing all users and admins to re-authenticate with fresh tokens.

---

### C. Google OAuth Client Secret Compromise
If `GOOGLE_WEB_CLIENT_SECRET` is compromised:
1. **Google Cloud Console**:
   - Go to Google Cloud Console > **APIs & Services > Credentials**.
   - Under OAuth 2.0 Client IDs, open the Web Client.
   - Click **Add secret** to generate a new secret.
   - Delete the old/compromised secret.
2. **Update Render Environment**:
   - Update `GOOGLE_WEB_CLIENT_SECRET` on Render.
   - Redeploy web service.
3. **Test OAuth Flow**:
   - Test login via `https://accountmanager.my.id/login` with Google Sign-In.

---

## 3. Account Suspension & Token Revocation

### Immediate User Account Suspension
If a customer or operator account is suspected compromised:
1. **Via Admin API or Web Admin Dashboard**:
   ```bash
   curl -X PATCH https://accountmanager.my.id/api/v1/admin/users/[USER_ID]/status \
     -H "Authorization: Bearer [ADMIN_TOKEN]" \
     -H "Content-Type: application/json" \
     -d '{"status": "SUSPENDED"}'
   ```
2. **Automatic Invalidation**:
   - The server immediately invalidates all active web sessions for that user (`webSessionRepo.revokeAllForUser`).
   - The user's JWT tokens will fail role checks (`USER_SUSPENDED`).

---

## 4. Post-Incident Review Template

Following any SEV-1 or SEV-2 incident, complete the post-mortem within 48 hours:
- **Incident Date & Time (UTC/WIB)**
- **Root Cause Analysis (RCA)**
- **Impact Assessment** (Affected users, duration, data exposed if any)
- **Resolution Timeline**
- **Action Items & Preventive Controls**
