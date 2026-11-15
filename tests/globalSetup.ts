import fs from "fs";
import os from "os";
import path from "path";

export default function globalSetup() {
  const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-vitest-"));
  process.env.ACCOUNT_MANAGER_TEST_RUN_ROOT = runRoot;

  return function globalTeardown() {
    const resolvedRoot = path.resolve(runRoot);
    const resolvedTemp = path.resolve(os.tmpdir());
    const relative = path.relative(resolvedTemp, resolvedRoot);
    const isSafeTempChild = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);

    if (!isSafeTempChild || !path.basename(resolvedRoot).startsWith("account-manager-vitest-")) {
      throw new Error(`Test isolation cleanup refused unsafe path: ${resolvedRoot}`);
    }

    try {
      fs.rmSync(resolvedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows file locks may linger briefly; ignore teardown cleanup error
    }
  };
}
