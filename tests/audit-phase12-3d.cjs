/**
 * Phase 12.3D — WebAuthn Mitigation & Permissions-Policy Audit Harness
 * 
 * Comprehensive audit testing:
 * 1. Permissions-Policy semantics (conditional vs explicit get behavior under policy)
 * 2. Google document identity (URL, pathname, resourceType, headers, existing Permissions-Policy)
 * 3. Narrow policy test on Google identifier page
 * 4. Google auth flow document lifecycle (SPA vs Multi-document navigation)
 * 5. Local controlled multi-document test (Doc1 with policy -> Doc2 without policy)
 * 6. Electron session.webRequest safety & extension isolation
 */

const { app, BrowserWindow, session } = require("electron");
const http = require("http");
const path = require("path");
const fs = require("fs");

const auditResults = {
  step0_flag_reverted: false,
  step1_semantics: {},
  step2_google_headers: {},
  step3_document_identity: {},
  step4_narrow_policy_test: {},
  step5_google_lifecycle: {},
  step6_controlled_navigation: {},
  step7_webrequest_safety: {}
};

// Check main.ts for Phase 12.3C flag
try {
  const mainContent = fs.readFileSync(path.join(__dirname, "../desktop/electron/main.ts"), "utf8");
  auditResults.step0_flag_reverted = !mainContent.includes("WebAuthenticationConditionalUI");
} catch (e) {
  auditResults.step0_flag_reverted = false;
}

app.on("window-all-closed", (e) => {
  if (e) e.preventDefault();
});

