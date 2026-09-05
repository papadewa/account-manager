import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const launcher = require("../desktop/scripts/start-dev.cjs") as {
  canListen: (port: number) => Promise<boolean>;
  findAvailablePort: (start: number, end: number) => Promise<number>;
  waitForHttp: (url: string, timeoutMs?: number) => Promise<void>;
};

function listen(server: net.Server | http.Server, port = 0) {
  return new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Unexpected server address"));
      resolve(address.port);
    });
  });
}

describe("development startup orchestration", () => {
  it("selects the first available port", async () => {
    const probe = net.createServer();
    const occupiedPort = await listen(probe);
    try {
      expect(await launcher.canListen(occupiedPort)).toBe(false);
      expect(await launcher.findAvailablePort(occupiedPort, occupiedPort + 1)).toBe(occupiedPort + 1);
    } finally {
      await new Promise<void>((resolve) => probe.close(() => resolve()));
    }
  });

  it("selects the requested port when it is available", async () => {
    const probe = net.createServer();
    const occupiedPort = await listen(probe);
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    expect(await launcher.canListen(occupiedPort)).toBe(true);
    expect(await launcher.findAvailablePort(occupiedPort, occupiedPort)).toBe(occupiedPort);
  });

  it("waits for a renderer HTTP endpoint", async () => {
    const server = http.createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("ok");
    });
    const port = await listen(server);
    try {
      await expect(launcher.waitForHttp(`http://127.0.0.1:${port}`, 1000)).resolves.toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("keeps a bounded fallback range and propagates the managed URL contract", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "desktop/scripts/start-dev.cjs"), "utf8");
    expect(source).toContain("VITE_DEV_SERVER_URL: rendererUrl");
    expect(source).toContain("MAX_PORT = 5199");
    expect(source).toContain("terminate(renderer)");
  });
});

describe("Electron single-instance startup guard", () => {
  it("does not continue startup after the lock fails", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "desktop/electron/main.ts"), "utf8");
    expect(source).toContain("exiting before startup");
    expect(source).toContain("if (!gotLock) return;");
  });
});
