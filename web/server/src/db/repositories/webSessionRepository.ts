export type { WebSessionRecord } from '../../repositories/webSessionRepository.js';
import type { WebSessionRecord } from '../../repositories/webSessionRepository.js';
import { type SqlClient, toTimestamp, fromTimestamp } from '../postgres.js';

function record(row: Record<string, any>): WebSessionRecord {
  return { id: row.id, user_id: row.user_id, token_hash: row.token_hash, csrf_secret_hash: row.csrf_secret_hash,
    created_at: fromTimestamp(row.created_at)!, last_used_at: fromTimestamp(row.last_used_at)!,
    expires_at: fromTimestamp(row.expires_at)!, revoked_at: fromTimestamp(row.revoked_at) };
}

export class PostgresWebSessionRepository {
  constructor(private readonly db: SqlClient) {}
  async create(r: WebSessionRecord, client: SqlClient = this.db): Promise<WebSessionRecord> {
    const result = await client.query(`INSERT INTO web_sessions
      (id,user_id,token_hash,csrf_secret_hash,created_at,last_used_at,expires_at,revoked_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [r.id,r.user_id,r.token_hash,r.csrf_secret_hash,toTimestamp(r.created_at),toTimestamp(r.last_used_at),toTimestamp(r.expires_at),toTimestamp(r.revoked_at)]);
    return record(result.rows[0]);
  }
  async findByTokenHash(hash: string): Promise<WebSessionRecord | null> {
    const row = (await this.db.query('SELECT * FROM web_sessions WHERE token_hash=$1', [hash])).rows[0];
    return row ? record(row) : null;
  }
  async findById(id: string): Promise<WebSessionRecord | null> {
    const row = (await this.db.query('SELECT * FROM web_sessions WHERE id=$1', [id])).rows[0];
    return row ? record(row) : null;
  }
  async updateLastUsed(id: string, now: number): Promise<void> {
    await this.db.query('UPDATE web_sessions SET last_used_at=$1 WHERE id=$2 AND revoked_at IS NULL', [toTimestamp(now),id]);
  }
  async touch(id: string, now: number): Promise<void> {
    return this.updateLastUsed(id, now);
  }
  async updateCsrfHash(id: string, hash: string): Promise<void> {
    await this.db.query('UPDATE web_sessions SET csrf_secret_hash=$1 WHERE id=$2 AND revoked_at IS NULL', [hash,id]);
  }
  async revoke(id: string, now: number): Promise<boolean> {
    return (await this.db.query('UPDATE web_sessions SET revoked_at=COALESCE(revoked_at,$1) WHERE id=$2', [toTimestamp(now),id])).rowCount! > 0;
  }
  async revokeAllForUser(id: string, now: number, client: SqlClient = this.db): Promise<number> {
    return (await client.query('UPDATE web_sessions SET revoked_at=$1 WHERE user_id=$2 AND revoked_at IS NULL', [toTimestamp(now),id])).rowCount!;
  }
  async cleanup(now: number, client: SqlClient = this.db): Promise<number> {
    return (await client.query('DELETE FROM web_sessions WHERE expires_at <= $1 OR (revoked_at IS NOT NULL AND revoked_at <= $2)',
      [toTimestamp(now),toTimestamp(now-30*24*60*60*1000)])).rowCount!;
  }
}
