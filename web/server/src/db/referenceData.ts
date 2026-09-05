import { SqlClient, toTimestamp } from "./postgres.js";

/**
 * Seeds baseline reference data matching the audited SQLite runtime schema truth.
 * Strictly idempotent: uses ON CONFLICT DO NOTHING to ensure operator-modified
 * state is never overwritten.
 */
export async function initializePostgresReferenceData(db: SqlClient): Promise<void> {
  const now = Date.now();
  const nowDate = toTimestamp(now);

  // 1. Default Plans (matching seedDefaultPlans in SQLite)
  const plans = [
    {
      id: "plan_free_default",
      name: "Starter Free",
      code: "FREE",
      description: "Default free plan for local workspace management with basic limits.",
      max_devices: 1,
      max_groups: 5,
      max_accounts: 10,
      max_presets: 1,
      status: "ACTIVE",
    },
    {
      id: "plan_pro_default",
      name: "Professional Plan",
      code: "PRO",
      description: "Unlimited groups and accounts with multi-device workspace activation.",
      max_devices: 999999,
      max_groups: 999999,
      max_accounts: 999999,
      max_presets: 999999,
      status: "ACTIVE",
    },
  ];

  for (const p of plans) {
    await db.query(
      `INSERT INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [p.id, p.name, p.code, p.description, p.max_devices, p.max_groups, p.max_accounts, p.max_presets, p.status, nowDate, nowDate]
    );
  }

  // 2. Default Sales Channel (migration 007)
  await db.query(
    `INSERT INTO sales_channels (id, code, display_name, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO NOTHING`,
    ["channel_tokotelegram", "TOKOTELEGRAM", "TokoTelegram", "ACTIVE", nowDate, nowDate]
  );

  // 3. Default Commerce Settings (migration 004 & 008)
  await db.query(
    `INSERT INTO commerce_settings (
       id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time,
       timezone, closed_message, updated_at, founder_enabled, founder_purchase_limit,
       founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (id) DO NOTHING`,
    [
      "default_settings",
      "MANUAL",
      true,
      "09:00",
      "21:00",
      "Asia/Jakarta",
      "Pemesanan ditutup sementara.",
      nowDate,
      true,
      100,
      0,
      nowDate,
      null,
      null,
      0
    ]
  );

  // 4. Default Admin Notification Settings (migration 004)
  await db.query(
    `INSERT INTO admin_notification_settings (
       id, recipient_emails, notify_on_payment_proof, notify_on_license_alert,
       notify_on_system_alert, is_enabled, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO NOTHING`,
    ["default_notification_settings", "", true, true, true, true, nowDate]
  );
}
