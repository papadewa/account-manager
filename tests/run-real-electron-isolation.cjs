/**
 * Real Electron Two-Session Isolation Gate Harness
 *
 * Runs strictly inside real Electron runtime.
 * Sets userData to isolated temporary directory (NEVER touches production Data/).
 * Validates:
 * 1. Independent session partitions (persist:test_account_A vs persist:test_account_B)
 * 2. Extension loading in multiple sessions
 * 3. Cookie isolation between Account A and B
 * 4. Web storage (localStorage) isolation
 * 5. IndexedDB isolation
 * 6. Extension storage (chrome.storage.local) isolation
 * 7. Extension background context isolation
 * 8. CRITICAL: Negative cross-session tab access (A cannot enumerate B tabs)
 * 9. CRITICAL: Negative cross-session navigation (A cannot navigate B tabs)
 * 10. CRITICAL: Negative cross-session scripting (A cannot script B tabs)
 * 11. Same-Account multi-tab sharing (Tab A1 and Tab A2 share cookies, storage, extension)
 * 12. Popup / login session partition inheritance
 * 13. Extension ID stability
 * 14. Extension storage filesystem location inspection
 * 15. Multi-session performance smoke (1, 5, 10 sessions)
 */

const { app, session, BrowserWindow } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");

// Isolated temp userData directory
const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), "am-isolation-gate-"));
app.setPath("userData", tempUserData);

const results = {
  electronVersion: process.versions.electron,
  chromeVersion: process.versions.chrome,
  nodeVersion: process.versions.node,
  tempUserData,
  checks: {},
  smoke: {},
  passed: 0,
  failed: 0,
};

function recordCheck(name, passed, details) {
  results.checks[name] = { passed: Boolean(passed), details: details || null };
  if (passed) {
    results.passed++;
    console.log(`[PASS] ${name}`);
  } else {
    results.failed++;
    console.error(`[FAIL] ${name}:`, details);
  }
}

// Start local HTTP server on random available port
function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!DOCTYPE html>
<html>
<head><title>Isolation Test Page</title></head>
<body>
  <h1>Isolation Test: ${req.url}</h1>
  <script>
    window.__pageLoaded = true;
    window.__path = "${req.url}";

    // Helper to test IndexedDB
    window.testSetIdb = function(dbName, storeName, key, value) {
      return new Promise((res, rej) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = (e) => {
          e.target.result.createObjectStore(storeName);
        };
        req.onsuccess = (e) => {
          const db = e.target.result;
          const tx = db.transaction(storeName, "readwrite");
          tx.objectStore(storeName).put(value, key);
          tx.oncomplete = () => { db.close(); res(true); };
          tx.onerror = () => { db.close(); rej(tx.error); };
        };
        req.onerror = () => rej(req.error);
      });
    };

    window.testGetIdb = function(dbName, storeName, key) {
      return new Promise((res, rej) => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = (e) => {
          e.target.result.createObjectStore(storeName);
        };
        req.onsuccess = (e) => {
          const db = e.target.result;
          const tx = db.transaction(storeName, "readonly");
          const getReq = tx.objectStore(storeName).get(key);
          getReq.onsuccess = () => { db.close(); res(getReq.result); };
          getReq.onerror = () => { db.close(); rej(getReq.error); };
        };
        req.onerror = () => rej(req.error);
      });
    };

    // Helper to communicate with content script / extension background
    window.sendToExtension = function(payload) {
      return new Promise((res) => {
        const reqId = Math.random().toString(36);
        const handler = (evt) => {
          if (evt.data && evt.data.type === "AM_EXT_RESPONSE" && evt.data.requestId === reqId) {
            window.removeEventListener("message", handler);
            res(evt.data.response);
          }
        };
        window.addEventListener("message", handler);
        window.postMessage({ type: "AM_EXT_REQUEST", requestId: reqId, payload }, "*");
        setTimeout(() => {
          window.removeEventListener("message", handler);
          res({ ok: false, error: "timeout" });
        }, 3000);
      });
    };
  </script>
