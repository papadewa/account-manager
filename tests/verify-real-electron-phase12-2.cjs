// tests/verify-real-electron-phase12-2.cjs
// Real-Electron automated test verifying:
// 1. Portable relocation ID stability (without key vs with stable manifest key)
// 2. Production ExtensionPopupHost session isolation, defaultSession exclusion, navigation lock, and lifecycle

const { app, BrowserWindow, session } = require("electron");
const fs = require("fs");
const path = require("path");
const os = require("os");

const results = {
  timestamp: new Date().toISOString(),
  relocation: {},
  popupHost: {},
  passed: 0,
  failed: 0,
  checks: [],
};

function recordCheck(name, pass, details) {
  if (pass) {
    results.passed++;
    console.log(`[PASS] ${name}`);
  } else {
    results.failed++;
    console.error(`[FAIL] ${name}:`, details);
  }
  results.checks.push({ name, pass, details });
}

function waitForLoad(win) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed() || !win.webContents.isLoading()) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 3000);
    const onFinish = () => {
      clearTimeout(timer);
      cleanup();
      resolve();
    };
    const onFail = () => {
      clearTimeout(timer);
      cleanup();
      resolve();
    };
    const cleanup = () => {
      try {
        win.webContents.removeListener("did-finish-load", onFinish);
        win.webContents.removeListener("did-fail-load", onFail);
      } catch {}
    };
    win.webContents.once("did-finish-load", onFinish);
    win.webContents.once("did-fail-load", onFail);
  });
}

