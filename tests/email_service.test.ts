import { describe, it, expect, vi } from "vitest";
import { EmailService } from "../web/server/src/services/emailService.js";

describe("Transactional Email Service — Welcome & Privacy Assurance (Opsi 1)", () => {
  it("renders Obsidian & Gold HTML template containing Opsi 1 core privacy guarantees", () => {
    const service = new EmailService({
      apiKey: "test_key",
      fromAddress: "Account Manager <noreply@accountmanager.my.id>",
      publicOrigin: "https://accountmanager.my.id",
    });

    const html = service.renderWelcomeHtml("John Doe", "https://accountmanager.my.id/download");

    // Recipient name
    expect(html).toContain("John Doe");

    // Core Opsi 1 privacy guarantees
    expect(html).toContain("Local-First");
    expect(html).toContain("Zero-Knowledge");
    expect(html).toContain("100% secara lokal di komputer Anda");
    expect(html).toContain("Server kami");
    expect(html).toContain("tidak pernah");
    expect(html).toContain("Identitas Lisensi Saja");

    // Call to action button
    expect(html).toContain("https://accountmanager.my.id/download");
    expect(html).toContain("Unduh Aplikasi Desktop / Buka Akun");

    // Visual branding
    expect(html).toContain("Account");
    expect(html).toContain("Manager");
    expect(html).toContain("SECURITY &amp; PRIVACY ASSURANCE");
  });

  it("renders plain-text fallback containing complete Opsi 1 message", () => {
    const service = new EmailService({
      apiKey: "test_key",
      fromAddress: "Account Manager <noreply@accountmanager.my.id>",
      publicOrigin: "https://accountmanager.my.id",
    });

    const text = service.renderWelcomeText("Budi Santoso", "https://accountmanager.my.id/download");

    expect(text).toContain("Halo Budi Santoso,");
    expect(text).toContain("Terima kasih telah bergabung dengan Account Manager.");
    expect(text).toContain("DATA ANDA TETAP MILIK ANDA (Local-First)");
    expect(text).toContain("BEBAS SADAPAN SERVER (Zero-Knowledge)");
    expect(text).toContain("IDENTITAS LISENSI SAJA");
    expect(text).toContain("https://accountmanager.my.id/download");
    expect(text).toContain("Tim Account Manager");
  });

  it("safely simulates email dispatch in test/mock mode without live HTTP calls", async () => {
    const service = new EmailService({
      apiKey: "", // empty API key triggers simulation
      fromAddress: "Account Manager <onboarding@resend.dev>",
    });

    const result = await service.sendWelcomePrivacyEmail({
      to: "newuser@example.com",
      name: "New User",
    });

    expect(result.success).toBe(true);
    expect(result.id).toBeDefined();
    expect(result.id).toContain("mock_");
  });

  it("gracefully catches and handles network or server delivery errors without crashing", async () => {
    const service = new EmailService({
      apiKey: "re_invalid_test_key_for_unit_test",
      fromAddress: "Account Manager <onboarding@resend.dev>",
      skipSimulation: true,
    });

    // Mock global fetch to reject with network error
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network connection dropped"));

    try {
      const result = await service.sendWelcomePrivacyEmail({
        to: "failing@example.com",
        name: "Test Failure",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Network connection dropped");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
