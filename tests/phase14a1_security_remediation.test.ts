import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { validateRuntimeDatabaseConfig } from '../web/server/src/config/security.js';
import { GoogleWebAuthStateService } from '../web/server/src/services/googleWebAuthService.js';
import { PostgresAuditRepository } from '../web/server/src/db/repositories/auditRepository.js';
import { AuditRepository } from '../web/server/src/repositories/auditRepository.js';
import { PostgresWebSessionService } from '../web/server/src/db/services/postgresWebSessionService.js';
import { generateOpaqueToken, hashOpaqueToken } from '../web/server/src/services/webSessionService.js';
import { errorHandler } from '../web/server/src/middleware/errorHandler.js';

afterEach(() => vi.unstubAllEnvs());

describe('Phase 14A.1 production security remediation', () => {
  it.each([
    [{ NODE_ENV:'production' }, 'DB_ENGINE'],
    [{ NODE_ENV:'production', DB_ENGINE:'sqllite' }, 'DB_ENGINE'],
    [{ NODE_ENV:'production', DB_ENGINE:'sqlite', DB_SCOPE:'production' }, 'must be postgres'],
    [{ NODE_ENV:'production', DB_ENGINE:'postgres', DB_SCOPE:'production' }, 'DATABASE_URL'],
    [{ NODE_ENV:'development', DB_ENGINE:'postgres', DATABASE_URL:'postgresql://synthetic:test@localhost/test' }, 'DB_SCOPE'],
  ])('fails closed for unsafe engine/config %#', (env, message) => {
    expect(() => validateRuntimeDatabaseConfig(env)).toThrow(message);
  });
  it('allows explicit local sqlite and complete production postgres config', () => {
    expect(validateRuntimeDatabaseConfig({ NODE_ENV:'development', DB_ENGINE:'sqlite' })).toBe('sqlite');
    expect(validateRuntimeDatabaseConfig({ NODE_ENV:'production', DB_ENGINE:'postgres', DB_SCOPE:'production', DATABASE_URL:'postgresql://synthetic:test@localhost/test', DATABASE_SSL:'true', DATABASE_SSL_REJECT_UNAUTHORIZED:'true' })).toBe('postgres');
  });
  it('awaits OAuth persistence, consumes once, and rejects replay', async () => {
    vi.stubEnv('GOOGLE_WEB_CLIENT_ID', 'synthetic-client'); vi.stubEnv('GOOGLE_WEB_CLIENT_SECRET', 'synthetic-client-secret');
    vi.stubEnv('WEB_SESSION_SECRET', 'synthetic-session-secret-over-32-characters');
    const records = new Map<string, any>(); let createResolved = false;
    const store = {
      cleanup: async () => 0,
      create: async (r:any) => { await Promise.resolve(); records.set(r.state_hash, r); createResolved = true; },
      consume: async (hash:string, now:number) => { const r=records.get(hash); if(!r)return {status:'missing'}; if(r.used_at!==null)return {status:'used'}; r.used_at=now; return {status:'valid',record:r}; },
    };
    const service = new GoogleWebAuthStateService(store as any);
    const request = await service.createAuthorizationRequest('/account', 1000);
    expect(createResolved).toBe(true);
    expect((await service.consumeState(request.state, 1001)).returnTo).toBe('/account');
    await expect(service.consumeState(request.state, 1002)).rejects.toMatchObject({ code:'OAUTH_STATE_USED' });
  });
  it('uses one canonical exact CSRF hash and rejects wrong/old/foreign tokens', () => {
    const service = new PostgresWebSessionService({} as any, {} as any);
    const current=generateOpaqueToken(), old=generateOpaqueToken(), foreign=generateOpaqueToken();
    const session={csrf_secret_hash:hashOpaqueToken(current)} as any;
    expect(() => service.validateCsrf(session,current)).not.toThrow();
    for(const token of [undefined,'wrong',old,foreign]) expect(() => service.validateCsrf(session,token)).toThrowError(expect.objectContaining({code:'CSRF_TOKEN_INVALID'}));
  });
  it.each([PostgresAuditRepository, AuditRepository])('redacts nested/circular/bounded metadata with %s', repository => {
    const circular:any={ details:{ access_token:'secret', nested:{ password:'secret' }}, safe:'ok' }; circular.self=circular;
    const sanitized=repository.sanitizeMetadata(circular)!;
    expect(sanitized).toMatchObject({details:{access_token:'[REDACTED]',nested:{password:'[REDACTED]'}},safe:'ok',self:'[REDACTED]'});
    expect(JSON.stringify(sanitized)).not.toContain('"secret"');
  });
  it('does not expose raw database errors in production response', () => {
    vi.stubEnv('NODE_ENV','production');
    const json=vi.fn(); const status=vi.fn(()=>({json}));
    errorHandler({message:'relation users at secret-host',code:'23505'},{} as any,{status} as any,vi.fn());
    expect(json).toHaveBeenCalledWith({success:false,error:{code:'INTERNAL_SERVER_ERROR',message:'An unexpected server error occurred.'}});
    expect(JSON.stringify(json.mock.calls)).not.toContain('secret-host');
  });
  it('keeps source credentials out and cloud suites behind explicit guards', () => {
    const scan=JSON.parse(execFileSync(process.execPath,['web/server/scripts/audit-production-security.cjs'],{encoding:'utf8'}));
    expect(scan.findings.filter((f:any)=>f.kind==='CLOUD_CREDENTIAL_LITERAL'&&!/^\.env(?:$|\/)|^web\/server\/\.env/.test(f.file))).toEqual([]);
    const cloud=readFileSync(new URL('./phase13_5d1_supabase_cloud.test.ts',import.meta.url),'utf8');
    expect(cloud).toContain('RUN_SUPABASE_CLOUD_TESTS === "1"');
    expect(cloud).toContain('/^am_cloud_compat_[a-f0-9]{32}$/');
    const diagnostic=readFileSync(new URL('./phase13_5d2_pre_switch.test.ts',import.meta.url),'utf8');
    expect(diagnostic).toContain('RUN_PRODUCTION_READ_DIAGNOSTICS === "1"');
  });
  it('removes hostile Admin field interpolation and inline user-data handlers', () => {
    const source=readFileSync(new URL('../web/admin/index.html',import.meta.url),'utf8');
    for(const field of ['u.display_name','u.email','d.device_name','d.device_identifier','l.user_email','a.admin_email']) expect(source).not.toContain('${'+field+'}');
    expect(source).toContain('button.addEventListener("click", handler)');
  });
  it('uses explicit safe license serialization on every raw entity response', () => {
    const source=readFileSync(new URL('../web/server/src/db/routes/postgresRoutes.ts',import.meta.url),'utf8');
    expect(source).not.toMatch(/data:\s*\{\s*\.\.\.license/);
    expect(source).not.toContain('data: { ...license');
    expect(source).toContain('licenses: userLicenses.map(safeLicenseDto)');
    expect(source.match(/safeLicenseDto/g)?.length).toBeGreaterThanOrEqual(6);
  });
});
