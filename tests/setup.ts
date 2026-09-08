import fs from "fs";
import path from "path";
import { vi } from "vitest";

// Imported operational modules must never load root .env into synthetic tests.
vi.mock("dotenv", async importOriginal => {
  const actual = await importOriginal<typeof import("dotenv")>();
  const config = () => ({ parsed: {} });
  return { ...actual, config, default: { ...actual, config } };
});

const testRunRoot = process.env.ACCOUNT_MANAGER_TEST_RUN_ROOT;
if (!testRunRoot) {
  throw new Error("Test isolation violation: ACCOUNT_MANAGER_TEST_RUN_ROOT is required");
}
const testRoot = fs.mkdtempSync(path.join(testRunRoot, "suite-"));

// Every test file receives an explicit isolated workspace. Runtime path
// resolvers deliberately fail closed in test mode if these variables are absent
// or point at protected application data.
process.env.ACCOUNT_MANAGER_TEST_ROOT = testRoot;
process.env.ACCOUNT_MANAGER_TEST_DATA_ROOT = path.join(testRoot, "Data");
process.env.ACCOUNT_MANAGER_TEST_PLATFORM_DB_PATH = path.join(testRoot, "platform.test.db");
process.env.PORTABLE_EXECUTABLE_DIR = testRoot;

// Synthetic test-only data-encryption key. Production must provide its own
// independently generated secret through the runtime environment.
process.env.LICENSE_ENCRYPTION_KEY = Buffer.alloc(32, 0x5a).toString("base64");
