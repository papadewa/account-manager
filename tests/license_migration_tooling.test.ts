import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PostgresDatabase } from '../web/server/src/db/postgres.js';
import { migratePostgresPlaintextLicenseCredentials } from '../web/server/src/services/licenseCredentialMigrationService.js';
import { preflightLicenseMigration } from '../web/server/src/services/licenseMigrationPreflight.js';
import { applyCredentialSchemaOnly, applyConvergenceOnly, inspectCredentialSchema, credentialMigrationHistory, schemaConvergenceVersion } from '../web/server/src/db/licenseCredentialSchema.js';
import { validateMigrationTarget, verifyMigrationIdentity, requireMigrationWriteIntent } from '../web/server/src/services/licenseMigrationGates.js';
import { LicenseRepository } from '../web/server/src/repositories/licenseRepository.js';
import { encryptLicenseCredential, licenseEncryptionKeyReadiness } from '../web/server/src/security/licenseCredentialCrypto.js';
import { detectLicensePlaintext, encryptData, decryptData, runBackup } from '../web/server/scripts/backup-production.cjs';
import { runRestoreDrill } from '../web/server/scripts/restore-drill.cjs';

const key = Buffer.alloc(32, 77).toString('base64');
const raw = 'AM-PRO-12345678-12345678-12345678-12345678';
const hash = LicenseRepository.hashKey(raw);
const env = { DB_ENGINE:'postgres', DB_SCOPE:'test', NODE_ENV:'test', DATABASE_URL:'postgresql://tooling_test@127.0.0.1:55439/postgres', LICENSE_MIGRATION_EXPECTED_HOST:'127.0.0.1', LICENSE_MIGRATION_EXPECTED_DATABASE:'postgres', LICENSE_MIGRATION_EXPECTED_USER:'tooling_test', LICENSE_MIGRATION_EXPECTED_ROLE:'tooling_test', LICENSE_ENCRYPTION_KEY:key };
const intent = new Set(['--execute','--scope=test','--confirm-key-recovery-ready']);

