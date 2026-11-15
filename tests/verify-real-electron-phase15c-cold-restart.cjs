/**
 * Real Electron Cold-Restart Qualification Script for Phase 15C
 * Creative Studio Persistent Job Management
 *
 * Verifies that SQLite job store, state transitions, checkpoints, and
 * cold-restart recovery classification work inside real Electron runtime
 * across separate independent operating system processes.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const evidenceDir = path.join(__dirname, "..", "desktop", "audits", "phase15c-evidence");
fs.mkdirSync(evidenceDir, { recursive: true });

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-phase15c-real-electron-"));
const testDbPath = path.join(tempDir, "studio_jobs_real.db");

console.log("====================================================================");
console.log("PHASE 15C — REAL ELECTRON COLD-RESTART QUALIFICATION");
console.log(`Database Path: ${testDbPath}`);
console.log("====================================================================\n");

// --- STAGE 1: Process 1 (Spawn Electron to populate jobs and exit) ---
const proc1File = path.join(tempDir, "proc1.js");
const proc1Content = `
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

app.whenReady().then(async () => {
  try {
    const { SqliteJobStore } = require('${path.join(__dirname, "../dist-electron/desktop/electron/services/jobQueue/sqliteJobStore.js").replace(/\\/g, "/")}');
    const store = new SqliteJobStore('${testDbPath.replace(/\\/g, "/")}');

    console.log('[Proc1] Populating jobs across recovery classifications...');

    // Job 1: Safe to Resume
    const jobResume = store.createJob({
      id: 'job_real_resume',
      projectId: 'proj_real_01',
      accountProfileId: 'acc_real_01',
      prompt: 'Real Electron Scene 1 - Dusk',
      provider: 'google_flow'
    });
    store.updateJobStatus('job_real_resume', 'RUNNING');
    store.addCheckpoint('job_real_resume', 'FLOW_GENERATION_SUBMITTED', 'SUBMIT', { subId: 'sub_real_01' });
    store.addCheckpoint('job_real_resume', 'GENERATION_RESULT_DETECTED', 'RESULT', { videoUrl: 'https://flow.google.com/real_result_01.mp4' });

    // Job 2: Verify with Provider
    const jobVerify = store.createJob({
      id: 'job_real_verify',
      projectId: 'proj_real_01',
      accountProfileId: 'acc_real_02',
      prompt: 'Real Electron Scene 2 - Night',
      provider: 'google_flow'
    });
    store.updateJobStatus('job_real_verify', 'RUNNING');
    store.addCheckpoint('job_real_verify', 'FLOW_GENERATION_SUBMITTED', 'SUBMIT', { subId: 'sub_real_02' });

    // Job 3: Safe to Retry
    const jobRetry = store.createJob({
      id: 'job_real_retry',
      projectId: 'proj_real_01',
      accountProfileId: 'acc_real_01',
      prompt: 'Real Electron Scene 3 - Dawn',
      provider: 'google_flow'
    });
    store.addCheckpoint('job_real_retry', 'PROMPT_PREPARED', 'PROMPT', { prompt: 'Real Electron Scene 3 - Dawn' });

    // Job 4: Needs User Action
    const jobUserAction = store.createJob({
      id: 'job_real_action',
      projectId: 'proj_real_01',
      accountProfileId: 'acc_real_03',
      prompt: 'Real Electron Scene 4 - Failed',
      maxRetries: 2
    });
    store.updateJobStatus('job_real_action', 'RUNNING', { retryCount: 2 });
    store.updateJobStatus('job_real_action', 'FAILED', { lastError: 'Provider quota exhausted repeatedly' });

    // Job 5: Completed (should remain untouched)
    const jobDone = store.createJob({
      id: 'job_real_done',
      projectId: 'proj_real_01',
      accountProfileId: 'acc_real_01',
      prompt: 'Real Electron Scene 5 - Complete'
    });
    store.updateJobStatus('job_real_done', 'RUNNING');
    store.addCheckpoint('job_real_done', 'VIDEO_DOWNLOADED', 'DOWNLOAD', { path: 'C:/assets/done.mp4' });
    store.updateJobStatus('job_real_done', 'COMPLETED');

    console.log('[Proc1] 5 jobs populated. Closing DB and exiting process...');
    store.close();
    app.exit(0);
  } catch (err) {
    console.error('[Proc1] Error in Process 1:', err);
    app.exit(1);
  }
});
`;
fs.writeFileSync(proc1File, proc1Content, "utf8");

console.log("[Stage 1] Launching Process 1 (Electron)...");
const electronPath = require("electron");
const p1 = spawnSync(electronPath, [proc1File], {
  encoding: "utf-8",
  cwd: path.join(__dirname, ".."),
});

console.log("[Stage 1 Output]:", p1.stdout.trim());
if (p1.status !== 0) {
  console.error("[Stage 1 Error]:", p1.stderr);
  process.exit(1);
}

// --- STAGE 2: Process 2 (Spawn fresh Electron to perform cold-restart recovery scan) ---
const proc2File = path.join(tempDir, "proc2.js");
const proc2Content = `
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

app.whenReady().then(async () => {
  try {
    const { SqliteJobStore } = require('${path.join(__dirname, "../dist-electron/desktop/electron/services/jobQueue/sqliteJobStore.js").replace(/\\/g, "/")}');
    const { JobRecoveryEngine } = require('${path.join(__dirname, "../dist-electron/desktop/electron/services/jobQueue/jobRecoveryEngine.js").replace(/\\/g, "/")}');

    console.log('[Proc2] Fresh Electron process starting Cold-Restart Recovery Scan...');
    const store = new SqliteJobStore('${testDbPath.replace(/\\/g, "/")}');
    const recovery = new JobRecoveryEngine(store);

    const summary = await recovery.performStartupScan();

    const jobs = store.listJobs();
    const jobResume = store.getJob('job_real_resume');
    const jobVerify = store.getJob('job_real_verify');
    const jobRetry = store.getJob('job_real_retry');
    const jobAction = store.getJob('job_real_action');
    const jobDone = store.getJob('job_real_done');

    const checkpoints = {
      jobResume: store.getCheckpoints('job_real_resume'),
      jobVerify: store.getCheckpoints('job_real_verify'),
      jobRetry: store.getCheckpoints('job_real_retry'),
      jobAction: store.getCheckpoints('job_real_action'),
      jobDone: store.getCheckpoints('job_real_done'),
    };

    const events = {
      jobResume: store.getEvents('job_real_resume'),
      jobVerify: store.getEvents('job_real_verify'),
    };

    const evidence = {
      timestamp: new Date().toISOString(),
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      dbPath: '${testDbPath.replace(/\\/g, "/")}',
      summary: {
        totalScanned: summary.totalScanned,
        safeToResumeCount: summary.safeToResume.length,
        verifyWithProviderCount: summary.verifyWithProvider.length,
        safeToRetryCount: summary.safeToRetry.length,
        needsUserActionCount: summary.needsUserAction.length,
        unrecoverableCount: summary.unrecoverable.length,
      },
      classifications: {
        job_real_resume: {
          policy: jobResume?.recoveryPolicy,
          status: jobResume?.status,
          currentStage: jobResume?.currentStage,
          expected: { policy: 'SAFE_TO_RESUME', status: 'RECOVERY_PENDING' }
        },
        job_real_verify: {
          policy: jobVerify?.recoveryPolicy,
          status: jobVerify?.status,
          currentStage: jobVerify?.currentStage,
          expected: { policy: 'VERIFY_WITH_PROVIDER', status: 'WAITING_EXTERNAL' }
        },
        job_real_retry: {
          policy: jobRetry?.recoveryPolicy,
          status: jobRetry?.status,
          currentStage: jobRetry?.currentStage,
          expected: { policy: 'SAFE_TO_RETRY', status: 'RECOVERY_PENDING' }
        },
        job_real_action: {
          policy: jobAction?.recoveryPolicy,
          status: jobAction?.status,
          currentStage: jobAction?.currentStage,
          expected: { policy: 'NEEDS_USER_ACTION', status: 'NEEDS_USER_ACTION' }
        },
        job_real_done: {
          status: jobDone?.status,
          expected: { status: 'COMPLETED' }
        }
      },
      checkpointsCount: {
        jobResume: checkpoints.jobResume.length,
        jobVerify: checkpoints.jobVerify.length,
        jobRetry: checkpoints.jobRetry.length,
        jobAction: checkpoints.jobAction.length,
        jobDone: checkpoints.jobDone.length,
      },
      eventsCount: {
        jobResume: events.jobResume.length,
        jobVerify: events.jobVerify.length,
      }
    };

    const evidenceFile = '${path.join(evidenceDir, "real-electron-cold-restart-evidence.json").replace(/\\/g, "/")}';
    fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));
    console.log('[Proc2] Evidence saved to ' + evidenceFile);

    // Assertions
    let failed = false;
    if (jobResume?.recoveryPolicy !== 'SAFE_TO_RESUME') {
      console.error('[Proc2 Assert Fail] jobResume policy mismatch:', jobResume?.recoveryPolicy);
      failed = true;
    }
    if (jobVerify?.recoveryPolicy !== 'VERIFY_WITH_PROVIDER' || jobVerify?.status !== 'WAITING_EXTERNAL') {
      console.error('[Proc2 Assert Fail] jobVerify mismatch:', jobVerify?.recoveryPolicy, jobVerify?.status);
      failed = true;
    }
    if (jobRetry?.recoveryPolicy !== 'SAFE_TO_RETRY') {
      console.error('[Proc2 Assert Fail] jobRetry policy mismatch:', jobRetry?.recoveryPolicy);
      failed = true;
    }
    if (jobAction?.recoveryPolicy !== 'NEEDS_USER_ACTION') {
      console.error('[Proc2 Assert Fail] jobAction policy mismatch:', jobAction?.recoveryPolicy);
      failed = true;
    }
    if (jobDone?.status !== 'COMPLETED') {
      console.error('[Proc2 Assert Fail] jobDone status mismatch:', jobDone?.status);
      failed = true;
    }

    store.close();
    if (failed) {
      app.exit(1);
    } else {
      console.log('[Proc2] ALL REAL ELECTRON COLD-RESTART ASSERTIONS PASSED (5/5).');
      app.exit(0);
    }
  } catch (err) {
    console.error('[Proc2] Error in Process 2:', err);
    app.exit(1);
  }
});
`;
fs.writeFileSync(proc2File, proc2Content, "utf8");

console.log("\n[Stage 2] Launching Process 2 (Fresh Electron Cold Restart)...");
const p2 = spawnSync(electronPath, [proc2File], {
  encoding: "utf-8",
  cwd: path.join(__dirname, ".."),
});

console.log("[Stage 2 Output]:", p2.stdout.trim());
if (p2.status !== 0) {
  console.error("[Stage 2 Error]:", p2.stderr);
  process.exit(1);
}

// Cleanup temp dir
try {
  fs.rmSync(tempDir, { recursive: true, force: true });
} catch {}

console.log("\n====================================================================");
console.log("PHASE 15C REAL ELECTRON COLD-RESTART QUALIFICATION: PASS");
console.log("====================================================================");
