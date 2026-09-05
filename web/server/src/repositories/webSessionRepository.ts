import Database from "better-sqlite3";

export interface WebSessionRecord {
  id: string;
  user_id: string;
  token_hash: string;
  csrf_secret_hash: string;
  created_at: number;
  last_used_at: number;
  expires_at: number;
  revoked_at: number | null;
}

export class WebSessionRepository {
  constructor(private db: Database.Database) {}

  create(record: WebSessionRecord): WebSessionRecord {
    this.db.prepare(`
      INSERT INTO web_sessions (
        id, user_id, token_hash, csrf_secret_hash,
        created_at, last_used_at, expires_at, revoked_at
      ) VALUES (
        @id, @user_id, @token_hash, @csrf_secret_hash,
        @created_at, @last_used_at, @expires_at, @revoked_at
      )
    `).run(record);
    return record;
  }

  findByTokenHash(tokenHash: string): WebSessionRecord | null {
    return (this.db.prepare("SELECT * FROM web_sessions WHERE token_hash = ?").get(tokenHash) as WebSessionRecord | undefined) || null;
  }

  findById(id: string): WebSessionRecord | null {
    return (this.db.prepare("SELECT * FROM web_sessions WHERE id = ?").get(id) as WebSessionRecord | undefined) || null;
  }

  updateLastUsed(id: string, lastUsedAt: number): void {
    this.db.prepare("UPDATE web_sessions SET last_used_at = ? WHERE id = ? AND revoked_at IS NULL").run(lastUsedAt, id);
  }

  updateCsrfHash(id: string, csrfSecretHash: string): void {
    this.db.prepare("UPDATE web_sessions SET csrf_secret_hash = ? WHERE id = ? AND revoked_at IS NULL").run(csrfSecretHash, id);
  }

  revoke(id: string, revokedAt: number): boolean {
    const result = this.db.prepare(`
      UPDATE web_sessions
      SET revoked_at = COALESCE(revoked_at, ?)
      WHERE id = ?
    `).run(revokedAt, id);
    return result.changes > 0;
  }

  revokeAllForUser(userId: string, revokedAt: number): number {
    return this.db.prepare(`
      UPDATE web_sessions SET revoked_at = ?
      WHERE user_id = ? AND revoked_at IS NULL
    `).run(revokedAt, userId).changes;
  }

  cleanup(now: number): number {
    const revokedRetentionCutoff = now - 30 * 24 * 60 * 60 * 1000;
    return this.db.prepare(`
      DELETE FROM web_sessions
      WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)
    `).run(now, revokedRetentionCutoff).changes;
  }
}
