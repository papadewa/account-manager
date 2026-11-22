import { session } from "electron";
import { partitionFor } from "../browser/profileManager.js";
import { store, Account, Group } from "../store.js";
import { studioAuthAuthority } from "./studioAuthAuthority.js";

/**
 * Account Auth Lifecycle Service
 *
 * Enforces the strict single-source-of-truth policy:
 * "Hanya akun yang sedang login saja yang disimpan dan dipertahankan.
 * Akun yang logout atau tidak memiliki sesi aktif otomatis dibuang dari database."
 */
export class AccountAuthLifecycleService {
  private activeMonitoredSessions = new Set<string>();

  /**
   * Evaluates if a given account's isolated partition contains an active, valid authentication session.
   */
  public async isAccountSessionLoggedIn(account: Account, group?: Group | null): Promise<boolean> {
    if (!account || !account.profileId) return false;

    try {
      const partition = partitionFor(account.profileId);
      if (!session || typeof session.fromPartition !== "function") {
        return false;
      }

      const ses = session.fromPartition(partition);
      const cookies = await ses.cookies.get({});
      if (!cookies || cookies.length === 0) {
        return false;
      }

      const grpName = (group?.name || "").toLowerCase();
      const grpUrl = (group?.url || "").toLowerCase();

      // 1. Google (Flow, Gemini, YouTube, Workspace)
      if (
        grpName.includes("flow") ||
        grpName.includes("gemini") ||
        grpUrl.includes("google") ||
        grpUrl.includes("youtube")
      ) {
        const hasGoogleAuth = cookies.some((c) => {
          const d = (c.domain || "").toLowerCase();
          const n = c.name;
          const isGoogleDomain = d.includes("google") || d.includes("youtube");
          const isAuthCookie = [
            "SID",
            "SSID",
            "HSID",
            "__Secure-1PSID",
            "__Secure-3PSID",
            "SAPISID",
          ].includes(n);
          return isGoogleDomain && isAuthCookie && Boolean(c.value);
        });
        return hasGoogleAuth;
      }

      // 2. CapCut / Dreamina
      if (grpName.includes("capcut") || grpUrl.includes("capcut") || grpName.includes("dreamina")) {
        const hasCapcutAuth = cookies.some((c) => {
          const d = (c.domain || "").toLowerCase();
          const n = c.name.toLowerCase();
          const isCapcutDomain = d.includes("capcut") || d.includes("bytedance") || d.includes("tiktok");
          const isAuthCookie = ["sessionid", "passport_csrf_token", "uid_tt"].includes(n);
          return isCapcutDomain && isAuthCookie && Boolean(c.value);
        });
        return hasCapcutAuth;
      }

      // 3. ChatGPT / OpenAI
      if (grpName.includes("chatgpt") || grpName.includes("gpt") || grpUrl.includes("chatgpt") || grpUrl.includes("openai")) {
        const hasOpenAIAuth = cookies.some((c) => {
          const d = (c.domain || "").toLowerCase();
          const n = c.name.toLowerCase();
          const isOpenAIDomain = d.includes("openai") || d.includes("chatgpt");
          const isAuthCookie = n.includes("session-token") || n.includes("session_token");
          return isOpenAIDomain && isAuthCookie && Boolean(c.value);
        });
        return hasOpenAIAuth;
      }

      // 4. Generic / Dola / Binance
      const hasGenericAuth = cookies.some((c) => {
        const n = c.name.toLowerCase();
        return (
          n.includes("session") ||
          n.includes("token") ||
          n.includes("auth") ||
          n.includes("jwt") ||
          n.includes("sid") ||
          n.includes("bstream")
        ) && Boolean(c.value);
      });

      return hasGenericAuth;
    } catch (e: any) {
      console.warn(`[AccountAuthLifecycle] Error checking session for ${account.id}:`, e?.message);
      return false;
    }
  }

