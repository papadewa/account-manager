import { SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";
import { ApplicationVersionEntity, ReleaseChannel } from "../../../../../shared/api-types.js";

export class PostgresVersionRepository {
  constructor(private db: SqlClient) {}

  async findById(id: string): Promise<ApplicationVersionEntity | null> {
    const result = await this.db.query('SELECT * FROM application_versions WHERE id = $1', [id]);
    return result.rows[0] ? this.mapRow(result.rows[0]) : null;
  }

  private mapRow(r: any): ApplicationVersionEntity {
    return {
      id: r.id as string,
      version: r.version as string,
      platform: r.platform as string,
      architecture: r.architecture as string,
      release_channel: r.release_channel as ReleaseChannel,
      download_url: r.download_url as string,
      package_hash: r.package_hash as string,
      package_size: Number(r.package_size),
      release_notes: r.release_notes as string,
      mandatory: Boolean(r.mandatory),
      signature: (r.signature as string) ?? null,
      signing_key_id: (r.signing_key_id as string) ?? null,
      signature_algorithm: (r.signature_algorithm as string) ?? null,
      published_at: fromTimestamp(r.published_at as Date) || 0,
      created_at: fromTimestamp(r.created_at as Date) || 0,
    };
  }

  async create(version: Omit<ApplicationVersionEntity, "created_at">, client?: SqlClient): Promise<ApplicationVersionEntity> {
    const dbClient = client || this.db;
    const now = Date.now();
    const entity: ApplicationVersionEntity = {
      ...version,
      created_at: now,
    };

    await dbClient.query(
      `INSERT INTO application_versions (
        id, version, platform, architecture, release_channel,
        download_url, package_hash, package_size, release_notes, mandatory,
        signature, signing_key_id, signature_algorithm, published_at, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        entity.id,
        entity.version,
        entity.platform,
        entity.architecture,
        entity.release_channel,
        entity.download_url,
        entity.package_hash,
        entity.package_size,
        entity.release_notes,
        entity.mandatory,
        entity.signature ?? null,
        entity.signing_key_id ?? null,
        entity.signature_algorithm ?? null,
        toTimestamp(entity.published_at),
        toTimestamp(entity.created_at),
      ]
    );

    return entity;
  }

  async findLatest(platform: string, architecture: string, channel: ReleaseChannel = "STABLE"): Promise<ApplicationVersionEntity | null> {
    const res = await this.db.query(
      `SELECT * FROM application_versions
       WHERE LOWER(platform) = LOWER($1)
         AND LOWER(architecture) = LOWER($2)
         AND LOWER(release_channel) = LOWER($3)
       ORDER BY published_at DESC
       LIMIT 1`,
      [platform, architecture, channel]
    );

    if (res.rows.length === 0) return null;
    return this.mapRow(res.rows[0]);
  }

  async listAll(): Promise<ApplicationVersionEntity[]> {
    const res = await this.db.query(
      `SELECT * FROM application_versions ORDER BY published_at DESC`
    );
    return res.rows.map(r => this.mapRow(r));
  }

  async listByPlatform(platform: string, architecture: string, channel: ReleaseChannel = "STABLE"): Promise<ApplicationVersionEntity[]> {
    const res = await this.db.query(
      `SELECT * FROM application_versions
       WHERE LOWER(platform) = LOWER($1)
         AND LOWER(architecture) = LOWER($2)
         AND LOWER(release_channel) = LOWER($3)
       ORDER BY published_at DESC, version DESC`,
      [platform, architecture, channel]
    );
    return res.rows.map(r => this.mapRow(r));
  }

  async delete(id: string): Promise<boolean> {
    const res = await this.db.query(
      `DELETE FROM application_versions WHERE id = $1 RETURNING id`,
      [id]
    );
    return res.rows.length > 0;
  }

  async upsert(version: Omit<ApplicationVersionEntity, "created_at">, client?: SqlClient): Promise<ApplicationVersionEntity> {
    const dbClient = client || this.db;
    const now = Date.now();
    const entity: ApplicationVersionEntity = {
      ...version,
      created_at: now,
    };

    await dbClient.query(
      `INSERT INTO application_versions (
        id, version, platform, architecture, release_channel,
        download_url, package_hash, package_size, release_notes, mandatory,
        signature, signing_key_id, signature_algorithm, published_at, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      ON CONFLICT (version, platform, architecture, release_channel)
      DO UPDATE SET
        download_url = EXCLUDED.download_url,
        package_hash = EXCLUDED.package_hash,
        package_size = EXCLUDED.package_size,
        release_notes = EXCLUDED.release_notes,
        mandatory = EXCLUDED.mandatory,
        signature = EXCLUDED.signature,
        signing_key_id = EXCLUDED.signing_key_id,
        signature_algorithm = EXCLUDED.signature_algorithm,
        published_at = EXCLUDED.published_at`,
      [
        entity.id,
        entity.version,
        entity.platform,
        entity.architecture,
        entity.release_channel,
        entity.download_url,
        entity.package_hash,
        entity.package_size,
        entity.release_notes,
        entity.mandatory,
        entity.signature ?? null,
        entity.signing_key_id ?? null,
        entity.signature_algorithm ?? null,
        toTimestamp(entity.published_at),
        toTimestamp(entity.created_at),
      ]
    );

    return entity;
  }
}
