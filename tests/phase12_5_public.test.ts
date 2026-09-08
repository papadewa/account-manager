import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const readPublicSource = () => fs.readdirSync(path.join(root, "web/public/src"), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
  .map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"))
  .join("\n");

describe("Phase 12.5 public website foundation", () => {
  it("provides dedicated development and production build commands", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["public:dev"]).toContain("web/public/vite.config.ts");
    expect(pkg.scripts["public:build"]).toContain("web/public/tsconfig.json");
  });

  it("keeps the local-first product promise visible", () => {
    const source = readPublicSource();
    expect(source.toLowerCase()).toContain("banyak akun");
    expect(source).toContain("Data browser lokal. Fungsi server dijelaskan.");
    expect(source.toLowerCase()).toContain("terisolasi");
  });

  it("stores only the explicit public language preference, never browser auth tokens", () => {
    const source = readPublicSource();
    expect(source).toContain('account-manager.public-language');
    expect(source).not.toMatch(/localStorage\.(?:setItem|getItem)\([^)]*(?:token|session|auth)/i);
    expect(source).toContain("cookie HttpOnly");
    expect(source).toContain("proteksi CSRF");
  });

  it("only exposes a release download when it uses HTTPS", () => {
    expect(readPublicSource()).toContain('startsWith("https://")');
  });

  it("serves public SPA routes without intercepting API or admin routes", () => {
    const server = read("web/server/src/app.ts");
    expect(server).toContain("web/public/dist");
    expect(server).toContain("api(?:\\/|$)|admin(?:\\/|$)");
  });
});
