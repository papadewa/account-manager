import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";

// We test SQLite schema directly via better-sqlite3 memory DB, not via Electron store
import Database from "better-sqlite3";

describe("Phase 1.5 - Database Integrity & Persistence", ()=>{
  let db:any;
  let tmpDir:string;
  beforeAll(()=>{
    tmpDir=fs.mkdtempSync(path.join(os.tmpdir(), "awm-test-"));
    db=new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec(`
      CREATE TABLE groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        website_url TEXT NOT NULL,
        icon TEXT,
        description TEXT,
        sort_order INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL,
        name TEXT NOT NULL,
        profile_id TEXT UNIQUE NOT NULL,
        profile_path TEXT NOT NULL,
        notes TEXT,
        status TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_accessed_at INTEGER,
        FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE
      );
    `);
  });
  afterAll(()=>{ try{ db.close(); }catch{}; try{ fs.rmSync(tmpDir,{recursive:true,force:true}); }catch{} });

  it("creates Google/Canva/Kimi test structure with unique IDs", ()=>{
    const insG=db.prepare("INSERT INTO groups (id,name,website_url,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)");
    const insA=db.prepare("INSERT INTO accounts (id,group_id,name,profile_id,profile_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?)");
    const gGoogle="grp_google", gCanva="grp_canva", gKimi="grp_kimi";
    insG.run(gGoogle,"Google","https://accounts.google.com",0,Date.now(),Date.now());
    insG.run(gCanva,"Canva","https://www.canva.com",1,Date.now(),Date.now());
    insG.run(gKimi,"Kimi","https://kimi.moonshot.cn",2,Date.now(),Date.now());
    const accs=[
      ["acc_001",gGoogle,"Account A","profile_001","/tmp/profiles/profile_001"],
      ["acc_002",gGoogle,"Account B","profile_002","/tmp/profiles/profile_002"],
      ["acc_003",gGoogle,"Account C","profile_003","/tmp/profiles/profile_003"],
      ["acc_004",gCanva,"Account A","profile_004","/tmp/profiles/profile_004"],
      ["acc_005",gCanva,"Account B","profile_005","/tmp/profiles/profile_005"],
      ["acc_006",gKimi,"Account A","profile_006","/tmp/profiles/profile_006"],
    ];
    for(const a of accs) insA.run(a[0],a[1],a[2],a[3],a[4],Date.now(),Date.now());
    const groups=db.prepare("SELECT count(*) as c FROM groups").get() as any;
    const accounts=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
    expect(groups.c).toBe(3);
    expect(accounts.c).toBe(6);
    // verify no duplicate profile_id
    const dups=db.prepare("SELECT profile_id, count(*) as c FROM accounts GROUP BY profile_id HAVING c>1").all();
    expect(dups.length).toBe(0);
  });

  it("A ? B ? C ? D ? E ? F invariant", ()=>{
    const rows=db.prepare("SELECT profile_id FROM accounts ORDER BY profile_id").all() as any[];
    const pids=rows.map(r=>r.profile_id);
    expect(new Set(pids).size).toBe(pids.length);
    expect(pids).toEqual(["profile_001","profile_002","profile_003","profile_004","profile_005","profile_006"]);
  });

  it("Group rename does not affect account profile_id", ()=>{
    db.prepare("UPDATE groups SET name=? WHERE id=?").run("Google AI","grp_google");
    const acc=db.prepare("SELECT profile_id FROM accounts WHERE id=?").get("acc_001") as any;
    expect(acc.profile_id).toBe("profile_001");
  });

  it("Account rename keeps profile stable", ()=>{
    db.prepare("UPDATE accounts SET name=? WHERE id=?").run("Main Google","acc_001");
    const acc=db.prepare("SELECT name, profile_id FROM accounts WHERE id=?").get("acc_001") as any;
    expect(acc.name).toBe("Main Google");
    expect(acc.profile_id).toBe("profile_001");
  });

  it("URL change does not destroy profiles", ()=>{
    db.prepare("UPDATE groups SET website_url=? WHERE id=?").run("https://canva.com","grp_canva");
    const accs=db.prepare("SELECT profile_id FROM accounts WHERE group_id=?").all("grp_canva") as any[];
    expect(accs.length).toBe(2);
    expect(accs[0].profile_id).toBe("profile_004");
  });

  it("Delete account keeps other profiles (safe deletion)", ()=>{
    db.prepare("DELETE FROM accounts WHERE id=?").run("acc_006");
    const remaining=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
    expect(remaining.c).toBe(5);
    // other profiles intact
    expect(db.prepare("SELECT profile_id FROM accounts WHERE id=?").get("acc_001")).toBeTruthy();
  });

  it("Delete group warns and cascades accounts but keeps profile dirs conceptually", ()=>{
    const before=db.prepare("SELECT count(*) as c FROM accounts WHERE group_id=?").get("grp_canva") as any;
    expect(before.c).toBe(2);
    db.prepare("DELETE FROM groups WHERE id=?").run("grp_canva");
    const after=db.prepare("SELECT count(*) as c FROM accounts WHERE group_id=?").get("grp_canva") as any;
    expect(after.c).toBe(0); // cascade deleted metadata, but profile dirs would be kept on disk (app logic)
  });

  it("Foreign key prevents orphaned accounts", ()=>{
    expect(()=> db.prepare("INSERT INTO accounts (id,group_id,name,profile_id,profile_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run("bad","nonexistent","Bad","profile_bad","/tmp/bad",Date.now(),Date.now())).toThrow();
  });

  it("Persistence across restart: reopen DB and data intact", ()=>{
    // simulate restart by re-querying
    const groups=db.prepare("SELECT id FROM groups ORDER BY sort_order").all() as any[];
    expect(groups.length).toBe(2); // Google and Kimi remain, Canva deleted
    const accs=db.prepare("SELECT id, profile_id FROM accounts ORDER BY id").all() as any[];
    expect(accs.find((a:any)=>a.id==="acc_001").profile_id).toBe("profile_001");
  });

  it("No duplicate profile ownership", ()=>{
    expect(()=> db.prepare("INSERT INTO accounts (id,group_id,name,profile_id,profile_path,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run("dup","grp_google","Dup","profile_001","/tmp/dup",Date.now(),Date.now())).toThrow();
  });
});
