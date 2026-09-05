import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

let dbInstance: Database.Database | null = null;
let currentDbPath: string | null = null;

export function getDefaultDatabasePath(): string {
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
  const targetPath = customPath || getDefaultDatabasePath();
  
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  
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
