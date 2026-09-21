import Database from "better-sqlite3";
import { ApplicationVersionEntity, ReleaseChannel } from "../../../../shared/api-types.js";

export class VersionRepository {
  constructor(private db: Database.Database) {}

  findById(id: string): ApplicationVersionEntity | null {
    const row = this.db.prepare('SELECT * FROM application_versions WHERE id = ?').get(id) as ApplicationVersionEntity | undefined;
    return row ? { ...row, mandatory: Boolean(row.mandatory) } : null;
  }

  create(version: Omit<ApplicationVersionEntity, "created_at">): ApplicationVersionEntity {
    const now = Date.now();
    const entity: ApplicationVersionEntity = {
      ...version,
      created_at: now,
    };

    const stmt = this.db.prepare(`
      INSERT INTO application_versions (
        id, version, platform, architecture, release_channel,
        download_url, package_hash, package_size, release_notes, mandatory,
        signature, signing_key_id, signature_algorithm, published_at, created_at
      )
      VALUES (
        @id, @version, @platform, @architecture, @release_channel,
        @download_url, @package_hash, @package_size, @release_notes, @mandatory,
        @signature, @signing_key_id, @signature_algorithm, @published_at, @created_at
      )
    `);

    stmt.run({
      ...entity,
      mandatory: entity.mandatory ? 1 : 0,
      signature: entity.signature ?? null,
      signing_key_id: entity.signing_key_id ?? null,
      signature_algorithm: entity.signature_algorithm ?? null,
    });

    return entity;
  }

  findLatest(platform: string, architecture: string, channel: ReleaseChannel = "STABLE"): ApplicationVersionEntity | null {
    const stmt = this.db.prepare(`
      SELECT * FROM application_versions 
      WHERE platform = ? COLLATE NOCASE 
        AND architecture = ? COLLATE NOCASE 
        AND release_channel = ? COLLATE NOCASE
      ORDER BY published_at DESC 
      LIMIT 1
    `);

    const row = stmt.get(platform, architecture, channel) as any;
    if (!row) return null;

    return {
      ...row,
      mandatory: Boolean(row.mandatory),
    };
  }

  listAll(): ApplicationVersionEntity[] {
    const stmt = this.db.prepare("SELECT * FROM application_versions ORDER BY published_at DESC");
    const rows = stmt.all() as any[];
    return rows.map(r => ({
      ...r,
      mandatory: Boolean(r.mandatory),
    }));
  }

  listByPlatform(platform: string, architecture: string, channel: ReleaseChannel = "STABLE"): ApplicationVersionEntity[] {
    const rows = this.db.prepare(`
      SELECT * FROM application_versions
      WHERE platform = ? COLLATE NOCASE
        AND architecture = ? COLLATE NOCASE
        AND release_channel = ? COLLATE NOCASE
      ORDER BY published_at DESC, version DESC
    `).all(platform, architecture, channel) as any[];
    return rows.map(row => ({ ...row, mandatory: Boolean(row.mandatory) }));
  }

  delete(id: string): boolean {
    const info = this.db.prepare("DELETE FROM application_versions WHERE id = ?").run(id);
    return info.changes > 0;
  }

  upsert(version: Omit<ApplicationVersionEntity, "created_at">): ApplicationVersionEntity {
    const existing = this.db.prepare(
      "SELECT id FROM application_versions WHERE version = ? AND platform = ? AND architecture = ? AND release_channel = ?"
    ).get(version.version, version.platform, version.architecture, version.release_channel) as { id: string } | undefined;

    if (existing) {
      this.db.prepare(`
        UPDATE application_versions
        SET download_url = ?, package_hash = ?, package_size = ?, release_notes = ?, mandatory = ?, published_at = ?
        WHERE id = ?
      `).run(
        version.download_url,
        version.package_hash,
        version.package_size,
        version.release_notes,
        version.mandatory ? 1 : 0,
        version.published_at,
        existing.id
      );
      return {
        ...version,
        id: existing.id,
        created_at: Date.now(),
      };
    }

    return this.create(version);
  }
}
