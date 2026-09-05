import Database from "better-sqlite3";

export interface WebOAuthStateRecord {
  id: string;
  state_hash: string;
  encrypted_pkce_verifier: string;
  return_to: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
}

export type OAuthStateConsumeResult =
  | { status: "valid"; record: WebOAuthStateRecord }
  | { status: "missing" | "expired" | "used" };

export class WebOAuthStateRepository {
  constructor(private db: Database.Database) {}

  create(record: WebOAuthStateRecord): void {
    this.db.prepare(`
      INSERT INTO web_oauth_states (
        id, state_hash, encrypted_pkce_verifier, return_to,
        created_at, expires_at, used_at
      ) VALUES (
        @id, @state_hash, @encrypted_pkce_verifier, @return_to,
        @created_at, @expires_at, @used_at
      )
    `).run(record);
  }

  consume(stateHash: string, now: number): OAuthStateConsumeResult {
    const transaction = this.db.transaction((): OAuthStateConsumeResult => {
      const record = this.db.prepare("SELECT * FROM web_oauth_states WHERE state_hash = ?").get(stateHash) as WebOAuthStateRecord | undefined;
      if (!record) return { status: "missing" };
      if (record.used_at !== null) return { status: "used" };
      if (now >= record.expires_at) return { status: "expired" };

      const claimed = this.db.prepare(`
        UPDATE web_oauth_states SET used_at = ?
        WHERE id = ? AND used_at IS NULL AND expires_at > ?
      `).run(now, record.id, now);
      if (claimed.changes !== 1) return { status: "used" };
      return { status: "valid", record: { ...record, used_at: now } };
    });
    return transaction();
  }

  cleanup(now: number): number {
    return this.db.prepare(`
      DELETE FROM web_oauth_states
      WHERE expires_at <= ? OR used_at IS NOT NULL
    `).run(now).changes;
  }
}
