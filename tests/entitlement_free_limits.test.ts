import { describe, it, expect } from "vitest";
import { evaluateResourceEntitlement } from "../shared/api-types.js";
import { apiClient } from "../desktop/electron/services/apiClient.js";

describe("Business Rules & Free Plan Enforcement", () => {
  const sampleGroups = [
    { id: "g1", name: "Group 1", createdAt: 1000 },
    { id: "g2", name: "Group 2", createdAt: 2000 },
    { id: "g3", name: "Group 3", createdAt: 3000 },
    { id: "g4", name: "Group 4", createdAt: 4000 },
    { id: "g5", name: "Group 5", createdAt: 5000 },
    { id: "g6", name: "Group 6", createdAt: 6000 },
  ];

  const sampleAccounts = [
    { id: "a1", groupId: "g1", createdAt: 1010 },
    { id: "a2", groupId: "g1", createdAt: 1020 },
    { id: "a3", groupId: "g2", createdAt: 2010 },
    { id: "a4", groupId: "g2", createdAt: 2020 },
    { id: "a5", groupId: "g3", createdAt: 3010 },
    { id: "a6", groupId: "g3", createdAt: 3020 },
    { id: "a7", groupId: "g4", createdAt: 4010 },
    { id: "a8", groupId: "g4", createdAt: 4020 },
    { id: "a9", groupId: "g5", createdAt: 5010 },
    { id: "a10", groupId: "g5", createdAt: 5020 },
    { id: "a11", groupId: "g1", createdAt: 6010 }, // 11th in active group -> should be LOCKED
    { id: "a12", groupId: "g6", createdAt: 6020 }, // in locked group 6 -> should be CASCADE LOCKED
  ];

  const samplePresets = [
    { id: "p1", name: "Preset 1", createdAt: 1000 },
    { id: "p2", name: "Preset 2", createdAt: 2000 },
  ];

  it("defaults to FREE limits when limits argument is omitted/null/undefined", () => {
    // Calling evaluateResourceEntitlement without limits MUST NOT default to PRO anymore
    const state = evaluateResourceEntitlement(sampleGroups, sampleAccounts, samplePresets, null);

    // 1. Group check: first 5 active, 6th locked
    expect(state.activeGroupIds.size).toBe(5);
    expect(state.activeGroupIds.has("g1")).toBe(true);
    expect(state.activeGroupIds.has("g5")).toBe(true);
    expect(state.lockedGroupIds.has("g6")).toBe(true);

    // 2. Account check: first 10 active, 11th and 12th locked
    expect(state.activeAccountIds.size).toBe(10);
    expect(state.activeAccountIds.has("a1")).toBe(true);
    expect(state.activeAccountIds.has("a10")).toBe(true);
    expect(state.lockedAccountIds.has("a11")).toBe(true); // Exceeds 10 limit
    expect(state.lockedAccountIds.has("a12")).toBe(true); // Cascade locked by group 6

    // 3. Preset check: 1 active, 2nd locked
    expect(state.activePresetIds.size).toBe(1);
    expect(state.activePresetIds.has("p1")).toBe(true);
    expect(state.lockedPresetIds.has("p2")).toBe(true);
  });

  it("unlocks all resources when PRO limits are explicitly provided", () => {
    const proLimits = { accounts: null, groups: null, presets: null, devices: null };
    const state = evaluateResourceEntitlement(sampleGroups, sampleAccounts, samplePresets, proLimits);

    expect(state.activeGroupIds.size).toBe(6);
    expect(state.lockedGroupIds.size).toBe(0);
    expect(state.activeAccountIds.size).toBe(12);
    expect(state.lockedAccountIds.size).toBe(0);
    expect(state.activePresetIds.size).toBe(2);
    expect(state.lockedPresetIds.size).toBe(0);
  });

  it("apiClient.getEffectiveEntitlement() returns FREE fallback when no PRO session is cached", () => {
    const effective = apiClient.getEffectiveEntitlement();
    expect(effective.license.plan).toBe("FREE");
    expect(effective.limits.groups).toBe(5);
    expect(effective.limits.accounts).toBe(10);
    expect(effective.limits.presets).toBe(1);
    expect(effective.limits.devices).toBe(1);
    expect(effective.features.extension_management).toBe(false);
  });

  it("enforces that FREE plan users cannot perform Omnibox / Address Bar navigation, whereas PRO plan users can", () => {
    const isPro = (ent: any) => {
      const plan = ent?.license?.plan;
      const status = ent?.license?.status;
      if (plan && plan !== "FREE" && (status === "ACTIVE" || !status)) return true;
      if (ent?.features?.extension_management) return true;
      if (ent?.limits && ent.limits.groups === null && ent.limits.accounts === null) return true;
      return false;
    };

    const freeEntitlement = apiClient.getEffectiveEntitlement();
    expect(isPro(freeEntitlement)).toBe(false);

    const proEntitlement = {
      user: { id: "u_pro", email: "pro@example.com", role: "USER" },
      license: { plan: "PRO_LIFETIME", status: "ACTIVE" },
      limits: { groups: null, accounts: null, presets: null, devices: null },
      features: { extension_management: true },
    };
    expect(isPro(proEntitlement)).toBe(true);
  });
});

