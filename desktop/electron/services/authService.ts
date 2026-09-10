import http from "http";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { shell } from "electron";
import { getSettingsDir } from "../portable.js";
import { ApiClientError, apiClient } from "./apiClient.js";
import { UserEntity } from "../../../shared/api-types.js";

export interface StoredSession {
  token: string;
  user: UserEntity;
  saved_at: number;
  web_token?: string;
}

export class AuthService {
  private currentSession: StoredSession | null = null;
  private activeLoopbackServer: http.Server | null = null;
  private hasLoadedFromDisk: boolean = false;

  constructor() {
    // Session is loaded explicitly inside app.whenReady() or on demand
  }

  static generateRandomString(length: number = 32): string {
    return crypto.randomBytes(length).toString("hex");
  }

  static generateCodeVerifier(): string {
    return crypto.randomBytes(32).toString("base64url");
  }

  static generateCodeChallenge(verifier: string): string {
    return crypto.createHash("sha256").update(verifier).digest("base64url");
  }

  getSessionPath(): string {
    return path.join(getSettingsDir(), "session.json");
  }

  loadSessionFromDisk(): StoredSession | null {
    this.hasLoadedFromDisk = true;
    try {
      const p = this.getSessionPath();
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, "utf-8");
        const parsed = JSON.parse(raw) as StoredSession;
        if (parsed && parsed.token && parsed.user) {
          this.currentSession = parsed;
          apiClient.setAuthenticatedSession(parsed.token, parsed.user.id);
          return parsed;
        }
      }
    } catch (e: any) {
      console.warn("[authService] failed to load session:", e?.message);
    }
    this.currentSession = null;
    apiClient.clearAuthenticatedSession();
    return null;
  }

  async syncWebCookie(webToken?: string): Promise<boolean> {
    const tokenToUse = webToken || this.currentSession?.web_token;
    if (!tokenToUse) {
      if (this.currentSession?.token) {
        try {
          const res = await apiClient.requestDesktopSSO();
          if (res?.webToken) {
            return this.syncWebCookie(res.webToken);
          }
        } catch (err: any) {
          console.warn("[authService] desktop-sso exchange failed:", err?.message);
        }
      }
      return false;
    }

    try {
      const { session } = await import("electron");
      await session.defaultSession.cookies.set({
        url: "https://accountmanager.my.id",
        name: "__Host-am_session",
        value: tokenToUse,
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
      if (this.currentSession && !this.currentSession.web_token) {
        this.currentSession.web_token = tokenToUse;
        this.saveSessionToDisk(this.currentSession.token, this.currentSession.user, tokenToUse);
      }
      console.log("[authService] synced __Host-am_session cookie for embedded web portal");
      return true;
    } catch (e: any) {
      console.warn("[authService] failed to sync web cookie:", e?.message);
      return false;
    }
  }

  async clearWebCookie(): Promise<void> {
    try {
      const { session } = await import("electron");
      await session.defaultSession.cookies.remove("https://accountmanager.my.id", "__Host-am_session");
      console.log("[authService] cleared __Host-am_session cookie");
    } catch (e: any) {
      console.warn("[authService] failed to clear web cookie:", e?.message);
    }
  }

  saveSessionToDisk(token: string, user: UserEntity, webToken?: string): StoredSession {
    this.hasLoadedFromDisk = true;
    const session: StoredSession = {
      token,
      user,
      saved_at: Date.now(),
      web_token: webToken || this.currentSession?.web_token,
    };

    try {
      const p = this.getSessionPath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = p + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(session, null, 2), "utf-8");
      fs.renameSync(tmp, p);
    } catch (e: any) {
      console.warn("[authService] failed to save session to disk:", e?.message);
    }

    this.currentSession = session;
    apiClient.setAuthenticatedSession(token, user.id);
    return session;
  }

  getCurrentUser(): UserEntity | null {
    if (!this.hasLoadedFromDisk) {
      this.loadSessionFromDisk();
    }
    if (this.currentSession) return this.currentSession.user;
    return null;
  }

  getSession(): StoredSession | null {
    if (!this.hasLoadedFromDisk) {
      this.loadSessionFromDisk();
    }
    return this.currentSession;
  }

  async restoreSession(): Promise<UserEntity | null> {
    const saved = this.loadSessionFromDisk();
    if (!saved) return null;

    try {
      // Validate session with online platform
      const user = await apiClient.fetchCurrentUser();
      if (user) {
        this.saveSessionToDisk(saved.token, user, saved.web_token);
        await this.syncWebCookie(saved.web_token);
        return user;
      }
    } catch (err) {
      // A genuine transport outage may retain the saved local session. Any
      // server response (especially 401/403) is authoritative and logs out.
      if (err instanceof ApiClientError && err.kind === "transport" && saved.user) {
        await this.syncWebCookie(saved.web_token);
        return saved.user;
      }
      await this.logoutAndClearWebSession();
    }
    return null;
  }

  private clearLocalSession(): boolean {
    this.currentSession = null;
    apiClient.clearCachedEntitlement();
    apiClient.clearAuthenticatedSession();
    try {
      const p = this.getSessionPath();
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    } catch (e: any) {
      console.warn("[authService] failed to remove session file:", e?.message);
    }
    return true;
  }

  logout(): boolean {
    const cleared = this.clearLocalSession();
    void this.clearWebCookie();
    return cleared;
  }

  async logoutAndClearWebSession(): Promise<boolean> {
    const cleared = this.clearLocalSession();
    await this.clearWebCookie();
    return cleared;
  }

  /**
   * Google OAuth Flow via Web Bridge (Option A)
   * Opens the system browser to the Web Portal OAuth bridge, which authenticates
   * the user via Google and redirects the authenticated token back to the local loopback listener.
   */
  async startGoogleLogin(): Promise<UserEntity> {
    if (this.activeLoopbackServer) {
      try { this.activeLoopbackServer.close(); } catch {}
      this.activeLoopbackServer = null;
    }

    const state = AuthService.generateRandomString(16);
    const codeVerifier = AuthService.generateCodeVerifier();

    return new Promise((resolve, reject) => {
      let resolved = false;

      const server = http.createServer(async (req, res) => {
        try {
          if (!req.url?.startsWith("/callback")) {
            res.writeHead(404, { "Content-Type": "text/plain" });
            res.end("Not Found");
            return;
          }

          const urlObj = new URL(req.url, `http://127.0.0.1:${(server.address() as any).port}`);
          const returnedToken = urlObj.searchParams.get("token");
          const returnedCode = urlObj.searchParams.get("code");
          const returnedState = urlObj.searchParams.get("state");
          const error = urlObj.searchParams.get("error");

          if (error) {
            res.writeHead(400, { "Content-Type": "text/html" });
            res.end(this.renderAuthResultHtml("Authentication Cancelled", `Login was cancelled or failed (${error}).`, false));
            cleanup();
            reject(new Error(`Google authentication error: ${error}`));
            return;
          }

          if (!returnedState || returnedState !== state) {
            res.writeHead(400, { "Content-Type": "text/html" });
            res.end(this.renderAuthResultHtml("Security Verification Failed", "Invalid OAuth state parameter (potential CSRF).", false));
            cleanup();
            reject(new Error("State verification mismatch (CSRF protection triggered)."));
            return;
          }

          const returnedWebToken = urlObj.searchParams.get("web_token");

          if (!returnedToken && !returnedCode) {
            res.writeHead(400, { "Content-Type": "text/html" });
            res.end(this.renderAuthResultHtml("Missing Authentication Data", "Neither session token nor authorization code returned.", false));
            cleanup();
            reject(new Error("No session token or authorization code provided."));
            return;
          }

          let authenticatedUser: UserEntity;
          let sessionToken: string;

          if (returnedToken) {
            sessionToken = returnedToken;
            apiClient.setToken(returnedToken);
            const user = await apiClient.fetchCurrentUser();
            if (!user) {
              throw new Error("Failed to load user profile with session token.");
            }
            authenticatedUser = user;
          } else {
            // Fallback for direct code exchange
            const redirectUri = `http://127.0.0.1:${(server.address() as any).port}/callback`;
            const authResult = await apiClient.exchangeGoogleAuth(returnedCode!, codeVerifier, redirectUri);
            authenticatedUser = authResult.user;
            sessionToken = authResult.token;
          }

          this.saveSessionToDisk(sessionToken, authenticatedUser, returnedWebToken || undefined);
          await this.syncWebCookie(returnedWebToken || undefined);

          res.writeHead(200, { "Content-Type": "text/html" });
          res.end(this.renderAuthResultHtml("Login Successful!", `Welcome, ${authenticatedUser.display_name}. You can close this tab and return to Account Manager.`, true));

          resolved = true;
          cleanup();
          resolve(authenticatedUser);
        } catch (err: any) {
          res.writeHead(500, { "Content-Type": "text/html" });
          res.end(this.renderAuthResultHtml("Login Error", err.message || "Failed to complete authentication.", false));
          cleanup();
          reject(err);
        }
      });

      const timeout = setTimeout(() => {
        if (!resolved) {
          cleanup();
          reject(new Error("Google authentication timed out. Please try again."));
        }
      }, 120000); // 2 minutes timeout

      const cleanup = () => {
        clearTimeout(timeout);
        try {
          server.close();
        } catch {}
        this.activeLoopbackServer = null;
      };

      server.listen(0, "127.0.0.1", async () => {
        this.activeLoopbackServer = server;
        const port = (server.address() as any).port;

        try {
          const apiBaseUrl = apiClient.getBaseUrl();
          const bridgeStartUrl = new URL(`${apiBaseUrl}/web-auth/desktop/start`);
          bridgeStartUrl.searchParams.set("port", String(port));
          bridgeStartUrl.searchParams.set("state", state);

          console.log("[authService] opening Web Bridge Google Login in system browser...");
          await shell.openExternal(bridgeStartUrl.toString());
        } catch (e: any) {
          cleanup();
          reject(e);
        }
      });

      server.on("error", (err) => {
        cleanup();
        reject(err);
      });
    });
  }

  /**
   * Helper for development/test mode login
   */
  async loginWithDevUser(email: string, displayName?: string): Promise<UserEntity> {
    const authResult = await apiClient.loginDevSession(email, displayName);
    this.saveSessionToDisk(authResult.token, authResult.user);
    await this.syncWebCookie();
    return authResult.user;
  }

  private renderAuthResultHtml(title: string, message: string, success: boolean): string {
    const primaryColor = success ? "#D4AF37" : "#EF4444";
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Account Manager — ${title}</title>
        <meta charset="utf-8">
        <style>
          body {
            background-color: #0F0E0D;
            color: #E6E1DC;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            display: flex;
            align-items: center;
            justify-content: center;
            height: 100vh;
            margin: 0;
          }
          .card {
            background-color: #211A15;
            border: 1px solid rgba(212, 175, 55, 0.3);
            border-radius: 12px;
            padding: 36px 40px;
            text-align: center;
            max-width: 420px;
            box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
          }
          h1 { color: ${primaryColor}; margin-top: 0; font-size: 24px; font-weight: 700; }
          p { color: #A8A29E; font-size: 14px; line-height: 1.6; }
          .badge {
            display: inline-block;
            margin-top: 16px;
            padding: 6px 14px;
            background: rgba(212, 175, 55, 0.15);
            border: 1px solid #D4AF37;
            border-radius: 20px;
            color: #D4AF37;
            font-size: 12px;
            font-weight: 600;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <h1>${title}</h1>
          <p>${message}</p>
          <div class="badge">Account Manager Desktop</div>
        </div>
      </body>
      </html>
    `;
  }
}

export const authService = new AuthService();
