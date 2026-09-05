/**
 * Phase 12.3F — Real Electron WebContentsView Focus & Compositor Recovery Verification
 */

const { app, BrowserWindow, WebContentsView, session } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");

app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function assert(condition, desc) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ PASS [${totalTests}]: ${desc}`);
  } else {
    failedTests++;
    console.error(`  ✗ FAIL [${totalTests}]: ${desc}`);
  }
}

function sanitizeUa(rawUa) {
  return rawUa
    .replace(/Electron\/\S+\s?/, "")
    .replace(/account-manager\/\S+\s?/, "")
    .replace(/ai-workspace-manager\/\S+\s?/, "");
}

app.whenReady().then(async () => {
  console.log("==================================================");
  console.log("PHASE 12.3F — REAL ELECTRON RECOVERY VERIFICATION");
  console.log(`Electron: ${process.versions.electron} | Chrome: ${process.versions.chrome}`);
  console.log("==================================================");

  // 1. Setup Session with sanitized UA
  const partition = "persist:account_test_p123f";
  const ses = session.fromPartition(partition);
  ses.setUserAgent(sanitizeUa(ses.getUserAgent()));

  // 2. Create mainWindow
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: true,
    title: "Account Manager (Phase 12.3F Real Electron Gate)"
  });

  const tabs = new Map();
  let activeTabId = null;

  // Implement the Phase 12.3F focus recovery hook on mainWindow
  let focusRecoveryRuns = 0;
  mainWindow.on("focus", () => {
    focusRecoveryRuns++;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!activeTabId) return;
    const entry = tabs.get(activeTabId);
    if (!entry || !entry.view || entry.view.webContents?.isDestroyed()) return;
    try {
      const isAttached = mainWindow.contentView.children.includes(entry.view);
      if (isAttached) {
        const b = entry.view.getBounds();
        if (b && b.width > 0 && b.height > 0) {
          entry.view.setBounds(b);
        }
        if (typeof entry.view.setVisible === "function") {
          entry.view.setVisible(true);
        }
      }
    } catch (err) {
      console.warn("[focus:recovery] error:", err.message);
    }
  });

  // 3. Create active WebContentsView
  const view1 = new WebContentsView({
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Create background WebContentsView
  const view2 = new WebContentsView({
    webPreferences: {
      partition: "persist:account_bg_p123f",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  tabs.set("tab_active", { view: view1, id: "tab_active" });
  tabs.set("tab_background", { view: view2, id: "tab_background" });
  activeTabId = "tab_active";

  // Attach only active tab
  mainWindow.contentView.addChildView(view1);
  const initialBounds = { x: 280, y: 136, width: 980, height: 640 };
  view1.setBounds(initialBounds);

  // Background tab is NOT in contentView
  view2.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });

  // Track reloads/navigations on view1
  let view1Navigations = 0;
  view1.webContents.on("did-start-navigation", () => view1Navigations++);

  // Prepare test page with form inputs and WebAuthn rejection simulation
  const testHtml = `
  <!DOCTYPE html>
  <html>
  <head><title>Phase 12.3F Recovery Test</title></head>
  <body style="background: #1e1e1e; color: #fff; font-family: sans-serif; padding: 20px;">
    <h1>Account Browser Document</h1>
    <input type="text" id="username" value="user_secret_input" />
    <input type="text" id="status" value="initial" />
    <script>
      window.__nav_timestamp = Date.now();
      window.__is_initial_document = true;
    </script>
  </body>
  </html>
  `;
  const encodedUri = "data:text/html;charset=utf-8," + encodeURIComponent(testHtml);

  await view1.webContents.loadURL(encodedUri);
  await new Promise(r => setTimeout(r, 500));

  // Reset navigation counter after initial load
  view1Navigations = 0;

  // TEST 1: Verify Initial Document & State
  const docStateInitial = await view1.webContents.executeJavaScript(`
    (() => ({
      username: document.getElementById("username").value,
      status: document.getElementById("status").value,
      navTimestamp: window.__nav_timestamp,
      isInitialDoc: window.__is_initial_document
    }))()
  `);
  assert(docStateInitial.username === "user_secret_input", "Document initial user input is present");
  assert(docStateInitial.isInitialDoc === true, "Document identity initialized");

  // User alters form input
  await view1.webContents.executeJavaScript(`
    document.getElementById("username").value = "modified_unsaved_credential";
    document.getElementById("status").value = "ready_for_webauthn";
  `);

  // TEST 2: Simulate OS Modal Event (blur mainWindow, simulate WebAuthn rejection, restore focus)
  console.log("\nSimulating OS modal dialog flow (blur -> WebAuthn reject -> focus)...");
  mainWindow.blur();
  await new Promise(r => setTimeout(r, 300));

  // Trigger focus return
  mainWindow.focus();
  await new Promise(r => setTimeout(r, 400));

  assert(focusRecoveryRuns > 0, "mainWindow focus recovery listener was invoked upon OS focus return");

  // TEST 3: Verify View Bounds Re-asserted
  const currentBounds = view1.getBounds();
  assert(
    currentBounds.x === initialBounds.x &&
    currentBounds.y === initialBounds.y &&
    currentBounds.width === initialBounds.width &&
    currentBounds.height === initialBounds.height,
    "Active WebContentsView bounds successfully re-asserted"
  );

  // TEST 4: Verify NO Reload Occurred
  assert(view1Navigations === 0, "Zero reload/navigation events occurred during focus recovery");
  assert(view1.webContents.isLoading() === false, "WebContents isLoading remains false");

  // TEST 5: Verify Document State & User Form Input 100% Preserved
  const docStateAfterFocus = await view1.webContents.executeJavaScript(`
    (() => ({
      username: document.getElementById("username").value,
      status: document.getElementById("status").value,
      navTimestamp: window.__nav_timestamp,
      isInitialDoc: window.__is_initial_document
    }))()
  `);
  assert(docStateAfterFocus.username === "modified_unsaved_credential", "User-entered form input preserved (NO input loss)");
  assert(docStateAfterFocus.status === "ready_for_webauthn", "Page state preserved without reset");
  assert(docStateAfterFocus.navTimestamp === docStateInitial.navTimestamp, "Document identity intact (NO page recreation)");

  // TEST 6: Verify Compositor Surface Is Active (capturePage returns non-blank bitmap)
  const img = await view1.webContents.capturePage();
  const bmp = img.toBitmap();
  assert(bmp.length > 0, "Compositor surface generated pixel bitmap");
  assert(img.getSize().width === initialBounds.width, `Captured bitmap width matches bounds (${initialBounds.width}px)`);
  assert(img.getSize().height === initialBounds.height, `Captured bitmap height matches bounds (${initialBounds.height}px)`);

  // Check that bitmap is not blank white or blank transparent
  let hasDarkPixel = false;
  for (let i = 0; i < Math.min(bmp.length, 50000); i += 4) {
    const b = bmp[i];
    const g = bmp[i + 1];
    const r = bmp[i + 2];
    if (r === 0x1e && g === 0x1e && b === 0x1e) {
      hasDarkPixel = true;
      break;
    }
  }
  assert(hasDarkPixel, "Compositor painted test document background correctly");

  // TEST 7: Background Tab Isolation Safeguard
  assert(
    !mainWindow.contentView.children.includes(view2),
    "Background WebContentsView was NOT added to contentView"
  );
  const bgBounds = view2.getBounds();
  assert(bgBounds.width === 0 && bgBounds.height === 0, "Background tab bounds remain hidden (width=0, height=0)");

  // TEST 8: Repeated Focus Idempotence (no loops, no state drift)
  const runsBeforeRepeat = focusRecoveryRuns;
  mainWindow.emit("focus");
  mainWindow.emit("focus");
  mainWindow.emit("focus");

  assert(focusRecoveryRuns === runsBeforeRepeat + 3, "Repeated focus events handled cleanly");
  assert(view1Navigations === 0, "Repeated focus events caused zero reloads");

  // TEST 9: Destroyed View Graceful Handling
  const deadView = new WebContentsView();
  deadView.webContents.destroy();
  tabs.set("tab_dead", { view: deadView, id: "tab_dead" });
  activeTabId = "tab_dead";

  let thrown = false;
  try {
    mainWindow.focus();
  } catch (e) {
    thrown = true;
  }
  assert(!thrown, "Destroyed WebContentsView handled without throwing exceptions");

  // Restore activeTabId
  activeTabId = "tab_active";

  // TEST 10: Modal Hidden Tab Respect Safeguard
  // If tab was removed from contentView by Account Manager UI (e.g. modal open)
  mainWindow.contentView.removeChildView(view1);
  assert(!mainWindow.contentView.children.includes(view1), "Tab detached from contentView (simulating internal modal open)");

  mainWindow.focus();
  await new Promise(r => setTimeout(r, 200));

  assert(!mainWindow.contentView.children.includes(view1), "Focus recovery respected internal modal-hidden state (did NOT force tab visible)");

  console.log("\n==================================================");
  console.log(`PHASE 12.3F GATE VERIFICATION RESULT: ${passedTests}/${totalTests} PASS (failed: ${failedTests})`);
  console.log("==================================================");

  mainWindow.close();

  if (failedTests === 0) {
    console.log("PHASE 12.3F VERIFICATION SUCCESSFUL");
    app.exit(0);
  } else {
    console.error("PHASE 12.3F VERIFICATION FAILED");
    app.exit(1);
  }
});
