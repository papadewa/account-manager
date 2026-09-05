import Database from "better-sqlite3";
import { AdminNotificationSettingsEntity } from "../../../../shared/api-types.js";

export class NotificationRepository {
  constructor(private db: Database.Database) {}

  getSettings(): AdminNotificationSettingsEntity {
    const row = this.db.prepare("SELECT * FROM admin_notification_settings WHERE id = 'default_notification_settings'").get() as any;
    if (!row) {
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
      this.db.prepare(`
        INSERT OR REPLACE INTO admin_notification_settings (id, recipient_emails, notify_on_payment_proof, notify_on_license_alert, notify_on_system_alert, is_enabled, updated_at)
        VALUES (@id, @recipient_emails, @notify_on_payment_proof, @notify_on_license_alert, @notify_on_system_alert, @is_enabled, @updated_at)
      `).run({
        ...defaultSettings,
        notify_on_payment_proof: defaultSettings.notify_on_payment_proof ? 1 : 0,
        notify_on_license_alert: defaultSettings.notify_on_license_alert ? 1 : 0,
        notify_on_system_alert: defaultSettings.notify_on_system_alert ? 1 : 0,
        is_enabled: defaultSettings.is_enabled ? 1 : 0,
      });
      return defaultSettings;
    }

    return {
      id: row.id,
      recipient_emails: row.recipient_emails || "",
      notify_on_payment_proof: Boolean(row.notify_on_payment_proof),
      notify_on_license_alert: Boolean(row.notify_on_license_alert),
      notify_on_system_alert: Boolean(row.notify_on_system_alert),
      is_enabled: Boolean(row.is_enabled),
      updated_at: row.updated_at,
    };
  }

  updateSettings(data: Partial<AdminNotificationSettingsEntity>): AdminNotificationSettingsEntity {
    const current = this.getSettings();
    const updated: AdminNotificationSettingsEntity = {
      ...current,
      ...data,
      updated_at: Date.now(),
    };

    this.db.prepare(`
      UPDATE admin_notification_settings
      SET recipient_emails = @recipient_emails,
          notify_on_payment_proof = @notify_on_payment_proof,
          notify_on_license_alert = @notify_on_license_alert,
          notify_on_system_alert = @notify_on_system_alert,
          is_enabled = @is_enabled,
          updated_at = @updated_at
      WHERE id = 'default_notification_settings'
    `).run({
      recipient_emails: updated.recipient_emails,
      notify_on_payment_proof: updated.notify_on_payment_proof ? 1 : 0,
      notify_on_license_alert: updated.notify_on_license_alert ? 1 : 0,
      notify_on_system_alert: updated.notify_on_system_alert ? 1 : 0,
      is_enabled: updated.is_enabled ? 1 : 0,
      updated_at: updated.updated_at,
    });

    return updated;
  }
}
