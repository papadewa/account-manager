import { describe, it, expect, beforeEach, vi } from "vitest";

const { resolveMock } = vi.hoisted(() => ({ resolveMock: vi.fn() }));

vi.mock("../desktop/electron/services/flowAutomation/canvasWebviewRegistry.js", () => ({
  canvasWebviewRegistry: {
    resolve: resolveMock,
  },
}));

import {
  autoLoginMusic,
  inspectMusicSession,
} from "../desktop/electron/services/flowAutomation/musicSessionService.js";

const HOME = "https://flowmusic.app/";
const AUTH = "https://flowmusic.app/auth?login=true&redirectUrl=%2F";

function createGuest() {
  let url = HOME;
  let readsAfterAuth = 0;
  const loadedUrls: string[] = [];

  const guest = {
    loadedUrls,
    isDestroyed: () => false,
    isLoading: () => false,
    getURL: () => url,
    loadURL: async (next: string) => {
      loadedUrls.push(next);
      url = next;
      readsAfterAuth = 0;
    },
    reload: async () => {},
    executeJavaScript: async (script: string) => {
      if (script.includes("Akun Google")) return { email: "akun@example.com" };
      if (script.includes("target.click()")) return true;
      let loggedIn = false;
      if (url.includes("/auth")) {
        readsAfterAuth += 1;
        if (readsAfterAuth > 1) {
          loggedIn = true;
          url = HOME;
        }
      }
      return {
        url,
        bodyLength: loggedIn ? 500 : 100,
        hasLogin: !loggedIn,
        isAuthPage: url.includes("/auth"),
        isGoogleAuth: false,
        accountCandidates: [],
      };
    },
  };
  return guest;
}

describe("Flow Music session service", () => {
  beforeEach(() => {
    resolveMock.mockReset();
  });

  it("reports login-required and reads the selected Google account", async () => {
    const guest = createGuest();
    const flowGuest = {
      isDestroyed: () => false,
      executeJavaScript: async () => ({ email: "akun@example.com" }),
    };
    resolveMock.mockImplementation((_accountId: string, provider: string) =>
      provider === "google_flow_music" ? guest : provider === "google_flow" ? flowGuest : undefined,
    );

    const result = await inspectMusicSession("acc_1");
    expect(result.state).toBe("login-required");
    expect(result.googleEmail).toBe("akun@example.com");
    expect(result.url).toBe(HOME);
  });

  it("opens Flow Music auth and reports logged-in once the session settles", async () => {
    const guest = createGuest();
    resolveMock.mockImplementation((_accountId: string, provider: string) =>
      provider === "google_flow_music" ? guest : undefined,
    );

    const result = await autoLoginMusic("acc_1");
    expect(result.state).toBe("logged-in");
    expect(guest.loadedUrls).toContain(AUTH);
  }, 20000);

  it("reports unavailable when the node webview is not registered", async () => {
    resolveMock.mockReturnValue(undefined);
    const result = await inspectMusicSession("acc_missing");
    expect(result.state).toBe("unavailable");
    expect(result.available).toBe(false);
  });
});
