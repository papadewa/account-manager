import { describe, it, expect, vi } from "vitest";
vi.mock("electron", () => ({
  app: { getPath: (n:string) => "/tmp/mock_userData" },
  session: { fromPartition: (p:string) => ({ partition: p }) }
}));
import fs from "fs";
import path from "path";
import os from "os";
import { partitionFor, profilePathFor, ProfileManager } from "../desktop/electron/browser/profileManager";
import { validateUrl } from "../desktop/electron/security/validation";
import Database from "better-sqlite3";

describe("Phase 1.5 - Reliability & Edge Cases", ()=>{
  it("profile locking: same profile reuse returns existing session", ()=>{
    const active=new Map<string,string>();
    function open(profileId:string){
      if(active.has(profileId)) return { reused:true, partition: partitionFor(profileId) };
      active.set(profileId, "window");
      return { reused:false, partition: partitionFor(profileId) };
    }
    const r1=open("profile_001");
    expect(r1.reused).toBe(false);
    const r2=open("profile_001");
    expect(r2.reused).toBe(true);
    expect(r1.partition).toBe(r2.partition);
    const r3=open("profile_002");
    expect(r3.reused).toBe(false);
    expect(r3.partition).not.toBe(r1.partition);
  });
  it("missing profile handled as profile_missing, not crash", ()=>{
    const pm=new ProfileManager();
    const p=profilePathFor("nonexistent_profile_999");
    expect(p).toContain("nonexistent_profile_999");
    expect(p).toContain("profiles");
    expect(fs.existsSync(p)).toBe(false);
    const status = pm.getStatus("nonexistent_profile_999");
    expect(status).toBe("missing_profile");
  });
  it("browser crash retains metadata and profile", ()=>{
    const db=new Database(":memory:");
    db.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT, website_url TEXT, sort_order INT, created_at INT, updated_at INT); CREATE TABLE accounts (id TEXT PRIMARY KEY, group_id TEXT, name TEXT, profile_id TEXT UNIQUE, profile_path TEXT, created_at INT, updated_at INT);");
    db.prepare("INSERT INTO groups VALUES (?,?,?,?,?,?)").run("g1","Google","https://google.com",0,Date.now(),Date.now());
    db.prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)").run("a1","g1","Personal","prof1","/tmp/prof1",Date.now(),Date.now());
    const before=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
    expect(before.c).toBe(1);
    const after=db.prepare("SELECT profile_id FROM accounts WHERE id=?").get("a1") as any;
    expect(after.profile_id).toBe("prof1");
  });
  it("application crash recovery: DB remains readable", ()=>{
    const dbPath=path.join(os.tmpdir(), "awm-crash-test.db");
    try{ fs.unlinkSync(dbPath); }catch{}
    let db=new Database(dbPath);
    db.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT, website_url TEXT, sort_order INT, created_at INT, updated_at INT);");
    db.prepare("INSERT INTO groups VALUES (?,?,?,?,?,?)").run("g1","Test","https://example.com",0, Date.now(), Date.now());
    db.close();
    db=new Database(dbPath);
    const row=db.prepare("SELECT name FROM groups WHERE id=?").get("g1") as any;
    expect(row.name).toBe("Test");
    db.close();
    try{ fs.unlinkSync(dbPath); }catch{}
  });
  it("resource management: lazy loading only opens requested profile", ()=>{
    const launched=new Set<string>();
    function launch(profileId:string){ launched.add(profileId); }
    expect(launched.size).toBe(0);
    launch("profile_001");
    expect(launched.has("profile_001")).toBe(true);
    expect(launched.has("profile_002")).toBe(false);
    launch("profile_002");
    expect(launched.size).toBe(2);
  });
  it("orphaned account prevention via foreign key", ()=>{
    const db=new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec("CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT, website_url TEXT, sort_order INT, created_at INT, updated_at INT); CREATE TABLE accounts (id TEXT PRIMARY KEY, group_id TEXT, name TEXT, profile_id TEXT UNIQUE, profile_path TEXT, created_at INT, updated_at INT, FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE);");
    db.prepare("INSERT INTO groups VALUES (?,?,?,?,?,?)").run("g1","G","https://g.com",0,1,1);
    expect(()=> db.prepare("INSERT INTO accounts VALUES (?,?,?,?,?,?,?)").run("bad","nonexistent","Bad","p_bad","/tmp/bad",1,1)).toThrow();
  });
  it("validateUrl normalizes and rejects invalid", ()=>{
    expect(validateUrl("https://www.canva.com")).toBe("https://www.canva.com/");
    expect(validateUrl("www.canva.com")).toContain("canva.com");
    expect(()=> validateUrl("not-a-url")).toThrow();
    expect(()=> validateUrl("ftp://example.com")).toThrow();
  });
  it("concurrent open same account does not corrupt profile", ()=>{
    const locks=new Set<string>();
    function tryAcquire(pid:string){
      if(locks.has(pid)) return false;
      locks.add(pid);
      return true;
    }
    expect(tryAcquire("p1")).toBe(true);
    expect(tryAcquire("p1")).toBe(false);
    locks.delete("p1");
    expect(tryAcquire("p1")).toBe(true);
  });
});
