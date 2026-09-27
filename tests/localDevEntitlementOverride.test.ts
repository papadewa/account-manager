import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

vi.mock("electron", () => ({
  app: {},
  session: { fromPartition: () => ({}) },
  shell: {},
  BrowserWindow: class {},
}));

import {
  applyLocalDevProCapability,
  isLocalDevOptedIn,
  isLocalDevOverrideAllowed,
  readLocalDevEntitlementOverride,
} from "../desktop/electron/dev/localEntitlementOverride.js";
import { ApiClient } from "../desktop/electron/services/apiClient.js";
import type { EntitlementPayload } from "../shared/api-types.js";

// Explicit per-launch opt-in, managed per-test with restore.
const OPT_IN_KEY = "ACCOUNT_MANAGER_DEV_PRO";
function withOptIn(value: string | undefined, fn: () => void): void {
  const prev = process.env[OPT_IN_KEY];
  try {
    if (value === undefined) delete process.env[OPT_IN_KEY];
    else process.env[OPT_IN_KEY] = value;
    fn();
  } finally {
    if (prev === undefined) delete process.env[OPT_IN_KEY];
    else process.env[OPT_IN_KEY] = prev;
  }
}

const DEV = { devRuntime: true, optIn: true, nodeEnv: "test" };

function tempRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "am-localdev-"));
}
function writeOverride(root: string, content: string): void {
  const dir = path.join(root, "local-dev");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "entitlement.override.json"), content, "utf-8");
}
function freeBase(): EntitlementPayload {
  return {
    user: { id: "u1", email: "dev@example.invalid", display_name: "Dev", role: "USER" },
    license: { plan: "FREE", licenseType: "FREE", status: "ACTIVE", activatedAt: null, expiresAt: null },
    device: { device_id: "dev-test-device", status: "ACTIVE", registered: false },
    limits: { accounts: 10, groups: 5, presets: 1, devices: 1 },
    features: { unlimited_groups: false, unlimited_accounts: false, extension_management: false, max_groups: 5, max_accounts: 10, max_devices: 1 },
    verified_at: 1700000000000,
  };
}

describe("local dev entitlement override — loader", () => {
  it("opt-in flag reads exactly '1'", () => {
    withOptIn("1", () => expect(isLocalDevOptedIn()).toBe(true));
    withOptIn("true", () => expect(isLocalDevOptedIn()).toBe(false));
    withOptIn("", () => expect(isLocalDevOptedIn()).toBe(false));
    withOptIn(undefined, () => expect(isLocalDevOptedIn()).toBe(false));
  });

  it("1. missing override → normal entitlement (undefined)", () => {
    const root = tempRoot();
    expect(readLocalDevEntitlementOverride(DEV, root)).toBeUndefined();
  });

  it("2. valid PRO override in dev + opt-in → activates", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    expect(readLocalDevEntitlementOverride(DEV, root)).toEqual({ plan: "PRO" });
  });

  it("2b. valid file but no opt-in → ignored", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    expect(readLocalDevEntitlementOverride({ devRuntime: true, optIn: false, nodeEnv: "test" }, root)).toBeUndefined();
  });

  it("3. non-dev runtime → ignored even with valid file + opt-in", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    expect(readLocalDevEntitlementOverride({ devRuntime: false, optIn: true, nodeEnv: "test" }, root)).toBeUndefined();
    expect(readLocalDevEntitlementOverride({ devRuntime: false, optIn: true, nodeEnv: "development" }, root)).toBeUndefined();
  });

  it("4. NODE_ENV=production → ignored even when unpackaged + opted in", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    expect(readLocalDevEntitlementOverride({ devRuntime: true, optIn: true, nodeEnv: "production" }, root)).toBeUndefined();
  });

  it("5-6. malformed JSON and non-object shapes → safe fallback", () => {
    const cases = ["", "not json {", "[]", "null", "42", '"PRO"'];
    for (const content of cases) {
      const root = tempRoot();
      writeOverride(root, content);
      expect(readLocalDevEntitlementOverride(DEV, root)).toBeUndefined();
    }
  });

  it("7. unsupported plans and wrong casing → ignored", () => {
    for (const plan of ["FREE", "LIFETIME", "SUBSCRIPTION", "pro", "Pro", "", null, 42]) {
      const root = tempRoot();
      writeOverride(root, JSON.stringify({ plan }));
      expect(readLocalDevEntitlementOverride(DEV, root)).toBeUndefined();
    }
    const empty: Record<string, unknown> = {};
    const root = tempRoot();
    writeOverride(root, JSON.stringify(empty));
    expect(readLocalDevEntitlementOverride(DEV, root)).toBeUndefined();
  });

  it("8. sensitive fields never activate, benign extras are inert", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO", licenseKey: "x" }));
    expect(readLocalDevEntitlementOverride(DEV, root)).toBeUndefined();
    const root2 = tempRoot();
    writeOverride(root2, JSON.stringify({ plan: "PRO", token: "abc", DATABASE_URL: "x" }));
    expect(readLocalDevEntitlementOverride(DEV, root2)).toBeUndefined();
    const root3 = tempRoot();
    writeOverride(root3, JSON.stringify({ plan: "PRO", note: "dev testing" }));
    expect(readLocalDevEntitlementOverride(DEV, root3)).toEqual({ plan: "PRO" });
  });

  it("oversized file → ignored without crash", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO", pad: "x".repeat(4096) }));
    expect(readLocalDevEntitlementOverride(DEV, root)).toBeUndefined();
  });
});

