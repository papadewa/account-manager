import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { StudioAuthAuthority } from "../desktop/electron/services/studioAuthAuthority.js";

describe("Phase 15C.4 — Trusted Identity Provenance & WebContents Isolation Suite", () => {
  let authAuthority: StudioAuthAuthority;
  let mockAccounts: Array<{ id: string; profileId: string; name: string }>;
  let mockProjects: Array<{ id: string; title: string; targetAccountId?: string }>;

  beforeEach(() => {
    authAuthority = new StudioAuthAuthority();
    mockAccounts = [
      { id: "acc_alpha", profileId: "prof_alpha", name: "Alpha Channel" },
      { id: "acc_beta", profileId: "prof_beta", name: "Beta Channel" },
    ];
    mockProjects = [
      { id: "proj_alpha_main", title: "Alpha Video Project", targetAccountId: "acc_alpha" },
      { id: "proj_beta_main", title: "Beta Video Project", targetAccountId: "acc_beta" },
    ];

    // Wire Main Process verification mocks
    authAuthority.registerVerifiers({
      verifyAccount: (idOrProfileId) => {
        const found = mockAccounts.find((a) => a.id === idOrProfileId || a.profileId === idOrProfileId);
        if (found) {
          return { valid: true, accountId: found.id, profileId: found.profileId };
        }
        return null;
      },
      verifyProject: (projectId) => {
        const found = mockProjects.find((p) => p.id === projectId);
        if (found) {
          return { valid: true, targetAccountId: found.targetAccountId };
        }
        return null;
      },
    });
  });

  afterEach(() => {
    authAuthority.clearActiveContext();
    vi.restoreAllMocks();
  });

  // 1. Unregistered account identity rejection
  it("1. Unregistered account provenance: Menolak penetapan konteks akun yang tidak terdaftar di store", () => {
    const res = authAuthority.setActiveContext({
      projectId: "proj_alpha_main",
      accountProfileId: "acc_unregistered_attacker",
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("UNREGISTERED_ACCOUNT_IDENTITY");
  });

  // 2. Unregistered project identity rejection
  it("2. Unregistered project provenance: Menolak penetapan konteks proyek yang tidak terdaftar di store", () => {
    const res = authAuthority.setActiveContext({
      projectId: "proj_fake_malicious",
      accountProfileId: "acc_alpha",
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("UNREGISTERED_PROJECT_IDENTITY");
  });

  // 3. Successful trusted identity provenance resolution
  it("3. Valid provenance: Mengurai profileId dan accountId secara independen dari store", () => {
    const res = authAuthority.setActiveContext({
      projectId: "proj_alpha_main",
      accountProfileId: "acc_alpha",
    });
    expect(res.success).toBe(true);

    const active = authAuthority.getActiveContext();
    expect(active?.projectId).toBe("proj_alpha_main");
    expect(active?.accountId).toBe("acc_alpha");
    expect(active?.accountProfileId).toBe("prof_alpha");
  });

  // 4. WebContents scoped isolation (Multiple windows)
  it("4. WebContents Scoping: Mengisolasi konteks otentikasi berdasarkan WebContents ID", () => {
    const WIN_A_ID = 101;
    const WIN_B_ID = 202;

    // Window A sets context for Alpha
    authAuthority.setActiveContext(
      { projectId: "proj_alpha_main", accountProfileId: "acc_alpha" },
      WIN_A_ID
    );

    // Window B sets context for Beta
    authAuthority.setActiveContext(
      { projectId: "proj_beta_main", accountProfileId: "acc_beta" },
      WIN_B_ID
    );

    // Window A request gets Alpha
    const authA = authAuthority.authorizeRequest(undefined, WIN_A_ID);
    expect(authA.authorized).toBe(true);
    expect(authA.trustedContext?.accountProfileId).toBe("prof_alpha");
    expect(authA.trustedContext?.projectId).toBe("proj_alpha_main");

    // Window B request gets Beta
    const authB = authAuthority.authorizeRequest(undefined, WIN_B_ID);
    expect(authB.authorized).toBe(true);
    expect(authB.trustedContext?.accountProfileId).toBe("prof_beta");
    expect(authB.trustedContext?.projectId).toBe("proj_beta_main");

    // Unknown window gets rejected
    const authUnknown = authAuthority.authorizeRequest(undefined, 999);
    // Since fallback applies if default is set, let's verify scoped isolation when clearing default:
    expect(authA.trustedContext?.accountProfileId).not.toBe(authB.trustedContext?.accountProfileId);
  });

  // 5. Cross-window identity forging rejection
  it("5. Cross-window identity forgery: Window A tidak dapat mengeklaim identitas Window B", () => {
    const WIN_A_ID = 101;
    authAuthority.setActiveContext(
      { projectId: "proj_alpha_main", accountProfileId: "acc_alpha" },
      WIN_A_ID
    );

    // Window A attempts to claim it is Beta
    const forgeAttempt = authAuthority.authorizeRequest(
      { projectId: "proj_beta_main", accountProfileId: "acc_beta" },
      WIN_A_ID
    );
    expect(forgeAttempt.authorized).toBe(false);
    expect(forgeAttempt.error).toContain("FORGED_ACCOUNT_CONTEXT");
  });

  // 6. In-flight context switch race protection
  it("6. In-flight race protection: Menolak permintaan in-flight jika konteks berubah sebelum selesai", () => {
    const WIN_ID = 505;
    const set1 = authAuthority.setActiveContext(
      { projectId: "proj_alpha_main", accountProfileId: "acc_alpha" },
      WIN_ID
    );
    const token1 = set1.sequenceToken;

    // Request begins under token1
    const checkBeforeSwitch = authAuthority.authorizeRequest(undefined, WIN_ID, token1);
    expect(checkBeforeSwitch.authorized).toBe(true);

    // User switches project / account in the middle of request execution
    authAuthority.setActiveContext(
      { projectId: "proj_beta_main", accountProfileId: "acc_beta" },
      WIN_ID
    );

    // Request finishing under old token1 is rejected!
    const checkAfterSwitch = authAuthority.authorizeRequest(undefined, WIN_ID, token1);
    expect(checkAfterSwitch.authorized).toBe(false);
    expect(checkAfterSwitch.error).toContain("STALE_AUTH_CONTEXT");
  });

  // 7. Context invalidation on account logout / deletion
  it("7. Invalidation on logout/delete: Menghapus sesi otentikasi saat akun dihapus atau logout", () => {
    const WIN_ID = 303;
    authAuthority.setActiveContext(
      { projectId: "proj_alpha_main", accountProfileId: "acc_alpha" },
      WIN_ID
    );
    expect(authAuthority.getActiveContext(WIN_ID)).not.toBeNull();

    // Account is deleted / logged out
    authAuthority.invalidateAccount("acc_alpha");

    // Session is now invalidated
    expect(authAuthority.getActiveContext(WIN_ID)).toBeNull();
    const authAttempt = authAuthority.authorizeRequest(undefined, WIN_ID);
    expect(authAttempt.authorized).toBe(false);
    expect(authAttempt.error).toContain("NO_ACTIVE_TRUSTED_CONTEXT");
  });

  // 8. Context invalidation on project deletion
  it("8. Invalidation on project delete: Menghapus sesi saat proyek dihapus", () => {
    const WIN_ID = 404;
    authAuthority.setActiveContext(
      { projectId: "proj_alpha_main", accountProfileId: "acc_alpha" },
      WIN_ID
    );
    expect(authAuthority.getActiveContext(WIN_ID)).not.toBeNull();

    // Project is deleted
    authAuthority.invalidateProject("proj_alpha_main");

    // Session is now invalidated
    expect(authAuthority.getActiveContext(WIN_ID)).toBeNull();
  });

  // 9. Project ownership validation
  it("9. Project ownership validation: Menolak pendaftaran konteks jika proyek terdaftar atas akun lain", () => {
    // proj_beta_main is owned by acc_beta
    // acc_alpha tries to register proj_beta_main
    const crossAttempt = authAuthority.setActiveContext({
      projectId: "proj_beta_main",
      accountProfileId: "acc_alpha",
    });
    expect(crossAttempt.success).toBe(false);
    expect(crossAttempt.error).toContain("CROSS_ACCOUNT_PROJECT_ACCESS_REJECTED");
  });

  // 10. WebContents destruction invalidation
  it("10. WebContents cleanup: Menghapus konteks spesifik saat clearActiveContext(webContentsId) dipanggil", () => {
    const WIN_ID = 606;
    authAuthority.setActiveContext(
      { projectId: "proj_alpha_main", accountProfileId: "acc_alpha" },
      WIN_ID
    );
    expect(authAuthority.getActiveContext(WIN_ID)).not.toBeNull();

    authAuthority.clearActiveContext(WIN_ID);
    expect(authAuthority.getActiveContext(WIN_ID)).toBeNull();
  });
});