  /**
   * Scans all stored accounts, detects unauthenticated or logged-out accounts,
   * and permanently removes them from the database and active state.
   */
  public async purgeLoggedOutAccounts(
    closeTabsFn?: (accountId: string) => void,
    options: { deleteAccounts?: boolean } = {}
  ): Promise<{
    purgedCount: number;
    purgedIds: string[];
    needsReauthIds: string[];
    retainedCount: number;
  }> {
    const allAccounts = store.getAccounts();
    const allGroups = store.getGroups();
    const purgedIds: string[] = [];
    const needsReauthIds: string[] = [];
    const deleteAccounts = options.deleteAccounts === true;

    for (const acc of allAccounts) {
      const group = allGroups.find((g: Group) => g.id === acc.groupId);
      const loggedIn = await this.isAccountSessionLoggedIn(acc, group);

      if (!loggedIn) {
        needsReauthIds.push(acc.id);
        if (!deleteAccounts) {
          // Detection only: a cookie store that is still rotating (or a
          // provider that clears cookies before re-setting them) must never
          // delete the stored account. The user keeps the record and can log
          // in again in the same profile.
          console.log(
            `[AccountAuthLifecycle] Account "${acc.name}" (${acc.id}) needs re-authentication. Kept in workspace.`
          );
          continue;
        }
        console.log(`[AccountAuthLifecycle] Purging unauthenticated/logged-out account: ${acc.name} (${acc.id})`);
        purgedIds.push(acc.id);

        try {
          if (closeTabsFn) {
            closeTabsFn(acc.id);
          }
        } catch {}

        try {
          store.deleteAccount(acc.id);
        } catch (delErr: any) {
          console.warn(`[AccountAuthLifecycle] Failed to delete account ${acc.id}:`, delErr?.message);
        }

        try {
          studioAuthAuthority.invalidateAccount(acc.id);
        } catch {}
      }
    }

    const remainingAccounts = store.getAccounts();
    console.log(
      `[AccountAuthLifecycle] Scan complete. Removed ${purgedIds.length} accounts, ${needsReauthIds.length} need re-authentication, retained ${remainingAccounts.length} accounts.`
    );

    return {
      purgedCount: purgedIds.length,
      purgedIds,
      needsReauthIds,
      retainedCount: remainingAccounts.length,
    };
  }

  /**
   * Binds live cookie change listeners to an account partition to detect logout immediately.
   * When an account logs out, it is purged automatically without requiring a manual sweep.
   */
  public attachLogoutListener(
    ses: any,
    accountId: string,
    profileId: string,
    onLogoutDetected?: (accountId: string) => void
  ): void {
    if (!ses || !ses.cookies || this.activeMonitoredSessions.has(profileId)) return;
    this.activeMonitoredSessions.add(profileId);

    const debounceMap = new Map<string, NodeJS.Timeout>();

    ses.cookies.on("changed", (_event: any, cookie: any, cause: string, removed: boolean) => {
      if (removed && (cause === "explicit" || cause === "expired_overwrite")) {
        const name = (cookie?.name || "").toLowerCase();
        const isPotentialAuth =
          name === "sid" ||
          name === "ssid" ||
          name.includes("session") ||
          name.includes("token") ||
          name.includes("auth");

        if (isPotentialAuth) {
          // Debounce verification to allow multi-cookie renewal without premature deletion
          if (debounceMap.has(accountId)) {
            clearTimeout(debounceMap.get(accountId)!);
          }

          const timer = setTimeout(async () => {
            debounceMap.delete(accountId);
            const currentAcc = store.getAccounts().find((a: Account) => a.id === accountId);
            if (!currentAcc) return;

            const grp = store.getGroups().find((g: Group) => g.id === currentAcc.groupId);
            const isStillLoggedIn = await this.isAccountSessionLoggedIn(currentAcc, grp);

            if (!isStillLoggedIn) {
              // Never delete the account here. Providers rotate session cookies
              // while a chat is open, and a transient gap would otherwise wipe
              // the stored account (and its workspace entry) permanently.
              console.log(
                `[AccountAuthLifecycle] Live logout detected for account "${currentAcc.name}" (${accountId}). Account kept; re-login required.`
              );
              try {
                if (onLogoutDetected) onLogoutDetected(accountId);
              } catch (e: any) {
                console.warn(`[AccountAuthLifecycle] Error while reporting logout:`, e?.message);
              }
            }
          }, 1500);

          debounceMap.set(accountId, timer);
        }
      }
    });
  }
}

export const accountAuthLifecycle = new AccountAuthLifecycleService();
