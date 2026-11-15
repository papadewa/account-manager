/**
 * studioAuthAuthority.ts
 *
 * Phase 15C.4: Single Source of Truth for Trusted Studio Identity Provenance & IPC Isolation.
 * Main Process independently verifies account and project provenance from trusted stores.
 * Scopes authenticated sessions to specific requesting WebContents and guards against in-flight race conditions.
 */

export interface TrustedAuthContext {
  projectId: string;
  accountProfileId: string;
  accountId: string;
  webContentsId?: number;
  sequenceToken: number;
  establishedAt: number;
}

export type AccountVerifierFn = (idOrProfileId: string) => { valid: boolean; accountId?: string; profileId?: string } | null;
export type ProjectVerifierFn = (projectId: string) => { valid: boolean; targetAccountId?: string } | null;

export class StudioAuthAuthority {
  // Scoped authentication contexts per WebContents ID
  private contextsByWebContents = new Map<number, TrustedAuthContext>();
  // Default context for single-window mode or direct service calls
  private defaultContext: TrustedAuthContext | null = null;
  // Sequence counter to detect in-flight context switches
  private globalSequence = 0;

  private accountVerifier: AccountVerifierFn | null = null;
  private projectVerifier: ProjectVerifierFn | null = null;

  /**
   * Registers trusted verifier callbacks from the Main Process stores.
   */
  public registerVerifiers(deps: {
    verifyAccount?: AccountVerifierFn;
    verifyProject?: ProjectVerifierFn;
  }): void {
    if (deps.verifyAccount) this.accountVerifier = deps.verifyAccount;
    if (deps.verifyProject) this.projectVerifier = deps.verifyProject;
  }

  /**
   * Sets the active trusted project and account context in the Main Process.
   * Independently verifies that the account exists in the account store and
   * the project exists in the project manager.
   */
  public setActiveContext(
    ctx: { projectId?: string; accountProfileId?: string },
    webContentsId?: number
  ): { success: boolean; error?: string; sequenceToken?: number } {
    if (!ctx || typeof ctx !== "object") {
      return { success: false, error: "MISSING_OWNERSHIP_CONTEXT: Konteks kepemilikan tidak boleh kosong." };
    }

    const projectId = typeof ctx.projectId === "string" ? ctx.projectId.trim() : "";
    const accountProfileId = typeof ctx.accountProfileId === "string" ? ctx.accountProfileId.trim() : "";

    if (!projectId || !accountProfileId) {
      return {
        success: false,
        error: "MISSING_OWNERSHIP_CONTEXT: projectId dan accountProfileId wajib disertakan secara lengkap.",
      };
    }

    // 1. Independent Main Process Account Provenance Verification
    let resolvedAccountId = accountProfileId;
    let resolvedProfileId = accountProfileId;
    if (this.accountVerifier) {
      const accVerification = this.accountVerifier(accountProfileId);
      if (!accVerification || !accVerification.valid) {
        return {
          success: false,
          error: `UNREGISTERED_ACCOUNT_IDENTITY: Akun '${accountProfileId}' tidak terdaftar atau tidak valid pada Main Process store.`,
        };
      }
      resolvedAccountId = accVerification.accountId || accountProfileId;
      resolvedProfileId = accVerification.profileId || accountProfileId;
    }

    // 2. Independent Main Process Project Provenance Verification
    if (this.projectVerifier) {
      const projVerification = this.projectVerifier(projectId);
      if (!projVerification || !projVerification.valid) {
        return {
          success: false,
          error: `UNREGISTERED_PROJECT_IDENTITY: Proyek '${projectId}' tidak terdaftar pada Studio Project Manager.`,
        };
      }
      if (
        projVerification.targetAccountId &&
        projVerification.targetAccountId.trim() !== "" &&
        projVerification.targetAccountId !== resolvedAccountId &&
        projVerification.targetAccountId !== resolvedProfileId
      ) {
        return {
          success: false,
          error: `CROSS_ACCOUNT_PROJECT_ACCESS_REJECTED: Proyek '${projectId}' dimiliki oleh akun '${projVerification.targetAccountId}', bukan '${resolvedProfileId}'.`,
        };
      }
    }

    this.globalSequence += 1;
    const trustedCtx: TrustedAuthContext = {
      projectId,
      accountProfileId: resolvedProfileId,
      accountId: resolvedAccountId,
      webContentsId,
      sequenceToken: this.globalSequence,
      establishedAt: Date.now(),
    };

    if (webContentsId !== undefined && webContentsId !== null) {
      this.contextsByWebContents.set(webContentsId, trustedCtx);
    }
    this.defaultContext = trustedCtx;

    return { success: true, sequenceToken: trustedCtx.sequenceToken };
  }

