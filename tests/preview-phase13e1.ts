/** Local visual QA only: real API/services, disposable memory database, no customer state. */
import Database from "better-sqlite3";
import { createApp } from "../web/server/src/app.js";

if (process.env.NODE_ENV !== "test") throw new Error("Run this preview with NODE_ENV=test.");
const db = new Database(":memory:");
db.pragma("foreign_keys = ON");
const server = createApp({ db }).listen(4000, "127.0.0.1", () => {
  console.log("Phase 13E.1 isolated preview API: http://127.0.0.1:4000 (memory only; no customer data)");
});
server.once("error", error => { console.error(error.message); db.close(); process.exitCode = 1; });
const stop = () => server.close(() => { db.close(); process.exit(0); });
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
