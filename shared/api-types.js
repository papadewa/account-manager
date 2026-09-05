/**
 * Account Manager Online Platform - Shared API Types & Contracts
 *
 * Strict Principle:
 * Local data (Groups, Accounts, Browser Profiles, Cookies, Web Sessions) remains 100% LOCAL.
 * Server manages User Identity, License, Plan, Device, Application Version, and Updates.
 */
/**
 * Deterministically evaluates active vs locked status for groups, accounts, and presets
 * based on current entitlement limits (PRO vs FREE).
 *
 * Rules:
 * 1. PRO (limits are null): all resources are ACTIVE.
 * 2. FREE:
 *    - Groups: Deterministic FIFO (createdAt asc, id asc). First 5 active, rest locked.
 *    - Group Cascade Lock: Accounts in locked groups are automatically locked.
 *    - Accounts: Deterministic global FIFO (createdAt asc, id asc) among accounts in active groups.
 *      First 10 active, rest locked. (Proves 10 accounts global, not 2 per group).
 *    - Presets: Deterministic FIFO (createdAt asc, id asc). First 1 active, rest locked.
 */
export function evaluateResourceEntitlement(groups, accounts, presets, limits) {
    const isPro = Boolean(limits &&
        limits.groups === null &&
        limits.accounts === null &&
        limits.presets === null);
    if (isPro) {
        return {
            activeGroupIds: new Set(groups.map(g => g.id)),
            lockedGroupIds: new Set(),
            activeAccountIds: new Set(accounts.map(a => a.id)),
            lockedAccountIds: new Set(),
            activePresetIds: new Set(presets.map(p => p.id)),
            lockedPresetIds: new Set(),
        };
    }
    const maxGroups = limits?.groups ?? 5;
    const maxAccounts = limits?.accounts ?? 10;
    const maxPresets = limits?.presets ?? 1;
    // 1. Group Selection (deterministic: createdAt asc, id asc)
    const sortedGroups = [...groups].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const activeGroupList = sortedGroups.slice(0, maxGroups);
    const lockedGroupList = sortedGroups.slice(maxGroups);
    const activeGroupIds = new Set(activeGroupList.map(g => g.id));
    const lockedGroupIds = new Set(lockedGroupList.map(g => g.id));
    // 2. Account Selection (Group Cascade Lock + Global Capacity)
    const eligibleAccounts = accounts.filter(a => activeGroupIds.has(a.groupId));
    const ineligibleAccounts = accounts.filter(a => !activeGroupIds.has(a.groupId));
    const sortedEligibleAccounts = [...eligibleAccounts].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const activeAccountList = sortedEligibleAccounts.slice(0, maxAccounts);
    const excessAccountList = sortedEligibleAccounts.slice(maxAccounts);
    const activeAccountIds = new Set(activeAccountList.map(a => a.id));
    const lockedAccountIds = new Set([
        ...ineligibleAccounts.map(a => a.id),
        ...excessAccountList.map(a => a.id),
    ]);
    // 3. Preset Selection (deterministic: createdAt asc, id asc)
    const sortedPresets = [...presets].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const activePresetList = sortedPresets.slice(0, maxPresets);
    const lockedPresetList = sortedPresets.slice(maxPresets);
    const activePresetIds = new Set(activePresetList.map(p => p.id));
    const lockedPresetIds = new Set(lockedPresetList.map(p => p.id));
    return {
        activeGroupIds,
        lockedGroupIds,
        activeAccountIds,
        lockedAccountIds,
        activePresetIds,
        lockedPresetIds,
    };
}