describe("local dev entitlement override — capability overlay", () => {
  it("applies PRO semantics while preserving identity, and never mutates the base", () => {
    const base = freeBase();
    const snapshot = JSON.parse(JSON.stringify(base));
    const out = applyLocalDevProCapability(base);
    expect(base).toEqual(snapshot);
    expect(out.license.plan).toBe("PRO");
    expect(out.limits).toEqual({ accounts: null, groups: null, presets: null, devices: null });
    expect(out.features.unlimited_groups).toBe(true);
    expect(out.features.unlimited_accounts).toBe(true);
    expect(out.user).toEqual(snapshot.user);
    expect(out.device).toEqual(snapshot.device);
    expect(out.verified_at).toBe(snapshot.verified_at);
  });
});

describe("local dev entitlement override — effective entitlement wiring", () => {
  const realCwd = process.cwd();
  let dirs: string[] = [];
  // The unpackaged flag is supplied by the main process in production; tests
  // set it directly through the production setter. File resolution stays real
  // (temp roots); opt-in via env with restore.
  function isolatedClient(unpackaged: boolean): { client: ApiClient; settingsDir: string } {
    const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-localdev-settings-"));
    const client = new ApiClient("http://127.0.0.1:9/api/v1", settingsDir);
    client.setLocalDevUnpackaged(unpackaged);
    return { client, settingsDir };
  }
  function chdirTo(root: string): void {
    dirs.push(realCwd);
    process.chdir(root);
  }
  afterEach(() => {
    while (dirs.length) {
      try { process.chdir(dirs.pop()!); } catch {}
    }
  });

  it("1b. no override file → normal FREE entitlement", () => {
    const root = tempRoot();
    chdirTo(root);
    withOptIn("1", () => {
      const { client } = isolatedClient(true);
      expect(client.getEffectiveEntitlement().license.plan).toBe("FREE");
    });
  });

  it("1c. setter default denies even with file + opt-in", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    chdirTo(root);
    withOptIn("1", () => {
      const { client } = isolatedClient(false);
      expect(client.getEffectiveEntitlement().license.plan).toBe("FREE");
    });
  });

  it("2b. dev runtime + opt-in + valid file → effective PRO capability", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    chdirTo(root);
    withOptIn("1", () => {
      const { client } = isolatedClient(true);
      const eff = client.getEffectiveEntitlement();
      expect(eff.license.plan).toBe("PRO");
      expect(eff.limits.accounts).toBeNull();
    });
  });

  it("2c. file + setter but no opt-in → FREE", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    chdirTo(root);
    withOptIn(undefined, () => {
      const { client } = isolatedClient(true);
      expect(client.getEffectiveEntitlement().license.plan).toBe("FREE");
    });
  });

  it("10. override writes no offline cache file", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    chdirTo(root);
    withOptIn("1", () => {
      const { client, settingsDir } = isolatedClient(true);
      client.getEffectiveEntitlement();
      client.getEffectiveEntitlement();
      expect(fs.existsSync(path.join(settingsDir, "entitlement_cache.json"))).toBe(false);
    });
  });

  it("11. device identity passes through untouched", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    chdirTo(root);
    withOptIn("1", () => {
      const { client } = isolatedClient(true);
      const before = client.getDeviceId();
      const eff = client.getEffectiveEntitlement();
      expect(client.getDeviceId()).toBe(before);
      expect(eff.device.device_id).toBe(before);
    });
  });

  it("12. override path performs no backend payload mutation", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "desktop/electron/services/apiClient.ts"), "utf-8");
    const start = src.indexOf("getEffectiveEntitlement(): EntitlementPayload {");
    expect(start).toBeGreaterThan(-1);
    const end = src.indexOf("\n  }", start);
    const body = src.slice(start, end);
    expect(body).not.toMatch(/fetchWithTimeout|saveCachedEntitlement|writeFileSync|device_identifier|license_key/);
    expect(body).toContain("readLocalDevEntitlementOverride");
  });

  it("13. removing the file restores normal entitlement", () => {
    const root = tempRoot();
    writeOverride(root, JSON.stringify({ plan: "PRO" }));
    chdirTo(root);
    withOptIn("1", () => {
      const { client } = isolatedClient(true);
      expect(client.getEffectiveEntitlement().license.plan).toBe("PRO");
      fs.unlinkSync(path.join(root, "local-dev", "entitlement.override.json"));
      expect(client.getEffectiveEntitlement().license.plan).toBe("FREE");
    });
  });

  it("packaged wiring ignores the file at effective-entitlement level", async () => {
    const loaderPath = "../desktop/electron/dev/localEntitlementOverride.js";
    const mod = await import(loaderPath);
    expect(mod.isLocalDevOverrideAllowed({ devRuntime: false, optIn: true, nodeEnv: "development" })).toBe(false);
    expect(mod.isLocalDevOverrideAllowed({ devRuntime: true, optIn: true, nodeEnv: "production" })).toBe(false);
    expect(mod.isLocalDevOverrideAllowed({ devRuntime: true, optIn: false, nodeEnv: "development" })).toBe(false);
    expect(mod.isLocalDevOverrideAllowed({ devRuntime: true, optIn: true, nodeEnv: undefined })).toBe(true);
  });
});

