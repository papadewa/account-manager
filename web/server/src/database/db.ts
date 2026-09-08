import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

let dbInstance: Database.Database | null = null;
let currentDbPath: string | null = null;

function isTestRuntime(): boolean {
  return process.env.NODE_ENV === "test" || process.env.VITEST === "true";
}

function isSameOrWithin(candidate: string, parent: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function assertSafeTestDatabasePath(candidate: string): string {
  if (candidate === ":memory:") return candidate;
  if (!candidate || !path.isAbsolute(candidate)) {
    throw new Error("Test isolation violation: database path must be absolute or :memory:");
  }

  const resolvedCandidate = path.resolve(candidate);
  const protectedPlatformDb = path.resolve(process.cwd(), "web/server/database/platform.db");
  const protectedDataRoot = path.resolve(process.cwd(), "Data");
  if (resolvedCandidate === protectedPlatformDb || isSameOrWithin(resolvedCandidate, protectedDataRoot)) {
    throw new Error(`Test isolation violation: refusing protected database path: ${resolvedCandidate}`);
  }

  return resolvedCandidate;
}

export function getDefaultDatabasePath(): string {
  if (isTestRuntime()) {
    const isolatedPath = process.env.ACCOUNT_MANAGER_TEST_PLATFORM_DB_PATH;
    if (!isolatedPath) {
      throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_PLATFORM_DB_PATH is required in test mode");
    }
    return assertSafeTestDatabasePath(isolatedPath);
  }

  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl && !dbUrl.startsWith("postgres://")) {
    return path.resolve(dbUrl);
  }
  const newPath = path.resolve(process.cwd(), "web/server/database/platform.db");
  const oldPath = path.resolve(process.cwd(), "server/database/platform.db");
  if (!fs.existsSync(newPath) && fs.existsSync(oldPath)) {
    return oldPath;
  }
  return newPath;
}

export function getDb(customPath?: string): Database.Database {
  const requestedPath = customPath || getDefaultDatabasePath();
  const targetPath = isTestRuntime()
    ? assertSafeTestDatabasePath(requestedPath)
    : requestedPath;
  
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }

  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  
  dbInstance = new Database(targetPath, { verbose: process.env.NODE_ENV === "development" ? undefined : undefined });
  dbInstance.pragma("journal_mode = WAL");
  dbInstance.pragma("foreign_keys = ON");
  dbInstance.pragma("synchronous = NORMAL");
  currentDbPath = targetPath;

  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}
