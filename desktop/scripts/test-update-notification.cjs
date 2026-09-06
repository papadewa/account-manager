const http = require("http");
const { spawn } = require("child_process");

const host = "127.0.0.1";
const port = 4188;
const apiOrigin = `http://${host}:${port}/api/v1`;

const manifest = {
  update_available: true,
  current_version: "1.0.0",
  latest_version: "1.0.1",
  mandatory: false,
  download_url: "https://downloads.accountmanager.my.id/releases/1.0.0/Account-Manager-v1.0.0-Windows-x64-Portable.exe",
  package_hash: "fa18da087d3ba7f6c699cebb40d347afe3a4e51d90fe854aaf67d43b95c8695c",
  release_notes: [
    "Mode pengujian notifikasi update lokal.",
    "Tidak ada metadata produksi yang diterbitkan.",
  ],
  published_at: Date.now(),
  signature: "notification-test-only",
  signing_key_id: "local-notification-test",
  signature_algorithm: "ed25519",
  platform: "win32",
  architecture: "x64",
  channel: "STABLE",
};

const server = http.createServer((req, res) => {
  if (req.url?.startsWith("/api/v1/updates/check")) {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ success: true, data: manifest }));
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ success: false, error: "Notification test endpoint only." }));
});

let child = null;
let closing = false;

function close(exitCode = 0) {
  if (closing) return;
  closing = true;
  if (child && !child.killed) child.kill("SIGINT");
  server.close(() => process.exit(exitCode));
  setTimeout(() => process.exit(exitCode), 1500).unref();
}

server.once("error", error => {
  console.error(`[update-test] Mock server failed: ${error.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`[update-test] Local update manifest: ${apiOrigin}/updates/check`);
  console.log("[update-test] Starting Account Manager. The Update panel should open automatically with v1.0.1 available.");
  console.log("[update-test] This mode does not publish production metadata. Close Electron or press Ctrl+C to stop.");

  const npmCommand = process.platform === "win32" ? "npm run dev" : "npm run dev";
  child = spawn(npmCommand, {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      ONLINE_API_URL: apiOrigin,
      VITE_UPDATE_TEST_MODE: "1",
    },
  });
  child.once("error", error => {
    console.error(`[update-test] Desktop startup failed: ${error.message}`);
    close(1);
  });
  child.once("exit", code => close(code || 0));
});

process.on("SIGINT", () => close(0));
process.on("SIGTERM", () => close(0));