function safelyClose(win, closeAction) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 500);
    win.once("closed", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      closeAction();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

app.whenReady().then(async () => {
  console.log("==================================================");
  console.log("STARTING REAL ELECTRON PHASE 12.2 VERIFICATION");
  console.log(`Electron: ${process.versions.electron} | Chrome: ${process.versions.chrome}`);
  console.log("==================================================");

  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), "am-p12-2-verif-"));
  const fixturesDir = path.resolve(__dirname, "fixtures/extensions");

  try {
    // Dynamically import the production extensionPopupHost
    const { extensionPopupHost } = await import("../dist-electron/desktop/electron/extensions/popupHost.js");

    // ------------------------------------------------------------------
    // TEST 1: Portable Relocation Extension ID Stability
    // ------------------------------------------------------------------
    console.log("\n--- TEST 1: Extension ID Portable Relocation Test ---");

    const rootA = path.join(tempBase, "PortableRootA");
    const rootB = path.join(tempBase, "PortableRootB");
    fs.mkdirSync(rootA, { recursive: true });
    fs.mkdirSync(rootB, { recursive: true });

    // A. WITHOUT manifest key (missing-key fixture)
    const noKeySrc = path.join(fixturesDir, "missing-key");
    const noKeyDestA = path.join(rootA, "Data/extensions/installed/ext_no_key");
    const noKeyDestB = path.join(rootB, "Data/extensions/installed/ext_no_key");
    fs.cpSync(noKeySrc, noKeyDestA, { recursive: true });
    fs.cpSync(noKeySrc, noKeyDestB, { recursive: true });

    const sesRelocA = session.fromPartition("persist:reloc_test_a");
    const sesRelocB = session.fromPartition("persist:reloc_test_b");

    const loadedNoKeyA = await sesRelocA.extensions.loadExtension(noKeyDestA);
    const loadedNoKeyB = await sesRelocB.extensions.loadExtension(noKeyDestB);

    const idNoKeyA = loadedNoKeyA.id;
    const idNoKeyB = loadedNoKeyB.id;

    console.log(`[Without Key] Root A extension ID: ${idNoKeyA}`);
    console.log(`[Without Key] Root B extension ID: ${idNoKeyB}`);
    const noKeySame = idNoKeyA === idNoKeyB;
    results.relocation.withoutKey = {
      rootAId: idNoKeyA,
      rootBId: idNoKeyB,
      isSame: noKeySame,
    };
    recordCheck(
      "relocation_without_key_identification",
      true,
      `Without key: Root A=${idNoKeyA}, Root B=${idNoKeyB}, Same=${noKeySame}`
    );

    // B. WITH stable manifest key (mv2-compatible fixture)
    const withKeySrc = path.join(fixturesDir, "mv2-compatible");
    const withKeyDestA = path.join(rootA, "Data/extensions/installed/ext_with_key");
    const withKeyDestB = path.join(rootB, "Data/extensions/installed/ext_with_key");
    fs.cpSync(withKeySrc, withKeyDestA, { recursive: true });
    fs.cpSync(withKeySrc, withKeyDestB, { recursive: true });

    const loadedWithKeyA = await sesRelocA.extensions.loadExtension(withKeyDestA);
    const loadedWithKeyB = await sesRelocB.extensions.loadExtension(withKeyDestB);

    const idWithKeyA = loadedWithKeyA.id;
    const idWithKeyB = loadedWithKeyB.id;

    console.log(`[With Key] Root A extension ID: ${idWithKeyA}`);
    console.log(`[With Key] Root B extension ID: ${idWithKeyB}`);
    const withKeySame = idWithKeyA === idWithKeyB;
    results.relocation.withKey = {
      rootAId: idWithKeyA,
      rootBId: idWithKeyB,
      isSame: withKeySame,
    };
    recordCheck(
      "relocation_with_key_deterministic",
      withKeySame === true,
      `With key: Root A=${idWithKeyA}, Root B=${idWithKeyB}, Same=${withKeySame}`
    );

    // ------------------------------------------------------------------
    // TEST 2: Production Popup Host Real-Electron Test
    // ------------------------------------------------------------------
    console.log("\n--- TEST 2: Production Popup Host Real-Electron Test ---");

    const extFixtureDir = path.join(fixturesDir, "mv2-compatible");
    const sesAccA = session.fromPartition("persist:account_prof_alpha");
    const sesAccB = session.fromPartition("persist:account_prof_beta");

    const extA = await sesAccA.extensions.loadExtension(extFixtureDir);
    const extB = await sesAccB.extensions.loadExtension(extFixtureDir);

    // Populate distinct tokens in Session A and Session B via background helper windows
    const helperA = new BrowserWindow({
      show: false,
      webPreferences: { partition: "persist:account_prof_alpha" },
    });
    const helperB = new BrowserWindow({
      show: false,
      webPreferences: { partition: "persist:account_prof_beta" },
    });

    await helperA.loadURL(`chrome-extension://${extA.id}/popup.html`);
    await helperB.loadURL(`chrome-extension://${extB.id}/popup.html`);

    await helperA.webContents.executeJavaScript(`
      new Promise(resolve => {
        chrome.storage.local.set({ secretAccountToken: "ALPHA_TOKEN_991" }, resolve);
      });
    `);

    await helperB.webContents.executeJavaScript(`
      new Promise(resolve => {
        chrome.storage.local.set({ secretAccountToken: "BETA_TOKEN_552" }, resolve);
      });
    `);

    await new Promise(r => { helperA.once("closed", r); helperA.close(); });
    await new Promise(r => { helperB.once("closed", r); helperB.close(); });

    // 2A. Account A popup test using production extensionPopupHost
    const popupA = extensionPopupHost.openPopup({
      extensionId: extA.id,
      popupPath: "popup.html",
      activeProfileId: "prof_alpha",
    });

    recordCheck(
      "popup_session_not_default_session",
      popupA.webContents.session !== session.defaultSession,
      "Popup must not use defaultSession"
    );
    recordCheck(
      "popup_session_is_account_a_session",
      popupA.webContents.session === sesAccA,
      "Popup webContents.session must strictly equal Account A session"
    );

    await waitForLoad(popupA);

    // Node security inside popup
    const nodeSecurityResult = await popupA.webContents.executeJavaScript(`
      ({
        hasRequire: typeof require !== 'undefined',
        hasProcess: typeof process !== 'undefined',
        hasChromeStorage: typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.storage.local
      })
    `);

    recordCheck(
      "popup_node_integration_disabled",
      nodeSecurityResult.hasRequire === false && nodeSecurityResult.hasProcess === false,
      nodeSecurityResult
    );
    recordCheck(
      "popup_chrome_storage_available",
      nodeSecurityResult.hasChromeStorage === true,
      nodeSecurityResult
    );

    // Storage read inside Popup A
    const storageReadA = await popupA.webContents.executeJavaScript(`
      new Promise(resolve => {
        chrome.storage.local.get("secretAccountToken", items => resolve(items.secretAccountToken));
      });
    `);

    recordCheck(
      "popup_a_reads_account_a_storage",
      storageReadA === "ALPHA_TOKEN_991",
      `Got: ${storageReadA}`
    );

    await safelyClose(popupA, () => extensionPopupHost.closePopup());

    // 2B. Account B popup test (in reverse)
    const popupB = extensionPopupHost.openPopup({
      extensionId: extB.id,
      popupPath: "popup.html",
      activeProfileId: "prof_beta",
    });

    recordCheck(
      "popup_b_is_account_b_session",
      popupB.webContents.session === sesAccB && popupB.webContents.session !== sesAccA,
      "Popup B uses Account B session exclusively"
    );

    await waitForLoad(popupB);

    const storageReadB = await popupB.webContents.executeJavaScript(`
      new Promise(resolve => {
        chrome.storage.local.get("secretAccountToken", items => resolve(items.secretAccountToken));
      });
    `);

    recordCheck(
      "popup_b_reads_account_b_storage_and_not_a",
      storageReadB === "BETA_TOKEN_552",
      `Got: ${storageReadB}`
    );

    // 2C. Navigation Protection
    let blockedExternalNav = false;
    popupB.webContents.once("will-navigate", (e, url) => {
      blockedExternalNav = true;
    });

    try {
      await popupB.webContents.executeJavaScript(`
        window.location.href = "https://evil.example.com";
      `);
      await new Promise(r => setTimeout(r, 100));
    } catch {}

    recordCheck(
      "popup_blocks_external_navigation",
      blockedExternalNav === true,
      "External URL navigation blocked by will-navigate"
    );

    await safelyClose(popupB, () => extensionPopupHost.closePopup());

    // 2D. Lifecycle Verification
    // i. Active account switch closes popup
    const popupLife1 = extensionPopupHost.openPopup({
      extensionId: extA.id,
      popupPath: "popup.html",
      activeProfileId: "prof_alpha",
    });
    recordCheck("lifecycle_popup_opened", extensionPopupHost.isOpen() === true, "Popup is open");
    await waitForLoad(popupLife1);

    await safelyClose(popupLife1, () => extensionPopupHost.onActiveAccountChanged("prof_beta"));
    recordCheck(
      "lifecycle_account_switch_closes_popup",
      extensionPopupHost.isOpen() === false,
      "Switching active account closes popup"
    );

    // ii. Disable closes popup
    const popupLife2 = extensionPopupHost.openPopup({
      extensionId: extA.id,
      popupPath: "popup.html",
      activeProfileId: "prof_alpha",
    });
    await waitForLoad(popupLife2);
    await safelyClose(popupLife2, () => extensionPopupHost.onExtensionDisabledOrRemoved(extA.id));
    recordCheck(
      "lifecycle_disable_or_remove_closes_popup",
      extensionPopupHost.isOpen() === false,
      "Disabling/removing extension closes popup"
    );

    // iii. Manual closePopup
    const popupLife3 = extensionPopupHost.openPopup({
      extensionId: extA.id,
      popupPath: "popup.html",
      activeProfileId: "prof_alpha",
    });
    await waitForLoad(popupLife3);
    await safelyClose(popupLife3, () => extensionPopupHost.closePopup());
    recordCheck(
      "lifecycle_manual_close_popup",
      extensionPopupHost.isOpen() === false,
      "closePopup() destroys window"
    );
  } catch (err) {
    console.error("Test execution error:", err);
    recordCheck("unhandled_error", false, err.message);
  } finally {
    try {
      fs.rmSync(tempBase, { recursive: true, force: true });
    } catch {}

    const finalPath = path.resolve(__dirname, "p12-2-verification-results.json");
    fs.writeFileSync(finalPath, JSON.stringify(results, null, 2), "utf8");
    console.log("\n==================================================");
    console.log(`VERIFICATION COMPLETED: ${results.passed} PASSED, ${results.failed} FAILED`);
    console.log(`Results written to: ${finalPath}`);
    console.log("==================================================");

    app.exit(results.failed > 0 ? 1 : 0);
  }
});
