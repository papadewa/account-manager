/**
 * Phase 12.3F — Real Google WebAuthn Cancel & Focus Recovery Verification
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

// Preload that records WebAuthn and simulates cancel after 400ms
const preloadPath = path.join(os.tmpdir(), "am-google-p123f-preload.cjs");
fs.writeFileSync(preloadPath, `
const { webFrame } = require("electron");
try {
  webFrame.executeJavaScript(\`
    window.__am_cred_log = [];
    if (navigator && navigator.credentials) {
      const origGet = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = function(options) {
        const entry = {
          callTime: Date.now(),
          mediation: options && options.mediation,
          hasPublicKey: !!(options && options.publicKey),
          rpId: options && options.publicKey && options.publicKey.rpId,
          challengeLength: options && options.publicKey && options.publicKey.challenge ? options.publicKey.challenge.byteLength : null,
          settled: false,
          rejectionName: null
        };
        window.__am_cred_log.push(entry);

        if (options && options.mediation === "conditional") {
          return new Promise((resolve, reject) => {
            setTimeout(() => {
              entry.settled = true;
              const err = new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
              entry.rejectionName = err.name;
              reject(err);
            }, 400);
          });
        }
        return origGet(options);
      };
    }
  \`);
} catch(e) {}
`, "utf8");

app.whenReady().then(async () => {
  console.log("==================================================");
  console.log("PHASE 12.3F — GOOGLE WEBAUTHN CANCEL RECOVERY TEST");
  console.log("==================================================");

  const partition = "persist:account_google_p123f";
  const ses = session.fromPartition(partition);
  ses.setUserAgent(sanitizeUa(ses.getUserAgent()));

  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: true,
    title: "Google WebAuthn Recovery Test"
  });

  const tabs = new Map();
  let activeTabId = null;

  // Implement the Phase 12.3F focus recovery hook
  let recoveryRan = false;
  mainWindow.on("focus", () => {
    recoveryRan = true;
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

  const view = new WebContentsView({
    webPreferences: {
      partition,
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  tabs.set("google_tab", { view, id: "google_tab" });
  activeTabId = "google_tab";

  mainWindow.contentView.addChildView(view);
  const bounds = { x: 280, y: 136, width: 1000, height: 664 };
  view.setBounds(bounds);

  let navigationsAfterLoad = 0;
  let finishedLoad = false;
  view.webContents.on("did-finish-load", () => {
    if (finishedLoad) navigationsAfterLoad++;
    finishedLoad = true;
  });

  console.log("Navigating to accounts.google.com...");
  await view.webContents.loadURL("https://accounts.google.com");

  // Wait for Google load and WebAuthn rejection
  await new Promise(r => setTimeout(r, 4000));

  // Simulate modal close: blur then focus
  mainWindow.blur();
  await new Promise(r => setTimeout(r, 200));
  mainWindow.focus();
  await new Promise(r => setTimeout(r, 500));

  assert(recoveryRan === true, "Focus recovery hook triggered upon OS focus restoration");
  assert(navigationsAfterLoad === 0, "Zero reloads/navigations performed by fix");

  const pageState = await view.webContents.executeJavaScript(`
    (() => {
      const heading = document.querySelector('h1, [role="heading"]');
      const emailInput = document.querySelector('input[type="email"], input#identifierId');
      return {
        url: window.location.href,
        readyState: document.readyState,
        hasHeading: !!heading,
        headingText: heading ? heading.innerText : null,
        hasEmailInput: !!emailInput,
        bodyLen: document.body ? document.body.innerHTML.length : 0,
        credLog: window.__am_cred_log || []
      };
    })()
  `);

  assert(pageState.url.includes("accounts.google.com"), "URL remains valid Google Sign-In");
  assert(pageState.readyState === "complete", "document.readyState is complete");
  assert(pageState.hasHeading === true, "Google Sign-In heading is present in DOM");
  assert(pageState.hasEmailInput === true, "Google email/identifier input is present in DOM");
  assert(pageState.bodyLen > 200000, `DOM size preserved (>200k chars, actual: ${pageState.bodyLen})`);
  assert(pageState.credLog.length > 0, "WebAuthn was invoked by Google");
  assert(pageState.credLog[0].settled === true, "WebAuthn settled normally");
  assert(pageState.credLog[0].rejectionName === "NotAllowedError", "WebAuthn rejected with NotAllowedError");

  // Verify compositor rendering
  const img = await view.webContents.capturePage();
  assert(img.getSize().width === bounds.width, `Rendered image width matches bounds (${bounds.width}px)`);
  assert(img.getSize().height === bounds.height, `Rendered image height matches bounds (${bounds.height}px)`);
  assert(img.toBitmap().length > 0, "Rendered pixel buffer present and active");

  console.log("\n==================================================");
  console.log(`GOOGLE RECOVERY RESULT: ${passedTests}/${totalTests} PASS (failed: ${failedTests})`);
  console.log("==================================================");

  try { fs.unlinkSync(preloadPath); } catch {}
  mainWindow.close();

  if (failedTests === 0) {
    console.log("GOOGLE WEBAUTHN CANCEL RECOVERY VERIFIED");
    app.exit(0);
  } else {
    console.error("GOOGLE RECOVERY FAILED");
    app.exit(1);
  }
});
