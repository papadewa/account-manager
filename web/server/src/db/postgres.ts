import { Pool, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

/** Deliberately excludes connection details and raw driver errors. */
export class PersistenceError extends Error {
  constructor(public readonly code: 'DATABASE_UNAVAILABLE' | 'DATABASE_CONFLICT' | 'DATABASE_REFERENCE' | 'DATABASE_ERROR') {
    super(code === 'DATABASE_CONFLICT' ? 'The operation conflicts with existing data.' :
      code === 'DATABASE_REFERENCE' ? 'The referenced record is unavailable.' : 'Database operation failed.');
    this.name = 'PersistenceError';
  }
}

function safeError(error: unknown): PersistenceError {
  if (error instanceof PersistenceError) return error;
  const code = (error as { code?: string } | null)?.code;
  return new PersistenceError(code === '23505' ? 'DATABASE_CONFLICT' : code === '23503' ? 'DATABASE_REFERENCE' :
    code?.startsWith('08') || ['ECONNREFUSED', 'ETIMEDOUT', '57P01'].includes(code ?? '') ? 'DATABASE_UNAVAILABLE' : 'DATABASE_ERROR');
}

export function postgresConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  let url: URL;
  try { url = new URL(env.DATABASE_URL ?? ''); } catch { throw new Error('A PostgreSQL DATABASE_URL is required.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('DATABASE_URL must use PostgreSQL.');
  // URL SSL options can override node-postgres TLS verification; configure it here only.
  if ([...url.searchParams.keys()].some(key => key.toLowerCase().startsWith('ssl'))) {
    throw new Error('Configure TLS with DATABASE_SSL, not URL parameters.');
  }
  const mode = env.DATABASE_SSL ?? 'true';
  if (!['true', 'false'].includes(mode)) throw new Error('DATABASE_SSL must be true or false.');
  const verification = env.DATABASE_SSL_REJECT_UNAUTHORIZED ?? 'true';
  if (!['true', 'false'].includes(verification)) {
    throw new Error('DATABASE_SSL_REJECT_UNAUTHORIZED must be true or false.');
  }
  if (env.NODE_ENV === 'production' && (mode !== 'true' || verification !== 'true')) {
    throw new Error('Production PostgreSQL requires verified TLS with certificate verification.');
  }
  const max = Number(env.DATABASE_POOL_MAX ?? '5');
  if (!Number.isInteger(max) || max < 1 || max > 20) throw new Error('DATABASE_POOL_MAX must be between 1 and 20.');
  let ca: string | undefined;
  const caFile = env.DATABASE_CA_FILE?.trim();
  if (caFile) {
    if (env.NODE_ENV === 'production' && !isAbsolute(caFile)) {
      throw new Error('DATABASE_CA_FILE must be an absolute server-side path in production.');
    }
    const resolved = resolve(caFile);
    let size: number;
    try { size = statSync(resolved).size; } catch { throw new Error('DATABASE_CA_FILE cannot be read.'); }
    if (size < 1 || size > 1024 * 1024) throw new Error('DATABASE_CA_FILE has an invalid size.');
    try { ca = readFileSync(resolved, 'utf8'); } catch { throw new Error('DATABASE_CA_FILE cannot be read.'); }
    if (!ca.includes('-----BEGIN CERTIFICATE-----') || !ca.includes('-----END CERTIFICATE-----')) {
      throw new Error('DATABASE_CA_FILE must contain PEM certificates.');
    }
  } else if (url.hostname.includes('supabase.com')) {
    try {
      const defaultSupabaseCa = new URL('../../certs/supabase-prod-ca-2021.crt', import.meta.url);
      ca = readFileSync(defaultSupabaseCa, 'utf8');
    } catch {
      // If bundled certificate is unavailable, proceed to default certificate store
    }
  }
  return { connectionString: url.toString(), ssl: mode === 'true' ? {
      rejectUnauthorized: verification === 'true',
      ...(ca ? { ca } : {}),
    } : false,
    max, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000, statement_timeout: 30000 };
}

export interface SqlClient {
  query<Row extends QueryResultRow = QueryResultRow>(sql: string, values?: readonly unknown[]): Promise<QueryResult<Row>>;
}

export class PostgresDatabase implements SqlClient {
  private readonly pool: Pool;
  constructor(config: PoolConfig) {
    this.pool = new Pool(config);
    // Idle-client errors must not terminate the process or print credentials/SQL.
    this.pool.on('error', () => {});
  }
  async query<Row extends QueryResultRow = QueryResultRow>(sql: string, values: readonly unknown[] = []): Promise<QueryResult<Row>> {
    try { return await this.pool.query<Row>(sql, [...values]); } catch (error) { throw safeError(error); }
  }
  async ready(timeoutMs = 5000): Promise<void> {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
      throw new Error('Readiness timeout must be between 100 and 30000 milliseconds.');
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.query('SELECT 1'),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new PersistenceError('DATABASE_UNAVAILABLE')), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  async close(): Promise<void> { await this.pool.end(); }
  getPoolStats(): { totalCount: number; idleCount: number; waitingCount: number; inUseCount: number } {
    const total = this.pool?.totalCount ?? 0;
    const idle = this.pool?.idleCount ?? 0;
    const waiting = this.pool?.waitingCount ?? 0;
    return {
      totalCount: total,
      idleCount: idle,
      waitingCount: waiting,
      inUseCount: Math.max(0, total - idle),
    };
  }

  /** No automatic retry: a failed COMMIT can have an unknown outcome. */
  async transaction<T>(work: (client: SqlClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect().catch(error => { throw safeError(error); });
    let discard = false;
    try {
      await client.query('BEGIN');
      const tx: SqlClient = { query: async <Row extends QueryResultRow>(sql: string, values: readonly unknown[] = []) => {
        try { return await client.query<Row>(sql, [...values]); } catch (error) { throw safeError(error); }
      } };
      const result = await work(tx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      // Preserve business errors thrown by the callback, sanitize raw driver failures.
      if (error instanceof Error && !('severity' in error) && !('syscall' in error)) throw error;
      throw safeError(error);
    } finally { client.release(discard); }
  }
}

export function toTimestamp(value: number | null): Date | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || !Number.isFinite(new Date(value).getTime())) throw new Error('Invalid timestamp.');
  return new Date(value);
}
export function fromTimestamp(value: Date | null): number | null {
  if (value === null) return null;
  const result = value.getTime();
  if (!Number.isSafeInteger(result)) throw new Error('Invalid database timestamp.');
  return result;
}
