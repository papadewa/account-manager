import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const origin = process.env.PUBLIC_TEST_ORIGIN || "http://127.0.0.1:4173";
const debuggingPort = 9300 + process.pid % 500;
const profile = path.join(os.tmpdir(), `account-manager-scroll-chrome-${process.pid}`);
const routes = ["/", "/features", "/pricing", "/download"];
const widths = [1440, 1024, 768, 390];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

if (!fs.existsSync(chrome)) throw new Error("Chrome executable not found.");
fs.mkdirSync(profile, { recursive: true });
const child = spawn(chrome, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${debuggingPort}`, `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore", windowsHide: true });

async function waitForDebugger() {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${debuggingPort}/json/version`);
      if (response.ok) return;
    } catch {}
    await wait(100);
  }
  throw new Error("Chrome DevTools endpoint did not start.");
}

async function createPage() {
  const response = await fetch(`http://127.0.0.1:${debuggingPort}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" });
  const target = await response.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const messageId = ++id;
    pending.set(messageId, { resolve, reject });
    socket.send(JSON.stringify({ id: messageId, method, params }));
  });
  await send("Page.enable");
  await send("Runtime.enable");
  return { socket, send };
}

const value = async (page, expression) => {
  const result = await page.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || "Browser evaluation failed.");
  return result.result.value;
};

try {
  await waitForDebugger();
  const page = await createPage();
  const results = [];
  for (const width of widths) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const route of routes) {
      await page.send("Page.navigate", { url: `${origin}${route}` });
      await wait(route === "/pricing" || route === "/download" ? 3500 : 1000);
      const before = await value(page, `(() => ({
        enhanced: document.documentElement.classList.contains('reveal-enhanced'),
        revealCount: document.querySelectorAll('[data-reveal]').length,
        heroVisible: [...document.querySelectorAll('main h1')].every(el => getComputedStyle(el).opacity === '1'),
        navigationVisible: getComputedStyle(document.querySelector('.public-header')).opacity === '1',
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      }))()`);
      await value(page, "scrollTo({ top: document.body.scrollHeight, behavior: 'instant' })");
      await wait(1200);
      const after = await value(page, `(() => ({
        hiddenCount: [...document.querySelectorAll('[data-reveal]:not([hidden])')].filter(el => getComputedStyle(el).opacity === '0').length,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        linksClickable: [...document.querySelectorAll('main a')].every(link => getComputedStyle(link).pointerEvents !== 'none')
      }))()`);
      results.push({ route, width, before, after });
    }
  }

  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page.send("Page.navigate", { url: `${origin}/features` });
  await wait(700);
  const reducedMotion = await value(page, `(() => ({
    matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
    enhanced: document.documentElement.classList.contains('reveal-enhanced'),
    hiddenCount: [...document.querySelectorAll('[data-reveal]:not([hidden])')].filter(el => getComputedStyle(el).opacity === '0').length
  }))()`);
  const failures = results.filter(result => !result.before.enhanced || result.before.revealCount === 0 || !result.before.heroVisible || !result.before.navigationVisible || result.before.overflow || result.after.hiddenCount !== 0 || result.after.overflow || !result.after.linksClickable);
  if (!reducedMotion.matches || reducedMotion.enhanced || reducedMotion.hiddenCount !== 0) failures.push({ reducedMotion });
  console.log(JSON.stringify({ combinations: results.length, reducedMotion, failures }, null, 2));
  page.socket.close();
  process.exitCode = failures.length ? 1 : 0;
} finally {
  child.kill();
  await Promise.race([
    new Promise(resolve => child.once("exit", resolve)),
    wait(2000),
  ]);
  const resolvedProfile = path.resolve(profile);
  const resolvedTemp = path.resolve(os.tmpdir());
  if (resolvedProfile.startsWith(resolvedTemp + path.sep)) {
    try { fs.rmSync(resolvedProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }); } catch {}
  }
}