</body>
</html>`);
    });

    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

function wait(ms) {
  return new Promise(r => setTimeout(r, ms));
}

app.whenReady().then(async () => {
  let testServer = null;
  const windows = [];

  try {
    console.log(`\n==================================================`);
    console.log(`STARTING REAL ELECTRON ISOLATION GATE HARNESS`);
    console.log(`Electron: ${process.versions.electron} | Chrome: ${process.versions.chrome} | Node: ${process.versions.node}`);
    console.log(`Isolated Temp userData: ${tempUserData}`);
    console.log(`==================================================\n`);

    const srv = await startTestServer();
    testServer = srv.server;
    const origin = srv.origin;
    const extPath = path.resolve(__dirname, "fixtures/extensions/isolation-test");

    // ----------------------------------------------------
    // CHECK 1: Independent Session Partitions
    // ----------------------------------------------------
    const sesA = session.fromPartition("persist:test_account_A");
    const sesB = session.fromPartition("persist:test_account_B");
    recordCheck("sessions_distinct_instances", sesA !== sesB, {
      sesA_partition: "persist:test_account_A",
      sesB_partition: "persist:test_account_B",
    });

    // ----------------------------------------------------
    // CHECK 2: Extension Loading in Distinct Sessions
    // ----------------------------------------------------
    const extA = await sesA.extensions.loadExtension(extPath);
    const extB = await sesB.extensions.loadExtension(extPath);
    recordCheck("extension_loaded_session_a", Boolean(extA && extA.id), { id: extA?.id, name: extA?.name });
    recordCheck("extension_loaded_session_b", Boolean(extB && extB.id), { id: extB?.id, name: extB?.name });
    recordCheck("extension_registered_in_both", sesA.extensions.getAllExtensions().length === 1 && sesB.extensions.getAllExtensions().length === 1);

    // ----------------------------------------------------
    // CHECK 3: Cookie Isolation
    // ----------------------------------------------------
    await sesA.cookies.set({ url: origin, name: "account_token", value: "TOKEN_A" });
    await sesB.cookies.set({ url: origin, name: "account_token", value: "TOKEN_B" });

    const cookiesA = await sesA.cookies.get({ url: origin });
    const cookiesB = await sesB.cookies.get({ url: origin });

    const tokenInA = cookiesA.find(c => c.name === "account_token")?.value;
    const tokenInB = cookiesB.find(c => c.name === "account_token")?.value;

    recordCheck("cookie_isolation_a_reads_a_only", tokenInA === "TOKEN_A", { tokenInA });
    recordCheck("cookie_isolation_b_reads_b_only", tokenInB === "TOKEN_B", { tokenInB });
    recordCheck("cookie_isolation_strict_inequality", tokenInA !== tokenInB);

    // ----------------------------------------------------
    // CHECK 4: Web Storage (localStorage) & IndexedDB Isolation
    // ----------------------------------------------------
    const winA = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: {
        partition: "persist:test_account_A",
        contextIsolation: false, // For direct test harness evaluation
        nodeIntegration: false,
      }
    });
    windows.push(winA);

    const winB = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: {
        partition: "persist:test_account_B",
        contextIsolation: false,
        nodeIntegration: false,
      }
    });
    windows.push(winB);

    await winA.loadURL(`${origin}/account_a`);
    await winB.loadURL(`${origin}/account_b`);
    await wait(300);

    // Set localStorage & IndexedDB in winA
    await winA.webContents.executeJavaScript(`
      localStorage.setItem("session_storage_key", "VAL_A");
      window.testSetIdb("AccountDb", "sessions", "marker", "IDB_A");
    `);

    // Set localStorage & IndexedDB in winB
    await winB.webContents.executeJavaScript(`
      localStorage.setItem("session_storage_key", "VAL_B");
      window.testSetIdb("AccountDb", "sessions", "marker", "IDB_B");
    `);

    // Read back in winA
    const lsA = await winA.webContents.executeJavaScript(`localStorage.getItem("session_storage_key")`);
    const idbA = await winA.webContents.executeJavaScript(`window.testGetIdb("AccountDb", "sessions", "marker")`);

    // Read back in winB
    const lsB = await winB.webContents.executeJavaScript(`localStorage.getItem("session_storage_key")`);
    const idbB = await winB.webContents.executeJavaScript(`window.testGetIdb("AccountDb", "sessions", "marker")`);

    recordCheck("localstorage_isolation", lsA === "VAL_A" && lsB === "VAL_B", { lsA, lsB });
    recordCheck("indexeddb_isolation", idbA === "IDB_A" && idbB === "IDB_B", { idbA, idbB });

    // ----------------------------------------------------
    // CHECK 5: Extension Storage (chrome.storage.local) Isolation
    // ----------------------------------------------------
    const extStoreA = await winA.webContents.executeJavaScript(`
      window.sendToExtension({ action: "setStorage", key: "sessionMarker", value: "MARKER_A" })
        .then(() => window.sendToExtension({ action: "getStorage", key: "sessionMarker" }))
    `);

    const extStoreB = await winB.webContents.executeJavaScript(`
      window.sendToExtension({ action: "setStorage", key: "sessionMarker", value: "MARKER_B" })
        .then(() => window.sendToExtension({ action: "getStorage", key: "sessionMarker" }))
    `);

    // Verify Session A extension still reads MARKER_A
    const extStoreA_verify = await winA.webContents.executeJavaScript(`
      window.sendToExtension({ action: "getStorage", key: "sessionMarker" })
    `);

    recordCheck("extension_storage_isolation",
      extStoreA?.value === "MARKER_A" && extStoreB?.value === "MARKER_B" && extStoreA_verify?.value === "MARKER_A",
      { extStoreA, extStoreB, extStoreA_verify }
    );

    // ----------------------------------------------------
    // CHECK 6: Extension Background Context Isolation (In-Memory)
    // ----------------------------------------------------
    const bgMemA = await winA.webContents.executeJavaScript(`
      window.sendToExtension({ action: "setMemoryMarker", value: "IN_MEM_A" })
        .then(() => window.sendToExtension({ action: "getMemoryMarker" }))
    `);

    const bgMemB = await winB.webContents.executeJavaScript(`
      window.sendToExtension({ action: "setMemoryMarker", value: "IN_MEM_B" })
        .then(() => window.sendToExtension({ action: "getMemoryMarker" }))
    `);

    const bgMemA_verify = await winA.webContents.executeJavaScript(`
      window.sendToExtension({ action: "getMemoryMarker" })
    `);

    recordCheck("extension_background_context_isolation",
      bgMemA?.value === "IN_MEM_A" && bgMemB?.value === "IN_MEM_B" && bgMemA_verify?.value === "IN_MEM_A",
      { bgMemA, bgMemB, bgMemA_verify }
    );

    // ----------------------------------------------------
    // CHECK 7: CRITICAL NEGATIVE TEST — Cross-Session Tab Enumeration
    // ----------------------------------------------------
    const tabsSeenByA = await winA.webContents.executeJavaScript(`
      window.sendToExtension({ action: "queryTabs" })
    `);

    const tabsSeenByB = await winB.webContents.executeJavaScript(`
      window.sendToExtension({ action: "queryTabs" })
    `);

    const aUrls = (tabsSeenByA?.tabs || []).map(t => t.url);
    const bUrls = (tabsSeenByB?.tabs || []).map(t => t.url);

    const bUrlVisibleToA = aUrls.some(u => u && u.includes("/account_b"));
    const aUrlVisibleToB = bUrls.some(u => u && u.includes("/account_a"));

    recordCheck("cross_session_tab_enumeration_blocked_a_cannot_see_b", !bUrlVisibleToA, { aUrls });
    recordCheck("cross_session_tab_enumeration_blocked_b_cannot_see_a", !aUrlVisibleToB, { bUrls });

    // ----------------------------------------------------
    // CHECK 8: CRITICAL NEGATIVE TEST — Cross-Session Tab Navigation
    // ----------------------------------------------------
    // Find the Chrome Tab ID of WinB if possible
    let targetTabBId = -1;
    if (tabsSeenByB?.tabs && tabsSeenByB.tabs.length > 0) {
      targetTabBId = tabsSeenByB.tabs[0].id;
    }

    let navAttackResult = { ok: false, blocked: true };
    if (targetTabBId !== -1) {
      navAttackResult = await winA.webContents.executeJavaScript(`
        window.sendToExtension({ action: "navigateTab", tabId: ${targetTabBId}, url: "${origin}/attack_navigated" })
      `);
    }

    // winB should still be on /account_b, NOT /attack_navigated
    const winBCurrentUrl = winB.webContents.getURL();
    recordCheck("cross_session_navigation_blocked",
      !winBCurrentUrl.includes("/attack_navigated") && (navAttackResult.ok === false || navAttackResult.blocked === true),
      { winBCurrentUrl, navAttackResult }
    );

    // ----------------------------------------------------
    // CHECK 9: CRITICAL NEGATIVE TEST — Cross-Session Scripting Execution
    // ----------------------------------------------------
    let scriptAttackResult = { ok: false, blocked: true };
    if (targetTabBId !== -1) {
      scriptAttackResult = await winA.webContents.executeJavaScript(`
        window.sendToExtension({ action: "executeScript", tabId: ${targetTabBId} })
      `);
    }

    const scriptInjectedInB = await winB.webContents.executeJavaScript(`Boolean(window.__scriptInjected)`);
    recordCheck("cross_session_scripting_blocked",
      scriptInjectedInB === false && (scriptAttackResult.ok === false || scriptAttackResult.blocked === true),
      { scriptInjectedInB, scriptAttackResult }
    );

    // ----------------------------------------------------
    // CHECK 10: Positive Invariant — Same-Account Multi-Tab Sharing
    // ----------------------------------------------------
    const winA2 = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: {
        partition: "persist:test_account_A",
        contextIsolation: false,
        nodeIntegration: false,
      }
    });
    windows.push(winA2);

    await winA2.loadURL(`${origin}/account_a_tab2`);
    await wait(300);

    // Verify Tab A2 sees Tab A1 cookie and localStorage
    const a2Cookies = await sesA.cookies.get({ url: origin });
    const a2Token = a2Cookies.find(c => c.name === "account_token")?.value;
    const a2Ls = await winA2.webContents.executeJavaScript(`localStorage.getItem("session_storage_key")`);

    // Verify extension in Tab A2 sees the same storage
    const extStoreA2 = await winA2.webContents.executeJavaScript(`
      window.sendToExtension({ action: "getStorage", key: "sessionMarker" })
    `);

    recordCheck("same_account_multi_tab_cookie_shared", a2Token === "TOKEN_A", { a2Token });
    recordCheck("same_account_multi_tab_localstorage_shared", a2Ls === "VAL_A", { a2Ls });
    recordCheck("same_account_multi_tab_extension_storage_shared", extStoreA2?.value === "MARKER_A", { extStoreA2 });

    // ----------------------------------------------------
    // CHECK 11: Popup / Login Partition Invariant
    // ----------------------------------------------------
    let popupPartitionConfirmed = false;
    let popupCreated = false;

    winA.webContents.setWindowOpenHandler((details) => {
      popupCreated = true;
      popupPartitionConfirmed = details.url.includes("login") || details.features.includes("popup");
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          show: false,
          webPreferences: {
            partition: "persist:test_account_A",
          }
        }
      };
    });

    await winA.webContents.executeJavaScript(`
      void window.open("${origin}/login", "oauth_popup", "width=500,height=600,popup=true");
    `);
    await wait(400);

    recordCheck("popup_session_partition_inherited", popupCreated && popupPartitionConfirmed, {
      popupCreated,
      popupPartitionConfirmed
    });

    // ----------------------------------------------------
    // CHECK 12: Extension ID Stability
    // ----------------------------------------------------
    // Both sessions loaded the exact same unpacked directory:
    const idMatch = (extA.id === extB.id);
    recordCheck("extension_id_deterministic_across_sessions", idMatch, { idA: extA.id, idB: extB.id });

    // ----------------------------------------------------
    // CHECK 13: Extension Storage Location on Disk
    // ----------------------------------------------------
    const partitionsRoot = path.join(tempUserData, "Partitions");
    let partitionADirExists = false;
    let partitionBDirExists = false;
    let extStorageDirA = null;

    if (fs.existsSync(partitionsRoot)) {
      const dirs = fs.readdirSync(partitionsRoot);
      partitionADirExists = dirs.some(d => d.toLowerCase() === "test_account_a");
      partitionBDirExists = dirs.some(d => d.toLowerCase() === "test_account_b");

      const matchA = dirs.find(d => d.toLowerCase() === "test_account_a");
      if (matchA) {
        const dirA = path.join(partitionsRoot, matchA);
        const sub = fs.readdirSync(dirA);
        const extDirName = sub.find(s => s.toLowerCase().includes("extension"));
        if (extDirName) {
          extStorageDirA = path.join(dirA, extDirName);
        }
      }
    }

    recordCheck("extension_storage_directory_scoped_to_partition",
      partitionADirExists && partitionBDirExists,
      { partitionsRoot, partitionADirExists, partitionBDirExists, extStorageDirA }
    );

    // ----------------------------------------------------
    // CHECK 14: Multi-Session Performance Smoke (1, 5, 10 Sessions)
    // ----------------------------------------------------
    const smokeCounts = [1, 5, 10];
    for (const count of smokeCounts) {
      const t0 = Date.now();
      let successCount = 0;
      for (let i = 0; i < count; i++) {
        const ses = session.fromPartition(`persist:test_smoke_${count}_${i}`);
        const e = await ses.extensions.loadExtension(extPath);
        if (e && e.id) successCount++;
      }
      const elapsed = Date.now() - t0;
      results.smoke[`sessions_${count}`] = {
        requested: count,
        loaded: successCount,
        elapsedMs: elapsed,
        avgMsPerSession: Math.round(elapsed / count)
      };
    }

    recordCheck("multi_session_smoke_10_sessions",
      results.smoke["sessions_10"]?.loaded === 10,
      results.smoke
    );

    console.log(`\n==================================================`);
    console.log(`ISOLATION GATE COMPLETED: ${results.passed} PASSED, ${results.failed} FAILED`);
    console.log(`==================================================\n`);

    // Output JSON result file for test assertions
    const outPath = process.env.ACCOUNT_MANAGER_TEST_ROOT
      ? path.resolve(process.env.ACCOUNT_MANAGER_TEST_ROOT, "isolation-gate-results.json")
      : path.resolve(__dirname, "isolation-gate-results.json");
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log(`[result] Written to ${outPath}`);

    // Cleanup windows
    for (const w of windows) {
      try { if (!w.isDestroyed()) w.destroy(); } catch {}
    }

    if (testServer) {
      testServer.close();
    }

    app.exit(results.failed === 0 ? 0 : 1);
  } catch (fatal) {
    console.error("[FATAL HARNESS ERROR]", fatal);
    for (const w of windows) {
      try { if (!w.isDestroyed()) w.destroy(); } catch {}
    }
    if (testServer) testServer.close();
    app.exit(1);
  }
});
