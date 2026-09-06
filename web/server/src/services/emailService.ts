/**
 * Email Service — Transactional Email Delivery (Resend API)
 * Sends welcome & privacy assurance emails to newly registered users.
 */

export interface WelcomeEmailData {
  to: string;
  name: string;
  downloadUrl?: string;
}

export interface EmailSendResult {
  success: boolean;
  id?: string;
  error?: string;
}

export class EmailService {
  private apiKey: string;
  private fromAddress: string;
  private publicOrigin: string;
  private skipSimulation: boolean;

  constructor(options?: {
    apiKey?: string;
    fromAddress?: string;
    publicOrigin?: string;
    skipSimulation?: boolean;
  }) {
    this.apiKey = options?.apiKey || process.env.RESEND_API_KEY?.trim() || "";
    this.fromAddress = options?.fromAddress || process.env.EMAIL_FROM?.trim() || "Account Manager <onboarding@resend.dev>";
    this.publicOrigin = options?.publicOrigin || process.env.PUBLIC_ORIGIN?.trim() || "https://accountmanager.my.id";
    this.skipSimulation = options?.skipSimulation ?? false;
  }

  /**
   * Renders the HTML template for Welcome & Privacy Assurance (Opsi 1).
   * Designed with Obsidian & Gold aesthetic and cross-client email compatibility.
   */
  renderWelcomeHtml(name: string, downloadUrl: string): string {
    const safeName = name ? escapeHtml(name) : "Pengguna";
    const safeUrl = escapeHtml(downloadUrl);

    return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Selamat Datang di Account Manager</title>
</head>
<body style="margin: 0; padding: 0; background-color: #080b11; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #e2e8f0; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #080b11; padding: 40px 15px;">
    <tr>
      <td align="center">
        <!-- Main Card Container -->
        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #0f1523; border: 1px solid rgba(245, 158, 11, 0.25); border-radius: 14px; overflow: hidden; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);">

          <!-- Header Bar with Golden Accent -->
          <tr>
            <td style="background: linear-gradient(90deg, #d97706, #f59e0b, #fbbf24); height: 4px; line-height: 4px; font-size: 4px;">&nbsp;</td>
          </tr>

          <!-- Brand Header -->
          <tr>
            <td style="padding: 36px 40px 24px 40px; text-align: center;">
              <div style="display: inline-block; padding: 6px 14px; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 20px; font-size: 11px; font-weight: 700; letter-spacing: 1.5px; color: #f59e0b; text-transform: uppercase; margin-bottom: 12px;">
                SECURITY &amp; PRIVACY ASSURANCE
              </div>
              <h1 style="margin: 0; font-size: 24px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">
                Account <span style="color: #f59e0b;">Manager</span>
              </h1>
            </td>
          </tr>

          <!-- Body Content -->
          <tr>
            <td style="padding: 0 40px 36px 40px; line-height: 1.65; font-size: 15px; color: #cbd5e1;">
              <p style="margin-top: 0; font-size: 16px; color: #f8fafc;">
                Halo <strong style="color: #fbbf24;">${safeName}</strong>,
              </p>
              <p>
                Terima kasih telah bergabung dengan <strong>Account Manager</strong>. Akun Anda kini telah aktif dan siap digunakan.
              </p>
              <p>
                Kami menyadari bahwa keamanan akun dan alur kerja Anda adalah hal yang paling berharga. Oleh karena itu, kami ingin Anda mengetahui prinsip fundamental yang kami pegang:
              </p>

              <!-- Privacy Pillar Cards -->
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 24px 0;">

                <!-- Pillar 1: Local-First -->
                <tr>
                  <td style="padding: 16px; background-color: #161e31; border-left: 3px solid #f59e0b; border-radius: 6px; margin-bottom: 12px;">
                    <div style="font-weight: 700; color: #ffffff; font-size: 14px; margin-bottom: 4px;">
                      🔒 Data Anda Tetap Milik Anda (Local-First)
                    </div>
                    <div style="font-size: 13px; color: #94a3b8; line-height: 1.5;">
                      Seluruh sesi browser, profil, cookies, dan kata sandi akun yang Anda kelola di aplikasi Account Manager tersimpan <strong>100% secara lokal di komputer Anda</strong>.
                    </div>
                  </td>
                </tr>
                <tr><td height="10"></td></tr>

                <!-- Pillar 2: Zero-Knowledge -->
                <tr>
                  <td style="padding: 16px; background-color: #161e31; border-left: 3px solid #10b981; border-radius: 6px; margin-bottom: 12px;">
                    <div style="font-weight: 700; color: #ffffff; font-size: 14px; margin-bottom: 4px;">
                      🛡️ Bebas Sadapan Server (Zero-Knowledge)
                    </div>
                    <div style="font-size: 13px; color: #94a3b8; line-height: 1.5;">
                      Server kami <strong>tidak pernah</strong> melihat, merekam, atau menyalin aktivitas maupun data akun yang Anda buka di dalam browser.
                    </div>
                  </td>
                </tr>
                <tr><td height="10"></td></tr>

                <!-- Pillar 3: License Identity Only -->
                <tr>
                  <td style="padding: 16px; background-color: #161e31; border-left: 3px solid #6366f1; border-radius: 6px;">
                    <div style="font-weight: 700; color: #ffffff; font-size: 14px; margin-bottom: 4px;">
                      🔑 Identitas Lisensi Saja
                    </div>
                    <div style="font-size: 13px; color: #94a3b8; line-height: 1.5;">
                      Kami hanya mencatat alamat email Anda semata-mata untuk mengelola lisensi resmi dan sinkronisasi hak aktivasi perangkat Anda.
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Call to Action Section -->
              <div style="text-align: center; margin: 32px 0 24px 0;">
                <a href="${safeUrl}" target="_blank" style="display: inline-block; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: #0b0f17; font-weight: 700; font-size: 15px; text-decoration: none; padding: 14px 32px; border-radius: 8px; box-shadow: 0 4px 15px rgba(245, 158, 11, 0.35);">
                  🚀 Unduh Aplikasi Desktop / Buka Akun
                </a>
              </div>

              <p style="font-size: 13px; color: #94a3b8; margin-top: 24px;">
                Jika Anda memiliki pertanyaan atau butuh bantuan dalam mengatur workspace pertama Anda, jangan ragu untuk menghubungi kami melalui portal web atau membalas pesan ini.
              </p>

              <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid rgba(255, 255, 255, 0.08); font-size: 14px; color: #cbd5e1;">
                Salam hangat,<br>
                <strong style="color: #ffffff;">Tim Account Manager</strong><br>
                <span style="font-size: 12px; color: #f59e0b;">Work Smarter, Stay Isolated, Completely Secure.</span>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color: #0b0f17; padding: 20px 40px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid rgba(255, 255, 255, 0.05);">
              Anda menerima email ini karena Anda baru saja mendaftar di Account Manager.<br>
              &copy; ${new Date().getFullYear()} Account Manager. All rights reserved.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  /**
   * Plain text fallback version of Opsi 1.
   */
  renderWelcomeText(name: string, downloadUrl: string): string {
    const greeting = name ? `Halo ${name},` : "Halo,";

    return `${greeting}

Terima kasih telah bergabung dengan Account Manager. Akun Anda kini telah aktif dan siap digunakan.

Kami menyadari bahwa keamanan akun dan alur kerja Anda adalah hal yang paling berharga. Oleh karena itu, kami ingin Anda mengetahui prinsip fundamental yang kami pegang:

1. 🔒 DATA ANDA TETAP MILIK ANDA (Local-First)
Seluruh sesi browser, profil, cookies, dan kata sandi akun yang Anda kelola di aplikasi Account Manager tersimpan 100% secara lokal di komputer Anda.

2. 🛡️ BEBAS SADAPAN SERVER (Zero-Knowledge)
Server kami TIDAK PERNAH melihat, merekam, atau menyalin aktivitas maupun data akun yang Anda buka di dalam browser.

3. 🔑 IDENTITAS LISENSI SAJA
Kami hanya mencatat alamat email Anda semata-mata untuk mengelola lisensi resmi dan sinkronisasi hak aktivasi perangkat Anda.

Langkah Selanjutnya:
Unduh aplikasi desktop versi terbaru atau kelola akun Anda di:
${downloadUrl}

Jika Anda memiliki pertanyaan atau butuh bantuan, silakan hubungi tim kami.

Salam hangat,
Tim Account Manager
Work Smarter, Stay Isolated, Completely Secure.
`;
  }

  /**
   * Sends the welcome & privacy assurance email (Opsi 1) via Resend.
   * Asynchronous, non-blocking, and safely handles errors.
   */
  async sendWelcomePrivacyEmail(data: WelcomeEmailData): Promise<EmailSendResult> {
    const downloadUrl = data.downloadUrl || `${this.publicOrigin}/download`;
    const subject = "Selamat Datang di Account Manager — Komitmen Kami Terhadap Keamanan & Privasi Anda";
    const html = this.renderWelcomeHtml(data.name, downloadUrl);
    const text = this.renderWelcomeText(data.name, downloadUrl);

    // Development or test mode without API key: simulate safely
    if (!this.skipSimulation && (!this.apiKey || this.apiKey.includes("your_") || process.env.NODE_ENV === "test")) {
      console.log(`[emailService:mock] Simulated sending welcome email to: ${data.to} (${data.name})`);
      return { success: true, id: `mock_${Date.now()}` };
    }

    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: this.fromAddress,
          to: [data.to],
          subject,
          html,
          text,
        }),
      });

      const resData = (await response.json().catch(() => ({}))) as Record<string, any>;

      if (!response.ok) {
        const errorMsg = resData?.message || `HTTP ${response.status} ${response.statusText}`;
        console.warn(`[emailService] Resend API notice for ${data.to}: ${errorMsg}`);

        // If domain is unverified and sender was custom, retry once with Resend sandbox sender
        if (response.status === 403 && !this.fromAddress.includes("onboarding@resend.dev")) {
          console.log("[emailService] Retrying with Resend sandbox sender (onboarding@resend.dev)...");
          const retryRes = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${this.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from: "Account Manager <onboarding@resend.dev>",
              to: [data.to],
              subject,
              html,
              text,
            }),
          });
          const retryData = (await retryRes.json().catch(() => ({}))) as Record<string, any>;
          if (retryRes.ok) {
            console.log(`[emailService] Welcome email delivered successfully via sandbox to ${data.to} (id: ${retryData?.id})`);
            return { success: true, id: retryData?.id };
          }
        }

        return { success: false, error: errorMsg };
      }

      console.log(`[emailService] Welcome email delivered successfully to ${data.to} (id: ${resData?.id})`);
      return { success: true, id: resData?.id };
    } catch (err: any) {
      console.error("[emailService] Network or unexpected error sending welcome email:", err?.message || err);
      return { success: false, error: err?.message || "Unknown email delivery failure" };
    }
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export const emailService = new EmailService();
