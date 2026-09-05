const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const DEFAULT_URL = "http://127.0.0.1:5174";

function waitForHttp(url, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let timer;
    const retry = () => {
      if (Date.now() >= deadline) {
        clearTimeout(timer);
        reject(new Error(`Renderer did not become ready at ${url} within ${timeoutMs}ms.`));
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(attempt, 250);
    };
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
    attempt();
  });
}

const { buildElectronFast } = require("./start-dev.cjs");

async function run() {
  const rendererUrl = process.env.VITE_DEV_SERVER_URL || DEFAULT_URL;
  const env = { ...process.env, VITE_DEV_SERVER_URL: rendererUrl };

  await Promise.all([
    waitForHttp(rendererUrl),
    buildElectronFast(env),
  ]);

  const electronBinary = require("electron");
  const electron = spawn(electronBinary, ["."], {
    cwd: ROOT,
    env,
    stdio: "inherit",
    windowsHide: false,
  });
  return await new Promise((resolve) => {
    electron.once("error", () => resolve(1));
    electron.once("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

if (require.main === module) {
  run().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(`[dev:electron] startup failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { DEFAULT_URL, waitForHttp };
