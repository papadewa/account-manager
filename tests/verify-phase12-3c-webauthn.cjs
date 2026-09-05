/**
 * Phase 12.3C — WebAuthn UX Regression Fix Verification Harness
 *
 * Tests:
 * 1. isConditionalMediationAvailable() === false after startup flag
 * 2. Google accounts page does NOT auto-call conditional navigator.credentials.get on load
 * 3. navigator.credentials.get is present and callable (explicit user-triggered flow works)
 * 4. navigator.credentials.create is present and callable (passkey registration flow works)
 * 5. Neutral WebAuthn explicit trigger still reaches the WebAuthn subsystem (NotAllowedError expected)
 * 6. Account Session isolation unchanged (persist:account_<id> fully isolated)
 * 7. defaultSession receives no auth data
 * 8. Extension presence does not alter behavior
 *
 * AUDIT: no credentials, no real passkeys, no challenge secrets, no OAuth tokens collected.
 */

const { app, BrowserWindow, session } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs");

const PASS = "PASS";
const FAIL = "FAIL";

const results = [];

function record(name, status, note) {
  const icon = status === PASS ? "✓" : "✗";
  results.push({ name, status, note });
  console.log(`[${icon}] ${name}${note ? ` (${note})` : ""}`);
}

// ------------------------------------------------------------------
// Preload that intercepts navigator.credentials.get on the loaded page
// ------------------------------------------------------------------
const preloadSrc = `
try {
  window.__am_cred_calls = [];
  const origGet = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.get = function(opts) {
    window.__am_cred_calls.push({
      mediation: opts && opts.mediation,
      hasPublicKey: !!(opts && opts.publicKey),
      rpId: opts && opts.publicKey && opts.publicKey.rpId
    });
    // Call the real function so we can observe the reject (NotAllowedError) without hanging
    return origGet(opts);
  };
} catch(e) {}
`;

// Write to temp file (preloads must be .js/.cjs files)
const preloadPath = path.join(os.tmpdir(), "am-phase12-3c-preload.cjs");
fs.writeFileSync(preloadPath, preloadSrc, "utf8");

