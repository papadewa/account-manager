import { SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";

export interface UserResourceEntity {
  id: string;
  user_id: string;
  type: "account" | "group" | "preset";
  name: string;
  created_at: number;
}

export class PostgresResourceRepository {
  constructor(private db: SqlClient) {}

  async countByUserAndType(userId: string, type: "account" | "group" | "preset", client?: SqlClient): Promise<number> {
    const dbClient = client || this.db;
    const res = await dbClient.query(
      `SELECT COUNT(*)::integer AS cnt FROM user_resources WHERE user_id = $1 AND type = $2`,
      [userId, type]
    );
    return res.rows[0] ? Number(res.rows[0].cnt) : 0;
  }

  async create(
    resource: { id: string; userId: string; type: "account" | "group" | "preset"; name: string; createdAt: number },
    client?: SqlClient
  ): Promise<UserResourceEntity> {
    const dbClient = client || this.db;
    await dbClient.query(
      `INSERT INTO user_resources (id, user_id, type, name, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        resource.id,
        resource.userId,
        resource.type,
        resource.name,
        toTimestamp(resource.createdAt),
      ]
    );
    return {
      id: resource.id,
      user_id: resource.userId,
      type: resource.type,
      name: resource.name,
      created_at: resource.createdAt,
    };
  }

  async listByUserAndType(
    userId: string,
    type: "account" | "group" | "preset"
  ): Promise<UserResourceEntity[]> {
    const res = await this.db.query(
      `SELECT * FROM user_resources WHERE user_id = $1 AND type = $2 ORDER BY created_at ASC`,
      [userId, type]
    );
    return res.rows.map(r => ({
      id: r.id as string,
      user_id: r.user_id as string,
      type: r.type as "account" | "group" | "preset",
      name: r.name as string,
      created_at: fromTimestamp(r.created_at as Date) || 0,
    }));
  }
}
