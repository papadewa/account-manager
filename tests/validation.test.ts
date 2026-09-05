import { describe, it, expect } from "vitest";
import { validateGroupName, validateUrl, validateAccountName, validateProfileId, sanitizePath } from "../desktop/electron/security/validation";

describe("Phase 1.5 - Validation", ()=>{
  it("rejects invalid URLs", ()=>{
    expect(()=> validateUrl("not-a-url")).toThrow();
    expect(()=> validateUrl("")).toThrow();
    expect(()=> validateUrl("ftp://example.com")).toThrow();
    expect(validateUrl("https://www.canva.com")).toBe("https://www.canva.com/");
    expect(validateUrl("www.canva.com")).toContain("https://");
    expect(validateUrl("https://example.com")).toContain("example.com");
  });
  it("validates group names", ()=>{
    expect(()=> validateGroupName("")).toThrow();
    expect(()=> validateGroupName("a".repeat(101))).toThrow();
    expect(()=> validateGroupName("../evil")).toThrow();
    expect(()=> validateGroupName("Valid Group")).not.toThrow();
  });
  it("validates account names", ()=>{
    expect(()=> validateAccountName("")).toThrow();
    expect(()=> validateAccountName("Account A")).not.toThrow();
  });
  it("validates profileId uniqueness format", ()=>{
    expect(()=> validateProfileId("")).toThrow();
    expect(()=> validateProfileId("ab")).toThrow();
    expect(()=> validateProfileId("../traversal")).toThrow();
    expect(validateProfileId("profile_001")).toBe("profile_001");
    expect(validateProfileId("acc_7f3a91d2")).toBe("acc_7f3a91d2");
  });
  it("prevents path traversal", ()=>{
    expect(()=> sanitizePath("../evil")).toThrow();
    expect(()=> sanitizePath("safe/path")).not.toThrow();
  });
});
