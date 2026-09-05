/** Audit-only: constructs :memory: schema; never calls getDb or opens platform.db/Data. */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { runMigrations } from "../web/server/src/database/migrations.js";
import { createApp } from "../web/server/src/app.js";
import { LicenseRepository } from "../web/server/src/repositories/licenseRepository.js";

const root = process.cwd();
const excluded = new Set(["node_modules", ".git", "Data", "dist", "dist-electron", "release", "asset-sources", "audits", ".codex", ".agents"]);
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (excluded.has(entry.name)) return [];
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(file);
    return /\.(?:ts|tsx|js|cjs|mjs|sql|bat|ps1)$/.test(file) ? [file] : [];
  });
}
const files = walk(root).sort();
const digest = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const before = files.map(file => ({ file: path.relative(root, file).replaceAll("\\", "/"), sha256: digest(file) }));
const patterns = {
  driver: /better-sqlite3/,
  connection: /new Database\(|getDb\(|platform\.db|DATABASE_URL/,
  sql: /\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE TABLE|CREATE (?:UNIQUE )?INDEX|ALTER TABLE|DROP TABLE)\b/,
  transaction: /\.transaction\(|\.immediate\(|\bBEGIN\b|\bCOMMIT\b|\bROLLBACK\b/,
  sqlite: /\.pragma\(|PRAGMA|sqlite_master|sqlite_sequence|INSERT OR (?:IGNORE|REPLACE)|COLLATE NOCASE|AUTOINCREMENT|typeof\(|last_insert_rowid|strftime\(|datetime\(|json_extract\(|WITHOUT ROWID|\.changes\b|lastInsertRowid|ON CONFLICT/,
};
const inventory = files.flatMap(file => {
  const source = fs.readFileSync(file, "utf8");
  const occurrences = source.split(/\r?\n/).flatMap((text, i) => {
    const categories = Object.entries(patterns).filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
    return categories.length ? [{ line: i + 1, categories, text: text.trim() }] : [];
  });
  return occurrences.length ? [{ file: path.relative(root, file).replaceAll("\\", "/"), occurrences }] : [];
});
const db = new Database(":memory:");
db.pragma("foreign_keys = ON");
const first = runMigrations(db);
assert.equal(first.applied.length, 8);
assert.deepEqual(runMigrations(db).applied, []);
const names = () => (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(r => r.name);
const migrationTables = names();
createApp({ db }); // no listener; includes route-owned user_resources DDL.
const startupTables = names();
assert.equal(migrationTables.length, 15);
assert.equal(startupTables.length, 16);
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const schema = startupTables.map(name => ({
  name,
  sql: (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name) as any).sql,
  columns: db.prepare(`PRAGMA table_info(${quote(name)})`).all(),
  foreignKeys: db.prepare(`PRAGMA foreign_key_list(${quote(name)})`).all(),
  indexes: (db.prepare(`PRAGMA index_list(${quote(name)})`).all() as any[]).map(index => ({ ...index,
    columns: db.prepare(`PRAGMA index_xinfo(${quote(index.name)})`).all(),
    sql: (db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(index.name) as any)?.sql ?? null,
  })),
}));
assert.deepEqual(db.pragma("foreign_key_check"), []);
assert.deepEqual(db.pragma("integrity_check"), [{ integrity_check: "ok" }]);
const schemaSnapshotDb = new Database(":memory:");
schemaSnapshotDb.exec(fs.readFileSync(path.join(root, "web/server/src/database/schema.sql"), "utf8"));
const snapshotDifferences = schema.map(table => {
  const columns = schemaSnapshotDb.prepare(`PRAGMA table_info(${quote(table.name)})`).all() as any[];
  return { table: table.name, missingColumns: (table.columns as any[]).filter(c => !columns.some(other => other.name === c.name)).map(c => c.name) };
}).filter(table => table.missingColumns.length);
schemaSnapshotDb.close();
// Synthetic schema probes: document parity hazards, do not correct them.
db.exec("BEGIN"); db.exec("PRAGMA foreign_keys = OFF");
const foreignKeysInsideTransaction = db.pragma("foreign_keys", { simple: true });
db.exec("ROLLBACK"); assert.equal(foreignKeysInsideTransaction, 1);
db.prepare("INSERT INTO users (id,provider_user_id,email,display_name,created_at,updated_at) VALUES ('audit-user','audit-provider','audit@example.test','Audit',0,0)").run();
db.prepare("INSERT INTO license_batches (id,plan_id,license_type,billing_cycle,quantity,activation_limit,sales_channel_id,created_by_admin_user_id,created_at) VALUES ('audit-batch','plan_pro_default','SUBSCRIPTION',NULL,1,2,'channel_tokotelegram','audit-user',0)").run();
const nullSubscriptionBatchAccepted = true;
const insertLicense = db.prepare("INSERT INTO licenses (id,license_key_hash,key_prefix,user_id,plan_id,license_type,status,activation_limit,created_at,updated_at) VALUES (?,?,'MASKED','audit-user','plan_pro_default','SUBSCRIPTION',?,2,0,0)");
insertLicense.run("audit-old", "audit-hash-old", "REVOKED");
insertLicense.run("audit-new", "audit-hash-new", "INACTIVE");
new LicenseRepository(db).restoreLicense("audit-old");
const unstartedAfterRestore = new LicenseRepository(db).findClaimedUnstartedByUser("audit-user").length;
assert.equal(unstartedAfterRestore, 2);
const probes = { foreignKeysInsideTransaction, nullSubscriptionBatchAccepted, unstartedAfterRestore };
db.close();
for (const item of before) assert.equal(digest(path.join(root, item.file)), item.sha256, `Source changed during audit: ${item.file}`);
const output = path.join(root, "web/server/audits");
fs.mkdirSync(output, { recursive: true });
// Generated audit artifacts, no product source/data writes.
fs.writeFileSync(path.join(output, "PHASE13_5A-INVENTORY.json"), JSON.stringify({ scope: "source + isolated in-memory schema; no production data", sourceHashes: before, inventory, migrations: first.applied, migrationTables, startupTables, schema, snapshotDifferences, probes }, null, 2) + "\n");
const booleans = new Set(["mandatory", "is_ordering_open", "founder_enabled", "notify_on_payment_proof", "notify_on_license_alert", "notify_on_system_alert", "is_enabled"]);
const target = (table: string, column: any) => {
  if (booleans.has(column.name)) return "BOOLEAN (explicit 0/1 conversion)";
  if (column.type === "INTEGER" && column.name.endsWith("_at")) return "TIMESTAMPTZ(3); API epoch-ms mapper";
  if (table === "migrations" && column.name === "id") return "BIGINT identity (legacy tracking archived separately)";
  if (column.name === "package_size") return "BIGINT; safe-number mapper";
  if (column.type === "REAL") return "DOUBLE PRECISION (parity; decimal redesign deferred)";
  if (column.name === "metadata") return "TEXT JSON (preserve bytes; JSONB optional later)";
  return column.type;
};
let markdown = "# Phase 13.5A — generated schema inventory\n\nSource: migrations 001–008 plus createResourcesRoutes startup DDL, in memory only. 16 tables / 158 columns; not a production data inspection. PostgreSQL candidates are advisory, not executable migration. SQLite TEXT PK may report notnull=0; target PK implies NOT NULL, requiring preflight. Full CHECK clauses and source defaults are preserved below. No actual customer rows included.\n";
for (const table of schema) {
  markdown += `\n## ${table.name}\n\n| Column | SQLite | notnull | PK position | Source default | PostgreSQL candidate |\n| --- | --- | --- | --- | --- | --- |\n`;
  for (const column of table.columns as any[]) markdown += `| ${column.name} | ${column.type} | ${column.notnull} | ${column.pk} | ${column.dflt_value ?? "NULL / absent"} | ${target(table.name, column)} |\n`;
  markdown += "\nForeign keys (all ON UPDATE actions shown; nullable columns identified above):\n\n";
  markdown += table.foreignKeys.length ? (table.foreignKeys as any[]).map(fk => `- ${fk.from} → ${fk.table}.${fk.to}; DELETE ${fk.on_delete}; UPDATE ${fk.on_update}`).join("\n") + "\n" : "None.\n";
  markdown += "\nIndexes (includes implicit PK/UNIQUE indexes; not all duplicates should be recreated):\n\n";
  markdown += table.indexes.map(index => `- ${index.name}: ${index.unique ? "UNIQUE" : "non-unique"}; origin=${index.origin}; ` + index.columns.filter((c: any) => c.key).map((c: any) => `${c.name} ${c.desc ? "DESC" : "ASC"} COLLATE ${c.coll}`).join(", ")).join("\n") + "\n";
  markdown += "\nExact SQLite DDL (CHECK/UNIQUE/default/nullability evidence):\n\n```sql\n" + table.sql + ";\n```\n";
}
fs.writeFileSync(path.join(output, "PHASE13_5A-SCHEMA.md"), markdown);
let usage = "# Phase 13.5A — source occurrence inventory\n\nLexical source inventory, not every match is executable SQL (comments, JS typeof, browser IndexedDB and test assertions also match). Paths are repository-relative; base C:/laragon/www/account-manager. Production server, Desktop-only and tests are distinguished by path. Full parameterized query bodies remain in the referenced files. Audit helper itself is marked by tests/audit-phase13_5a.ts.\n";
for (const file of inventory) {
  usage += `\n## ${file.file}\n\n`;
  usage += file.occurrences.map(o => `${o.line} [${o.categories.join(", ")}] ${o.text}`).join("\n").replace(/^/gm, "    ") + "\n";
}
fs.writeFileSync(path.join(output, "PHASE13_5A-USAGE.md"), usage);
console.log(JSON.stringify({ checks: "PASS", migrations: first.applied, migrationTables: migrationTables.length, startupTables: startupTables.length, columns: schema.reduce((n, t) => n + t.columns.length, 0), driverFiles: inventory.filter(f => f.occurrences.some(o => o.categories.includes("driver"))).map(f => f.file), snapshotDifferences, probes, sourceFilesUnchanged: before.length }, null, 2));
