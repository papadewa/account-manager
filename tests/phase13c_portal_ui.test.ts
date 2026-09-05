import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Phase 13C — portal claim UI contract", () => {
  const page = fs.readFileSync(path.join(process.cwd(), "web/public/src/pages/portal/LicensePage.tsx"), "utf8");
  const client = fs.readFileSync(path.join(process.cwd(), "web/public/src/api/client.ts"), "utf8");
  const overview = fs.readFileSync(path.join(process.cwd(), "web/public/src/pages/portal/OverviewPage.tsx"), "utf8");

  it("renders claim input only for an eligible FREE account and sends CSRF", () => {
    expect(page).toContain("Claim a license key");
    expect(page).toContain("Claim License");
    expect(page).toContain('data.currentLicense.plan === "FREE"');
    expect(client).toContain('"X-CSRF-Token": csrfToken');
  });

  it("never persists the entered key and clears it after success", () => {
    expect(page).toContain('setLicenseKey("")');
    expect(page).not.toContain("localStorage");
    expect(page).not.toContain("sessionStorage");
    expect(page).not.toContain("remember");
  });

  it("states clearly that claim does not start subscription or consume a Desktop device", () => {
    expect(page).toContain("Your subscription has not started yet");
    expect(page).toContain("first successful Account Manager Desktop sign-in");
    expect(page).toContain("Masa langganan dan slot perangkat baru dimulai di aplikasi Desktop");
  });

  it("renders claimed and active states without exposing sales/order data", () => {
    expect(page).toContain("CLAIMED_NOT_STARTED");
    expect(page).toContain("Ready to activate");
    expect(overview).toContain("Current Entitlement");
    expect(page).not.toMatch(/TokoTelegram|sales_channel|payment|order_id/);
  });

  it("handles controlled claim failures, session expiry, and existing download flow", () => {
    expect(page).toContain("ACTIVE_LICENSE_EXISTS");
    expect(page).toContain("UNSTARTED_LICENSE_EXISTS");
    expect(page).toContain("RATE_LIMIT_EXCEEDED");
    expect(page).toContain("handleApiError(caught)");
    expect(page).toContain('to="/download"');
  });
});
