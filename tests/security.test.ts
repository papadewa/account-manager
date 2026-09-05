import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("Phase 1.5 - Security Review", ()=>{
  it("preload does not expose fs/child_process", ()=>{
    const preload=fs.readFileSync(path.join(process.cwd(),"desktop/electron/preload.ts"),"utf-8");
    expect(preload).not.toMatch(/require\("fs"\)/);
    expect(preload).not.toMatch(/child_process/);
    expect(preload).toContain("contextBridge");
    expect(preload).toContain("contextBridge");
    // contextIsolation is enforced in main, not preload
    const main=fs.readFileSync(path.join(process.cwd(),"desktop/electron/main.ts"),"utf-8");
    expect(main).toContain("contextIsolation: true");
    expect(preload).toContain("api");
  });
  it("main uses contextIsolation true and nodeIntegration false", ()=>{
    const main=fs.readFileSync(path.join(process.cwd(),"desktop/electron/main.ts"),"utf-8");
    expect(main).toContain("contextIsolation: true");
    expect(main).toContain("nodeIntegration: false");
  });
  it("no password/cookie logging in main", ()=>{
    const main=fs.readFileSync(path.join(process.cwd(),"desktop/electron/main.ts"),"utf-8");
    expect(main.toLowerCase()).not.toContain("password");
    expect(main).not.toMatch(/console\.log.*cookie/i);
    expect(main).not.toMatch(/console\.log.*token/i);
  });
  it("store does not store passwords", ()=>{
    const store=fs.readFileSync(path.join(process.cwd(),"desktop/electron/store.ts"),"utf-8");
    expect(store.toLowerCase()).not.toContain("password");
    expect(store).not.toMatch(/auth.*token/i);
  });
  it("validation prevents path traversal", ()=>{
    const val=fs.readFileSync(path.join(process.cwd(),"desktop/electron/security/validation.ts"),"utf-8");
    expect(val).toContain("..");
    expect(val).toContain("Path traversal");
  });
});
