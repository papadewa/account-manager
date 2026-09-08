import path from "path";
import { describe, expect, it } from "vitest";
import { assertSafeTestDataRoot, getDataRoot } from "../desktop/electron/portable.js";
import {
  assertSafeTestDatabasePath,
  getDefaultDatabasePath,
  getDb,
  closeDb,
} from "../web/server/src/database/db.js";

describe("test runtime storage isolation guard", () => {
  it("resolves desktop state only to the explicit isolated test directory", () => {
    const expected = path.resolve(process.env.ACCOUNT_MANAGER_TEST_DATA_ROOT!);
    expect(getDataRoot()).toBe(expected);
    expect(expected).not.toBe(path.resolve(process.cwd(), "Data"));
  });

  it("fails before desktop state can use root Data", () => {
    const protectedRoot = path.resolve(process.cwd(), "Data");
    expect(() => assertSafeTestDataRoot(protectedRoot)).toThrow(/refusing protected runtime Data path/);
    expect(() => assertSafeTestDataRoot(path.join(protectedRoot, "profiles"))).toThrow(
      /refusing protected runtime Data path/,
    );
  });

  it("resolves the default test database outside platform.db and root Data", () => {
    const expected = path.resolve(process.env.ACCOUNT_MANAGER_TEST_PLATFORM_DB_PATH!);
    expect(getDefaultDatabasePath()).toBe(expected);
    expect(expected).not.toBe(path.resolve(process.cwd(), "web/server/database/platform.db"));
  });

  it("fails before SQLite can open protected production/runtime paths", () => {
    const platformDb = path.resolve(process.cwd(), "web/server/database/platform.db");
    const dataDb = path.resolve(process.cwd(), "Data/database/test.sqlite");
    expect(() => assertSafeTestDatabasePath(platformDb)).toThrow(/refusing protected database path/);
    expect(() => assertSafeTestDatabasePath(dataDb)).toThrow(/refusing protected database path/);
    expect(() => getDb(platformDb)).toThrow(/refusing protected database path/);
    closeDb();
  });
});
