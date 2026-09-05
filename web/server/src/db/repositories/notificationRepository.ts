import { SqlClient, toTimestamp, fromTimestamp } from "../postgres.js";
import { AdminNotificationSettingsEntity } from "../../../../../shared/api-types.js";

export class PostgresNotificationRepository {
  constructor(private db: SqlClient) {}

  private mapRow(r: any): AdminNotificationSettingsEntity {
    return {
      id: r.id as string,
      recipient_emails: (r.recipient_emails as string) || "",
      notify_on_payment_proof: Boolean(r.notify_on_payment_proof),
      notify_on_license_alert: Boolean(r.notify_on_license_alert),
      notify_on_system_alert: Boolean(r.notify_on_system_alert),
      is_enabled: Boolean(r.is_enabled),
      updated_at: fromTimestamp(r.updated_at as Date) || Date.now(),
    };
  }

  async getSettings(client?: SqlClient): Promise<AdminNotificationSettingsEntity> {
    const dbClient = client || this.db;
    const res = await dbClient.query(
      `SELECT * FROM admin_notification_settings WHERE id = 'default_notification_settings'`
    );

    if (res.rows.length === 0) {
      const now = Date.now();
      const defaultSettings: AdminNotificationSettingsEntity = {
        id: "default_notification_settings",
        recipient_emails: "",
        notify_on_payment_proof: true,
        notify_on_license_alert: true,
        notify_on_system_alert: true,
        is_enabled: true,
        updated_at: now,
      };

      await dbClient.query(
        `INSERT INTO admin_notification_settings (
          id, recipient_emails, notify_on_payment_proof, notify_on_license_alert, notify_on_system_alert, is_enabled, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (id) DO UPDATE SET
          recipient_emails = EXCLUDED.recipient_emails,
          notify_on_payment_proof = EXCLUDED.notify_on_payment_proof,
          notify_on_license_alert = EXCLUDED.notify_on_license_alert,
          notify_on_system_alert = EXCLUDED.notify_on_system_alert,
          is_enabled = EXCLUDED.is_enabled,
          updated_at = EXCLUDED.updated_at`,
        [
          defaultSettings.id,
          defaultSettings.recipient_emails,
          defaultSettings.notify_on_payment_proof,
          defaultSettings.notify_on_license_alert,
          defaultSettings.notify_on_system_alert,
          defaultSettings.is_enabled,
          toTimestamp(defaultSettings.updated_at),
        ]
      );
      return defaultSettings;
    }

    return this.mapRow(res.rows[0]);
  }

  async updateSettings(data: Partial<AdminNotificationSettingsEntity>, client?: SqlClient): Promise<AdminNotificationSettingsEntity> {
    const dbClient = client || this.db;
    const current = await this.getSettings(dbClient);
    const updated: AdminNotificationSettingsEntity = {
      ...current,
      ...data,
      updated_at: Date.now(),
    };

    await dbClient.query(
      `UPDATE admin_notification_settings
       SET recipient_emails = $1,
           notify_on_payment_proof = $2,
           notify_on_license_alert = $3,
           notify_on_system_alert = $4,
           is_enabled = $5,
           updated_at = $6
       WHERE id = 'default_notification_settings'`,
      [
        updated.recipient_emails,
        updated.notify_on_payment_proof,
        updated.notify_on_license_alert,
        updated.notify_on_system_alert,
        updated.is_enabled,
        toTimestamp(updated.updated_at),
      ]
    );

    return updated;
  }
}
