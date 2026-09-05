import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

describe("Phase 13B — admin inventory UI security contract", () => {
  const source = fs.readFileSync(path.join(process.cwd(), "web", "admin", "index.html"), "utf8");

  it("exposes the dense inventory working surface and required one-time actions", () => {
    expect(source).toContain('data-view="inventory"');
    expect(source).toContain('id="create-batch-form"');
    expect(source).toContain("Remaining Reserved");
    expect(source).toContain("Copy All");
    expect(source).toContain("Download TXT");
    expect(source).toContain("Download CSV");
    expect(source).not.toContain("TokoTelegram Live Stock");
  });

  it("keeps plaintext batch keys only in runtime memory and clears them on close", () => {
    expect(source).toContain("let oneTimeBatchResult = null");
    expect(source).toContain('item.raw_key = ""');
    expect(source).toContain('document.getElementById("batch-plaintext-keys").textContent = ""');
    expect(source).not.toMatch(/(?:localStorage|sessionStorage)\.setItem\([^)]*(?:raw_key|batch|license_key)/);
  });

  it("requires explicit release acknowledgement and warns about separate storefront cleanup", () => {
    expect(source).toContain('id="release-ack"');
    expect(source).toContain('id="btn-confirm-release" class="btn-action-danger" disabled');
    expect(source).toContain("storefront removal may still be required");
    expect(source).toContain("external storefront removal may still be required");
  });

  it("keeps both served admin copies synchronized", () => {
    const served = fs.readFileSync(path.join(process.cwd(), "web", "server", "src", "public", "admin", "index.html"), "utf8");
    expect(served).toBe(source);
  });
});