  /**
   * Returns the currently active trusted context for a WebContents (or default).
   */
  public getActiveContext(webContentsId?: number): TrustedAuthContext | null {
    if (webContentsId !== undefined && webContentsId !== null) {
      const scoped = this.contextsByWebContents.get(webContentsId);
      return scoped ? { ...scoped } : null;
    }
    return this.defaultContext ? { ...this.defaultContext } : null;
  }

  /**
   * Clears the active context for a WebContents (e.g. on window close/reload or logout).
   */
  public clearActiveContext(webContentsId?: number): void {
    if (webContentsId !== undefined && webContentsId !== null) {
      this.contextsByWebContents.delete(webContentsId);
    } else {
      this.contextsByWebContents.clear();
      this.defaultContext = null;
    }
  }

  /**
   * Invalidates contexts associated with an account (called on logout or account deletion).
   */
  public invalidateAccount(idOrProfileId: string): void {
    if (!idOrProfileId) return;
    const clean = idOrProfileId.trim();
    for (const [wId, ctx] of Array.from(this.contextsByWebContents.entries())) {
      if (ctx.accountId === clean || ctx.accountProfileId === clean) {
        this.contextsByWebContents.delete(wId);
      }
    }
    if (this.defaultContext && (this.defaultContext.accountId === clean || this.defaultContext.accountProfileId === clean)) {
      this.defaultContext = null;
    }
  }

  /**
   * Invalidates contexts associated with a deleted project.
   */
  public invalidateProject(projectId: string): void {
    if (!projectId) return;
    const clean = projectId.trim();
    for (const [wId, ctx] of Array.from(this.contextsByWebContents.entries())) {
      if (ctx.projectId === clean) {
        this.contextsByWebContents.delete(wId);
      }
    }
    if (this.defaultContext && this.defaultContext.projectId === clean) {
      this.defaultContext = null;
    }
  }

  /**
   * Validates whether a caller's request matches the trusted Main Process context.
   * Scoped to the specific WebContents and validates against in-flight race conditions.
   */
  public authorizeRequest(
    callerPayloadContext?: { projectId?: string; accountProfileId?: string },
    webContentsId?: number,
    inFlightToken?: number
  ): { authorized: boolean; trustedContext?: TrustedAuthContext; error?: string } {
    const trusted = this.getActiveContext(webContentsId);
    if (!trusted) {
      return {
        authorized: false,
        error: "NO_ACTIVE_TRUSTED_CONTEXT: Tidak ada konteks proyek/akun aktif yang terverifikasi di Main Process untuk sesi ini.",
      };
    }

    // Race condition guard: in-flight request started under an older sequence token
    if (inFlightToken !== undefined && inFlightToken !== null && inFlightToken < trusted.sequenceToken) {
      return {
        authorized: false,
        error: `STALE_AUTH_CONTEXT: Konteks otorisasi telah berubah selama proses (token: ${inFlightToken} < aktif: ${trusted.sequenceToken}). Permintaan dibatalkan.`,
      };
    }

    // Adversarial check: If the Renderer tries to claim or substitute another account ID
    if (
      callerPayloadContext?.accountProfileId &&
      callerPayloadContext.accountProfileId.trim() !== trusted.accountProfileId &&
      callerPayloadContext.accountProfileId.trim() !== trusted.accountId
    ) {
      return {
        authorized: false,
        error: `FORGED_ACCOUNT_CONTEXT: Akun ${callerPayloadContext.accountProfileId} tidak cocok dengan konteks akun aktif terpercaya (${trusted.accountProfileId}).`,
      };
    }

    // Adversarial check: If the Renderer tries to claim or substitute another project ID
    if (
      callerPayloadContext?.projectId &&
      callerPayloadContext.projectId.trim() !== trusted.projectId
    ) {
      return {
        authorized: false,
        error: `FORGED_PROJECT_CONTEXT: Proyek ${callerPayloadContext.projectId} tidak cocok dengan konteks proyek aktif terpercaya (${trusted.projectId}).`,
      };
    }

    return {
      authorized: true,
      trustedContext: { ...trusted },
    };
  }
}

export const studioAuthAuthority = new StudioAuthAuthority();