describe('migration non-secret gates', () => {
  it('requires explicit mode, recovery acknowledgement, scope and separate key', () => {
    expect(() => requireMigrationWriteIntent(intent, env)).not.toThrow();
    for (const flag of intent) expect(() => requireMigrationWriteIntent(new Set([...intent].filter(v => v !== flag)), env)).toThrow();
    expect(() => requireMigrationWriteIntent(intent, {...env, BACKUP_ENCRYPTION_KEY:key})).toThrow('LICENSE_KEY_SEPARATION_FAILED');
  });
  it('rejects missing, malformed and wrong-length keys without echo', () => {
    for (const value of ['', 'not-base64', Buffer.alloc(16).toString('base64')]) expect(licenseEncryptionKeyReadiness(value).FORMAT_VALID).toBe('NO');
    expect(licenseEncryptionKeyReadiness(key)).toEqual({PRESENT:'YES', FORMAT_VALID:'YES'});
    expect(JSON.stringify(licenseEncryptionKeyReadiness(key)).includes(key)).toBe(false);
  });
  it('rejects ambiguous identity before connection and verifies synthetic production signals', async () => {
    expect(() => validateMigrationTarget({...env, LICENSE_MIGRATION_EXPECTED_HOST:'different.invalid'})).toThrow('PRODUCTION_IDENTITY_VERIFICATION_FAILED');
    expect(() => validateMigrationTarget({...env, DB_SCOPE:'production'})).toThrow('PRODUCTION_IDENTITY_VERIFICATION_FAILED');
    const production = {...env, DB_SCOPE:'production', NODE_ENV:'production', DATABASE_SSL:'true', DATABASE_SSL_REJECT_UNAUTHORIZED:'true'};
    const client = {query: async () => ({rows:[{database:'postgres',role:'tooling_test',schema:'public',tls:true}]})} as any;
    expect((await verifyMigrationIdentity(client, production)).SERVER_IDENTITY_MATCH).toBe('YES');
    await expect(verifyMigrationIdentity(client, {...production, LICENSE_MIGRATION_EXPECTED_ROLE:'other'})).rejects.toThrow('PRODUCTION_IDENTITY_VERIFICATION_FAILED');
  });
  it('recognizes verified pooler TLS without weakening plaintext rejection', async () => {
    const production = {...env, DB_SCOPE:'production', NODE_ENV:'production', DATABASE_SSL:'true', DATABASE_SSL_REJECT_UNAUTHORIZED:'true'};
    const poolerClient = {query: async (sql: string) => {
      if (/SHOW\s+ssl/i.test(sql)) return {rows:[{ssl:'on'}]};
      return {rows:[{database:'postgres',role:'tooling_test',schema:'public',tls:false}]};
    }} as any;
    expect((await verifyMigrationIdentity(poolerClient, production)).TLS_VERIFIED).toBe('YES');
    const nullTlsClient = {query: async (sql: string) => {
      if (/SHOW\s+ssl/i.test(sql)) return {rows:[{ssl:'on'}]};
      return {rows:[{database:'postgres',role:'tooling_test',schema:'public',tls:null}]};
    }} as any;
    expect((await verifyMigrationIdentity(nullTlsClient, production)).TLS_VERIFIED).toBe('YES');
    const sslOffClient = {query: async (sql: string) => {
      if (/SHOW\s+ssl/i.test(sql)) return {rows:[{ssl:'off'}]};
      return {rows:[{database:'postgres',role:'tooling_test',schema:'public',tls:false}]};
    }} as any;
    await expect(verifyMigrationIdentity(sslOffClient, production)).rejects.toThrow('PRODUCTION_IDENTITY_VERIFICATION_FAILED');
    const wrongDbClient = {query: async (sql: string) => {
      if (/SHOW\s+ssl/i.test(sql)) return {rows:[{ssl:'on'}]};
      return {rows:[{database:'other',role:'tooling_test',schema:'public',tls:false}]};
    }} as any;
    await expect(verifyMigrationIdentity(wrongDbClient, production)).rejects.toThrow('PRODUCTION_IDENTITY_VERIFICATION_FAILED');
    // Plaintext/unverified sessions never reach the gate: connection setup
    // fails closed first. The gate additionally refuses pooler-shaped
    // sessions when verified-TLS config is absent.
    await expect(verifyMigrationIdentity(poolerClient, {...production, DATABASE_SSL_REJECT_UNAUTHORIZED:'false'})).rejects.toThrow('PRODUCTION_IDENTITY_VERIFICATION_FAILED');
  });
  it('backup flags describe content and encrypted payload retains it', async () => {
    for (const value of [null, raw, '']) {
      const rows = [{id:'synthetic',license_key:value,license_key_hash:hash}];
      const metadata = detectLicensePlaintext(rows);
      expect(metadata.plaintextLicenseKeysPresent).toBe(value !== null);
      expect(metadata.plaintextLicenseKeyRowCount).toBe(value === null ? 0 : 1);
      const payload = {createdAt:new Date().toISOString(),data:{licenses:rows},tableCounts:{licenses:1},tableHashes:{licenses:createHash('sha256').update(JSON.stringify(rows)).digest('hex')}};
      const encoded = encryptData(Buffer.from(JSON.stringify(payload)), 'synthetic-backup-only');
      const decoded = JSON.parse(decryptData(encoded,'synthetic-backup-only').toString());
      expect(JSON.stringify(decoded) === JSON.stringify(payload)).toBe(true);
      const restored = await runRestoreDrill({payload:decoded});
      expect(restored.success).toBe(true);
    }
  });
});

