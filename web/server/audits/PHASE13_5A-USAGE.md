# Phase 13.5A — source occurrence inventory

Lexical source inventory, not every match is executable SQL (comments, JS typeof, browser IndexedDB and test assertions also match). Paths are repository-relative; base C:/laragon/www/account-manager. Production server, Desktop-only and tests are distinguished by path. Full parameterized query bodies remain in the referenced files. Audit helper itself is marked by tests/audit-phase13_5a.ts.

## desktop/electron/storage/index.ts

    94 [driver] const Database=require("better-sqlite3");
    97 [connection] const db=new Database(dbFile,{readonly:true});
    98 [sql] const r=db.prepare("SELECT count(*) as c FROM accounts").get() as any;

## tests/audit-phase13_5a.ts

    1 [connection] /** Audit-only: constructs :memory: schema; never calls getDb or opens platform.db/Data. */
    6 [driver] import Database from "better-sqlite3";
    25 [driver] driver: /better-sqlite3/,
    26 [connection] connection: /new Database\(|getDb\(|platform\.db|DATABASE_URL/,
    27 [sql] sql: /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE TABLE|CREATE (?:UNIQUE )?INDEX|ALTER TABLE|DROP TABLE)\b/,
    29 [sql, sqlite] sqlite: /\.pragma\(|PRAGMA|sqlite_master|sqlite_sequence|INSERT OR (?:IGNORE|REPLACE)|COLLATE NOCASE|AUTOINCREMENT|typeof\(|last_insert_rowid|strftime\(|datetime\(|json_extract\(|WITHOUT ROWID|\.changes\b|lastInsertRowid|ON CONFLICT/,
    39 [connection] const db = new Database(":memory:");
    40 [sqlite] db.pragma("foreign_keys = ON");
    44 [sql, sqlite] const names = () => (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(r => r.name);
    53 [sql, sqlite] sql: (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name) as any).sql,
    54 [sqlite] columns: db.prepare(`PRAGMA table_info(${quote(name)})`).all(),
    55 [sqlite] foreignKeys: db.prepare(`PRAGMA foreign_key_list(${quote(name)})`).all(),
    56 [sqlite] indexes: (db.prepare(`PRAGMA index_list(${quote(name)})`).all() as any[]).map(index => ({ ...index,
    57 [sqlite] columns: db.prepare(`PRAGMA index_xinfo(${quote(index.name)})`).all(),
    58 [sql, sqlite] sql: (db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(index.name) as any)?.sql ?? null,
    61 [sqlite] assert.deepEqual(db.pragma("foreign_key_check"), []);
    62 [sqlite] assert.deepEqual(db.pragma("integrity_check"), [{ integrity_check: "ok" }]);
    63 [connection] const schemaSnapshotDb = new Database(":memory:");
    66 [sqlite] const columns = schemaSnapshotDb.prepare(`PRAGMA table_info(${quote(table.name)})`).all() as any[];
    71 [transaction, sqlite] db.exec("BEGIN"); db.exec("PRAGMA foreign_keys = OFF");
    72 [sqlite] const foreignKeysInsideTransaction = db.pragma("foreign_keys", { simple: true });
    73 [transaction] db.exec("ROLLBACK"); assert.equal(foreignKeysInsideTransaction, 1);
    74 [sql] db.prepare("INSERT INTO users (id,provider_user_id,email,display_name,created_at,updated_at) VALUES ('audit-user','audit-provider','audit@example.test','Audit',0,0)").run();
    75 [sql] db.prepare("INSERT INTO license_batches (id,plan_id,license_type,billing_cycle,quantity,activation_limit,sales_channel_id,created_by_admin_user_id,created_at) VALUES ('audit-batch','plan_pro_default','SUBSCRIPTION',NULL,1,2,'channel_tokotelegram','audit-user',0)").run();
    77 [sql] const insertLicense = db.prepare("INSERT INTO licenses (id,license_key_hash,key_prefix,user_id,plan_id,license_type,status,activation_limit,created_at,updated_at) VALUES (?,?,'MASKED','audit-user','plan_pro_default','SUBSCRIPTION',?,2,0,0)");
    104 [sql] markdown += "\nForeign keys (all ON UPDATE actions shown; nullable columns identified above):\n\n";
    105 [sql] markdown += table.foreignKeys.length ? (table.foreignKeys as any[]).map(fk => `- ${fk.from} → ${fk.table}.${fk.to}; DELETE ${fk.on_delete}; UPDATE ${fk.on_update}`).join("\n") + "\n" : "None.\n";

## tests/auth.test.ts

    2 [driver] import Database from "better-sqlite3";
    17 [connection] db = new Database(":memory:");
    18 [sqlite] db.pragma("foreign_keys = ON");
    128 [sql] const usersInDb = db.prepare("SELECT * FROM users WHERE provider_user_id = ?").all(googleSub);

## tests/database.test.ts

    6 [driver] // We test SQLite schema directly via better-sqlite3 memory DB, not via Electron store
    7 [driver] import Database from "better-sqlite3";
    14 [connection] db=new Database(":memory:");
    15 [sqlite] db.pragma("foreign_keys = ON");
    17 [sql] CREATE TABLE groups (
    27 [sql] CREATE TABLE accounts (
    38 [sql] FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE
    45 [sql] const insG=db.prepare("INSERT INTO groups (id,name,website_url,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)");
    46 [sql] const insA=db.prepare("INSERT INTO accounts (id,group_id,name,profile_id,profile_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?)");
    60 [sql] const groups=db.prepare("SELECT count(*) as c FROM groups").get() as any;
    61 [sql] const accounts=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
    65 [sql] const dups=db.prepare("SELECT profile_id, count(*) as c FROM accounts GROUP BY profile_id HAVING c>1").all();
    70 [sql] const rows=db.prepare("SELECT profile_id FROM accounts ORDER BY profile_id").all() as any[];
    77 [sql] db.prepare("UPDATE groups SET name=? WHERE id=?").run("Google AI","grp_google");
    78 [sql] const acc=db.prepare("SELECT profile_id FROM accounts WHERE id=?").get("acc_001") as any;
    83 [sql] db.prepare("UPDATE accounts SET name=? WHERE id=?").run("Main Google","acc_001");
    84 [sql] const acc=db.prepare("SELECT name, profile_id FROM accounts WHERE id=?").get("acc_001") as any;
    90 [sql] db.prepare("UPDATE groups SET website_url=? WHERE id=?").run("https://canva.com","grp_canva");
    91 [sql] const accs=db.prepare("SELECT profile_id FROM accounts WHERE group_id=?").all("grp_canva") as any[];
    97 [sql] db.prepare("DELETE FROM accounts WHERE id=?").run("acc_006");
    98 [sql] const remaining=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
    101 [sql] expect(db.prepare("SELECT profile_id FROM accounts WHERE id=?").get("acc_001")).toBeTruthy();
    105 [sql] const before=db.prepare("SELECT count(*) as c FROM accounts WHERE group_id=?").get("grp_canva") as any;
    107 [sql] db.prepare("DELETE FROM groups WHERE id=?").run("grp_canva");
    108 [sql] const after=db.prepare("SELECT count(*) as c FROM accounts WHERE group_id=?").get("grp_canva") as any;
    113 [sql] expect(()=> db.prepare("INSERT INTO accounts (id,group_id,name,profile_id,profile_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run("bad","nonexistent","Bad","profile_bad","/tmp/bad",Date.now(),Date.now())).toThrow();
    118 [sql] const groups=db.prepare("SELECT id FROM groups ORDER BY sort_order").all() as any[];
    120 [sql] const accs=db.prepare("SELECT id, profile_id FROM accounts ORDER BY id").all() as any[];
    125 [sql] expect(()=> db.prepare("INSERT INTO accounts (id,group_id,name,profile_id,profile_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run("dup","grp_google","Dup","profile_001","/tmp/dup",Date.now(),Date.now())).toThrow();

## tests/entitlement_extension.test.ts

    4 [driver] import Database from "better-sqlite3";
    9 [connection] const db = new Database(":memory:");

## tests/license.test.ts

    2 [driver] import Database from "better-sqlite3";
    38 [connection] db = new Database(TEST_DB_PATH);

## tests/phase10.test.ts

    2 [driver] import Database from "better-sqlite3";
    28 [connection] db = new Database(":memory:");
    29 [sqlite] db.pragma("foreign_keys = ON");
    551 [sql] const countBefore = (db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(user.id) as any).cnt;
    558 [sql] const countAfter = (db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(user.id) as any).cnt;
    572 [sql] const finalCount = (db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(user.id) as any).cnt;

## tests/phase11.test.ts

    2 [driver] import Database from "better-sqlite3";
    34 [connection] db = new Database(":memory:");

## tests/phase12_5b_web_auth.test.ts

    2 [driver] import Database from "better-sqlite3";
    100 [connection] db = new Database(":memory:");
    101 [sqlite] db.pragma("foreign_keys = ON");
    164 [sql] const stored = db.prepare("SELECT * FROM web_oauth_states").get() as any;
    380 [connection] const legacy = new Database(":memory:");
    383 [sql, sqlite] CREATE TABLE migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL);
    384 [sql] INSERT INTO migrations (name, applied_at) VALUES ('001_initial_schema', 1), ('002_license_type', 2), ('003_plan_resource_limits', 3), ('004_admin_and_commerce', 4);
    385 [sql] CREATE TABLE users (
    390 [sql] INSERT INTO users VALUES ('legacy-user', 'google', 'legacy-sub', 'legacy@test.invalid', 'Legacy', NULL, 'USER', 'ACTIVE', 1, 1, 1);
    391 [sql] CREATE TABLE application_versions (
    397 [sql] INSERT INTO application_versions VALUES ('v1', '1.0.0', 'win32', 'x64', 'STABLE', 'https://download.test/v1', 'hash', 1, 'legacy', 0, 1, 1);
    401 [sqlite] const columns = legacy.prepare("PRAGMA table_info(application_versions)").all() as { name: string }[];
    405 [sql] expect((legacy.prepare("SELECT COUNT(*) AS count FROM users WHERE id = 'legacy-user'").get() as any).count).toBe(1);
    406 [sql] expect((legacy.prepare("SELECT COUNT(*) AS count FROM application_versions WHERE id = 'v1'").get() as any).count).toBe(1);
    407 [sql, sqlite] expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='web_sessions'").get()).toBeTruthy();

## tests/phase12_5c_portal_api.test.ts

    2 [driver] import Database from "better-sqlite3";
    67 [connection] db = new Database(":memory:");
    68 [sqlite] db.pragma("foreign_keys = ON");
    357 [sql] db.prepare(`INSERT INTO plans (id,name,code,description,max_devices,max_groups,max_accounts,max_presets,status,created_at,updated_at) VALUES ('legacy-life','Legacy','LIFETIME','Legacy',999999,999999,999999,999999,'ACTIVE',1,1)`).run();
    358 [sql] db.prepare("DELETE FROM migrations WHERE name = '006_portal_model_normalization'").run();
    365 [sqlite] expect((db.prepare("PRAGMA table_info(devices)").all() as { name: string }[]).some(column => column.name === "deactivated_at")).toBe(true);

## tests/phase12_5d_static_hosting.test.ts

    1 [driver] import Database from "better-sqlite3";
    20 [connection] db = new Database(":memory:");

## tests/phase12_5e_production_integration.test.ts

    3 [driver] import Database from "better-sqlite3";
    60 [connection] db = new Database(":memory:");
    61 [sqlite] db.pragma("foreign_keys = ON");
    268 [transaction] expect(text).not.toMatch(/WEB_SESSION_SECRET|GOOGLE_WEB_CLIENT_SECRET|BEGIN (?:RSA |EC |)PRIVATE KEY|C:\\laragon/i);

## tests/phase13a2_device_enforcement.test.ts

    2 [driver] import Database from "better-sqlite3";
    29 [connection] db = new Database(":memory:");
    175 [transaction] const rawKey = "AM-PRO-PHASE13A2-ROLLBACK";

## tests/phase13b_inventory.test.ts

    2 [driver] import Database from "better-sqlite3";
    26 [connection] db = new Database(":memory:");
    27 [sqlite] db.pragma("foreign_keys = ON");
    72 [sql] const migration = db.prepare("SELECT name FROM migrations WHERE name = '007_license_inventory'").get();
    75 [sql, sqlite] const licenseSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='licenses'").get() as any).sql;
    78 [sqlite] expect(db.prepare("PRAGMA table_info(licenses)").all()).toEqual(expect.arrayContaining([expect.objectContaining({ name: "generation_batch_id" })]));
    82 [connection] const upgradeDb = new Database(":memory:");
    83 [sqlite] upgradeDb.pragma("foreign_keys = ON");
    85 [sqlite] upgradeDb.pragma("foreign_keys = OFF");
    87 [sql] DROP TABLE license_allocations;
    89 [sql] DROP TABLE license_batches;
    90 [sql] DROP TABLE sales_channels;
    91 [sql] ALTER TABLE licenses DROP COLUMN generation_batch_id;
    92 [sql] DELETE FROM migrations WHERE name = '007_license_inventory';
    94 [sqlite] upgradeDb.pragma("foreign_keys = ON");
    95 [sql] const before = upgradeDb.prepare("SELECT COUNT(*) AS count FROM plans").get();
    97 [sql] expect(upgradeDb.prepare("SELECT COUNT(*) AS count FROM plans").get()).toEqual(before);
    98 [sql] expect((upgradeDb.prepare("SELECT code FROM sales_channels").get() as any).code).toBe("TOKOTELEGRAM");
    124 [sql] const dbDump = JSON.stringify(db.prepare("SELECT * FROM licenses").all());
    126 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM license_allocations").get()).toEqual({ count: 4 });
    132 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM licenses WHERE generation_batch_id = ?").get(result.batch.id)).toEqual({ count: 100 });
    139 [sql] const before = (db.prepare("SELECT COUNT(*) AS count FROM license_batches").get() as any).count;
    144 [sql] expect((db.prepare("SELECT COUNT(*) AS count FROM license_batches").get() as any).count).toBe(before);
    145 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM licenses WHERE billing_cycle = 'YEARLY'").get()).toEqual({ count: 0 });
    164 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM license_batches").get()).toEqual({ count: 0 });
    165 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM license_allocations").get()).toEqual({ count: 0 });
    166 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM audit_logs").get()).toEqual({ count: 0 });
    291 [sql] expect((db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'LICENSE_ALLOCATION_ACTIVATED'").get() as any).count).toBe(1);

## tests/phase13c_portal_claim.test.ts

    2 [driver] import Database from "better-sqlite3";
    38 [connection] db = new Database(":memory:");
    39 [sqlite] db.pragma("foreign_keys = ON");
    140 [sql] expect(JSON.stringify(db.prepare("SELECT * FROM audit_logs").all())).not.toContain(unknownKey);
    173 [sql] const logs = db.prepare("SELECT * FROM audit_logs WHERE action='LICENSE_CLAIMED_BY_USER'").all() as any[];

## tests/phase13e1_home_ui.test.tsx

    7 [driver] import Database from "better-sqlite3";
    30 [connection] const db = new Database(":memory:");

## tests/phase13e_pricing.test.ts

    2 [driver] import Database from "better-sqlite3";
    24 [connection, sqlite] db = new Database(":memory:"); db.pragma("foreign_keys = ON"); runMigrations(db);
    83 [sql] const rows = db.prepare("SELECT action, metadata FROM audit_logs ORDER BY created_at").all() as any[];
    93 [sql] expect(db.prepare("SELECT COUNT(*) AS count FROM audit_logs").get()).toEqual({ count: 0 });
    96 [sql, transaction] db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;");
    123 [sql, sqlite] const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    148 [sql] const before = db.prepare("SELECT * FROM license_allocations").all(); reconcile(100, { confirm_close: true });
    149 [sql] expect(db.prepare("SELECT * FROM license_allocations").all()).toEqual(before);
    155 [sql] expect(() => db.exec("UPDATE commerce_settings SET founder_purchase_count = 101")).toThrow();
    156 [sql] expect(() => db.exec("UPDATE commerce_settings SET founder_purchase_count = 1.5")).toThrow();
    157 [sql] expect(() => db.exec("UPDATE commerce_settings SET founder_purchase_limit = 200")).toThrow();
    161 [sql] const before = db.prepare("SELECT * FROM licenses").all();
    162 [sql] db.prepare("UPDATE commerce_settings SET closed_message = 'Preserve existing settings'").run();
    163 [sql] for (const column of ["founder_enabled", "founder_purchase_limit", "founder_purchase_count", "founder_started_at", "founder_closed_at", "founder_last_reconciled_at", "founder_revision"]) db.exec(`ALTER TABLE commerce_settings DROP COLUMN ${column}`);
    164 [sql] db.prepare("DELETE FROM migrations WHERE name = '008_commerce_founder_pricing'").run();
    167 [sql] expect(db.prepare("SELECT * FROM licenses").all()).toEqual(before);

## tests/phase13f_commerce_e2e.test.ts

    2 [driver] import Database from "better-sqlite3";
    16 [sql] const license = (id: string) => row("SELECT * FROM licenses WHERE id = ?", id);
    17 [sql] const allocation = (id: string) => row("SELECT * FROM license_allocations WHERE license_id = ?", id);
    43 [sql] const device = row("SELECT * FROM devices WHERE user_id = ? AND device_identifier = ?", user.id, identifier);
    45 [sql] expect(row("SELECT * FROM devices WHERE id = ?", device.id)).toMatchObject({ status: "DEACTIVATED", license_id: null, deactivated_at: now });
    49 [sql] "SELECT id FROM licenses WHERE status = 'ACTIVE' AND activated_at IS NULL",
    50 [sql] "SELECT id FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND expires_at IS NULL",
    51 [sql] "SELECT id FROM licenses WHERE license_type = 'LIFETIME' AND expires_at IS NOT NULL",
    52 [sql] "SELECT a.id FROM license_allocations a JOIN licenses l ON l.id = a.license_id WHERE a.status = 'ACTIVATED' AND l.activated_at IS NULL",
    53 [sql] "SELECT license_id FROM license_allocations GROUP BY license_id HAVING COUNT(*) > 1",
    54 [sql] "SELECT l.id FROM licenses l JOIN devices d ON d.license_id = l.id AND d.status = 'ACTIVE' GROUP BY l.id HAVING COUNT(*) > l.activation_limit",
    55 [sql] "SELECT d.id FROM devices d JOIN licenses l ON l.id = d.license_id WHERE d.user_id <> l.user_id",
    58 [sqlite] expect(db.pragma("foreign_key_check")).toEqual([]);
    59 [sqlite] expect(db.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);
    66 [connection, sqlite] db = new Database(":memory:"); db.pragma("foreign_keys = ON"); runMigrations(db);
    81 [sql] expect(row("SELECT COUNT(*) n FROM devices").n).toBe(0);
    117 [sql] expect(() => db.prepare("INSERT INTO license_allocations SELECT * FROM license_allocations WHERE id = ?").run(allocated.id)).toThrow();
    134 [sql] expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'COMMERCE_FOUNDER_CLOSED'").n).toBe(1);
    159 [sql] expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'LICENSE_STARTED_ON_DESKTOP'").n).toBe(1);
    176 [sql] expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'LICENSE_STARTED_ON_DESKTOP'").n).toBe(1);
    182 [sql, transaction] db.exec("CREATE TRIGGER fail_device BEFORE INSERT ON devices BEGIN SELECT RAISE(ABORT, 'isolated fault injection'); END");
    186 [sql] expect(row("SELECT COUNT(*) n FROM devices").n).toBe(0);
    187 [sql] expect(row("SELECT COUNT(*) n FROM audit_logs WHERE action = 'LICENSE_STARTED_ON_DESKTOP'").n).toBe(0);
    199 [sql] expect(JSON.stringify(db.prepare("SELECT * FROM licenses").all())).not.toContain(key.raw_key);
    200 [sql] expect(JSON.stringify(db.prepare("SELECT * FROM audit_logs").all())).not.toContain(key.raw_key);

## tests/phase9.test.ts

    16 [driver] import Database from "better-sqlite3";
    50 [connection] db = new Database(TEST_DB_PATH);

## tests/preview-phase13e1.ts

    2 [driver] import Database from "better-sqlite3";
    6 [connection] const db = new Database(":memory:");
    7 [sqlite] db.pragma("foreign_keys = ON");

## tests/reliability.test.ts

    11 [driver] import Database from "better-sqlite3";
    40 [connection] const db=new Database(":memory:");
    41 [sql] db.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT, website_url TEXT, sort_order INT, created_at INT, updated_at INT); CREATE TABLE accounts (id TEXT PRIMARY KEY, group_id TEXT, name TEXT, profile_id TEXT UNIQUE, profile_path TEXT, created_at INT, updated_at INT);");
    42 [sql] db.prepare("INSERT INTO groups VALUES (?,?,?,?,?,?)").run("g1","Google","https://google.com",0,Date.now(),Date.now());
    43 [sql] db.prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)").run("a1","g1","Personal","prof1","/tmp/prof1",Date.now(),Date.now());
    44 [sql] const before=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
    46 [sql] const after=db.prepare("SELECT profile_id FROM accounts WHERE id=?").get("a1") as any;
    52 [connection] let db=new Database(dbPath);
    53 [sql] db.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT, website_url TEXT, sort_order INT, created_at INT, updated_at INT);");
    54 [sql] db.prepare("INSERT INTO groups VALUES (?,?,?,?,?,?)").run("g1","Test","https://example.com",0, Date.now(), Date.now());
    56 [connection] db=new Database(dbPath);
    57 [sql] const row=db.prepare("SELECT name FROM groups WHERE id=?").get("g1") as any;
    73 [connection] const db=new Database(":memory:");
    74 [sqlite] db.pragma("foreign_keys = ON");
    75 [sql] db.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT, website_url TEXT, sort_order INT, created_at INT, updated_at INT); CREATE TABLE accounts (id TEXT PRIMARY KEY, group_id TEXT, name TEXT, profile_id TEXT UNIQUE, profile_path TEXT, created_at INT, updated_at INT, FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE);");
    76 [sql] db.prepare("INSERT INTO groups VALUES (?,?,?,?,?,?)").run("g1","G","https://g.com",0,1,1);
    77 [sql] expect(()=> db.prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)").run("bad","nonexistent","Bad","p_bad","/tmp/bad",1,1)).toThrow();

## tests/run-real-electron-isolation.cjs

    79 [transaction] const tx = db.transaction(storeName, "readwrite");
    96 [transaction] const tx = db.transaction(storeName, "readonly");

## tests/server.test.ts

    2 [driver] import Database from "better-sqlite3";
    29 [connection] db = new Database(":memory:");
    30 [sqlite] db.pragma("foreign_keys = ON");
    72 [sql, sqlite] const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();

## tests/updater.test.ts

    72 [transaction] expect(verifyUpdateSignature(generatedPayload, generatedSignature, "-----BEGIN PUBLIC KEY-----\ninvalid\n-----END PUBLIC KEY-----")).toBe(false);
    109 [transaction] expect(fs.readFileSync(path.join(process.cwd(), "desktop", "resources", "update-public-key.pem"), "utf8")).toContain("BEGIN PUBLIC KEY");

## web/server/src/app.ts

    6 [driver] import Database from "better-sqlite3";
    173 [sql] methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],

## web/server/src/database/db.ts

    1 [driver] import Database from "better-sqlite3";
    9 [connection] const dbUrl = process.env.DATABASE_URL;
    13 [connection] const newPath = path.resolve(process.cwd(), "web/server/database/platform.db");
    14 [connection] const oldPath = path.resolve(process.cwd(), "server/database/platform.db");
    21 [connection] export function getDb(customPath?: string): Database.Database {
    35 [connection] dbInstance = new Database(targetPath, { verbose: process.env.NODE_ENV === "development" ? undefined : undefined });
    36 [sqlite] dbInstance.pragma("journal_mode = WAL");
    37 [sqlite] dbInstance.pragma("foreign_keys = ON");
    38 [sqlite] dbInstance.pragma("synchronous = NORMAL");

## web/server/src/database/migrations.ts

    1 [driver] import Database from "better-sqlite3";
    16 [sql] CREATE TABLE IF NOT EXISTS migrations (
    17 [sqlite] id INTEGER PRIMARY KEY AUTOINCREMENT,
    23 [sql] const appliedRows = db.prepare("SELECT name FROM migrations").all() as { name: string }[];
    31 [sql] CREATE TABLE IF NOT EXISTS users (
    45 [sql] CREATE TABLE IF NOT EXISTS plans (
    59 [sql] CREATE TABLE IF NOT EXISTS licenses (
    63 [sql] user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    64 [sql] plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    76 [sql] CREATE TABLE IF NOT EXISTS devices (
    78 [sql] user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    79 [sql] license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
    92 [sql] CREATE TABLE IF NOT EXISTS application_versions (
    111 [sql] CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    112 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_uid ON users(provider, provider_user_id);
    113 [sql] CREATE INDEX IF NOT EXISTS idx_licenses_user_id ON licenses(user_id);
    114 [sql] CREATE INDEX IF NOT EXISTS idx_licenses_hash ON licenses(license_key_hash);
    115 [sql] CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
    116 [sql] CREATE INDEX IF NOT EXISTS idx_devices_license_id ON devices(license_id);
    117 [sql] CREATE INDEX IF NOT EXISTS idx_app_versions ON application_versions(platform, architecture, release_channel);
    120 [transaction] const tx = db.transaction(() => {
    122 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration001Name, Date.now());
    137 [transaction] const tx2 = db.transaction(() => {
    140 [sql] db.exec(`ALTER TABLE licenses ADD COLUMN license_type TEXT NOT NULL DEFAULT 'FREE' CHECK(license_type IN ('FREE', 'SUBSCRIPTION', 'LIFETIME'));`);
    144 [sql] db.exec(`ALTER TABLE licenses ADD COLUMN activated_at INTEGER;`);
    146 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration002Name, Date.now());
    157 [transaction] const tx3 = db.transaction(() => {
    159 [sql] db.exec(`ALTER TABLE plans ADD COLUMN max_presets INTEGER NOT NULL DEFAULT 1;`);
    163 [sql] UPDATE plans SET max_groups = 5, max_accounts = 10, max_presets = 1, max_devices = 1 WHERE code = 'FREE';
    164 [sql] UPDATE plans SET max_groups = 999999, max_accounts = 999999, max_presets = 999999, max_devices = 999999 WHERE code IN ('PRO', 'LIFETIME');
    166 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration003Name, Date.now());
    180 [transaction] const tx4 = db.transaction(() => {
    182 [sqlite] db.exec("PRAGMA foreign_keys = OFF;");
    185 [sqlite] const tableInfo = db.prepare("PRAGMA table_info(licenses)").all() as { name: string; notnull: number }[];
    191 [sql] CREATE TABLE IF NOT EXISTS licenses_new (
    195 [sql] user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    196 [sql] plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    214 [sql] INSERT INTO licenses_new (${colsJoined})
    215 [sql] SELECT ${colsJoined} FROM licenses;
    218 [sql] db.exec(`DROP TABLE licenses;`);
    219 [sql] db.exec(`ALTER TABLE licenses_new RENAME TO licenses;`);
    220 [sql] db.exec(`CREATE INDEX IF NOT EXISTS idx_licenses_user_id ON licenses(user_id);`);
    221 [sql] db.exec(`CREATE INDEX IF NOT EXISTS idx_licenses_hash ON licenses(license_key_hash);`);
    223 [sqlite] db.exec("PRAGMA foreign_keys = ON;");
    227 [sql] CREATE TABLE IF NOT EXISTS audit_logs (
    229 [sql] admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    236 [sql] CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
    237 [sql] CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_id ON audit_logs(admin_user_id);
    242 [sql] CREATE TABLE IF NOT EXISTS commerce_settings (
    254 [sql, sqlite] INSERT OR IGNORE INTO commerce_settings (id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time, timezone, closed_message, updated_at)
    260 [sql] CREATE TABLE IF NOT EXISTS promotions (
    275 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_promotions_code ON promotions(code);
    280 [sql] CREATE TABLE IF NOT EXISTS admin_notification_settings (
    291 [sql, sqlite] INSERT OR IGNORE INTO admin_notification_settings (id, recipient_emails, notify_on_payment_proof, notify_on_license_alert, notify_on_system_alert, is_enabled, updated_at)
    295 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration004Name, Date.now());
    306 [transaction] const tx5 = db.transaction(() => {
    307 [sqlite] const versionColumns = db.prepare("PRAGMA table_info(application_versions)").all() as { name: string }[];
    310 [sql] db.exec("ALTER TABLE application_versions ADD COLUMN signature TEXT;");
    313 [sql] db.exec("ALTER TABLE application_versions ADD COLUMN signing_key_id TEXT;");
    316 [sql] db.exec("ALTER TABLE application_versions ADD COLUMN signature_algorithm TEXT;");
    320 [sql] CREATE TABLE IF NOT EXISTS web_sessions (
    322 [sql] user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    330 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_web_sessions_token_hash
    332 [sql] CREATE INDEX IF NOT EXISTS idx_web_sessions_user_active
    334 [sql] CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry
    337 [sql] CREATE TABLE IF NOT EXISTS web_oauth_states (
    346 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_web_oauth_states_hash
    348 [sql] CREATE INDEX IF NOT EXISTS idx_web_oauth_states_expiry
    352 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration005Name, Date.now());
    353 [sqlite] db.pragma("optimize");
    364 [transaction] const tx6 = db.transaction(() => {
    365 [sqlite] const deviceColumns = db.prepare("PRAGMA table_info(devices)").all() as { name: string }[];
    367 [sql] db.exec("ALTER TABLE devices ADD COLUMN deactivated_at INTEGER;");
    370 [sql, sqlite] const hasPlans = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'plans'").get();
    371 [sql, sqlite] const hasLicenses = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'licenses'").get();
    373 [sql, sqlite] const proPlan = db.prepare("SELECT id FROM plans WHERE code = 'PRO' COLLATE NOCASE").get() as { id: string } | undefined;
    374 [sql, sqlite] const legacyLifetimePlan = db.prepare("SELECT id FROM plans WHERE code = 'LIFETIME' COLLATE NOCASE").get() as { id: string } | undefined;
    376 [sql] db.prepare("UPDATE licenses SET plan_id = ? WHERE plan_id = ?").run(proPlan.id, legacyLifetimePlan.id);
    377 [sql] db.prepare("DELETE FROM plans WHERE id = ?").run(legacyLifetimePlan.id);
    381 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration006Name, Date.now());
    382 [sqlite] db.pragma("optimize");
    395 [sql, sqlite] Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table))
    398 [transaction] const tx7 = db.transaction(() => {
    400 [sql] CREATE TABLE IF NOT EXISTS sales_channels (
    402 [sqlite] code TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(code = UPPER(code)),
    409 [sql] CREATE TABLE IF NOT EXISTS license_batches (
    411 [sql] plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    416 [sql] sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
    417 [sql] created_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    426 [sql] CREATE TABLE IF NOT EXISTS license_allocations (
    428 [sql] license_id TEXT NOT NULL UNIQUE REFERENCES licenses(id) ON DELETE RESTRICT,
    429 [sql] sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
    430 [sql] batch_id TEXT NOT NULL REFERENCES license_batches(id) ON DELETE RESTRICT,
    432 [sql] allocated_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    434 [sql] released_by_admin_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
    445 [sql] CREATE INDEX IF NOT EXISTS idx_sales_channels_status ON sales_channels(status);
    446 [sql] CREATE INDEX IF NOT EXISTS idx_license_batches_variant ON license_batches(license_type, billing_cycle);
    447 [sql] CREATE INDEX IF NOT EXISTS idx_license_batches_channel ON license_batches(sales_channel_id, created_at DESC);
    448 [sql] CREATE INDEX IF NOT EXISTS idx_license_allocations_batch ON license_allocations(batch_id);
    449 [sql] CREATE INDEX IF NOT EXISTS idx_license_allocations_channel_status ON license_allocations(sales_channel_id, status);
    452 [sqlite] const licenseColumns = db.prepare("PRAGMA table_info(licenses)").all() as { name: string }[];
    454 [sql] db.exec("ALTER TABLE licenses ADD COLUMN generation_batch_id TEXT REFERENCES license_batches(id) ON DELETE RESTRICT;");
    456 [sql] db.exec("CREATE INDEX IF NOT EXISTS idx_licenses_generation_batch ON licenses(generation_batch_id);");
    460 [sql, sqlite] INSERT OR IGNORE INTO sales_channels (id, code, display_name, status, created_at, updated_at)
    464 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration007Name, now);
    465 [sqlite] db.pragma("optimize");
    467 [transaction] tx7.immediate();
    473 [sql, sqlite] const commerceReady = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'commerce_settings'").get();
    475 [transaction] db.transaction(() => {
    477 [sql] ALTER TABLE commerce_settings ADD COLUMN founder_enabled INTEGER NOT NULL DEFAULT 1 CHECK(founder_enabled IN (0, 1));
    478 [sql] ALTER TABLE commerce_settings ADD COLUMN founder_purchase_limit INTEGER NOT NULL DEFAULT 100 CHECK(founder_purchase_limit = 100);
    479 [sql, sqlite] ALTER TABLE commerce_settings ADD COLUMN founder_purchase_count INTEGER NOT NULL DEFAULT 0 CHECK(typeof(founder_purchase_count) = 'integer' AND founder_purchase_count BETWEEN 0 AND 100);
    480 [sql] ALTER TABLE commerce_settings ADD COLUMN founder_started_at INTEGER;
    481 [sql] ALTER TABLE commerce_settings ADD COLUMN founder_closed_at INTEGER;
    482 [sql] ALTER TABLE commerce_settings ADD COLUMN founder_last_reconciled_at INTEGER;
    483 [sql] ALTER TABLE commerce_settings ADD COLUMN founder_revision INTEGER NOT NULL DEFAULT 0;
    486 [sql] db.prepare("UPDATE commerce_settings SET founder_started_at = ? WHERE founder_started_at IS NULL").run(now);
    487 [sql] db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(migration008Name, now);
    488 [transaction] }).immediate();
    522 [sql, sqlite] INSERT OR REPLACE INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
    555 [sqlite] db.exec("PRAGMA foreign_keys = OFF;");
    557 [sql] db.exec(`DROP TABLE IF EXISTS ${t};`);
    559 [sqlite] db.exec("PRAGMA foreign_keys = ON;");

## web/server/src/database/schema.sql

    3 [sql, sqlite] CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, applied_at INTEGER NOT NULL);
    4 [sql] CREATE TABLE IF NOT EXISTS users (
    11 [sql] CREATE TABLE IF NOT EXISTS plans (
    18 [sql] CREATE TABLE IF NOT EXISTS sales_channels (
    19 [sqlite] id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(code=UPPER(code)), display_name TEXT NOT NULL,
    22 [sql] CREATE TABLE IF NOT EXISTS license_batches (
    23 [sql] id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    27 [sql] sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
    28 [sql] created_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    32 [sql] CREATE TABLE IF NOT EXISTS licenses (
    34 [sql] user_id TEXT REFERENCES users(id) ON DELETE CASCADE, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    40 [sql] generation_batch_id TEXT REFERENCES license_batches(id) ON DELETE RESTRICT
    42 [sql] CREATE TABLE IF NOT EXISTS license_allocations (
    43 [sql] id TEXT PRIMARY KEY, license_id TEXT NOT NULL UNIQUE REFERENCES licenses(id) ON DELETE RESTRICT,
    44 [sql] sales_channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE RESTRICT,
    45 [sql] batch_id TEXT NOT NULL REFERENCES license_batches(id) ON DELETE RESTRICT,
    47 [sql] allocated_by_admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT, allocated_at INTEGER NOT NULL,
    48 [sql] released_by_admin_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT, released_at INTEGER,
    53 [sql] CREATE TABLE IF NOT EXISTS devices (
    54 [sql] id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    55 [sql] license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL, device_identifier TEXT NOT NULL,
    61 [sql] CREATE TABLE IF NOT EXISTS application_versions (
    68 [sql] CREATE TABLE IF NOT EXISTS audit_logs (
    69 [sql] id TEXT PRIMARY KEY, admin_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    72 [sql] CREATE TABLE IF NOT EXISTS commerce_settings (
    77 [sql] CREATE TABLE IF NOT EXISTS promotions (
    83 [sql] CREATE TABLE IF NOT EXISTS admin_notification_settings (
    88 [sql] CREATE TABLE IF NOT EXISTS web_sessions (
    89 [sql] id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    92 [sql] CREATE TABLE IF NOT EXISTS web_oauth_states (
    96 [sql] CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    97 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_users_provider_uid ON users(provider,provider_user_id);
    98 [sql] CREATE INDEX IF NOT EXISTS idx_licenses_user_id ON licenses(user_id);
    99 [sql] CREATE INDEX IF NOT EXISTS idx_licenses_hash ON licenses(license_key_hash);
    100 [sql] CREATE INDEX IF NOT EXISTS idx_licenses_generation_batch ON licenses(generation_batch_id);
    101 [sql] CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
    102 [sql] CREATE INDEX IF NOT EXISTS idx_devices_license_id ON devices(license_id);
    103 [sql] CREATE INDEX IF NOT EXISTS idx_app_versions ON application_versions(platform,architecture,release_channel);
    104 [sql] CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
    105 [sql] CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_id ON audit_logs(admin_user_id);
    106 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_promotions_code ON promotions(code);
    107 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_web_sessions_token_hash ON web_sessions(token_hash);
    108 [sql] CREATE INDEX IF NOT EXISTS idx_web_sessions_user_active ON web_sessions(user_id,revoked_at);
    109 [sql] CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry ON web_sessions(expires_at);
    110 [sql] CREATE UNIQUE INDEX IF NOT EXISTS idx_web_oauth_states_hash ON web_oauth_states(state_hash);
    111 [sql] CREATE INDEX IF NOT EXISTS idx_web_oauth_states_expiry ON web_oauth_states(expires_at);
    112 [sql] CREATE INDEX IF NOT EXISTS idx_sales_channels_status ON sales_channels(status);
    113 [sql] CREATE INDEX IF NOT EXISTS idx_license_batches_variant ON license_batches(license_type,billing_cycle);
    114 [sql] CREATE INDEX IF NOT EXISTS idx_license_batches_channel ON license_batches(sales_channel_id,created_at DESC);
    115 [sql] CREATE INDEX IF NOT EXISTS idx_license_allocations_batch ON license_allocations(batch_id);
    116 [sql] CREATE INDEX IF NOT EXISTS idx_license_allocations_channel_status ON license_allocations(sales_channel_id,status);

## web/server/src/repositories/auditRepository.ts

    1 [driver] import Database from "better-sqlite3";
    51 [sql] INSERT INTO audit_logs (id, admin_user_id, action, target_type, target_id, metadata, created_at)
    88 [sql] const countStmt = this.db.prepare(`SELECT COUNT(*) as total FROM audit_logs a ${whereSql}`);
    96 [sql] SELECT a.*, u.email as admin_email

## web/server/src/repositories/commerceRepository.ts

    1 [driver] import Database from "better-sqlite3";
    10 [sql] const row = this.db.prepare("SELECT founder_enabled, founder_purchase_limit, founder_purchase_count, founder_started_at, founder_closed_at, founder_last_reconciled_at, founder_revision FROM commerce_settings WHERE id = 'default_settings'").get() as any;
    26 [sql] const row = this.db.prepare("SELECT * FROM commerce_settings WHERE id = 'default_settings'").get() as any;
    40 [sql, sqlite] INSERT OR REPLACE INTO commerce_settings (id, order_mode, is_ordering_open, scheduled_open_time, scheduled_close_time, timezone, closed_message, updated_at)
    70 [sql] UPDATE commerce_settings
    99 [sql] const rows = this.db.prepare(`SELECT * FROM promotions ${whereClause} ORDER BY created_at DESC`).all(...params) as any[];
    118 [sql] const row = this.db.prepare("SELECT * FROM promotions WHERE id = ?").get(id) as any;
    138 [sql, sqlite] const row = this.db.prepare("SELECT * FROM promotions WHERE code = ? COLLATE NOCASE").get(code.trim().toUpperCase()) as any;
    188 [sql] INSERT INTO promotions (id, code, description, discount_type, discount_value, applicable_plans, status, start_at, end_at, usage_limit, per_user_limit, created_at, updated_at)
    207 [sql] UPDATE promotions

## web/server/src/repositories/deviceRepository.ts

    1 [driver] import Database from "better-sqlite3";
    22 [sql] UPDATE devices
    71 [sql] INSERT INTO devices (id, user_id, license_id, device_identifier, device_name, platform, architecture, application_version, first_seen_at, last_seen_at, status, deactivated_at)
    98 [sql] UPDATE devices
    124 [sql] INSERT INTO devices (id, user_id, license_id, device_identifier, device_name, platform, architecture, application_version, first_seen_at, last_seen_at, status, deactivated_at)
    131 [sql] const stmt = this.db.prepare("SELECT * FROM devices WHERE id = ?");
    137 [sql] const row = this.db.prepare("SELECT * FROM devices WHERE id = ? AND user_id = ?").get(id, userId) as DeviceEntity | undefined;
    142 [sql] const stmt = this.db.prepare("SELECT * FROM devices WHERE user_id = ? AND device_identifier = ?");
    148 [sql] const stmt = this.db.prepare("SELECT * FROM devices WHERE license_id = ? AND status = 'ACTIVE'");
    154 [sql] "SELECT COUNT(*) AS count FROM devices WHERE license_id = ? AND status = 'ACTIVE'"
    161 [sql] "SELECT COUNT(*) AS count FROM devices WHERE user_id = ? AND license_id IS NULL AND status = 'ACTIVE'"
    167 [sql] const stmt = this.db.prepare("SELECT * FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC");
    173 [sql] this.db.prepare("UPDATE devices SET status = ?, last_seen_at = ? WHERE id = ?").run(status, now, id);
    178 [sql] this.db.prepare("UPDATE devices SET license_id = NULL, last_seen_at = ? WHERE id = ?").run(now, id);
    183 [sql] UPDATE devices
    211 [sql] SELECT COUNT(*) as total
    223 [sql] SELECT d.*, u.email as user_email, u.display_name as user_name, p.code as plan_code

## web/server/src/repositories/licenseInventoryRepository.ts

    1 [driver] import Database from "better-sqlite3";
    51 [sql] return (this.db.prepare("SELECT * FROM sales_channels WHERE id = ?").get(id) as SalesChannelRow | undefined) || null;
    55 [sql, sqlite] return (this.db.prepare("SELECT * FROM sales_channels WHERE code = ? COLLATE NOCASE").get(code) as SalesChannelRow | undefined) || null;
    59 [sql] return this.db.prepare("SELECT * FROM sales_channels ORDER BY display_name ASC").all() as SalesChannelRow[];
    63 [sql] const changed = this.db.prepare("UPDATE sales_channels SET status = ?, updated_at = ? WHERE id = ?")
    64 [sqlite] .run(status, Date.now(), id).changes;
    74 [sql] INSERT INTO license_batches
    84 [sql] this.db.prepare("UPDATE license_batches SET completed_at = ? WHERE id = ? AND completed_at IS NULL").run(completedAt, id);
    89 [sql] SELECT b.*, p.code AS plan_code, c.code AS channel_code, c.display_name AS channel_name,
    106 [sql] const total = (this.db.prepare(`SELECT COUNT(*) AS total FROM license_batches b ${whereSql}`).get(...params) as { total: number }).total;
    108 [sql] SELECT b.*, p.code AS plan_code, c.code AS channel_code, c.display_name AS channel_name,
    127 [sql] INSERT INTO license_allocations
    137 [sql] return (this.db.prepare("SELECT * FROM license_allocations WHERE id = ?").get(id) as LicenseAllocationRow | undefined) || null;
    141 [sql] return (this.db.prepare("SELECT * FROM license_allocations WHERE license_id = ?").get(licenseId) as LicenseAllocationRow | undefined) || null;
    146 [sql] SELECT a.id AS allocation_id, a.status AS allocation_status, a.allocated_at, a.released_at, a.release_note,
    158 [sql] UPDATE license_allocations SET status = 'ACTIVATED', updated_at = ?
    160 [sqlite] `).run(updatedAt, licenseId).changes === 1;
    165 [sql] UPDATE license_allocations
    168 [sqlite] `).run(adminUserId, releasedAt, note, releasedAt, id).changes === 1;
    173 [sql] SELECT
    216 [sql] SELECT COUNT(*) AS total FROM licenses l
    222 [sql] SELECT l.id AS license_id, l.key_prefix, l.license_type, l.billing_cycle, l.status AS license_status,

## web/server/src/repositories/licenseRepository.ts

    1 [driver] import Database from "better-sqlite3";
    77 [sql] INSERT INTO licenses (id, license_key_hash, key_prefix, user_id, plan_id, license_type, billing_cycle, status, activation_limit, activated_devices, activated_at, starts_at, expires_at, created_at, updated_at, generation_batch_id)
    86 [sql] const stmt = this.db.prepare("SELECT * FROM licenses WHERE id = ?");
    92 [sql] const stmt = this.db.prepare("SELECT * FROM licenses WHERE license_key_hash = ?");
    103 [sql] const stmt = this.db.prepare("SELECT * FROM licenses WHERE user_id = ? ORDER BY created_at DESC");
    109 [sql] this.db.prepare("UPDATE licenses SET status = ?, updated_at = ? WHERE id = ?").run(status, now, id);
    114 [sql] this.db.prepare("UPDATE licenses SET user_id = ?, updated_at = ? WHERE id = ?").run(userId, now, id);
    120 [sql] "UPDATE licenses SET user_id = ?, updated_at = ? WHERE id = ? AND user_id IS NULL"
    121 [sqlite] ).run(userId, now, id).changes === 1;
    126 [sql] SELECT * FROM licenses
    170 [sql] "UPDATE licenses SET activated_at = ?, expires_at = ?, status = 'ACTIVE', updated_at = ? WHERE id = ? AND activated_at IS NULL"
    176 [sql] this.db.prepare("UPDATE licenses SET activated_devices = activated_devices + 1, updated_at = ? WHERE id = ?").run(now, id);
    181 [sql] this.db.prepare("UPDATE licenses SET activated_devices = MAX(0, activated_devices - 1), updated_at = ? WHERE id = ?").run(now, id);
    186 [sql] this.db.prepare("UPDATE licenses SET activated_devices = ?, updated_at = ? WHERE id = ?")
    221 [sql] SELECT COUNT(*) as total
    233 [sql] SELECT l.id, l.key_prefix, l.user_id, l.plan_id, l.license_type, l.billing_cycle, l.status,

## web/server/src/repositories/notificationRepository.ts

    1 [driver] import Database from "better-sqlite3";
    8 [sql] const row = this.db.prepare("SELECT * FROM admin_notification_settings WHERE id = 'default_notification_settings'").get() as any;
    21 [sql, sqlite] INSERT OR REPLACE INTO admin_notification_settings (id, recipient_emails, notify_on_payment_proof, notify_on_license_alert, notify_on_system_alert, is_enabled, updated_at)
    53 [sql] UPDATE admin_notification_settings

## web/server/src/repositories/planRepository.ts

    1 [driver] import Database from "better-sqlite3";
    17 [sql] INSERT INTO plans (id, name, code, description, max_devices, max_groups, max_accounts, max_presets, status, created_at, updated_at)
    26 [sql] const stmt = this.db.prepare("SELECT * FROM plans WHERE id = ?");
    32 [sql, sqlite] const stmt = this.db.prepare("SELECT * FROM plans WHERE code = ? COLLATE NOCASE");
    38 [sql] const stmt = this.db.prepare("SELECT * FROM plans WHERE status = 'ACTIVE' ORDER BY max_devices ASC");

## web/server/src/repositories/userRepository.ts

    1 [driver] import Database from "better-sqlite3";
    17 [sql] INSERT INTO users (id, provider, provider_user_id, email, display_name, avatar_url, role, status, created_at, updated_at, last_login_at)
    26 [sql] const stmt = this.db.prepare("SELECT * FROM users WHERE id = ?");
    32 [sql, sqlite] const stmt = this.db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE");
    38 [sql] const stmt = this.db.prepare("SELECT * FROM users WHERE provider = ? AND provider_user_id = ?");
    45 [sql] this.db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
    50 [sql] this.db.prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?").run(status, now, id);
    55 [sql] this.db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(role, now, id);
    64 [sql] UPDATE users
    93 [sql] UPDATE users
    161 [sql] const countStmt = this.db.prepare(`SELECT COUNT(*) as total FROM users ${whereSql}`);
    169 [sql] SELECT * FROM users

## web/server/src/repositories/versionRepository.ts

    1 [driver] import Database from "better-sqlite3";
    15 [sql] INSERT INTO application_versions (
    40 [sql] SELECT * FROM application_versions
    41 [sqlite] WHERE platform = ? COLLATE NOCASE
    42 [sqlite] AND architecture = ? COLLATE NOCASE
    43 [sqlite] AND release_channel = ? COLLATE NOCASE
    58 [sql] const stmt = this.db.prepare("SELECT * FROM application_versions ORDER BY published_at DESC");
    68 [sql] SELECT * FROM application_versions
    69 [sqlite] WHERE platform = ? COLLATE NOCASE
    70 [sqlite] AND architecture = ? COLLATE NOCASE
    71 [sqlite] AND release_channel = ? COLLATE NOCASE

## web/server/src/repositories/webOAuthStateRepository.ts

    1 [driver] import Database from "better-sqlite3";
    22 [sql] INSERT INTO web_oauth_states (
    33 [transaction] const transaction = this.db.transaction((): OAuthStateConsumeResult => {
    34 [sql] const record = this.db.prepare("SELECT * FROM web_oauth_states WHERE state_hash = ?").get(stateHash) as WebOAuthStateRecord | undefined;
    40 [sql] UPDATE web_oauth_states SET used_at = ?
    43 [sqlite] if (claimed.changes !== 1) return { status: "used" };
    51 [sql] DELETE FROM web_oauth_states
    53 [sqlite] `).run(now).changes;

## web/server/src/repositories/webSessionRepository.ts

    1 [driver] import Database from "better-sqlite3";
    19 [sql] INSERT INTO web_sessions (
    31 [sql] return (this.db.prepare("SELECT * FROM web_sessions WHERE token_hash = ?").get(tokenHash) as WebSessionRecord | undefined) || null;
    35 [sql] return (this.db.prepare("SELECT * FROM web_sessions WHERE id = ?").get(id) as WebSessionRecord | undefined) || null;
    39 [sql] this.db.prepare("UPDATE web_sessions SET last_used_at = ? WHERE id = ? AND revoked_at IS NULL").run(lastUsedAt, id);
    43 [sql] this.db.prepare("UPDATE web_sessions SET csrf_secret_hash = ? WHERE id = ? AND revoked_at IS NULL").run(csrfSecretHash, id);
    48 [sql] UPDATE web_sessions
    52 [sqlite] return result.changes > 0;
    57 [sql] UPDATE web_sessions SET revoked_at = ?
    59 [sqlite] `).run(revokedAt, userId).changes;
    65 [sql] DELETE FROM web_sessions
    67 [sqlite] `).run(now, revokedRetentionCutoff).changes;

## web/server/src/routes/admin.routes.ts

    2 [driver] import Database from "better-sqlite3";
    70 [sql] const totalUsers = (db.prepare("SELECT COUNT(*) as cnt FROM users").get() as any).cnt;
    72 [sql] const activeLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE'").get() as any).cnt;
    73 [sql] const inactiveLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'INACTIVE'").get() as any).cnt;
    74 [sql] const expiredLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'EXPIRED'").get() as any).cnt;
    75 [sql] const revokedLicenses = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'REVOKED'").get() as any).cnt;
    77 [sql] const proMonthly = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND billing_cycle = 'MONTHLY'").get() as any).cnt;
    78 [sql] const proYearly = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'SUBSCRIPTION' AND billing_cycle = 'YEARLY'").get() as any).cnt;
    79 [sql] const proLifetime = (db.prepare("SELECT COUNT(*) as cnt FROM licenses WHERE status = 'ACTIVE' AND license_type = 'LIFETIME'").get() as any).cnt;
    83 [sql] SELECT COUNT(DISTINCT user_id) as cnt
    89 [sql] const registeredDevices = (db.prepare("SELECT COUNT(*) as cnt FROM devices WHERE status = 'ACTIVE'").get() as any).cnt;
    182 [transaction] db.transaction(() => {
    217 [transaction] db.transaction(() => {

## web/server/src/routes/devices.routes.ts

    2 [driver] import Database from "better-sqlite3";

## web/server/src/routes/licenses.routes.ts

    2 [driver] import Database from "better-sqlite3";

## web/server/src/routes/resources.routes.ts

    2 [driver] import Database from "better-sqlite3";
    25 [sql] CREATE TABLE IF NOT EXISTS user_resources (
    27 [sql] user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    32 [sql] CREATE INDEX IF NOT EXISTS idx_user_resources_user_type ON user_resources(user_id, type);
    93 [transaction] const tx = db.transaction(() => {
    94 [sql] const row = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'account'").get(userId) as { cnt: number };
    103 [sql] "INSERT INTO user_resources (id, user_id, type, name, created_at) VALUES (?, ?, 'account', ?, ?)"
    133 [transaction] const tx = db.transaction(() => {
    134 [sql] const row = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'group'").get(userId) as { cnt: number };
    143 [sql] "INSERT INTO user_resources (id, user_id, type, name, created_at) VALUES (?, ?, 'group', ?, ?)"
    173 [transaction] const tx = db.transaction(() => {
    174 [sql] const row = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = 'preset'").get(userId) as { cnt: number };
    183 [sql] "INSERT INTO user_resources (id, user_id, type, name, created_at) VALUES (?, ?, 'preset', ?, ?)"
    220 [sql] const r = db.prepare("SELECT COUNT(*) as cnt FROM user_resources WHERE user_id = ? AND type = ?").get(userId, t) as { cnt: number };
    260 [sql] * DELETE /api/v1/resources/reset
    265 [sql] db.prepare("DELETE FROM user_resources WHERE user_id = ?").run(req.user!.id);

## web/server/src/routes/webAuth.routes.ts

    2 [driver] import Database from "better-sqlite3";
    87 [transaction] const result = db.transaction((): { issued: ReturnType<WebSessionService["issue"]>; blockedCode?: never } | { issued?: never; blockedCode: "USER_SUSPENDED" | "USER_DISABLED" } => {

## web/server/src/server.ts

    12 [connection] const db = getDb();

## web/server/src/services/commercePricingService.ts

    1 [driver] import Database from "better-sqlite3";
    64 [transaction] return this.db.transaction(() => {
    73 [sql] this.db.prepare(`UPDATE commerce_settings SET founder_purchase_count = ?,
    83 [transaction] }).immediate();

## web/server/src/services/deviceCheckInService.ts

    1 [driver] import Database from "better-sqlite3";
    29 [transaction] * All callers execute under BEGIN IMMEDIATE so the capacity check and write
    46 [transaction] return this.db.transaction(() => this.checkInWithinTransaction(input)).immediate();
    52 [transaction] this.db.transaction(() => {
    57 [transaction] }).immediate();

## web/server/src/services/deviceService.ts

    1 [driver] import Database from "better-sqlite3";
    19 [transaction] return this.db.transaction(() => {
    33 [transaction] }).immediate();

## web/server/src/services/licenseClaimService.ts

    1 [driver] import Database from "better-sqlite3";
    11 [transaction] * Portal ownership claim. SQLite BEGIN IMMEDIATE maps to a row-locking
    33 [transaction] return this.db.transaction(() => {
    77 [transaction] }).immediate();

## web/server/src/services/licenseInventoryService.ts

    1 [driver] import Database from "better-sqlite3";
    76 [transaction] return this.db.transaction(() => {
    177 [transaction] }).immediate();
    193 [transaction] return this.db.transaction(() => {
    215 [transaction] }).immediate();
    223 [transaction] return this.db.transaction(() => {
    235 [transaction] }).immediate();

## web/server/src/services/licenseStartService.ts

    1 [driver] import Database from "better-sqlite3";
    40 [transaction] return this.db.transaction(() => {
    44 [transaction] }).immediate();
    54 [transaction] return this.db.transaction(() => {
    81 [transaction] }).immediate();
    89 [transaction] return this.db.transaction(() => {
    115 [transaction] }).immediate();
    157 [transaction] // This update and the device check-in share BEGIN IMMEDIATE. Any capacity
    205 [transaction] this.db.transaction(() => {
    207 [sql] "SELECT COUNT(*) AS count FROM devices WHERE license_id = ? AND status = 'ACTIVE'"
    210 [transaction] }).immediate();
