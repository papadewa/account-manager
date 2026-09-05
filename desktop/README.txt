ACCOUNT MANAGER
Portable Edition
Version 1.0.0

Local-first portable multi-account browser workspace manager.

============================================================
HOW TO RUN
============================================================
1. Extract the ZIP archive to any writable folder:
   - C:\Account Manager\
   - D:\Account Manager\
   - USB Drive:\Account Manager\
   - External SSD

2. Open the "Account Manager" folder.

3. Run "Account Manager.exe".

No installation is required.
No administrator privileges required (runs asInvoker).
No registration or cloud account required.

On first launch the application will automatically create:
  Data/database/   — workspace database
  Data/profiles/   — isolated browser profiles (one per Account)
  Data/icons/      — cached website icons
  Data/cache/      — temporary cache
  Data/backups/    — safety backups
  Data/logs/       — application logs
  Data/settings/   — local settings

============================================================
HOW TO MOVE THE WORKSPACE
============================================================
Close Account Manager first.

Move the entire "Account Manager" folder to a new location:
  D:\Account Manager\  ->  E:\Account Manager\

Do NOT move individual profile folders separately.
Do NOT copy only the .exe — always move the full folder.

On next launch the application reconstructs all paths from the
new portable root automatically.

============================================================
IMPORTANT — PORTABLE AUTHENTICATION SESSIONS
============================================================
Portable Application Data (groups, accounts, profile files)
is fully preserved when you move the folder on the same
computer.

However, website authentication sessions (cookies, tokens)
may require re-login after moving to a DIFFERENT computer due to:

  - Operating system security (DPAPI / encryption)
  - Browser encryption (hardware-bound keys)
  - Website security policies & device fingerprinting
  - Provider session expiration

This is a limitation of browser/website security, not a bug.
Your profile files are still preserved; simply log in again
on the new machine.

Same-computer moves (D:\ -> E:\) preserve sessions fully.

============================================================
USB / EXTERNAL DRIVE
============================================================
You may run Account Manager directly from a USB drive or
external SSD if the drive is writable.

If the drive is read-only, the application will show:

  "Account Manager cannot write to this location.
   Please move the application to a writable folder."

Do not run from a read-only location.

Always safely eject the drive after closing Account Manager.

============================================================
PRIVACY & SECURITY
============================================================
Account Manager is local-first.

- Workspace metadata is stored locally in Data/
- No application account or cloud sync is required
- No website passwords, cookies, or tokens are collected
  by Account Manager itself
- Login is performed manually by you on the target website
- Each Account uses an isolated, persistent browser profile
- Security: contextIsolation=true, sandbox=true, nodeIntegration=false

Users are responsible for complying with the terms and
policies of the websites they access through Account Manager.

Account Manager is not affiliated with Google, Canva, Leonardo AI,
Grok, CapCut, Qwen, Kimi, Dola, or any third-party service.

============================================================
BACKUP
============================================================
You can back up the entire "Account Manager" folder while the
application is CLOSED:

  Copy  "Account Manager/"  ->  "Account Manager Backup/"

Or use the in-app backup:
  Settings -> Backup & Restore -> Export Workspace

The backup contains: Groups, Accounts, Settings, Profile mappings.
It does NOT contain: passwords, cookies, authentication tokens.

============================================================
TROUBLESHOOTING
============================================================
- Workspace database could not be opened: your existing files
  have not been deleted. Restore a backup or check Data/database/.

- Workspace storage is unavailable: reconnect the external drive
  and restart Account Manager.

- Account Manager is already running: only one instance per
  workspace is allowed. Close the existing window first.

============================================================
WORKSPACE
============================================================
  GROUP  ->  ACCOUNT  ->  PERSISTENT ISOLATED BROWSER PROFILE

  Example:
    Google / Personal, Work, Project
    Canva  / Personal, Client A, Client B

One isolated browser profile per Account. No session leakage.

============================================================
VERSION
============================================================
  Product: Account Manager
  Version: 1.0.0
  Edition: Portable
  Platform: Windows x64 (Windows 10 / 11)
  Mode: Portable — Data is stored relative to the executable

  Workspace Location shown in: Settings -> General -> Workspace Location

  Open Workspace Folder: Settings -> Storage -> Open Workspace Folder

============================================================
SUPPORT
============================================================
For the final release report and known limitations, see
Settings -> About and the application's documentation.

(c) 2026 Account Manager
