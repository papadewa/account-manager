# Account Manager — Platform & Workspace Repository

Local-first multi-account browser workspace manager and authoritative platform backend.

## Project Structure

```text
account-manager/
├── desktop/                # Electron Desktop Application
│   ├── build/              # Icons and packaging resources
│   ├── electron/           # Main process, preload, IPC handlers, portable storage
│   ├── public/             # Desktop static assets (branding, icons)
│   ├── scripts/            # Desktop packaging and distribution scripts
│   ├── src/                # React 19 Desktop UI (workspace grids, dialogs)
│   ├── index.html          # Desktop renderer HTML entry
│   ├── tsconfig.json       # Renderer TypeScript configuration
│   ├── tsconfig.electron.json # Electron TypeScript configuration
│   └── vite.config.ts      # Desktop Vite build configuration
├── web/                    # Web Platform
│   ├── admin/              # Browser Admin Dashboard SPA (Phase 11)
│   ├── public/             # Reserved for Public Website & User Portal (Phase 12.5)
│   └── server/             # Authoritative Platform Backend API (Express + SQLite)
├── shared/                 # Shared contracts, DTO types, and entitlement evaluation
├── tests/                  # Full automated regression test suites (13 suites, 176 tests)
├── Data/                   # Portable Desktop local runtime data root
└── package.json            # Repository workspace manifest and orchestration scripts
```

## Admin roadmap extension

[Phase 11 — Download Analytics](web/admin/PHASE11-DOWNLOAD-ANALYTICS.md) adds anonymous download events, tracked CDN redirects, and Admin reporting by release, platform, source, and date. Implemented and tested locally; production requires the new database migration before deploying the website and Admin. Download counts represent requests, not installations or active users.

## Key Scripts

```bash
# Desktop Application
npm run dev                 # Run Desktop development environment (Vite + Electron)
npm run build               # Build Desktop renderer bundle and transpile Electron
npm run dist:portable       # Package portable Windows x64 executable

# Web Platform
npm run server:dev          # Run authoritative backend API server in dev mode (port 3001)
npm run server:start        # Run backend server in production mode

# Testing
npm test                    # Run all 13 test suites (vitest)
```

## Phase 12 release trust and portable replacement

The Desktop's trusted Ed25519 verification key is `desktop/resources/update-public-key.pem`. Electron Builder copies it to the packaged `resources/update-public-key.pem`; the main process resolves that path directly and never accepts key material from the renderer or API. A missing or mismatched key fails update verification closed.

Before a production release, the release operator must replace that file with the public half of the offline production signing key, review its fingerprint out of band, and build the final artifact from the reviewed source. The matching private key must remain in the release secret store/HSM and must never be added to this repository, a package, the API, or Desktop runtime configuration. Automated tests generate ephemeral Ed25519 keypairs in memory and never fall back to them in production.

The detached helper is packaged as `scripts/portable-updater-helper.cjs`. It waits for the Electron parent process to exit, validates that the verified package remains under the updater's temporary staging root, validates ZIP entries before extraction, ignores any staged `Data/`, backs up every application-owned path it will overwrite, replaces only payload-named paths, and relaunches only after successful replacement. If replacement fails, it removes newly created paths and restores overwritten paths from its temporary backup. This is a best-effort transactional rollback, not a claim of filesystem-atomic replacement; a simultaneous storage failure that also prevents restoration is reported in `account-manager-update.log` and may require reinstalling application files. Portable `Data/` is outside every replacement and rollback operation.

## Launchers (Windows)
- `START-DEV.bat` — Launches Desktop development environment.
- `START-SERVER.bat` — Launches Web Platform Backend API server.
- `START-PRODUCTION.bat` — Runs Desktop in production mode.
