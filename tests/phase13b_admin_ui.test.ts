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

  it("uses the server-owned Google OAuth flow for admin login", () => {
    expect(source).toContain('/api/v1/web-auth/google/start?return_to=%2Fadmin%2F');
    expect(source).toContain('/api/v1/web-auth/admin-token');
    expect(source).not.toContain('window.location.origin + "/callback"');
  });

  it("adapts navigation, forms, commerce layout and tables for narrow screens", () => {
    expect(source).toContain("@media (max-width: 760px)");
    expect(source).toContain(".commerce-layout { grid-template-columns: 1fr; }");
    expect(source).toContain("#create-batch-form { grid-template-columns: 1fr !important; }");
    expect(source).toContain(".table-container { overflow-x: auto; }");
    expect(source).toContain("flex-direction: row; overflow-x: auto");
  });

  it("presents feedback moderation as a responsive visual workspace", () => {
    expect(source).toContain('class="feedback-hero"');
    expect(source).toContain('class="metrics-grid feedback-metrics"');
    expect(source).toContain('class="feedback-table"');
    expect(source).toContain('ratingPill.className = "rating-pill"');
    expect(source).toContain('userWrap.className = "feedback-user"');
    expect(source).toContain(".feedback-filters .form-control { width: 100% !important; }");
    expect(source).toContain("Total Ulasan");
    expect(source).toContain("Rata-rata Rating");
    expect(source).toContain("Tampil di Beranda");
    expect(source).toContain("Ulasan Pengguna");
  });
});