describe.skipIf(process.env.RUN_LICENSE_TOOLING_POSTGRES !== '1')('synthetic loopback PostgreSQL migration tooling', () => {
  let db: PostgresDatabase;
  beforeEach(async () => {
    // Fixed fresh test cluster only. Never reads DATABASE_URL, dotenv, or private production config.
    db = new PostgresDatabase({host:'127.0.0.1',port:55439,database:'postgres',user:'tooling_test',ssl:false,max:1});
    await db.query('CREATE TEMP TABLE migrations (id serial PRIMARY KEY, name text, applied_at timestamptz)');
    await db.query('CREATE TEMP TABLE licenses (id text PRIMARY KEY, license_key text, license_key_hash text, updated_at timestamptz DEFAULT now())');
    for (const name of credentialMigrationHistory.slice(0,2)) await db.query('INSERT INTO migrations(name,applied_at) VALUES ($1,now())',[name]);
  });
  afterEach(async () => { if (db) await db.close(); });
  async function insert(id:string, value:string|null=raw, verifier:string|null=hash) {
    await db.query('INSERT INTO licenses(id,license_key,license_key_hash) VALUES($1,$2,$3)',[id,value,verifier]);
  }
  async function encrypted(id:string, bad=false) {
    await insert(id,null);
    const material = encryptLicenseCredential(raw,{licenseId:id,licenseKeyHash:hash},key);
    await db.query('UPDATE licenses SET license_key_ciphertext=$1,license_key_iv=$2,license_key_auth_tag=$3,license_key_encryption_version=$4 WHERE id=$5',
      [bad ? 'AAAA' : material.ciphertext,material.iv,material.authTag,material.version,id]);
  }
  async function snapshot() {
    const results = await Promise.all([
      db.query('SELECT * FROM licenses ORDER BY id'), db.query('SELECT * FROM migrations ORDER BY id'),
      db.query("SELECT attname,atttypid,attnotnull FROM pg_attribute WHERE attrelid='licenses'::regclass ORDER BY attnum"),
      db.query("SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='licenses'::regclass ORDER BY conname")
    ]);
    return createHash('sha256').update(JSON.stringify(results.map(r=>r.rows))).digest('hex');
  }
  it('applies only 003, leaves unrelated future work pending, reruns as no-op', async () => {
    await db.query('CREATE TEMP TABLE future_migration_probe (untouched boolean DEFAULT true)');
    const future = 'postgres_004_synthetic_future';
    expect((await inspectCredentialSchema(db,[...credentialMigrationHistory,future]))).toMatchObject({STATUS:'PENDING',UNRELATED_PENDING_MIGRATIONS:[future]});
    expect(await applyCredentialSchemaOnly(db)).toBe('APPLIED');
    const before = await snapshot();
    expect(await applyCredentialSchemaOnly(db)).toBe('ALREADY_APPLIED');
    expect(await snapshot()).toBe(before);
    expect((await db.query('SELECT name FROM migrations WHERE name=$1',[future])).rowCount).toBe(0);
    expect((await db.query('SELECT * FROM future_migration_probe')).rowCount).toBe(0);
  });
  it('converges baseline-era additions forward without rewriting history', async () => {
    // Permanent scratch database: 004 creates a permanent feedbacks table
    // whose foreign key cannot reference a TEMP users table (42P16).
    const database = 'tooling_convfn_' + Date.now();
    await db.query(`CREATE DATABASE ${database}`);
    const source = new PostgresDatabase({host:'127.0.0.1',port:55439,database,user:'tooling_test',ssl:false,max:1});
    try {
      await source.query('CREATE TABLE migrations(id serial PRIMARY KEY,name text,applied_at timestamptz)');
      await source.query('CREATE TABLE users(id text PRIMARY KEY)');
      await source.query('CREATE TABLE licenses(id text PRIMARY KEY,license_key text,license_key_hash text,updated_at timestamptz DEFAULT now())');
      await source.query('CREATE TABLE web_sessions(id text PRIMARY KEY,user_id text,revoked_at timestamptz)');
      await source.query('CREATE INDEX idx_web_sessions_user_active ON web_sessions(user_id, revoked_at)');
      for (const name of credentialMigrationHistory.slice(0,2)) await source.query('INSERT INTO migrations(name,applied_at) VALUES($1,now())',[name]);
      expect(await applyCredentialSchemaOnly(source)).toBe('APPLIED');
      await source.query('ALTER TABLE licenses DROP COLUMN license_key');
      expect(await applyConvergenceOnly(source)).toBe('APPLIED');
      const cols = (await source.query("SELECT column_name FROM information_schema.columns WHERE table_name='licenses'")).rows.map((r: { column_name: string }) => r.column_name);
      expect(cols).toContain('license_key');
      expect((await source.query("SELECT to_regclass('feedbacks') AS rel")).rows[0].rel).toBe('feedbacks');
      expect((await source.query("SELECT to_regclass('idx_web_sessions_user_active') AS rel")).rows[0].rel).toBe(null);
      const names = (await source.query('SELECT name FROM migrations ORDER BY id')).rows.map((r: { name: string }) => r.name);
      expect(names).toEqual([...credentialMigrationHistory, schemaConvergenceVersion]);
      expect((await inspectCredentialSchema(source)).STATUS).toBe('APPLIED');
      const settled = JSON.stringify((await source.query('SELECT * FROM migrations ORDER BY id')).rows);
      expect(await applyConvergenceOnly(source)).toBe('ALREADY_APPLIED');
      expect(JSON.stringify((await source.query('SELECT * FROM migrations ORDER BY id')).rows)).toBe(settled);
    } finally { await source.close(); await db.query(`DROP DATABASE ${database}`); }
  });
  it('refuses convergence before the credential migration is recorded', async () => {
    await expect(applyConvergenceOnly(db)).rejects.toThrow('CREDENTIAL_SCHEMA_PREREQUISITE_FAILED');
  });
  it('blocks inconsistent prerequisite without mutation', async () => {
    await db.query('DELETE FROM migrations WHERE id=2');
    const before = await snapshot();
    await expect(applyCredentialSchemaOnly(db)).rejects.toThrow('CREDENTIAL_SCHEMA_PREREQUISITE_FAILED');
    expect(await snapshot()).toBe(before);
  });
  it('rejects weakened schema constraints despite matching migration history', async () => {
    await applyCredentialSchemaOnly(db);
    await db.query('ALTER TABLE licenses DROP CONSTRAINT licenses_encrypted_credential_complete');
    await db.query('ALTER TABLE licenses ADD CONSTRAINT licenses_encrypted_credential_complete CHECK (true)');
    expect((await inspectCredentialSchema(db)).STATUS).toBe('BLOCKED');
  });
  it('preserves plaintext and stops on encryption configuration failure', async () => {
    await applyCredentialSchemaOnly(db); await insert('1'); await insert('2');
    const before = await snapshot();
    expect((await migratePostgresPlaintextLicenseCredentials(db,''))).toMatchObject({migrated:0,FAILED_LICENSE_ID:'1',FAILURE_CLASS:'ENCRYPTION_FAILURE'});
    expect(await snapshot()).toBe(before);
  });
  it('preflight before schema is read-only and does not apply migrations', async () => {
    await insert('pending');
    const before = await snapshot();
    expect((await preflightLicenseMigration(db,key)).PLAINTEXT_PENDING_MIGRATION).toBe(1);
    expect(await snapshot()).toBe(before);
    expect((await inspectCredentialSchema(db)).STATUS).toBe('PENDING');
  });
  it('classifies valid rows, dry-runs without mutation, executes and reruns unchanged', async () => {
    await applyCredentialSchemaOnly(db);
    await insert('hash-only',null); await insert('pending'); await encrypted('encrypted');
    const before = await snapshot();
    for (const simulate of [false,true]) {
      const summary = await preflightLicenseMigration(db,key,simulate);
      expect(summary).toMatchObject({HASH_ONLY:1,PLAINTEXT_PENDING_MIGRATION:1,ENCRYPTED_RECOVERABLE:1,INVALID_OR_INCONSISTENT:0,HASH_MATCH:1,DRY_RUN_ELIGIBLE:1,STATUS:'PASS'});
      expect(JSON.stringify(summary).includes(raw) || JSON.stringify(summary).includes(key)).toBe(false);
      expect(await snapshot()).toBe(before);
    }
    expect((await migratePostgresPlaintextLicenseCredentials(db,key)).migrated).toBe(1);
    const after = await snapshot();
    expect((await migratePostgresPlaintextLicenseCredentials(db,key)).migrated).toBe(0);
    expect(await snapshot()).toBe(after);
    expect((await preflightLicenseMigration(db,key,true))).toMatchObject({HASH_ONLY:1,ENCRYPTED_RECOVERABLE:2,PLAINTEXT_PENDING_MIGRATION:0});
  });
  it('detects all invalid/mixed candidates and corrupted encrypted metadata', async () => {
    await applyCredentialSchemaOnly(db);
    await insert('mismatch',raw,'0'.repeat(64)); await insert('missing',raw,null); await insert('format','bad');
    await encrypted('mixed'); await db.query('UPDATE licenses SET license_key=$1 WHERE id=$2',[raw,'mixed']);
    await db.query('ALTER TABLE licenses DROP CONSTRAINT licenses_encrypted_credential_complete');
    await insert('incomplete',null); await db.query("UPDATE licenses SET license_key_ciphertext='AAAA' WHERE id='incomplete'");
    await encrypted('corrupt',true);
    const before = await snapshot();
    const summary = await preflightLicenseMigration(db,key,true);
    expect(summary).toMatchObject({INVALID_OR_INCONSISTENT:6,HASH_MISMATCH:1,MISSING_HASH:1,INVALID_KEY_FORMAT:1,MIXED_STATE:1,OTHER_INVALID:2,EXECUTION_ALLOWED:'NO'});
    expect(await snapshot()).toBe(before);
  });
  it('blocks wrong key and missing key without mutation', async () => {
    await applyCredentialSchemaOnly(db); await encrypted('encrypted'); await insert('pending');
    const before = await snapshot();
    for (const value of ['',Buffer.alloc(32,12).toString('base64')]) expect((await preflightLicenseMigration(db,value,true)).EXECUTION_ALLOWED).toBe('NO');
    expect(await snapshot()).toBe(before);
  });
  it('stops at second invalid candidate; first commits and third is untouched', async () => {
    await applyCredentialSchemaOnly(db);
    await insert('1'); await insert('2',raw,'0'.repeat(64)); await insert('3');
    const summary = await migratePostgresPlaintextLicenseCredentials(db,key);
    expect(summary).toMatchObject({migrated:1,FAILED_LICENSE_ID:'2',FAILURE_CLASS:'HASH_MISMATCH',MIGRATED_BEFORE_STOP:1});
    const rows = (await db.query('SELECT id,license_key IS NULL AS removed FROM licenses ORDER BY id')).rows;
    expect(rows.map(r=>r.removed)).toEqual([true,false,false]);
  });
  it('rolls back persistence failure and skips later records', async () => {
    await applyCredentialSchemaOnly(db); await insert('1'); await insert('2'); await insert('3');
    await db.query("ALTER TABLE licenses ADD CONSTRAINT synthetic_write_failure CHECK (id <> '2' OR license_key IS NOT NULL)");
    const summary = await migratePostgresPlaintextLicenseCredentials(db,key);
    expect(summary).toMatchObject({migrated:1,FAILED_LICENSE_ID:'2',FAILURE_CLASS:'PERSISTENCE_FAILURE'});
    expect((await db.query('SELECT license_key IS NULL AS removed FROM licenses ORDER BY id')).rows.map(r=>r.removed)).toEqual([true,false,false]);
  });
  it('rolls back post-write tampering and skips later records', async () => {
    await applyCredentialSchemaOnly(db); await insert('1'); await insert('2'); await insert('3');
    await db.query("CREATE FUNCTION pg_temp.corrupt_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='2' THEN NEW.license_key_ciphertext='AAAA'; END IF; RETURN NEW; END $$");
    await db.query('CREATE TRIGGER corrupt_write BEFORE UPDATE ON licenses FOR EACH ROW EXECUTE FUNCTION pg_temp.corrupt_write()');
    const summary = await migratePostgresPlaintextLicenseCredentials(db,key);
    expect(summary).toMatchObject({migrated:1,FAILED_LICENSE_ID:'2',FAILURE_CLASS:'POST_WRITE_VERIFY_FAILURE'});
    expect((await db.query('SELECT license_key IS NULL AS removed FROM licenses ORDER BY id')).rows.map(r=>r.removed)).toEqual([true,false,false]);
  });
  it('creates truthful encrypted backup artifacts and restore drills before and after migration', async () => {
    const database = 'tooling_backup_' + Date.now();
    await db.query(`CREATE DATABASE ${database}`);
    const source = new PostgresDatabase({host:'127.0.0.1',port:55439,database,user:'tooling_test',ssl:false,max:1});
    const originalCa = process.env.DATABASE_CA_FILE;
    process.env.DATABASE_CA_FILE = path.join(process.env.ACCOUNT_MANAGER_TEST_ROOT!, 'no-ca-for-loopback');
    try {
      await source.query('CREATE TABLE licenses (id text PRIMARY KEY, license_key text, license_key_hash text, license_key_ciphertext text, license_key_iv text, license_key_auth_tag text, license_key_encryption_version integer)');
      await source.query('INSERT INTO licenses(id,license_key,license_key_hash) VALUES ($1,$2,$3)',['synthetic',raw,hash]);
      for (const pending of [true,false]) {
        if (!pending) expect((await migratePostgresPlaintextLicenseCredentials(source,key)).migrated).toBe(1);
        const result = await runBackup({outDir:path.join(process.env.ACCOUNT_MANAGER_TEST_ROOT!,pending?'before':'after'),passphrase:'synthetic-backup-only',databaseUrl:`postgresql://tooling_test@127.0.0.1:55439/${database}`});
        expect(result.manifest).toMatchObject({plaintextLicenseKeysPresent:pending,plaintextLicenseKeyRowCount:pending?1:0,plaintextLicenseKeysInBackup:pending?'YES':'NO'});
        const manifest = readFileSync(result.manifestFile,'utf8');
        expect(manifest.includes(raw) || manifest.includes(key)).toBe(false);
        const restored = await runRestoreDrill({backupFile:result.backupFile,manifestFile:result.manifestFile,passphrase:'synthetic-backup-only'});
        expect(restored.success).toBe(true);
        const payload = JSON.parse(decryptData(readFileSync(result.backupFile),'synthetic-backup-only').toString());
        expect(payload.security.plaintextLicenseKeys).toBe(pending);
        expect(Boolean(payload.data.licenses[0].license_key_ciphertext)).toBe(!pending);
        expect(JSON.stringify(payload).includes(key)).toBe(false);
      }
    } finally {
      if (originalCa === undefined) delete process.env.DATABASE_CA_FILE; else process.env.DATABASE_CA_FILE = originalCa;
      await source.close(); await db.query(`DROP DATABASE ${database}`);
    }
  });
  it('CLI gates, read-only modes, narrow schema application and execution work end-to-end', async () => {
    const database = 'tooling_cli_' + Date.now();
    await db.query(`CREATE DATABASE ${database}`);
    const source = new PostgresDatabase({host:'127.0.0.1',port:55439,database,user:'tooling_test',ssl:false,max:1});
    async function cli(args:string[], override:Record<string,string>={}) {
      return new Promise<{code:number|null,output:string}>(resolve => {
        const child = spawn(process.execPath,['--require','./web/server/scripts/node-userinfo-compat.cjs','--import','tsx','web/server/scripts/migrate-license-credentials.ts',...args],{
          env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,...env,DATABASE_SSL:'false',DATABASE_URL:`postgresql://tooling_test@127.0.0.1:55439/${database}`,LICENSE_MIGRATION_EXPECTED_DATABASE:database,...override},stdio:['ignore','pipe','pipe']});
        let output=''; child.stdout.on('data',d=>output+=d); child.stderr.on('data',d=>output+=d);
        child.on('close',code=>resolve({code,output}));
      });
    }
    async function state() { return createHash('sha256').update(JSON.stringify((await source.query('SELECT to_jsonb(l) AS row FROM licenses l ORDER BY id')).rows) + JSON.stringify((await source.query('SELECT * FROM migrations ORDER BY id')).rows)).digest('hex'); }
    try {
      await source.query('CREATE TABLE migrations(id serial PRIMARY KEY,name text,applied_at timestamptz)');
      await source.query('CREATE TABLE licenses(id text PRIMARY KEY,license_key text,license_key_hash text,updated_at timestamptz DEFAULT now())');
      for (const name of credentialMigrationHistory.slice(0,2)) await source.query('INSERT INTO migrations(name,applied_at) VALUES($1,now())',[name]);
      await source.query('INSERT INTO licenses(id,license_key,license_key_hash) VALUES($1,$2,$3)',['pending',raw,hash]);
      const before = await state();
      for (const args of [[],['--execute'],['--preflight'],['--dry-run']]) {
        expect((await cli(args)).code).toBe(1);
        expect(await state()).toBe(before);
      }
      const wrong = await cli(['--execute','--scope=test','--confirm-key-recovery-ready'],{LICENSE_MIGRATION_EXPECTED_HOST:'wrong.invalid'});
      expect(wrong.output.includes('PRODUCTION_IDENTITY_VERIFICATION_FAILED')).toBe(true);
      expect(await state()).toBe(before);
      expect((await cli(['--apply-schema','--scope=test','--confirm-key-recovery-ready'])).code).toBe(0);
      const ready = await state();
      for (const mode of ['--preflight','--dry-run']) {
        const result = await cli([mode]); expect(result.code).toBe(0);
        expect(result.output.includes(raw) || result.output.includes(key)).toBe(false);
        expect(await state()).toBe(ready);
      }
      await source.query('INSERT INTO licenses(id,license_key,license_key_hash) VALUES($1,$2,$3)',['invalid',raw,'0'.repeat(64)]);
      const invalid = await state();
      expect((await cli([...intent])).code).toBe(1); expect(await state()).toBe(invalid);
      await source.query("DELETE FROM licenses WHERE id='invalid'");
      expect((await cli([...intent])).code).toBe(0);
      const migrated = await state();
      expect((await cli([...intent])).code).toBe(0); expect(await state()).toBe(migrated);
    } finally { await source.close(); await db.query(`DROP DATABASE ${database}`); }
  },30000);
  it('CLI convergence applies 004 forward then reports execution allowed', async () => {
    const database = 'tooling_conv_' + Date.now();
    await db.query(`CREATE DATABASE ${database}`);
    const source = new PostgresDatabase({host:'127.0.0.1',port:55439,database,user:'tooling_test',ssl:false,max:1});
    async function cli(args:string[]) {
      return new Promise<{code:number|null,output:string}>(resolve => {
        const child = spawn(process.execPath,['--require','./web/server/scripts/node-userinfo-compat.cjs','--import','tsx','web/server/scripts/migrate-license-credentials.ts',...args],{
          env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,...env,DATABASE_SSL:'false',DATABASE_URL:`postgresql://tooling_test@127.0.0.1:55439/${database}`,LICENSE_MIGRATION_EXPECTED_DATABASE:database},stdio:['ignore','pipe','pipe']});
        let output=''; child.stdout.on('data',d=>output+=d); child.stderr.on('data',d=>output+=d);
        child.on('close',code=>resolve({code,output}));
      });
    }
    try {
      await source.query('CREATE TABLE migrations(id serial PRIMARY KEY,name text,applied_at timestamptz)');
      await source.query('CREATE TABLE users(id text PRIMARY KEY)');
      await source.query('CREATE TABLE licenses(id text PRIMARY KEY,license_key text,license_key_hash text,updated_at timestamptz DEFAULT now())');
      for (const name of credentialMigrationHistory.slice(0,2)) await source.query('INSERT INTO migrations(name,applied_at) VALUES($1,now())',[name]);
      expect((await cli(['--apply-convergence','--scope=test','--confirm-key-recovery-ready'])).code).toBe(1);
      expect((await cli(['--apply-schema','--scope=test','--confirm-key-recovery-ready'])).code).toBe(0);
      const conv = await cli(['--apply-convergence','--scope=test','--confirm-key-recovery-ready']);
      expect(conv.code).toBe(0);
      expect(conv.output.includes('APPLIED')).toBe(true);
      const names = (await source.query('SELECT name FROM migrations ORDER BY id')).rows.map((r: { name: string }) => r.name);
      expect(names).toEqual([...credentialMigrationHistory, schemaConvergenceVersion]);
      expect((await cli(['--apply-convergence','--scope=test','--confirm-key-recovery-ready'])).output.includes('ALREADY_APPLIED')).toBe(true);
      const ready = await cli(['--dry-run']);
      expect(ready.code).toBe(0);
      expect(ready.output.includes('"EXECUTION_ALLOWED":"YES"')).toBe(true);
      expect(ready.output.includes(raw) || ready.output.includes(key)).toBe(false);
    } finally { await source.close(); await db.query(`DROP DATABASE ${database}`); }
  },30000);
});
