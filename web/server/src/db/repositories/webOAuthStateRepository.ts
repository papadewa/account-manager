import type { WebOAuthStateRecord, OAuthStateConsumeResult } from '../../repositories/webOAuthStateRepository.js';
import { PostgresDatabase, toTimestamp, fromTimestamp } from '../postgres.js';

export class PostgresWebOAuthStateRepository {
  constructor(private readonly db: PostgresDatabase) {}
  async create(r: WebOAuthStateRecord): Promise<void> {
    await this.db.query(`INSERT INTO web_oauth_states
      (id,state_hash,encrypted_pkce_verifier,return_to,created_at,expires_at,used_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [r.id,r.state_hash,r.encrypted_pkce_verifier,r.return_to,toTimestamp(r.created_at),toTimestamp(r.expires_at),toTimestamp(r.used_at)]);
  }
  async consume(hash: string, now: number): Promise<OAuthStateConsumeResult> {
    return this.db.transaction(async tx => {
      const row = (await tx.query('SELECT * FROM web_oauth_states WHERE state_hash=$1 FOR UPDATE', [hash])).rows[0];
      if (!row) return { status: 'missing' };
      if (row.used_at !== null) return { status: 'used' };
      if (now >= fromTimestamp(row.expires_at)!) return { status: 'expired' };
      const updated = await tx.query('UPDATE web_oauth_states SET used_at=$1 WHERE id=$2 AND used_at IS NULL AND expires_at>$1 RETURNING id', [toTimestamp(now),row.id]);
      if (updated.rowCount !== 1) return { status: 'used' };
      return { status: 'valid', record: { id: row.id, state_hash: row.state_hash,
        encrypted_pkce_verifier: row.encrypted_pkce_verifier, return_to: row.return_to,
        created_at: fromTimestamp(row.created_at)!, expires_at: fromTimestamp(row.expires_at)!, used_at: now } };
    });
  }
  async cleanup(now: number): Promise<number> {
    return (await this.db.query('DELETE FROM web_oauth_states WHERE expires_at <= $1 OR used_at IS NOT NULL', [toTimestamp(now)])).rowCount!;
  }
}