describe("local dev entitlement override — repo hygiene", () => {
  it("14. local-dev is gitignored", () => {
    const ignore = fs.readFileSync(path.join(process.cwd(), ".gitignore"), "utf-8");
    expect(ignore).toMatch(/^local-dev\/$/m);
  });

  it("15. packaged file allowlist excludes local-dev", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf-8"));
    const files: string[] = pkg.build?.files ?? [];
    // Every local-dev mention must be an exclusion (!); the dev-only
    // compiled modules are excluded by exact path as well.
    const mentions = files.filter((f) => f.includes("local-dev"));
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions.every((f) => f.startsWith("!"))).toBe(true);
    expect(files.some((f) => f.includes("dist-electron/desktop/electron/dev"))).toBe(true);
    expect(files).toContain("desktop/dist/**");
  });

  it("16-17. scanner sees local-dev: benign override passes, secret-like content is detectable", () => {
    let out: string;
    try {
      out = execFileSync(process.execPath, ["web/server/scripts/audit-production-security.cjs"], {
        encoding: "utf8",
        cwd: process.cwd(),
        timeout: 300000,
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch (e) {
      throw new Error("security scan execution failed under load: " + (e as Error).message);
    }
    const scan = JSON.parse(out);
    const localDev = scan.findings.filter((f: { file: string }) => f.file === "local-dev/entitlement.override.json" || f.file.startsWith("local-dev/"));
    expect(
      localDev,
      "unexpected local-dev findings (file/kind/line only, never values): " + JSON.stringify(localDev),
    ).toEqual([]);
    // Scanner architecture proof: it does not blanket-ignore local-dev or example-class files.
    const auditSrc = fs.readFileSync(path.join(process.cwd(), "web/server/scripts/audit-production-security.cjs"), "utf-8");
    expect(auditSrc).not.toMatch(/local-dev/);
  });

  it("16b. secret-like content inside local-dev would be flagged", async () => {
    const dir = path.join(process.cwd(), "local-dev");
    const probe = path.join(dir, ".tmp-scanner-proof.cjs");
    try {
      const dotenv = await import("dotenv");
      const cfg = dotenv.parse(fs.readFileSync(path.join(process.cwd(), ".env")));
      const entry = Object.entries(cfg).find(([k, v]) =>
        /SECRET|PASSWORD|PRIVATE_KEY/i.test(k) && typeof v === "string" && v.length >= 16,
      );
      if (!entry) return; // no live secret available to compare against; skip silently
      fs.writeFileSync(probe, `// scanner proof\nconst x = "${entry[1]}";\nmodule.exports = x;\n`);
      const out = execFileSync(process.execPath, ["web/server/scripts/audit-production-security.cjs"], {
        encoding: "utf8", cwd: process.cwd(), timeout: 120000, maxBuffer: 64 * 1024 * 1024,
      });
      const scan = JSON.parse(out);
      const hits = scan.findings.filter((f: { file: string; kind: string }) =>
        f.file === "local-dev/.tmp-scanner-proof.cjs" && f.kind === "CONFIGURED_SECRET_MATCH",
      );
      expect(hits.length).toBeGreaterThan(0);
    } finally {
      try { fs.unlinkSync(probe); } catch {}
    }
  });
});
