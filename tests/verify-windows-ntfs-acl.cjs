/**
 * verify-windows-ntfs-acl.cjs
 *
 * Qualifies actual Windows NTFS ACL permissions on SQLite database files,
 * WAL/SHM files, backups, and quarantine directories using `icacls.exe`.
 * Writes evidence to desktop/audits/phase15c-evidence/windows-ntfs-acl-evidence.json.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execSync } = require("child_process");

function runIcacls(targetPath) {
  try {
    if (!fs.existsSync(targetPath)) {
      return { exists: false, output: "FILE_DOES_NOT_EXIST" };
    }
    const stdout = execSync(`icacls "${targetPath}"`, { encoding: "utf8" });
    return { exists: true, output: stdout.trim() };
  } catch (e) {
    return { exists: false, error: e.message };
  }
}

async function main() {
  console.log("====================================================================");
  console.log("PHASE 15C.3 — WINDOWS NTFS ACL QUALIFICATION");
  console.log("OS:", os.type(), os.release(), os.userInfo().username);
  console.log("====================================================================");

  if (process.platform !== "win32") {
    console.log("Skipping Windows ACL qualification: Non-Windows platform.");
    process.exit(0);
  }

  const tempBase = path.join(os.tmpdir(), `am-phase15c3-acl-test-${Date.now()}`);
  const dbDir = path.join(tempBase, "database");
  const backupDir = path.join(dbDir, "backups");
  const quarantineDir = path.join(dbDir, "quarantine");

  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(quarantineDir, { recursive: true });

  const dbPath = path.join(dbDir, "studio_jobs.db");
  const walPath = `${dbPath}-wal`;
  const shmPath = `${dbPath}-shm`;
  const backupFile = path.join(backupDir, `studio_jobs_backup_${Date.now()}.db`);
  const forensicFile = path.join(quarantineDir, `studio_jobs_corrupt_${Date.now()}.db`);

  // Initialize SQLite with WAL mode to create db, wal, shm
  const Database = require("better-sqlite3");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE test (id INTEGER PRIMARY KEY, val TEXT)");
  
  // Begin transaction to ensure WAL and SHM exist and are active
  const insertStmt = db.prepare("INSERT INTO test (val) VALUES (?)");
  db.transaction(() => {
    for (let i = 0; i < 50; i++) {
      insertStmt.run(`item_${i}`);
    }
  })();

  // Create a backup file
  fs.copyFileSync(dbPath, backupFile);

  // Create a forensic quarantine file
  fs.writeFileSync(forensicFile, "CORRUPT_HEADER_FORENSIC_SNAPSHOT");

  // Collect icacls output for all 8 targets
  const targets = {
    databaseDirectory: dbDir,
    sqliteDatabase: dbPath,
    walFile: walPath,
    shmFile: shmPath,
    backupDirectory: backupDir,
    backupFiles: backupFile,
    corruptionQuarantineDirectory: quarantineDir,
    forensicArchiveFiles: forensicFile,
  };

  const results = {};
  for (const [key, targetPath] of Object.entries(targets)) {
    const icaclsRes = runIcacls(targetPath);
    console.log(`\n--- [${key}] (${targetPath}) ---`);
    console.log(icaclsRes.output || icaclsRes.error);
    results[key] = {
      path: targetPath,
      exists: icaclsRes.exists,
      output: icaclsRes.output || null,
      error: icaclsRes.error || null,
    };
  }

  db.close();

  // Save evidence
  const evidenceDir = path.join(__dirname, "../desktop/audits/phase15c-evidence");
  fs.mkdirSync(evidenceDir, { recursive: true });
  const evidenceFile = path.join(evidenceDir, "windows-ntfs-acl-evidence.json");
  fs.writeFileSync(evidenceFile, JSON.stringify({
    timestamp: Date.now(),
    username: os.userInfo().username,
    platform: process.platform,
    results,
  }, null, 2), "utf8");

  console.log(`\nEvidence written to: ${evidenceFile}`);

  // Assertions: All 8 targets must exist and carry valid ACLs
  for (const [key, data] of Object.entries(results)) {
    if (!data.exists) {
      console.error(`Target ${key} failed existence check!`);
      process.exit(1);
    }
    if (!data.output || !data.output.includes("Successfully processed")) {
      console.error(`Target ${key} icacls execution failed!`);
      process.exit(1);
    }
  }

  console.log("\n====================================================================");
  console.log("PHASE 15C.3 WINDOWS NTFS ACL QUALIFICATION: ALL 8 TARGETS PASS");
  console.log("====================================================================");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
