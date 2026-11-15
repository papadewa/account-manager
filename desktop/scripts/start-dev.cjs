const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const HOST = "127.0.0.1";
const DEFAULT_PORT = 5174;
const MAX_PORT = 5199;

function canListen(port, host = HOST) {
  return new Promise((resolve) => {
    const server = net.createServer();
    const finish = (available) => {
      server.removeAllListeners();
      try { server.close(); } catch {}
      resolve(available);
    };
    server.once("error", () => finish(false));
    server.listen({ host, port }, () => finish(true));
  });
}

async function findAvailablePort(start = DEFAULT_PORT, end = MAX_PORT) {
  for (let port = start; port <= end; port += 1) {
    if (await canListen(port)) return port;
  }
  throw new Error(`No free development port found in ${HOST}:${start}-${end}.`);
}

function waitForExit(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) {
      resolve(child?.exitCode ?? 1);
      return;
    }
    child.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    child.once("error", () => resolve(1));
  });
}

function waitForHttp(url, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let timer;
    const attempt = () => {
      const request = http.request(url, { method: "GET" }, (response) => {
        response.resume();
        if (response.statusCode && response.statusCode < 500) {
          clearTimeout(timer);
          resolve();
          return;
        }
        retry();
      });
      request.once("error", retry);
      request.setTimeout(2000, () => request.destroy());
      request.end();
    };
    const retry = () => {
      if (Date.now() >= deadline) {
        clearTimeout(timer);
        reject(new Error(`Renderer did not become ready at ${url} within ${timeoutMs}ms.`));
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(attempt, 250);
    };
    attempt();
  });
}

function terminate(child) {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve();
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      try { child.kill(); } catch {}
      finish();
    }, 2000);
    child.once("exit", finish);
    child.once("error", finish);
    if (process.platform === "win32" && child.pid) {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.once("exit", (code) => {
        if (code !== 0 && child.exitCode === null) {
          try { child.kill(); } catch {}
        }
      });
      killer.once("error", () => { try { child.kill(); } catch {} });
    } else {
      try { child.kill("SIGTERM"); } catch { finish(); }
    }
  });
}

const fs = require("node:fs");

function copyAssetsDirect() {
  try {
    const targetDir = path.join(ROOT, "dist-electron/desktop/electron");
    fs.mkdirSync(targetDir, { recursive: true });
    const copies = [
      ["desktop/electron/preload.cjs", "dist-electron/desktop/electron/preload.cjs"],
      ["desktop/electron/tabPreload.cjs", "dist-electron/desktop/electron/tabPreload.cjs"],
      ["desktop/electron/extensionPopupPreload.cjs", "dist-electron/desktop/electron/extensionPopupPreload.cjs"],
      ["desktop/build/icon.ico", "dist-electron/desktop/electron/icon.ico"],
      ["desktop/build/icon.png", "dist-electron/desktop/electron/icon.png"],
    ];
    for (const [src, dest] of copies) {
      const srcPath = path.join(ROOT, src);
      const destPath = path.join(ROOT, dest);
      if (fs.existsSync(srcPath)) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  } catch (err) {
    console.warn("[dev] asset copy error:", err.message);
  }
}

function buildElectronFast(env) {
  return new Promise((resolve, reject) => {
    copyAssetsDirect();
    const tscBin = path.join(ROOT, "node_modules/typescript/bin/tsc");
    const tsc = spawn(process.execPath, [tscBin, "-p", path.join(ROOT, "desktop/tsconfig.electron.json")], {
      cwd: ROOT,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    tsc.once("error", reject);
    tsc.once("exit", (code) => {
      copyAssetsDirect();
      if (code === 0) resolve();
      else reject(new Error(`TypeScript compilation failed with code ${code}`));
    });
  });
}

function spawnNodeScript(script, args, env) {
  return spawn(process.execPath, [script, ...args], {
    cwd: ROOT,
    env,
    stdio: "inherit",
    windowsHide: false,
  });
}

async function run() {
  const port = await findAvailablePort();
  const rendererUrl = `http://${HOST}:${port}`;
  const env = {
    ...process.env,
    VITE_DEV_SERVER_URL: rendererUrl,
  };

  console.log(`[dev] renderer URL: ${rendererUrl}`);
  if (port !== DEFAULT_PORT) {
    console.log(`[dev] port ${DEFAULT_PORT} is occupied; using ${port} instead.`);
  }

  let renderer;
  let electron;
  let shuttingDown = false;
  const cleanup = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await Promise.all([terminate(electron), terminate(renderer)]);
  };
  const onSignal = () => { void cleanup(); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    console.log("[dev] Starting Vite & compiling Electron in parallel...");
    // 1. Compile Electron TypeScript & assets in parallel with Vite startup
    const electronBuildPromise = buildElectronFast(env);

    // 2. Start Vite dev server concurrently
    renderer = spawnNodeScript(path.join(ROOT, "node_modules/vite/bin/vite.js"), [
      "--config", path.join(ROOT, "desktop/vite.config.ts"), "--port", String(port), "--host", HOST,
    ], env);
    renderer.once("error", (error) => console.error(`[dev] renderer failed to start: ${error.message}`));

    // 3. Wait for both Vite HTTP readiness and Electron build in parallel
    const rendererReady = waitForHttp(rendererUrl).then(() => ({ type: "ready" }));
    const rendererExit = waitForExit(renderer).then((code) => ({ type: "exit", code }));
    const [rendererState] = await Promise.race([
      Promise.all([rendererReady, electronBuildPromise]).then(() => [{ type: "ready" }]),
      rendererExit.then((res) => [res]),
    ]);

    if (rendererState.type === "exit") {
      throw new Error(`Renderer exited before becoming ready (code ${rendererState.code}).`);
    }

    // 4. Spawn Electron immediately without middleman process delay
    const electronBinary = require("electron");
    const extraArgs = process.argv.slice(2);
    electron = spawn(electronBinary, [".", ...extraArgs], {
      cwd: ROOT,
      env,
      stdio: "inherit",
      windowsHide: false,
    });
    const code = await waitForExit(electron);
    if (code !== 0) throw new Error(`Electron exited with code ${code}.`);
  } finally {
    await cleanup();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

if (require.main === module) {
  run().catch((error) => {
    console.error(`[dev] startup failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { DEFAULT_PORT, MAX_PORT, canListen, findAvailablePort, waitForHttp, copyAssetsDirect, buildElectronFast };
