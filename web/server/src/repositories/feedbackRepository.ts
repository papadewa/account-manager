import Database from "better-sqlite3";
import { v4 as uuidv4 } from "uuid";
import { AdminFeedbackDto, PublicTestimonialDto } from "../../../../shared/api-types.js";

export class FeedbackRepository {
  constructor(private db: Database.Database) {}

  create(data: {
    user_id?: string | null;
    device_id?: string | null;
    rating: number;
    comment?: string | null;
    display_name?: string | null;
    app_version?: string | null;
    platform?: string | null;
  }): AdminFeedbackDto {
    const now = Date.now();
    const id = `fb_${uuidv4().replace(/-/g, "").slice(0, 16)}`;
    const rating = Math.max(1, Math.min(5, Math.round(data.rating)));
    const comment = data.comment?.trim().slice(0, 1000) || null;
    const displayName = data.display_name?.trim().slice(0, 100) || "Pengguna Account Manager";
    const appVersion = data.app_version?.trim().slice(0, 50) || null;
    const platform = data.platform?.trim().slice(0, 50) || "win32";

    const stmt = this.db.prepare(`
      INSERT INTO feedbacks (
        id, user_id, device_id, rating, comment, display_name,
        app_version, platform, is_featured, status, admin_notes, created_at, updated_at
      ) VALUES (
        @id, @user_id, @device_id, @rating, @comment, @display_name,
        @app_version, @platform, 0, 'NEW', NULL, @created_at, @updated_at
      )
    `);

    stmt.run({
      id,
      user_id: data.user_id || null,
      device_id: data.device_id || null,
      rating,
      comment,
      display_name: displayName,
      app_version: appVersion,
      platform,
      created_at: now,
      updated_at: now,
    });

    return {
      id,
      user_id: data.user_id || null,
      device_id: data.device_id || null,
      rating,
      comment,
      display_name: displayName,
      app_version: appVersion,
      platform,
      is_featured: false,
      status: "NEW",
      admin_notes: null,
      created_at: now,
      updated_at: now,
    };
  }

  listPublicTestimonials(limit = 6): PublicTestimonialDto[] {
    const rows = this.db.prepare(`
      SELECT id, rating, comment, display_name, created_at
      FROM feedbacks
      WHERE is_featured = 1 AND status = 'APPROVED'
      ORDER BY created_at DESC
      LIMIT ?
    `).all(limit) as { id: string; rating: number; comment: string | null; display_name: string | null; created_at: number }[];

    return rows.map(r => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment || "Sangat puas dengan fitur Account Manager.",
      display_name: r.display_name || "Pengguna Terverifikasi",
      created_at: r.created_at,
    }));
  }

  listAll(options?: {
    rating?: number;
    status?: string;
    is_featured?: boolean;
    limit?: number;
    offset?: number;
  }): { items: AdminFeedbackDto[]; total: number; averageRating: number } {
    const conditions: string[] = [];
    const params: any[] = [];

    if (options?.rating !== undefined && options.rating >= 1 && options.rating <= 5) {
      conditions.push("rating = ?");
      params.push(options.rating);
    }
    if (options?.status) {
      conditions.push("status = ?");
      params.push(options.status);
    }
    if (options?.is_featured !== undefined) {
      conditions.push("is_featured = ?");
      params.push(options.is_featured ? 1 : 0);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = options?.limit || 50;
    const offset = options?.offset || 0;

    const countRow = this.db.prepare(`
      SELECT COUNT(*) as total, AVG(rating) as avg_rating
      FROM feedbacks
      ${whereClause}
    `).get(...params) as { total: number; avg_rating: number | null };

    const rows = this.db.prepare(`
      SELECT *
      FROM feedbacks
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as any[];

    const items: AdminFeedbackDto[] = rows.map(r => ({
      id: r.id,
      user_id: r.user_id,
      device_id: r.device_id,
      rating: r.rating,
      comment: r.comment,
      display_name: r.display_name,
      app_version: r.app_version,
      platform: r.platform,
      is_featured: Boolean(r.is_featured),
      status: r.status,
      admin_notes: r.admin_notes,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));

    return {
      items,
      total: countRow?.total || 0,
      averageRating: countRow?.avg_rating ? Math.round(countRow.avg_rating * 10) / 10 : 5.0,
    };
  }

  findById(id: string): AdminFeedbackDto | null {
    const row = this.db.prepare("SELECT * FROM feedbacks WHERE id = ?").get(id) as any;
    if (!row) return null;
    return {
      id: row.id,
      user_id: row.user_id,
      device_id: row.device_id,
      rating: row.rating,
      comment: row.comment,
      display_name: row.display_name,
      app_version: row.app_version,
      platform: row.platform,
      is_featured: Boolean(row.is_featured),
      status: row.status,
      admin_notes: row.admin_notes,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  update(id: string, patch: {
    is_featured?: boolean;
    status?: "NEW" | "APPROVED" | "REJECTED" | "ARCHIVED";
    admin_notes?: string;
  }): AdminFeedbackDto | null {
    const existing = this.findById(id);
    if (!existing) return null;

    const isFeatured = patch.is_featured !== undefined ? (patch.is_featured ? 1 : 0) : (existing.is_featured ? 1 : 0);
    const status = patch.status || existing.status;
    const adminNotes = patch.admin_notes !== undefined ? patch.admin_notes : existing.admin_notes;
    const now = Date.now();

    this.db.prepare(`
      UPDATE feedbacks
      SET is_featured = ?, status = ?, admin_notes = ?, updated_at = ?
      WHERE id = ?
    `).run(isFeatured, status, adminNotes, now, id);

    return this.findById(id);
  }
}