app.whenReady().then(async () => {
  console.log("==================================================");
  console.log("PHASE 12.3D — WEBAUTHN MITIGATION & POLICY AUDIT");
  console.log(`Electron: ${process.versions.electron} | Chrome: ${process.versions.chrome}`);
  console.log("==================================================\n");

  // ---------------------------------------------------------------
  // PART 1: Local HTTP Server for Controlled Semantic & Navigation Tests
  // ---------------------------------------------------------------
  let localServer;
  const localPort = 38473;
  
  await new Promise((resolve) => {
    localServer = http.createServer((req, res) => {
      const url = req.url || "/";
      
      if (url === "/doc1-restricted") {
        // Document 1 with restrictive Permissions-Policy
        res.writeHead(200, {
          "Content-Type": "text/html",
          "Permissions-Policy": "publickey-credentials-get=()"
        });
        res.end(`<!DOCTYPE html>
<html>
<head><title>Doc 1 Restricted</title></head>
<body>
  <h1>Doc 1 Restricted</h1>
  <a id="nav-doc2" href="/doc2-unrestricted">Go to Doc 2</a>
</body>
</html>`);
      } else if (url === "/doc2-unrestricted") {
        // Document 2 without restrictive Permissions-Policy
        res.writeHead(200, {
          "Content-Type": "text/html"
        });
        res.end(`<!DOCTYPE html>
<html>
<head><title>Doc 2 Unrestricted</title></head>
<body>
  <h1>Doc 2 Unrestricted</h1>
</body>
</html>`);
      } else {
        res.writeHead(404);
        res.end("Not Found");
      }
    });

    localServer.listen(localPort, "127.0.0.1", () => {
      console.log(`[local-server] Listening on http://127.0.0.1:${localPort}`);
      resolve();
    });
  });

  // ---------------------------------------------------------------
  // TEST 1: Permissions-Policy Semantics (Conditional vs Explicit)
  // ---------------------------------------------------------------
  console.log("\n--- TEST 1: Permissions-Policy Semantics ---");
  try {
    const sesSemantics = session.fromPartition("persist:p123d_semantics_v2");
    const winSemantics = new BrowserWindow({
      show: false,
      webPreferences: {
        partition: "persist:p123d_semantics_v2",
        contextIsolation: false,
        nodeIntegration: false,
        sandbox: false
      }
    });

    await winSemantics.loadURL(`http://127.0.0.1:${localPort}/doc1-restricted`);

    const semanticsResult = await winSemantics.webContents.executeJavaScript(`
      (async () => {
        const out = {};
        const challenge = new Uint8Array(32);

        // Test A: Conditional get
        try {
          await navigator.credentials.get({
            mediation: "conditional",
            publicKey: {
              challenge,
              timeout: 1000,
              rpId: "localhost",
              allowCredentials: []
            }
          });
          out.conditional = { status: "resolved" };
        } catch (e) {
          out.conditional = { status: "rejected", name: e.name, message: e.message };
        }

        // Test B: Explicit get
        try {
          await navigator.credentials.get({
            publicKey: {
              challenge,
              timeout: 1000,
              rpId: "localhost",
              allowCredentials: [],
              userVerification: "preferred"
            }
          });
          out.explicit = { status: "resolved" };
        } catch (e) {
          out.explicit = { status: "rejected", name: e.name, message: e.message };
        }

        // Test C: isConditionalMediationAvailable
        try {
          out.isConditionalMediationAvailable = typeof PublicKeyCredential.isConditionalMediationAvailable === 'function'
            ? await PublicKeyCredential.isConditionalMediationAvailable()
            : 'missing';
        } catch (e) {
          out.isConditionalMediationAvailable = { error: e.name };
        }

        return out;
      })()
    `);

    console.log("Semantics with Permissions-Policy: publickey-credentials-get=():");
    console.log(JSON.stringify(semanticsResult, null, 2));
    auditResults.step1_semantics = semanticsResult;

    // ---------------------------------------------------------------
    // TEST 2: Local Controlled Multi-Document Navigation Test (on same window)
    // ---------------------------------------------------------------
    console.log("\n--- TEST 2: Local Controlled Multi-Document Navigation ---");
    // Check Doc 1 (already on doc1-restricted)
    const doc1Check = await winSemantics.webContents.executeJavaScript(`
      (async () => {
        try {
          await navigator.credentials.get({
            publicKey: { challenge: new Uint8Array(32), timeout: 500, rpId: "localhost" }
          });
          return { status: "resolved" };
        } catch (e) {
          return { status: "rejected", name: e.name, message: e.message };
        }
      })()
    `);

    // Navigate to Doc 2 (Unrestricted)
    await winSemantics.loadURL(`http://127.0.0.1:${localPort}/doc2-unrestricted`);
    const doc2Check = await winSemantics.webContents.executeJavaScript(`
      (async () => {
        try {
          await navigator.credentials.get({
            publicKey: { challenge: new Uint8Array(32), timeout: 500, rpId: "localhost" }
          });
          return { status: "resolved" };
        } catch (e) {
          return { status: "rejected", name: e.name, message: e.message };
        }
      })()
    `);

    console.log("Doc 1 (restricted) result:", doc1Check);
    console.log("Doc 2 (unrestricted) result:", doc2Check);
    
    // In doc2, WebAuthn gets past the permissions policy check and either reaches
    // the OS WebAuthn subsystem (throws NotAllowedError / SecurityError from OS authenticator timeout/not found)
    // or throws because rpId is localhost (SecurityError: The relying party ID is not a registrable domain suffix...)
    const isDoc1BlockedByPolicy = doc1Check.name === "NotAllowedError" && doc1Check.message.includes("publickey-credentials-get");
    const isDoc2UnblockedByPolicy = !doc2Check.message || !doc2Check.message.includes("publickey-credentials-get");

    auditResults.step6_controlled_navigation = {
      doc1_restricted: doc1Check,
      doc2_unrestricted: doc2Check,
      doc1_blocked_by_policy: isDoc1BlockedByPolicy,
      doc2_unblocked_by_policy: isDoc2UnblockedByPolicy,
      webauthn_restored_on_new_document: isDoc1BlockedByPolicy && isDoc2UnblockedByPolicy
    };

    winSemantics.destroy();
  } catch (err) {
    console.error("Error in Test 1 / 2:", err);
    auditResults.step1_semantics = { error: err.message };
    auditResults.step6_controlled_navigation = { error: err.message };
  }

  // ---------------------------------------------------------------
  // TEST 3: Inspect Real Google Document Identity & Existing Headers
  // ---------------------------------------------------------------
  console.log("\n--- TEST 3: Inspect Google Sign-in Identity & Headers ---");
  const sesGoogleInspect = session.fromPartition("persist:p123d_google_inspect");
  // Clean UA
  const inspectUa = sesGoogleInspect.getUserAgent()
    .replace(/Electron\/\S+\s?/, "")
    .replace(/account-manager\/\S+\s?/, "")
    .replace(/ai-workspace-manager\/\S+\s?/, "");
  sesGoogleInspect.setUserAgent(inspectUa);

  const googleRequests = [];
  sesGoogleInspect.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.includes("accounts.google.com")) {
      googleRequests.push({
        url: details.url,
        resourceType: details.resourceType,
        statusCode: details.statusCode,
        responseHeaders: details.responseHeaders
      });
    }
    callback({});
  });

  const winGoogleInspect = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "persist:p123d_google_inspect",
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false
    }
  });

  try {
    await winGoogleInspect.loadURL("https://accounts.google.com");
  } catch (e) {}

  await new Promise(r => setTimeout(r, 4500));

  const finalUrl = winGoogleInspect.webContents.getURL();
  console.log("Google initial load final URL:", finalUrl);

  // Find main frame responses
  const mainFrameResponses = googleRequests.filter(r => r.resourceType === "mainFrame");
  console.log(`Found ${mainFrameResponses.length} mainFrame requests during Google load:`);
  
  for (const mf of mainFrameResponses) {
    const u = new URL(mf.url);
    console.log(`- Status: ${mf.statusCode} | URL: ${u.origin}${u.pathname}`);
    const headers = mf.responseHeaders || {};
    const permPolicy = headers["permissions-policy"] || headers["Permissions-Policy"];
    const featPolicy = headers["feature-policy"] || headers["Feature-Policy"];
    console.log(`  Permissions-Policy: ${JSON.stringify(permPolicy)}`);
    console.log(`  Feature-Policy: ${JSON.stringify(featPolicy)}`);
  }

  auditResults.step2_google_headers = {
    mainFrameCount: mainFrameResponses.length,
    responses: mainFrameResponses.map(r => ({
      url: r.url,
      statusCode: r.statusCode,
      permissionsPolicy: r.responseHeaders["permissions-policy"] || r.responseHeaders["Permissions-Policy"] || null,
      featurePolicy: r.responseHeaders["feature-policy"] || r.responseHeaders["Feature-Policy"] || null
    }))
  };

  try {
    const parsedFinalUrl = new URL(finalUrl);
    auditResults.step3_document_identity = {
      finalUrl: finalUrl,
      hostname: parsedFinalUrl.hostname,
      pathname: parsedFinalUrl.pathname,
      search: parsedFinalUrl.search.substring(0, 100) + "..."
    };
  } catch (e) {
    auditResults.step3_document_identity = { finalUrl };
  }

  winGoogleInspect.destroy();

  // ---------------------------------------------------------------
  // TEST 4: Narrow Initial-Document Policy Interception on Google
  // ---------------------------------------------------------------
  console.log("\n--- TEST 4: Narrow Initial-Document Policy Interception on Google ---");
  const sesGoogleNarrow = session.fromPartition("persist:p123d_google_narrow");
  sesGoogleNarrow.setUserAgent(inspectUa);

  let interceptedCount = 0;
  let existingHeaderFound = null;

  sesGoogleNarrow.webRequest.onHeadersReceived({
    urls: ["https://accounts.google.com/*"]
  }, (details, callback) => {
    if (details.resourceType === "mainFrame") {
      const reqUrl = new URL(details.url);
      // Target only the verified identifier document
      if (reqUrl.pathname.includes("/signin/identifier") || reqUrl.pathname.includes("/ServiceLogin") || reqUrl.pathname.includes("/v3/signin")) {
        interceptedCount++;
        const headers = details.responseHeaders || {};
        
        // Audit existing Permissions-Policy
        const headerKey = Object.keys(headers).find(k => k.toLowerCase() === "permissions-policy") || "Permissions-Policy";
        existingHeaderFound = headers[headerKey] ? [...headers[headerKey]] : null;
        
        // Preserve existing directives and append/inject publickey-credentials-get=()
        let newDirective = "publickey-credentials-get=()";
        if (existingHeaderFound && existingHeaderFound.length > 0) {
          headers[headerKey] = [existingHeaderFound.join(", ") + ", " + newDirective];
        } else {
          headers[headerKey] = [newDirective];
        }

        console.log(`[interceptor] Applied narrow policy to ${reqUrl.pathname}. Header:`, headers[headerKey]);
        callback({ responseHeaders: headers });
        return;
      }
    }
    callback({});
  });

  // Preload to instrument calls on Google signin page
  const preloadSrc = `
    window.__am_audit = {
      credCalls: [],
      docLoaded: true
    };
    try {
      const origGet = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = async function(opts) {
        const entry = {
          time: Date.now(),
          mediation: opts && opts.mediation,
          hasPublicKey: !!(opts && opts.publicKey),
          rpId: opts && opts.publicKey && opts.publicKey.rpId
        };
        try {
          const res = await origGet(opts);
          entry.result = "resolved";
          window.__am_audit.credCalls.push(entry);
          return res;
        } catch (e) {
          entry.result = "rejected";
          entry.errorName = e.name;
          entry.errorMessage = e.message;
          window.__am_audit.credCalls.push(entry);
          throw e;
        }
      };
    } catch (e) {}
  `;
  const preloadNarrowPath = path.join(__dirname, "p123d-preload-narrow.cjs");
  fs.writeFileSync(preloadNarrowPath, preloadSrc, "utf8");

  const winNarrow = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "persist:p123d_google_narrow",
      preload: preloadNarrowPath,
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false
    }
  });

  try {
    await winNarrow.loadURL("https://accounts.google.com");
  } catch (e) {}

  await new Promise(r => setTimeout(r, 4500));

  const pageState = await winNarrow.webContents.executeJavaScript(`
    (() => {
      const emailInput = document.querySelector('input[type="email"]') || document.querySelector('input#identifierId');
      return {
        url: window.location.href,
        hasEmailInput: !!emailInput,
        inputVisible: emailInput ? emailInput.offsetParent !== null : false,
        audit: window.__am_audit || {}
      };
    })()
  `);

  console.log("Narrow policy page test state:");
  console.log("- Intercepted count:", interceptedCount);
  console.log("- Has email input:", pageState.hasEmailInput);
  console.log("- Input visible:", pageState.inputVisible);
  console.log("- Intercepted cred calls:", JSON.stringify(pageState.audit.credCalls, null, 2));

  auditResults.step4_narrow_policy_test = {
    interceptedCount,
    existingGoogleHeader: existingHeaderFound,
    hasEmailInput: pageState.hasEmailInput,
    inputVisible: pageState.inputVisible,
    credCalls: pageState.audit.credCalls
  };

  winNarrow.destroy();
  try { fs.unlinkSync(preloadNarrowPath); } catch (e) {}

  // ---------------------------------------------------------------
  // TEST 5: Google Auth Flow Document Lifecycle (SPA vs Document Navigation)
  // ---------------------------------------------------------------
  console.log("\n--- TEST 5: Google Auth Flow Lifecycle (SPA vs Document) ---");
  const sesLifecycle = session.fromPartition("persist:p123d_lifecycle");
  sesLifecycle.setUserAgent(inspectUa);

  const navigationEvents = [];
  const winLifecycle = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "persist:p123d_lifecycle",
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false
    }
  });

  winLifecycle.webContents.on("did-start-navigation", (event, url, isInPlace, isMainFrame) => {
    navigationEvents.push({ event: "did-start-navigation", url, isInPlace, isMainFrame, time: Date.now() });
  });
  winLifecycle.webContents.on("did-navigate", (event, url, httpResponseCode) => {
    navigationEvents.push({ event: "did-navigate", url, httpResponseCode, time: Date.now() });
  });
  winLifecycle.webContents.on("did-navigate-in-page", (event, url, isMainFrame) => {
    navigationEvents.push({ event: "did-navigate-in-page", url, isMainFrame, time: Date.now() });
  });

  try {
    await winLifecycle.loadURL("https://accounts.google.com");
  } catch (e) {}

  await new Promise(r => setTimeout(r, 3000));

  // Now simulate typing a dummy identifier and clicking Next
  console.log("Simulating identifier submission (dummy email) to observe navigation behavior...");
  const submitResult = await winLifecycle.webContents.executeJavaScript(`
    (async () => {
      const emailInput = document.querySelector('input[type="email"]') || document.querySelector('input#identifierId');
      if (!emailInput) return { error: "no_input" };
      
      emailInput.value = "audit-test-account-12345@gmail.com";
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
      emailInput.dispatchEvent(new Event('change', { bubbles: true }));
      
      // Look for Next button
      const buttons = Array.from(document.querySelectorAll('button'));
      const nextBtn = document.querySelector('#identifierNext') || 
                      buttons.find(b => b.textContent && b.textContent.includes('Next')) ||
                      buttons.find(b => b.textContent && b.textContent.includes('Berikutnya'));
      
      if (nextBtn) {
        nextBtn.click();
        return { clicked: true, btnText: nextBtn.textContent?.trim() };
      }
      return { clicked: false, buttons: buttons.map(b => b.textContent?.trim()) };
    })()
  `);
  console.log("Submit attempt result:", submitResult);

  // Wait 4 seconds to observe navigation
  await new Promise(r => setTimeout(r, 4000));

  console.log(`Recorded ${navigationEvents.length} navigation events:`);
  for (const n of navigationEvents) {
    console.log(`- [${n.event}] ${n.url} (inPlace: ${n.isInPlace}, mainFrame: ${n.isMainFrame})`);
  }

  // Check if document was refreshed or is the same JS context
  const lifecycleDocCheck = await winLifecycle.webContents.executeJavaScript(`
    ({
      currentUrl: window.location.href,
      readyState: document.readyState
    })
  `);
  console.log("Current page state after next:", lifecycleDocCheck);

  auditResults.step5_google_lifecycle = {
    submitResult,
    navigationEvents,
    afterState: lifecycleDocCheck
  };

  winLifecycle.destroy();

  // ---------------------------------------------------------------
  // TEST 6: onHeadersReceived Safety & Extension Isolation
  // ---------------------------------------------------------------
  console.log("\n--- TEST 6: onHeadersReceived Safety Audit ---");
  const sesA = session.fromPartition("persist:p123d_account_a");
  const sesB = session.fromPartition("persist:p123d_account_b");
  const sesDef = session.defaultSession;

  let aCalled = 0;
  let bCalled = 0;
  let defCalled = 0;

  sesA.webRequest.onHeadersReceived((details, cb) => { aCalled++; cb({}); });
  sesB.webRequest.onHeadersReceived((details, cb) => { bCalled++; cb({}); });
  sesDef.webRequest.onHeadersReceived((details, cb) => { defCalled++; cb({}); });

  // Multiple listeners test on same session
  let listener1Ran = false;
  let listener2Ran = false;
  const sesMulti = session.fromPartition("persist:p123d_multi_test");
  sesMulti.webRequest.onHeadersReceived((d, cb) => {
    listener1Ran = true;
    cb({});
  });
  sesMulti.webRequest.onHeadersReceived((d, cb) => {
    listener2Ran = true;
    cb({});
  });

  const winMulti = new BrowserWindow({ show: false, webPreferences: { partition: "persist:p123d_multi_test" } });
  await winMulti.loadURL(`http://127.0.0.1:${localPort}/doc2-unrestricted`);
  winMulti.destroy();

  // Test account isolation
  const winA = new BrowserWindow({ show: false, webPreferences: { partition: "persist:p123d_account_a" } });
  await winA.loadURL(`http://127.0.0.1:${localPort}/doc2-unrestricted`);
  winA.destroy();

  auditResults.step7_webrequest_safety = {
    sesA_called: aCalled > 0,
    sesB_called: bCalled > 0,
    sesDef_called: defCalled > 0,
    listener1_ran: listener1Ran,
    listener2_ran: listener2Ran,
    multi_listener_replaces_previous: listener2Ran && !listener1Ran,
    session_independent: aCalled > 0 && bCalled === 0 && defCalled === 0
  };
  console.log("WebRequest safety audit:", auditResults.step7_webrequest_safety);

  // Close local server
  localServer.close();

  // Save audit results
  const outPath = path.join(__dirname, "p123d-audit-results.json");
  fs.writeFileSync(outPath, JSON.stringify(auditResults, null, 2), "utf8");
  console.log(`\nAudit results written to: ${outPath}`);

  app.exit(0);
});
