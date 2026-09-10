import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createApp } from "../web/server/src/app";
import { generateToken } from "../web/server/src/middleware/auth";
import { runMigrations, rollbackAll } from "../web/server/src/database/migrations";
import { UserRepository } from "../web/server/src/repositories/userRepository";
import { DeviceRepository } from "../web/server/src/repositories/deviceRepository";
import { serializeDiagnostics, validateBugCreate, validateBugPatch } from "../web/server/src/services/bugReportValidation";
import { initializePostgres } from "../web/server/src/db/migrations";
import { PostgresBugReportRepository } from "../web/server/src/db/repositories/bugReportRepository";
import type { PostgresDatabase } from "../web/server/src/db/postgres";
import { inspectCredentialSchema, applyConvergenceOnly, credentialMigrationHistory, schemaConvergenceVersion, bugReportsVersion } from "../web/server/src/db/licenseCredentialSchema";
import { runRestoreDrill } from "../web/server/scripts/restore-drill.cjs";

const valid = { category:"BUG", title:" A synthetic bug ", description:"Steps to reproduce", app_version:"1.0.0", platform:"win32" };
const anonymous = { ...valid, category:"AUTH", anonymous_reason:"LOGIN_FAILURE" };
let db: Database.Database;
let server: Server;
let origin: string;
let userToken: string;
let otherToken: string;
let adminToken: string;
async function start() {
  server = createApp({ db }).listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
}
async function request(route: string, body?: unknown, token?: string, method = body === undefined ? "GET" : "POST", headers: Record<string,string> = {}) {
  const response = await fetch(origin + route, { method, headers: { ...(body === undefined ? {} : {"Content-Type":"application/json"}), ...(token ? {Authorization:`Bearer ${token}`} : {}), ...headers }, ...(body === undefined ? {} : {body:JSON.stringify(body)}) });
  const text = await response.text();
  let json: any; try { json = JSON.parse(text); } catch { json = null; }
  return { status:response.status, json, text, headers:response.headers };
}
beforeEach(async () => {
  vi.stubEnv("JWT_SECRET", "synthetic-phase-i-signing-material-only".repeat(2));
  vi.stubEnv("TRUST_PROXY", "false");
  vi.stubEnv("RATE_LIMIT_MAX_REQUESTS", "1000");
  db = new Database(":memory:"); db.pragma("foreign_keys = ON"); runMigrations(db);
  const users = new UserRepository(db);
  const make = (id: string, role: "USER" | "ADMIN") => {
    const user = users.create({ id, provider:"google", provider_user_id:id, email:`${id}@example.invalid`, display_name:id, avatar_url:null, role, status:"ACTIVE", last_login_at:null });
    return generateToken(user);
  };
  userToken = make("bug-user", "USER"); otherToken = make("bug-other", "USER"); adminToken = make("bug-admin", "ADMIN");
  await start();
});
afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  db.close(); vi.restoreAllMocks(); vi.unstubAllEnvs();
});
describe("Phase I submission authority", () => {
  it("derives owner, forces NEW and returns only a minimal result", async () => {
    const result = await request("/api/v1/bugs", {...valid, diagnostics:{tabCount:2, architecture:"x64", sanitizedStack:"at launch (main.js:12:3)"}}, userToken);
    expect(result.status).toBe(201);
    expect(Object.keys(result.json.data).sort()).toEqual(["created_at","id","status"]);
    const row = db.prepare("SELECT * FROM bug_reports").get() as any;
    expect(row).toMatchObject({user_id:"bug-user", device_id:null, title:"A synthetic bug", status:"NEW", admin_notes:null});
    expect(row.id).toMatch(/^bug_[a-f0-9]{16}$/);
    expect(row.diagnostic_data).toBe('{"architecture":"x64","sanitizedStack":"at launch (main.js:12:3)","tabCount":2}');
  });
  it.each(["id","user_id","device_id","status","admin_notes","created_at","updated_at","unknown"])("rejects client-controlled %s", async key => {
    expect((await request("/api/v1/bugs", {...valid, [key]:"spoofed"}, userToken)).status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) n FROM bug_reports").get()).toEqual({n:0});
  });
  it("validates an owned active registration and ignores unproven or anonymous device hints", async () => {
    const devices = new DeviceRepository(db);
    for (const [id,user_id,device_identifier] of [["dev-owned","bug-user","owned-installation"],["dev-other","bug-other","other-installation"]]) devices.upsert({id,user_id,device_identifier,device_name:"Synthetic",platform:"win32",architecture:"x64",application_version:"1.0.0"});
    const submit = async (hint: string, token = userToken, body = valid) => {
      const result = await request("/api/v1/bugs",body,token,"POST",{"X-Device-Id":hint});
      expect(result.status).toBe(201);
      return (db.prepare("SELECT device_id FROM bug_reports WHERE id=?").get(result.json.data.id) as any).device_id;
    };
    expect(await submit("owned-installation")).toBe("dev-owned");
    expect(await submit("other-installation")).toBeNull();
    expect(await submit("unregistered")).toBeNull();
    db.prepare("UPDATE devices SET status='DEACTIVATED' WHERE id='dev-owned'").run();
    expect(await submit("owned-installation")).toBeNull();
    expect(await submit("owned-installation", "", anonymous)).toBeNull();
  });
  it.each([["AUTH","LOGIN_FAILURE"],["AUTH","OAUTH_FAILURE"],["BUG","STARTUP_FAILURE"],["CRASH","CRASH_BEFORE_AUTH"]])("accepts restricted anonymous %s/%s", async (category,anonymous_reason) => {
    const result = await request("/api/v1/bugs", {...valid,category,anonymous_reason,contact_email:"followup@example.invalid"});
    expect(result.status).toBe(201);
    expect(db.prepare("SELECT user_id,device_id,status FROM bug_reports").get()).toEqual({user_id:null,device_id:null,status:"NEW"});
  });
  it("rejects unrestricted anonymous and malformed auth without downgrading identity", async () => {
    expect((await request("/api/v1/bugs",valid)).status).toBe(400);
    expect((await request("/api/v1/bugs",{...anonymous,category:"PERFORMANCE"})).status).toBe(400);
    expect((await request("/api/v1/bugs",anonymous,"synthetic-invalid-token")).status).toBe(401);
    const expired = generateToken({id:"bug-user",email:"bug-user@example.invalid",role:"USER",status:"ACTIVE"}, "-1s");
    expect((await request("/api/v1/bugs",anonymous,expired)).status).toBe(401);
    db.prepare("UPDATE users SET status='SUSPENDED' WHERE id='bug-user'").run();
    expect((await request("/api/v1/bugs",anonymous,userToken)).status).toBe(403);
  });
  it("keeps diagnostics opt-out possible and version metadata informational", async () => {
    const {app_version,...body} = valid;
    const result = await request("/api/v1/bugs",body,userToken,"POST",{"X-App-Version":"1.1.0"});
    expect(result.status).toBe(201);
    expect(db.prepare("SELECT app_version,diagnostic_data FROM bug_reports").get()).toEqual({app_version:"1.1.0",diagnostic_data:null});
  });
});
describe("Phase I validation and abuse bounds", () => {
  it.each([["title",200],["description",3000],["os_info",200]] as const)("enforces %s at the limit", async (key,max) => {
    expect((await request("/api/v1/bugs",{...valid,[key]:"x".repeat(max)},userToken)).status).toBe(201);
    expect((await request("/api/v1/bugs",{...valid,[key]:"x".repeat(max+1)},userToken)).status).toBe(400);
  });
  it.each([{title:" "},{description:""},{category:"UNKNOWN"},{contact_email:"bad"},{contact_email:"x".repeat(255)},{app_version:"../../secret"},{platform:"unbounded"},{diagnostics:"raw"},{diagnostics:[]},{diagnostics:null}])("rejects malformed input %j", async fields => {
    expect((await request("/api/v1/bugs",{...valid,...fields},userToken)).status).toBe(400);
  });
  it.each(["token","accessToken","refreshToken","jwt","cookie","session","password","licenseKey","authorization","oauthCode","pkceVerifier","rawStack","__proto__","TOK_EN"])("rejects diagnostic key %s without storing it", async key => {
    const diagnostics = JSON.parse(`{"${key}":"synthetic-forbidden"}`);
    expect((await request("/api/v1/bugs",{...valid,diagnostics},userToken)).status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) n FROM bug_reports").get()).toEqual({n:0});
  });
  it("rejects nested diagnostics, raw frames, secrets, excess bytes/frames and unbounded counts", () => {
    for (const diagnostic of [{tabCount:{token:"synthetic"}},{tabCount:-1},{tabCount:1.5},{tabCount:1e9},{memoryFreeGB:3},{sanitizedStack:"Error: raw message"},{sanitizedStack:"at file.js:1:2\n".repeat(41)},{sanitizedStack:"x".repeat(4097)},{sanitizedStack:"x".repeat(8193)},{sanitizedStack:"at fn (https://example.invalid/file.js?token=synthetic:1:2)"},{sanitizedStack:"at fn (C:\\Users\\Synthetic\\app.js:1:2)"},{featureContext:"token=synthetic"},{timestamp:"2026-02-31T00:00:00.000Z"}]) expect(() => serializeDiagnostics(diagnostic)).toThrow();
    const full = serializeDiagnostics({architecture:"x64",memoryTotalGB:16,memoryFreeGB:4,tabCount:1,groupCount:2,accountCount:3,presetCount:4,lastErrorCode:"UNKNOWN",sanitizedStack:"at main.js:1:2",processContext:"main",featureContext:"browser",timestamp:"2026-09-09T00:00:00.000Z"})!;
    expect(Buffer.byteLength(full)).toBeLessThanOrEqual(8192);
    expect(serializeDiagnostics({tabCount:1,groupCount:2})).toBe(serializeDiagnostics({groupCount:2,tabCount:1}));
  });
  it("rejects oversized and malformed JSON safely before persistence", async () => {
    expect((await request("/api/v1/bugs",{...valid,description:"x".repeat(33000)},userToken)).status).toBe(413);
    const response = await fetch(origin+"/api/v1/bugs",{method:"POST",headers:{"Content-Type":"application/json"},body:"{broken"});
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("SyntaxError");
    expect(db.prepare("SELECT COUNT(*) n FROM bug_reports").get()).toEqual({n:0});
  });
  it("preserves free-form bug text as data including XSS and ordinary token wording", async () => {
    const text = '<script>alert(1)</script> token=example password field failed';
    const result = await request("/api/v1/bugs",{...valid,title:text,description:text},userToken);
    expect(result.status).toBe(201);
    const detail = await request(`/api/v1/admin/bugs/${result.json.data.id}`,undefined,adminToken);
    expect(detail.headers.get("content-type")).toContain("application/json");
    expect(detail.json.data.title).toBe(text);
  });
  it("limits authenticated users to ten/hour with independent user budgets", async () => {
    for (let i=0;i<10;i++) expect((await request("/api/v1/bugs",valid,userToken,"POST",{"X-Device-Id":`rotating-${i}`})).status).toBe(201);
    const limited = await request("/api/v1/bugs",valid,userToken);
    expect(limited.status).toBe(429); expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await request("/api/v1/bugs",valid,otherToken)).status).toBe(201);
  });
  it("limits anonymous IPs to five/hour and ignores spoofed forwarding/device headers", async () => {
    for (let i=0;i<5;i++) expect((await request("/api/v1/bugs",anonymous,undefined,"POST",{"X-Device-Id":`rotating-${i}`,"X-Forwarded-For":`192.0.2.${i+1}`})).status).toBe(201);
    expect((await request("/api/v1/bugs",anonymous,undefined,"POST",{"X-Forwarded-For":"192.0.2.99"})).status).toBe(429);
    expect((await request("/api/v1/bugs",valid,userToken)).status).toBe(201);
  });
  it("supports separate anonymous budgets only through configured proxy trust", async () => {
    await new Promise<void>(resolve=>server.close(()=>resolve())); vi.stubEnv("TRUST_PROXY","loopback"); await start();
    for (let i=0;i<5;i++) expect((await request("/api/v1/bugs",anonymous,undefined,"POST",{"X-Forwarded-For":"192.0.2.1"})).status).toBe(201);
    expect((await request("/api/v1/bugs",anonymous,undefined,"POST",{"X-Forwarded-For":"192.0.2.1"})).status).toBe(429);
    expect((await request("/api/v1/bugs",anonymous,undefined,"POST",{"X-Forwarded-For":"192.0.2.2"})).status).toBe(201);
  });
  it("keeps the global request limiter additive", async () => {
    await new Promise<void>(resolve=>server.close(()=>resolve())); vi.stubEnv("RATE_LIMIT_MAX_REQUESTS","2"); await start();
    expect((await request("/api/v1/bugs",valid,userToken)).status).toBe(201);
    expect((await request("/api/v1/bugs",anonymous)).status).toBe(201);
    expect((await request("/api/v1/bugs",valid,otherToken)).status).toBe(429);
  });
});
describe("Phase I Admin contracts and audit atomicity", () => {
  it("requires Admin on list/detail/patch and implements no public lookup or delete", async () => {
    const {json} = await request("/api/v1/bugs",valid,userToken); const id=json.data.id;
    for (const [path,body,method] of [["/api/v1/admin/bugs",undefined,"GET"],[`/api/v1/admin/bugs/${id}`,undefined,"GET"],[`/api/v1/admin/bugs/${id}`,{status:"CLOSED"},"PATCH"]] as const) {
      expect((await request(path,body,undefined,method)).status).toBe(401);
      expect((await request(path,body,userToken,method)).status).toBe(403);
    }
    expect((await request(`/api/v1/bugs/${id}`,undefined,userToken)).status).toBe(404);
    expect((await request(`/api/v1/admin/bugs/${id}`,undefined,adminToken,"DELETE")).status).toBe(404);
    expect((await request("/api/v1/admin/bugs/bug_0000000000000000",undefined,adminToken)).status).toBe(404);
  });
  it("paginates newest first, filters status and excludes heavy/private list fields", async () => {
    const ids=[];
    for (let i=0;i<3;i++) ids.push((await request("/api/v1/bugs",{...valid,diagnostics:{tabCount:i},contact_email:"private@example.invalid"},userToken)).json.data.id);
    ids.forEach((id,i)=>db.prepare("UPDATE bug_reports SET created_at=? WHERE id=?").run(1000+i,id));
    await request(`/api/v1/admin/bugs/${ids[0]}`,{status:"CLOSED"},adminToken,"PATCH");
    const listed = await request("/api/v1/admin/bugs?limit=1&offset=1",undefined,adminToken);
    expect(listed.json.data.total).toBe(3); expect(listed.json.data.reports[0].id).toBe(ids[1]);
    expect(Object.keys(listed.json.data.reports[0]).sort()).toEqual(["app_version","category","created_at","id","platform","status","title","updated_at"]);
    const filtered = await request("/api/v1/admin/bugs?status=CLOSED",undefined,adminToken);
    expect(filtered.json.data.total).toBe(1); expect(filtered.json.data.reports[0].id).toBe(ids[0]);
    for (const query of ["limit=101","offset=-1","status=bad","limit=1&limit=2","sort=title"]) expect((await request(`/api/v1/admin/bugs?${query}`,undefined,adminToken)).status).toBe(400);
  });
  it("audits only actual status/notes changes and never copies report contents", async () => {
    const result=await request("/api/v1/bugs",valid,userToken); const id=result.json.data.id;
    for (const status of ["IN_PROGRESS","RESOLVED","CLOSED","NEW"]) expect((await request(`/api/v1/admin/bugs/${id}`,{status},adminToken,"PATCH")).status).toBe(200);
    const notes="Private followup content";
    expect((await request(`/api/v1/admin/bugs/${id}`,{admin_notes:notes},adminToken,"PATCH")).json.data.admin_notes).toBe(notes);
    await request(`/api/v1/admin/bugs/${id}`,{status:"NEW",admin_notes:notes},adminToken,"PATCH");
    const audits=db.prepare("SELECT * FROM audit_logs WHERE target_id=?").all(id) as any[];
    expect(audits).toHaveLength(5); expect(audits.every(row=>row.admin_user_id==="bug-admin")).toBe(true);
    expect(JSON.parse(audits[0].metadata)).toEqual({old_status:"NEW",new_status:"IN_PROGRESS"});
    expect(JSON.stringify(audits)).not.toContain(notes); expect(JSON.stringify(audits)).not.toContain(valid.description);
    expect(audits.filter(row=>row.action==="BUG_REPORT_ADMIN_NOTES_UPDATED")).toHaveLength(1);
  });
  it("bounds notes and rejects other patch fields", async () => {
    const id=(await request("/api/v1/bugs",valid,userToken)).json.data.id;
    expect((await request(`/api/v1/admin/bugs/${id}`,{admin_notes:"x".repeat(2000)},adminToken,"PATCH")).status).toBe(200);
    for (const patch of [{admin_notes:"x".repeat(2001)},{status:"bad"},{title:"changed"},{user_id:"bug-other"},{diagnostics:{}},{}]) expect((await request(`/api/v1/admin/bugs/${id}`,patch,adminToken,"PATCH")).status).toBe(400);
    expect(()=>validateBugPatch({admin_notes:null})).toThrow();
    expect((await request(`/api/v1/admin/bugs/${id}`,{admin_notes:" "},adminToken,"PATCH")).json.data.admin_notes).toBeNull();
  });
  it("rolls back status and notes if audit persistence fails, returning no database details", async () => {
    const id=(await request("/api/v1/bugs",valid,userToken)).json.data.id;
    db.exec("CREATE TRIGGER reject_bug_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'synthetic-private-db-message'); END;");
    const response=await request(`/api/v1/admin/bugs/${id}`,{status:"CLOSED",admin_notes:"Private"},adminToken,"PATCH");
    expect(response.status).toBe(500); expect(response.text).not.toContain("synthetic-private");
    expect(db.prepare("SELECT status,admin_notes FROM bug_reports WHERE id=?").get(id)).toEqual({status:"NEW",admin_notes:null});
    expect(db.prepare("SELECT COUNT(*) n FROM audit_logs").get()).toEqual({n:0});
  });
  it("uses existing admin mutation budget without limiting normal reads", async () => {
    const id=(await request("/api/v1/bugs",valid,userToken)).json.data.id;
    for (let i=0;i<30;i++) expect((await request(`/api/v1/admin/bugs/${id}`,{status:"NEW"},adminToken,"PATCH")).status).toBe(200);
    expect((await request(`/api/v1/admin/bugs/${id}`,{status:"CLOSED"},adminToken,"PATCH")).status).toBe(429);
    expect((await request("/api/v1/admin/bugs",undefined,adminToken)).status).toBe(200);
  });
});
describe("Phase I additive migration contracts", () => {
  it("converges fresh SQLite and isolated 012 upgrade without changing historical schema/data", () => {
    expect(runMigrations(db).applied).toEqual([]);
    db.exec("DROP TABLE bug_reports; DELETE FROM migrations WHERE name='013_bug_reports';");
    const before=db.prepare("SELECT name,sql FROM sqlite_master ORDER BY name").all();
    const users=db.prepare("SELECT * FROM users ORDER BY id").all();
    expect(runMigrations(db).applied).toEqual(["013_bug_reports"]);
    expect(db.prepare("SELECT * FROM users ORDER BY id").all()).toEqual(users);
    const after=db.prepare("SELECT name,sql FROM sqlite_master WHERE name NOT LIKE '%bug_reports%' ORDER BY name").all();
    expect(after).toEqual(before);
    expect((db.prepare("PRAGMA table_info(bug_reports)").all() as any[]).find(c=>c.name==="diagnostic_data").type).toBe("TEXT");
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
  it("retains reports when users disappear and enforces DB enums", async () => {
    const id=(await request("/api/v1/bugs",valid,userToken)).json.data.id;
    db.prepare("DELETE FROM users WHERE id='bug-user'").run();
    expect(db.prepare("SELECT user_id FROM bug_reports WHERE id=?").get(id)).toEqual({user_id:null});
    expect(()=>db.prepare("UPDATE bug_reports SET category='INVALID'").run()).toThrow();
    expect(()=>db.prepare("UPDATE bug_reports SET status='INVALID'").run()).toThrow();
    rollbackAll(db); expect(db.prepare("SELECT name FROM sqlite_master WHERE name='bug_reports'").get()).toBeUndefined();
  });
  it("fingerprints the additive PostgreSQL 005 and accepts fresh/004 history only", async () => {
    const names=["001_baseline","002_editable_commerce_prices","003_license_credential_encryption","004_schema_convergence","005_bug_reports"];
    // Runner hashes CRLF-normalized bytes (see readSql in db/migrations.ts);
    // expectations must use the same normalization or autocrlf checkouts diverge.
    const sql=names.map(name=>readFileSync(`web/server/src/db/migrations/${name}.sql`,"utf8").replace(/\r\n/g,"\n"));
    const history=names.map((name,i)=>`postgres_${name}_${createHash("sha256").update(sql[i]).digest("hex")}`);
    expect(sql[4]).toContain("diagnostic_data TEXT"); expect(sql[4]).toContain("ON DELETE SET NULL"); expect(sql[4]).not.toMatch(/^\s*(DROP|ALTER|DELETE|UPDATE)\b/m);
    for (const applied of [null,history.slice(0,4),history]) {
      const statements: string[]=[];
      const query=vi.fn(async (statement:string, values?:unknown[])=> {
        statements.push(statement);
        if (statement.includes("to_regclass")) return {rows:[{relation:applied===null?null:"migrations"}],rowCount:1};
        if (statement.includes("SELECT name FROM migrations")) return {rows:applied!.map(name=>({name})),rowCount:applied!.length};
        if (statement.includes("pg_tables")) return {rows:[],rowCount:0};
        return {rows:[],rowCount:0};
      });
      const fake={ready:async()=>{},transaction:async(fn:any)=>fn({query})} as unknown as PostgresDatabase;
      await initializePostgres(fake);
      expect(statements.includes(sql[4])).toBe(applied?.length!==5);
      if (applied?.length===4) expect(statements.filter(s=>s.startsWith("--"))).toEqual([sql[4]]);
      if (applied?.length!==5) expect(query).toHaveBeenCalledWith("INSERT INTO migrations (name, applied_at) VALUES ($1, $2)",[history[4],expect.any(Date)]);
    }
    const fake={ready:async()=>{},transaction:async(fn:any)=>fn({query:async(statement:string)=>({rows:statement.includes("to_regclass")?[{relation:"migrations"}]:[...history.slice(0,4),"postgres_005_wrong"].map(name=>({name}))})})} as unknown as PostgresDatabase;
    await expect(initializePostgres(fake)).rejects.toThrow("migration history mismatch");
  });
  it("uses a PostgreSQL row lock and the same transaction client for both audit events", async () => {
    const before={...validateBugCreate(valid,true),id:"bug_0000000000000001",user_id:"bug-user",device_id:null,status:"NEW",admin_notes:null,created_at:new Date(1000),updated_at:new Date(1000)};
    const statements:string[]=[];
    const tx={query:vi.fn(async(sql:string)=>{statements.push(sql);return {rows:[sql.startsWith("UPDATE")?{...before,status:"CLOSED",admin_notes:"private"}:before],rowCount:1};})};
    let rolledBack=false;
    const fake={transaction:async(fn:any)=>{try{return await fn(tx);}catch(e){rolledBack=true;throw e;}}} as unknown as PostgresDatabase;
    const audit={log:vi.fn(async()=>{})};
    const repo=new PostgresBugReportRepository(fake,audit as any);
    expect((await repo.adminUpdate(before.id,{status:"CLOSED",admin_notes:"private"},"bug-admin"))?.created_at).toBe(1000);
    expect(statements[0]).toContain("FOR UPDATE");
    expect(audit.log).toHaveBeenCalledTimes(2);
    for (const call of audit.log.mock.calls as unknown[][]) { expect(call[1]).toBe(tx); expect(JSON.stringify(call[0])).not.toContain("private"); }
    audit.log.mockRejectedValueOnce(new Error("synthetic-audit-failure"));
    await expect(repo.adminUpdate(before.id,{status:"CLOSED"},"bug-admin")).rejects.toThrow("synthetic-audit-failure");
    expect(rolledBack).toBe(true);
  });
  it("keeps credential inspection and narrow migration no-ops healthy after exact 005", async () => {
    const cols=["license_key_ciphertext","license_key_iv","license_key_auth_tag","license_key_encryption_version"];
    let names=[...credentialMigrationHistory,schemaConvergenceVersion,bugReportsVersion];
    const query=vi.fn(async(sql:string)=> {
      if (sql.includes("to_regclass")) return {rows:[{migrations:"migrations",licenses:"licenses"}]};
      if (sql.includes("SELECT name")) return {rows:names.map(name=>({name}))};
      if (sql.includes("FROM pg_attribute")) return {rows:["id","license_key_hash",...cols].map(attname=>({attname,type:attname.endsWith("version")?"integer":"text"}))};
      if (sql.includes("FROM pg_constraint")) return {rows:[
        {conname:"licenses_encrypted_credential_complete",convalidated:true,definition:`CHECK ((${cols.map(c=>`${c} IS NULL`).join(" AND ")}) OR (${cols.map(c=>`${c} IS NOT NULL`).join(" AND ")}))`},
        {conname:"licenses_encryption_version_positive",convalidated:true,definition:"CHECK (license_key_encryption_version IS NULL OR license_key_encryption_version > 0)"}
      ]};
      return {rows:[]};
    });
    expect(await inspectCredentialSchema({query} as any)).toMatchObject({STATUS:"APPLIED",UNRELATED_PENDING_MIGRATIONS:[]});
    const fake={transaction:async(fn:any)=>fn({query})} as unknown as PostgresDatabase;
    expect(await applyConvergenceOnly(fake)).toBe("ALREADY_APPLIED");
    expect(query.mock.calls.some(([sql])=>/^\s*(CREATE|ALTER|INSERT)/.test(sql))).toBe(false);
    names=names.slice(0,4);
    expect(await inspectCredentialSchema({query} as any)).toMatchObject({STATUS:"APPLIED",UNRELATED_PENDING_MIGRATIONS:[bugReportsVersion]});
    names.push("postgres_005_wrong");
    expect(await inspectCredentialSchema({query} as any)).toMatchObject({STATUS:"BLOCKED"});
  });
  it("retains the new table in generic synthetic backup/restore manifests", async () => {
    await request("/api/v1/bugs",anonymous);
    const rows=db.prepare("SELECT * FROM bug_reports").all();
    const payload={createdAt:new Date().toISOString(),data:{bug_reports:rows},tableCounts:{bug_reports:rows.length},tableHashes:{bug_reports:createHash("sha256").update(JSON.stringify(rows)).digest("hex")}};
    expect((await runRestoreDrill({payload})).success).toBe(true);
    const source=readFileSync("web/server/scripts/backup-production.cjs","utf8");
    expect(source).toContain("information_schema.tables");
    expect(source).toContain("const excludedTables = ['web_oauth_states']");
  });
});
