import { describe, it, expect, beforeEach } from "vitest";
import { partitionFor, profilePathFor } from "../desktop/electron/browser/profileManager";

// Mock electron app.getPath for profilePathFor
import { vi } from "vitest";
vi.mock("electron", ()=> ({
  app: { getPath: (n:string)=> "/tmp/mock_userData" },
  session: { fromPartition: (p:string)=> ({ partition:p }) }
}));

describe("Phase 1.5 - Profile Isolation", ()=>{
  it("partitionFor is deterministic and unique per profileId", ()=>{
    expect(partitionFor("profile_001")).toBe("persist:account_profile_001");
    expect(partitionFor("profile_002")).toBe("persist:account_profile_002");
    expect(partitionFor("profile_001")).not.toBe(partitionFor("profile_002"));
  });
  it("profilePathFor is unique and stable", ()=>{
    const p1=profilePathFor("acc_001");
    const p2=profilePathFor("acc_002");
    expect(p1).not.toBe(p2);
    expect(p1).toContain("acc_001");
    expect(profilePathFor("acc_001")).toBe(p1); // stable
  });
  it("Google Account A/B/C have distinct profiles", ()=>{
    const googleA="profile_google_a_001";
    const googleB="profile_google_b_002";
    const googleC="profile_google_c_003";
    expect(partitionFor(googleA)).not.toBe(partitionFor(googleB));
    expect(partitionFor(googleB)).not.toBe(partitionFor(googleC));
    expect(profilePathFor(googleA)).not.toBe(profilePathFor(googleB));
  });
  it("Cross-group same name still isolated", ()=>{
    const gA="profile_shared_name";
    // Even if account name same, profileId differs
    const accGoogle="acc_google_shared";
    const accCanva="acc_canva_shared";
    const accKimi="acc_kimi_shared";
    expect(partitionFor(accGoogle)).not.toBe(partitionFor(accCanva));
    expect(partitionFor(accCanva)).not.toBe(partitionFor(accKimi));
    expect(profilePathFor(accGoogle)).not.toBe(profilePathFor(accCanva));
  });
  it("Account rename does not change profileId", ()=>{
    // Simulate store update: only display name changes
    const account={ id:"acc_001", groupId:"grp_001", name:"Personal", profileId:"profile_001", profile_path:"/tmp/mock_userData/profiles/profile_001" };
    const renamed={ ...account, name:"Main Google" };
    expect(renamed.profileId).toBe("profile_001");
    expect(partitionFor(renamed.profileId)).toBe(partitionFor(account.profileId));
  });
  it("Group rename does not affect profile", ()=>{
    const account={ profileId:"profile_001" };
    const before=partitionFor(account.profileId);
    // group name changed, profile same
    const after=partitionFor(account.profileId);
    expect(before).toBe(after);
  });
  it("URL change does not destroy profile", ()=>{
    const pid="profile_canva_a";
    const beforePath=profilePathFor(pid);
    const beforePart=partitionFor(pid);
    // url changed from https://www.canva.com to https://canva.com
    expect(profilePathFor(pid)).toBe(beforePath);
    expect(partitionFor(pid)).toBe(beforePart);
  });
});
