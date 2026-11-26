/**
 * Account Manager Online Platform - Shared API Types & Contracts
 *
 * Strict Principle:
 * Local data (Groups, Accounts, Browser Profiles, Cookies, Web Sessions) remains 100% LOCAL.
 * Server manages User Identity, License, Plan, Device, Application Version, and Updates.
 */
/**
 * Deterministically evaluates active vs locked status for groups, accounts, and presets
 * based on the current entitlement limits.
 *
 * A limit of `null` means UNLIMITED for that single resource; each resource is
 * judged on its own, so no combined "is PRO" flag can mis-read a plan.
 * - Groups: deterministic FIFO (createdAt asc, id asc); all active when unlimited.
 * - Group Cascade Lock: accounts in locked groups are always locked.
 * - Accounts: deterministic global FIFO among accounts in active groups.
 * - Presets: deterministic FIFO; all active when unlimited.
 * FREE defaults (limits omitted) stay 5 groups / 10 accounts / 1 preset.
 */
export function evaluateResourceEntitlement(groups, accounts, presets, limits) {
    // Only `null` means unlimited; a missing limit keeps the FREE default.
    const maxGroups = limits && limits.groups !== undefined ? limits.groups : 5;
    const maxAccounts = limits && limits.accounts !== undefined ? limits.accounts : 10;
    const maxPresets = limits && limits.presets !== undefined ? limits.presets : 1;
    // 1. Group Selection (deterministic: createdAt asc, id asc)
    const sortedGroups = [...groups].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const activeGroupList = maxGroups === null ? sortedGroups : sortedGroups.slice(0, maxGroups);
    const lockedGroupList = maxGroups === null ? [] : sortedGroups.slice(maxGroups);
    const activeGroupIds = new Set(activeGroupList.map(g => g.id));
    const lockedGroupIds = new Set(lockedGroupList.map(g => g.id));
    // 2. Account Selection (Group Cascade Lock + Global Capacity)
    const eligibleAccounts = accounts.filter(a => activeGroupIds.has(a.groupId));
    const ineligibleAccounts = accounts.filter(a => !activeGroupIds.has(a.groupId));
    const sortedEligibleAccounts = [...eligibleAccounts].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const activeAccountList = maxAccounts === null ? sortedEligibleAccounts : sortedEligibleAccounts.slice(0, maxAccounts);
    const excessAccountList = maxAccounts === null ? [] : sortedEligibleAccounts.slice(maxAccounts);
    const activeAccountIds = new Set(activeAccountList.map(a => a.id));
    const lockedAccountIds = new Set([
        ...ineligibleAccounts.map(a => a.id),
        ...excessAccountList.map(a => a.id),
    ]);
    // 3. Preset Selection (deterministic: createdAt asc, id asc)
    const sortedPresets = [...presets].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
    const activePresetList = maxPresets === null ? sortedPresets : sortedPresets.slice(0, maxPresets);
    const lockedPresetList = maxPresets === null ? [] : sortedPresets.slice(maxPresets);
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
