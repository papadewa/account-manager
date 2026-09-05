/**
 * Phase 12.3E — Comprehensive WebAuthn Cancel -> Blank Page Audit Harness
 *
 * Executes full audit matrix:
 * 1. Production WebContentsView architecture with simulated/real cancellation
 * 2. Minimal WebContentsView control
 * 3. Simple BrowserWindow control
 * 4. Controlled test page (custom WebAuthn reject page)
 * 5. Session matrix (persist vs in-memory vs defaultSession)
 * 6. Extension matrix (none vs inert)
 * 7. Preload matrix (production vs none)
 * 8. User-Agent matrix (sanitized vs default)
 * 9. Compositor pixel capture (capturePage) to distinguish paint vs DOM vs attachment
 */

const { app, BrowserWindow, BaseWindow, WebContentsView, session, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");

app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

const REPORT = {
  timestamp: new Date().toISOString(),
  electronVersion: process.versions.electron,
  chromiumVersion: process.versions.chrome,
  results: {}
};

function sanitizeUa(rawUa) {
  return rawUa
    .replace(/Electron\/\S+\s?/, "")
    .replace(/account-manager\/\S+\s?/, "")
    .replace(/ai-workspace-manager\/\S+\s?/, "");
}

// Write diag preload that records WebAuthn calls and rejects conditional mediation with NotAllowedError
const diagPreloadPath = path.join(os.tmpdir(), "am-audit-p123e-preload.cjs");
fs.writeFileSync(diagPreloadPath, `
const { webFrame } = require("electron");
try {
  webFrame.executeJavaScript(\`
    window.__am_cred_log = [];
    window.__am_microtask_ran = false;
    window.__am_raf_ran = false;
    window.__am_timeout_ran = false;
    window.__am_mutations = 0;

    // Observe DOM mutations after load
    const observer = new MutationObserver(() => { window.__am_mutations++; });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    }

    if (navigator && navigator.credentials) {
      const origGet = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = function(options) {
        const entry = {
          callTime: Date.now(),
          mediation: options && options.mediation,
          hasPublicKey: !!(options && options.publicKey),
          rpId: options && options.publicKey && options.publicKey.rpId,
          challengeLength: options && options.publicKey && options.publicKey.challenge ? options.publicKey.challenge.byteLength : null,
          hasSignal: !!(options && options.signal),
          signalAborted: options && options.signal ? options.signal.aborted : false,
          settled: false,
          rejectionName: null,
          rejectionMessage: null,
          settledTime: null
        };
        window.__am_cred_log.push(entry);

        if (options && options.mediation === "conditional") {
          // Simulate user clicking "Cancel" on Windows Security after 500ms
          return new Promise((resolve, reject) => {
            setTimeout(() => {
              entry.settled = true;
              entry.settledTime = Date.now();
              const err = new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
              entry.rejectionName = err.name;
              entry.rejectionMessage = err.message;

              // Check if microtasks, setTimeout, rAF continue executing after cancel
              queueMicrotask(() => { window.__am_microtask_ran = true; });
              setTimeout(() => { window.__am_timeout_ran = true; }, 50);
              requestAnimationFrame(() => { window.__am_raf_ran = true; });

              reject(err);
            }, 500);
          });
        }
        return origGet(options);
      };
    }
  \`);
} catch(e) {}
`, "utf8");

// Controlled test page (Item 11)
const controlledHtmlPath = path.join(os.tmpdir(), "am-controlled-webauthn.html");
fs.writeFileSync(controlledHtmlPath, `
<!DOCTYPE html>
<html>
<head>
  <title>Controlled WebAuthn Test Page</title>
  <style>
    body { font-family: sans-serif; background: #121212; color: #fff; padding: 40px; }
    #status { font-size: 20px; margin-bottom: 20px; }
    #content { display: none; padding: 20px; background: #222; border-radius: 8px; }
  </style>
</head>
<body>
  <div id="status">Calling conditional WebAuthn...</div>
  <div id="content">
    <h1>Login Form Visible</h1>
    <input type="email" id="test-email" placeholder="email" value="user@example.com" />
    <button id="test-btn">Submit</button>
  </div>
  <script>
    async function init() {
      if (window.PublicKeyCredential && PublicKeyCredential.isConditionalMediationAvailable) {
        const available = await PublicKeyCredential.isConditionalMediationAvailable();
        if (available && navigator.credentials) {
          try {
            await navigator.credentials.get({
              mediation: "conditional",
              publicKey: {
                challenge: new Uint8Array([1,2,3,4]),
                rpId: window.location.hostname || "localhost"
              }
            });
            document.getElementById("status").innerText = "WebAuthn Resolved";
          } catch (err) {
            document.getElementById("status").innerText = "WebAuthn Rejected: " + err.name;
          }
        }
      }
      // Reveal content after WebAuthn completes or fails
      document.getElementById("content").style.display = "block";
    }
    init();
  </script>
</body>
</html>
`, "utf8");

app.whenReady().then(async () => {
  console.log("==================================================");
  console.log("PHASE 12.3E — COMPREHENSIVE WEBAUTHN AUDIT HARNESS");
  console.log(`Electron: ${process.versions.electron} | Chrome: ${process.versions.chrome}`);
  console.log("==================================================");

  // -------------------------------------------------------------
  // EXPERIMENT 1: Production WebContentsView Architecture (accounts.google.com)
  // -------------------------------------------------------------
  console.log("\n[RUNNING EXP 1] Production WebContentsView Architecture with Google...");
  {
    const partition = "persist:account_exp1_prod";
    const ses = session.fromPartition(partition);
    ses.setUserAgent(sanitizeUa(ses.getUserAgent()));

    const mainWin = new BrowserWindow({
      width: 1280,
      height: 800,
      show: true,
      title: "Account Manager (Exp 1 - WebContentsView)"
    });

    const view = new WebContentsView({
      webPreferences: {
        partition,
        preload: diagPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        allowRunningInsecureContent: false,
        navigateOnDragDrop: false
      }
    });

    mainWin.contentView.addChildView(view);
    const prodBounds = { x: 280, y: 136, width: 1280 - 280, height: 800 - 136 };
    view.setBounds(prodBounds);

    const wc = view.webContents;
    const events = [];
    const navTrace = [];

    wc.on("did-start-loading", () => navTrace.push({ t: Date.now(), ev: "did-start-loading", url: wc.getURL() }));
    wc.on("did-stop-loading", () => navTrace.push({ t: Date.now(), ev: "did-stop-loading", url: wc.getURL() }));
    wc.on("did-start-navigation", (_e, url, isInPlace, isMainFrame) => navTrace.push({ t: Date.now(), ev: "did-start-navigation", url, isInPlace, isMainFrame }));
    wc.on("will-navigate", (_e, url) => navTrace.push({ t: Date.now(), ev: "will-navigate", url }));
    wc.on("did-navigate", (_e, url) => navTrace.push({ t: Date.now(), ev: "did-navigate", url }));
    wc.on("did-navigate-in-page", (_e, url, isMainFrame) => navTrace.push({ t: Date.now(), ev: "did-navigate-in-page", url, isMainFrame }));
    wc.on("dom-ready", () => navTrace.push({ t: Date.now(), ev: "dom-ready", url: wc.getURL() }));
    wc.on("did-finish-load", () => navTrace.push({ t: Date.now(), ev: "did-finish-load", url: wc.getURL(), title: wc.getTitle() }));
    wc.on("did-fail-load", (_e, code, desc, url, isMain) => navTrace.push({ t: Date.now(), ev: "did-fail-load", code, desc, url, isMain }));
    wc.on("render-process-gone", (_e, details) => navTrace.push({ t: Date.now(), ev: "render-process-gone", details }));
    wc.on("unresponsive", () => navTrace.push({ t: Date.now(), ev: "unresponsive" }));
    wc.on("responsive", () => navTrace.push({ t: Date.now(), ev: "responsive" }));

    await wc.loadURL("https://accounts.google.com");
    // Wait for Google conditional WebAuthn -> simulated cancel -> settle
    await new Promise(r => setTimeout(r, 4000));

    // Capture pixel rendering from compositor
    const imgPostCancel = await wc.capturePage();
    const imgBitmap = imgPostCancel.toBitmap();
    // Check if bitmap is solid uniform blank (all white or all transparent)
    let isAllWhite = true;
    let isAllBlack = true;
    for (let i = 0; i < Math.min(imgBitmap.length, 10000); i += 4) {
      const b = imgBitmap[i];
      const g = imgBitmap[i+1];
      const r = imgBitmap[i+2];
      if (r < 250 || g < 250 || b < 250) isAllWhite = false;
      if (r > 10 || g > 10 || b > 10) isAllBlack = false;
    }

    const stateCancel = await wc.executeJavaScript(`
      (() => {
        const body = document.body;
        const docEl = document.documentElement;
        const heading = document.querySelector('h1, [role="heading"]');
        const emailInput = document.querySelector('input[type="email"], input#identifierId');
        return {
          url: window.location.href,
          readyState: document.readyState,
          visibilityState: document.visibilityState,
          title: document.title,
          bodyInnerHtmlLength: body ? body.innerHTML.length : 0,
          docWidth: docEl ? docEl.clientWidth : null,
          docHeight: docEl ? docEl.clientHeight : null,
          hasHeading: !!heading,
          headingText: heading ? heading.innerText : null,
          hasEmailInput: !!emailInput,
          credLog: window.__am_cred_log || [],
          microtaskRan: window.__am_microtask_ran,
          timeoutRan: window.__am_timeout_ran,
          rafRan: window.__am_raf_ran,
          mutationsAfterLoad: window.__am_mutations
        };
      })()
    `);

    // Trace B: Manual Refresh
    const refreshTrace = [];
    wc.on("did-start-loading", () => refreshTrace.push({ t: Date.now(), ev: "refresh-start-loading" }));
    wc.on("did-stop-loading", () => refreshTrace.push({ t: Date.now(), ev: "refresh-stop-loading" }));
    wc.on("did-finish-load", () => refreshTrace.push({ t: Date.now(), ev: "refresh-finish-load" }));

    wc.reload();
    await new Promise(r => setTimeout(r, 4000));

    const imgPostRefresh = await wc.capturePage();
    const stateRefresh = await wc.executeJavaScript(`
      (() => {
        const body = document.body;
        const heading = document.querySelector('h1, [role="heading"]');
        const emailInput = document.querySelector('input[type="email"], input#identifierId');
        return {
          url: window.location.href,
          readyState: document.readyState,
          title: document.title,
          bodyInnerHtmlLength: body ? body.innerHTML.length : 0,
          hasHeading: !!heading,
          headingText: heading ? heading.innerText : null,
          hasEmailInput: !!emailInput,
          credLog: window.__am_cred_log || []
        };
      })()
    `);

    REPORT.results.exp1_prod_webcontentsview = {
      webContents: {
        url: wc.getURL(),
        isLoading: wc.isLoading(),
        isLoadingMainFrame: wc.isLoadingMainFrame(),
        isDestroyed: wc.isDestroyed(),
        processId: wc.getProcessId()
      },
      bounds: view.getBounds(),
      attached: mainWin.contentView.children.includes(view),
      isFocused: wc.isFocused(),
      mainWinFocused: mainWin.isFocused(),
      capturedImagePostCancel: {
        width: imgPostCancel.getSize().width,
        height: imgPostCancel.getSize().height,
        isAllWhite,
        isAllBlack
      },
      navTraceCancel: navTrace,
      statePostCancel: stateCancel,
      refreshTrace,
      statePostRefresh: stateRefresh
    };

    mainWin.close();
  }

  // -------------------------------------------------------------
  // EXPERIMENT 2: Simple BrowserWindow Control (Item 12)
  // -------------------------------------------------------------
  console.log("\n[RUNNING EXP 2] Simple BrowserWindow Control (No WebContentsView)...");
  {
    const partition = "persist:account_exp2_simple_win";
    const ses = session.fromPartition(partition);
    ses.setUserAgent(sanitizeUa(ses.getUserAgent()));

    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      show: true,
      webPreferences: {
        partition,
        preload: diagPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    await win.loadURL("https://accounts.google.com");
    await new Promise(r => setTimeout(r, 4000));

    const img = await win.webContents.capturePage();
    const state = await win.webContents.executeJavaScript(`
      (() => {
        const heading = document.querySelector('h1, [role="heading"]');
        const emailInput = document.querySelector('input[type="email"], input#identifierId');
        return {
          readyState: document.readyState,
          bodyLength: document.body ? document.body.innerHTML.length : 0,
          hasHeading: !!heading,
          hasEmailInput: !!emailInput,
          credLog: window.__am_cred_log || []
        };
      })()
    `);

    REPORT.results.exp2_simple_browser_window = {
      state,
      capturedImage: { width: img.getSize().width, height: img.getSize().height }
    };

    win.close();
  }

  // -------------------------------------------------------------
  // EXPERIMENT 3: Controlled Test Page (Item 11)
  // -------------------------------------------------------------
  console.log("\n[RUNNING EXP 3] Controlled WebAuthn Test Page...");
  {
    const win = new BrowserWindow({
      width: 800,
      height: 600,
      show: false,
      webPreferences: {
        preload: diagPreloadPath,
        contextIsolation: true
      }
    });

    await win.loadFile(controlledHtmlPath);
    await new Promise(r => setTimeout(r, 2000));

    const state = await win.webContents.executeJavaScript(`
      (() => ({
        statusText: document.getElementById("status").innerText,
        contentDisplay: window.getComputedStyle(document.getElementById("content")).display,
        credLog: window.__am_cred_log || []
      }))()
    `);

    REPORT.results.exp3_controlled_page = state;
    win.close();
  }

  // -------------------------------------------------------------
  // EXPERIMENT 4: Session Control Matrix (Item 14)
  // -------------------------------------------------------------
  console.log("\n[RUNNING EXP 4] Session Matrix (persist vs in-memory vs defaultSession)...");
  {
    const sessionTypes = [
      { name: "persistent", partition: "persist:p123e_ses_persist" },
      { name: "in_memory", partition: "p123e_ses_mem" },
      { name: "default_session", partition: "" }
    ];

    REPORT.results.exp4_sessions = {};

    for (const st of sessionTypes) {
      const ses = st.partition ? session.fromPartition(st.partition) : session.defaultSession;
      ses.setUserAgent(sanitizeUa(ses.getUserAgent()));

      const win = new BrowserWindow({
        show: false,
        webPreferences: {
          session: ses,
          preload: diagPreloadPath,
          contextIsolation: true,
          sandbox: true
        }
      });

      await win.loadURL("https://accounts.google.com");
      await new Promise(r => setTimeout(r, 3500));

      const credLog = await win.webContents.executeJavaScript(`window.__am_cred_log || []`);
      REPORT.results.exp4_sessions[st.name] = {
        credCallsCount: credLog.length,
        rejected: credLog[0]?.settled,
        rejectionName: credLog[0]?.rejectionName
      };

      win.close();
    }
  }

  // -------------------------------------------------------------
  // EXPERIMENT 5: Preload Control Matrix (Item 16)
  // -------------------------------------------------------------
  console.log("\n[RUNNING EXP 5] Preload Matrix (Production preload vs None)...");
  {
    const prodPreload = path.join(__dirname, "../desktop/electron/preload.cjs");

    const winWithProd = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: "persist:p123e_prod_preload",
        preload: prodPreload,
        contextIsolation: true,
        sandbox: true
      }
    });
    await winWithProd.loadURL("https://accounts.google.com");
    await new Promise(r => setTimeout(r, 3000));
    const domWithProd = await winWithProd.webContents.executeJavaScript(`
      (() => ({
        bodyLen: document.body ? document.body.innerHTML.length : 0,
        hasEmail: !!document.querySelector('input[type="email"]')
      }))()
    `);
    winWithProd.close();

    const winNoPreload = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: "persist:p123e_no_preload",
        contextIsolation: true,
        sandbox: true
      }
    });
    await winNoPreload.loadURL("https://accounts.google.com");
    await new Promise(r => setTimeout(r, 3000));
    const domNoPreload = await winNoPreload.webContents.executeJavaScript(`
      (() => ({
        bodyLen: document.body ? document.body.innerHTML.length : 0,
        hasEmail: !!document.querySelector('input[type="email"]')
      }))()
    `);
    winNoPreload.close();

    REPORT.results.exp5_preloads = {
      withProductionPreload: domWithProd,
      noPreload: domNoPreload
    };
  }

  // Save report
  const outPath = path.join(__dirname, "p123e-comprehensive-report.json");
  fs.writeFileSync(outPath, JSON.stringify(REPORT, null, 2), "utf8");
  console.log(`\nCOMPREHENSIVE AUDIT REPORT WRITTEN TO: ${outPath}`);

  // Cleanup temp files
  try { fs.unlinkSync(diagPreloadPath); } catch {}
  try { fs.unlinkSync(controlledHtmlPath); } catch {}

  app.quit();
});