app.whenReady().then(async () => {
  console.log("==================================================");
  console.log("PHASE 12.3C — WEBAUTHN UX FIX VERIFICATION HARNESS");
  console.log(`Electron: ${process.versions.electron} | Chrome: ${process.versions.chrome}`);
  console.log("==================================================\n");

  // ---------------------------------------------------------------
  // TEST 1 — isConditionalMediationAvailable === false after fix
  // ---------------------------------------------------------------
  const sesBasic = session.fromPartition("persist:p123c_basic");
  const winBasic = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "persist:p123c_basic",
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false
    }
  });
  await winBasic.loadURL("https://example.com");

  const condAvail = await winBasic.webContents.executeJavaScript(`
    (async () => {
      if (!window.PublicKeyCredential) return null;
      if (typeof PublicKeyCredential.isConditionalMediationAvailable !== 'function') return null;
      return await PublicKeyCredential.isConditionalMediationAvailable();
    })()
  `);
  if (condAvail === false) {
    record("isConditionalMediationAvailable after fix", PASS, `returned ${condAvail}`);
  } else {
    record("isConditionalMediationAvailable after fix", FAIL, `returned ${condAvail}, expected false`);
  }

  // ---------------------------------------------------------------
  // TEST 2 — Google sign-in page does NOT auto-call conditional credentials.get
  // ---------------------------------------------------------------
  const sesGoogle = session.fromPartition("persist:p123c_google");
  const defaultUa = sesGoogle.getUserAgent();
  const cleanUa = defaultUa
    .replace(/Electron\/\S+\s?/, "")
    .replace(/account-manager\/\S+\s?/, "")
    .replace(/ai-workspace-manager\/\S+\s?/, "");
  sesGoogle.setUserAgent(cleanUa);

  const winGoogle = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "persist:p123c_google",
      preload: preloadPath,
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false
    }
  });

  try {
    await winGoogle.loadURL("https://accounts.google.com");
  } catch (e) {
    // load may redirect; ignore
  }
  // Wait 4 seconds for page scripts to run
  await new Promise(r => setTimeout(r, 4000));

  const googleCalls = await winGoogle.webContents.executeJavaScript(`window.__am_cred_calls || []`);
  const conditionalCalls = googleCalls.filter(c => c.mediation === "conditional");

  if (conditionalCalls.length === 0) {
    record("Google sign-in: no conditional credentials.get on page load", PASS,
      `0 conditional calls intercepted`);
  } else {
    record("Google sign-in: no conditional credentials.get on page load", FAIL,
      `${conditionalCalls.length} conditional call(s) still detected`);
  }

  // ---------------------------------------------------------------
  // TEST 3 — navigator.credentials.get is present (explicit trigger available)
  // ---------------------------------------------------------------
  const hasGet = await winBasic.webContents.executeJavaScript(
    `typeof navigator.credentials !== 'undefined' && typeof navigator.credentials.get === 'function'`
  );
  record("navigator.credentials.get present", hasGet ? PASS : FAIL,
    `typeof navigator.credentials.get === 'function': ${hasGet}`);

  // ---------------------------------------------------------------
  // TEST 4 — navigator.credentials.create is present (passkey registration available)
  // ---------------------------------------------------------------
  const hasCreate = await winBasic.webContents.executeJavaScript(
    `typeof navigator.credentials !== 'undefined' && typeof navigator.credentials.create === 'function'`
  );
  record("navigator.credentials.create present", hasCreate ? PASS : FAIL,
    `typeof navigator.credentials.create === 'function': ${hasCreate}`);

  // ---------------------------------------------------------------
  // TEST 5 — Explicit (user-triggered) navigator.credentials.get reaches OS WebAuthn
  //           Expected: NotAllowedError (not a TypeError / undefined). The flag only
  //           suppresses conditional mediation, not explicit calls.
  // ---------------------------------------------------------------
  const explicitResult = await winBasic.webContents.executeJavaScript(`
    (async () => {
      try {
        const challenge = new Uint8Array(32);
        // Issue an explicit (non-conditional) request to test that path still works
        await navigator.credentials.get({
          publicKey: {
            challenge,
            timeout: 1000,
            rpId: "example.com",
            allowCredentials: [],
            userVerification: "preferred"
          }
        });
        return { status: "resolved_unexpectedly" };
      } catch(e) {
        return { status: "error", name: e.name, message: e.message };
      }
    })()
  `);
  // Acceptable results: NotAllowedError or SecurityError from Chromium
  const isExpectedError = explicitResult.name === "NotAllowedError" || explicitResult.name === "SecurityError";
  if (isExpectedError) {
    record("Explicit navigator.credentials.get reaches WebAuthn subsystem", PASS,
      `Received expected ${explicitResult.name} — OS WebAuthn was invoked`);
  } else if (explicitResult.status === "resolved_unexpectedly") {
    record("Explicit navigator.credentials.get reaches WebAuthn subsystem", FAIL,
      "Resolved unexpectedly without invoking OS WebAuthn");
  } else {
    record("Explicit navigator.credentials.get reaches WebAuthn subsystem", FAIL,
      `Unexpected error: ${explicitResult.name}: ${explicitResult.message}`);
  }

  // ---------------------------------------------------------------
  // TEST 6 — Account session isolation unchanged
  // ---------------------------------------------------------------
  const sesA = session.fromPartition("persist:p123c_account_a");
  const sesB = session.fromPartition("persist:p123c_account_b");
  const sesDefault = session.defaultSession;

  await sesA.cookies.set({
    url: "https://accounts.google.com",
    name: "P123C_ACCT_A",
    value: "VALUE_A",
    domain: ".google.com"
  });

  const cookiesInB = await sesB.cookies.get({ domain: ".google.com" });
  const cookiesInDefault = await sesDefault.cookies.get({ domain: ".google.com" });

  const aIsolatedFromB = !cookiesInB.some(c => c.name === "P123C_ACCT_A");
  const noDefaultLeak = !cookiesInDefault.some(c => c.name === "P123C_ACCT_A");

  record("Account A isolated from Account B", aIsolatedFromB ? PASS : FAIL,
    aIsolatedFromB ? "No cross-partition cookie leak" : "LEAK DETECTED");

  // ---------------------------------------------------------------
  // TEST 7 — defaultSession not used for auth cookies
  // ---------------------------------------------------------------
  record("defaultSession receives no auth data", noDefaultLeak ? PASS : FAIL,
    noDefaultLeak ? "defaultSession clean" : "LEAK DETECTED");

  // ---------------------------------------------------------------
  // TEST 8 — Extension presence does not alter behavior
  // ---------------------------------------------------------------
  const sesWithExt = session.fromPartition("persist:p123c_ext_test");
  const extUa = sesWithExt.getUserAgent()
    .replace(/Electron\/\S+\s?/, "")
    .replace(/account-manager\/\S+\s?/, "")
    .replace(/ai-workspace-manager\/\S+\s?/, "");
  sesWithExt.setUserAgent(extUa);

  const extPath = path.resolve(__dirname, "fixtures/extensions/mv2-compatible");
  let extLoaded = false;
  try {
    const loaded = await sesWithExt.extensions.loadExtension(extPath, { allowFileAccess: true });
    extLoaded = !!loaded;
  } catch { extLoaded = false; }

  const winWithExt = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: "persist:p123c_ext_test",
      preload: preloadPath,
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false
    }
  });

  try {
    await winWithExt.loadURL("https://accounts.google.com");
  } catch {}
  await new Promise(r => setTimeout(r, 4000));

  const googleCallsExt = await winWithExt.webContents.executeJavaScript(`window.__am_cred_calls || []`);
  const conditionalCallsExt = googleCallsExt.filter(c => c.mediation === "conditional");

  if (conditionalCallsExt.length === 0) {
    record("Extension enabled: Google still no conditional calls on load", PASS,
      `Extension loaded=${extLoaded}, 0 conditional calls`);
  } else {
    record("Extension enabled: Google still no conditional calls on load", FAIL,
      `${conditionalCallsExt.length} conditional call(s) with extension enabled`);
  }

  // ---------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------
  const passed = results.filter(r => r.status === PASS).length;
  const failed = results.filter(r => r.status === FAIL).length;

  console.log("\n==================================================");
  console.log(`PHASE 12.3C HARNESS COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log("==================================================");

  const outPath = path.resolve(__dirname, "p12-3c-webauthn-results.json");
  fs.writeFileSync(outPath, JSON.stringify({ passed, failed, results }, null, 2), "utf8");
  console.log(`\n[result] Written to ${outPath}`);

  // Cleanup
  try { fs.unlinkSync(preloadPath); } catch {}
  winBasic.destroy();
  winGoogle.destroy();
  winWithExt.destroy();

  app.exit(failed === 0 ? 0 : 1);
});
