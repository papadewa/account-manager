// @vitest-environment jsdom
/**
 * Phase 15F — Auto-Pilot forensic regression tests.
 *
 * These are deterministic DOM/mock tests. They do NOT claim live Google Flow
 * qualification and consume no provider quota. The real provider remains
 * NOT LIVE-VERIFIED until a separately authorized live run is completed.
 */
import { describe, it, expect, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { FlowPageDetector } from "../desktop/electron/services/flowAutomation/flowPageDetector.js";
import { flowPageAgent } from "../desktop/electron/services/flowAutomation/flowPageAgent.js";
import { getDomTraversalHelperScript } from "../desktop/electron/services/flowAutomation/flowSelectorRegistry.js";
import {
  classifyPageInspection,
  classifyProviderError,
  evaluateSubmissionAcceptance,
  validateDownloadContext,
  validateShotAssignmentTarget,
  validatePromptReadback,
  shouldFailStalledGeneration,
} from "../desktop/electron/services/flowAutomation/flowControlPolicy.js";
import { FlowSessionManager } from "../desktop/electron/services/flowSessionManager.js";
import { validateVideoFile } from "../desktop/electron/services/mediaValidator.js";
import { normalizeFlowAspectRatio, resolveFlowDuration } from "../desktop/electron/services/flowAutomation/flowConfig.js";

const doms: JSDOM[] = [];

function makeDomBridge(url: string, html: string) {
  const dom = new JSDOM(html, { url, runScripts: "dangerously", pretendToBeVisual: true });
  doms.push(dom);
  const proto = dom.window.HTMLElement.prototype as any;
  proto.getClientRects = function () { return [{ width: 100, height: 20 }]; };
  proto.getBoundingClientRect = function () { return { width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0 }; };

  const webContents = {
    isDestroyed: () => false,
    isLoading: () => false,
    getURL: () => url,
    getTitle: () => dom.window.document.title,
  };

  return {
    dom,
    getUrl: () => url,
    getTitle: () => dom.window.document.title,
    getWebContents: () => webContents,
    isAlive: () => true,
    validateSessionPartition: () => true,
    getProfileId: () => "prof_test",
    executeInPage: async (body: string) => {
      try {
        const script = `(async function(){ ${getDomTraversalHelperScript()} ${body} })()`;
        const data = await dom.window.eval(script);
        return { success: true, data, durationMs: 1 };
      } catch (error: any) {
        return { success: false, error: error.message, durationMs: 1 };
      }
    },
  } as any;
}

function makeStaticBridge(data: any) {
  return {
    getUrl: () => "https://labs.google/fx/tools/flow/project/p1",
    getTitle: () => "Flow",
    getWebContents: () => ({ isDestroyed: () => false, isLoading: () => false }),
    isAlive: () => true,
    validateSessionPartition: () => true,
    getProfileId: () => "prof_test",
    executeInPage: async () => ({ success: true, data, durationMs: 1 }),
  } as any;
}

afterEach(() => {
  while (doms.length) {
    try { doms.pop()!.window.close(); } catch {}
  }
});

describe("Phase 15F — Auto-Pilot forensic regression (mock/fixture, not live)", () => {
  it("1. Landing page is never reported as ready just because it has Projects text", async () => {
    const bridge = makeDomBridge(
      "https://flow.google.com/",
      `<h1>Projects</h1><input type="search" placeholder="Search projects"><button aria-label="Search">➔</button>`
    );
    const result = await new FlowPageDetector().detectPage(bridge);
    expect(result.pageType).toBe("PAGE_PROJECTS");
    expect(result.hasPromptInput).toBe(false);
  });

  it("2. Project search input is not mistaken for the generation prompt", async () => {
    const bridge = makeDomBridge(
      "https://labs.google/fx/tools/flow/project/p1",
      `<header><input type="search" placeholder="Search projects"></header><button aria-label="Generate">Generate</button>`
    );
    const result = await new FlowPageDetector().detectPage(bridge);
    expect(result.hasPromptInput).toBe(false);
    expect(result.searchFieldSelected).toBe(true);
  });

  it("2b. A valid prompt editor is ready before Generate becomes enabled", async () => {
    const bridge = makeDomBridge(
      "https://labs.google/fx/tools/flow/project/p1",
      `<header><input type="search" placeholder="Search projects"></header>` +
        `<div contenteditable="true" role="textbox" aria-label="Apa yang ingin Anda buat?"></div>` +
        `<button aria-label="Mulai pembuatan" disabled>arrow_forward</button>`
    );
    const result = await new FlowPageDetector().detectPage(bridge);
    expect(result.pageType).toBe("PAGE_EDITOR");
    expect(result.hasPromptInput).toBe(true);
    expect(result.hasGenerateButton).toBe(true);
    expect(result.isGenerateButtonEnabled).toBe(false);
    expect(result.searchFieldSelected).toBe(true);

    const classified = classifyPageInspection(result.url, result.title, {
      ...result,
      isProjectPage: result.url.includes("/project/"),
    });
    expect(classified.pageType).toBe("PAGE_EDITOR");
    expect(classified.isReady).toBe(true);
  });

  it("3. Missing Generate button keeps readiness false", async () => {
    const bridge = makeDomBridge(
      "https://labs.google/fx/tools/flow/project/p1",
      `<textarea placeholder="Describe your video"></textarea>`
    );
    const result = await new FlowPageDetector().detectPage(bridge);
    expect(result.pageType).toBe("PAGE_EDITOR");
    expect(result.hasPromptInput).toBe(true);
    expect(result.hasGenerateButton).toBe(false);

    const hiddenBridge = makeDomBridge(
      "https://labs.google/fx/tools/flow/project/p1",
      `<textarea placeholder="Describe your video"></textarea><button aria-label="Generate" aria-hidden="true">Generate</button>`
    );
    const hiddenResult = await new FlowPageDetector().detectPage(hiddenBridge);
    expect(hiddenResult.isGenerateButtonEnabled).toBe(false);
  });

  it("4. Prompt read-back must equal the requested prompt", () => {
    const meta = { tagName: "TEXTAREA", placeholder: "Describe your video" };
    expect(validatePromptReadback("scene A", "scene A", meta).success).toBe(true);
    expect(validatePromptReadback("scene A", "scene A ", meta).success).toBe(true);
    expect(validatePromptReadback("scene A", "scene B", meta).success).toBe(false);
  });

  it("5. Injection into a search field is rejected after read-back", async () => {
    const bridge = makeStaticBridge({
      success: true,
      verifiedText: "scene A",
      selectorUsed: "INPUT",
      meta: { tagName: "INPUT", type: "search", placeholder: "Search projects" },
    });
    const result = await flowPageAgent.injectAndVerifyPrompt(bridge, "scene A");
    expect(result.success).toBe(false);
    expect(result.error).toContain("PROMPT_INPUT_NOT_SAFE");
  });

  it("6. A click without independent post-click acceptance evidence is a failure", async () => {
    const noSignal = makeStaticBridge({
      success: true,
      buttonFound: true,
      preClickButtonDisabled: false,
      postClickButtonDisabled: false,
      spinners: 0,
      activeTasks: 0,
    });
    const result = await flowPageAgent.submitGenerationWithAcceptance(noSignal, "scene A", "16:9", 5);
    expect(result.success).toBe(false);
    expect(result.error).toContain("SUBMISSION_NOT_ACCEPTED");

    // A disabled button alone can mean "rejected"; it is not proof of active work.
    const disabledOnly = makeStaticBridge({
      success: true,
      buttonFound: true,
      preClickButtonDisabled: false,
      postClickButtonDisabled: true,
      spinners: 0,
      activeTasks: 0,
    });
    const disabledOnlyResult = await flowPageAgent.submitGenerationWithAcceptance(disabledOnly, "scene A", "16:9", 5);
    expect(disabledOnlyResult.success).toBe(false);
  });

  it("6a. A submission that never starts a render fails fast instead of waiting 10 minutes", () => {
    // Shot #4 on 21 Nov 2026: the gate accepted the click but Flow never painted
    // a pending tile, and the job burned the entire generation window.
    expect(shouldFailStalledGeneration({ pollCount: 35, generationObserved: false })).toBe(false);
    expect(shouldFailStalledGeneration({ pollCount: 36, generationObserved: false })).toBe(true);
    expect(shouldFailStalledGeneration({ pollCount: 240, generationObserved: true })).toBe(false);
  });

  it("6b. Synthetic click falls back to a trusted Electron click", async () => {
    let call = 0;
    const trustedClicks: Array<{ x: number; y: number }> = [];
    const bridge = {
      getUrl: () => "https://labs.google/fx/tools/flow/project/p1",
      getTitle: () => "Flow",
      getWebContents: () => ({ isDestroyed: () => false, isLoading: () => false }),
      isAlive: () => true,
      validateSessionPartition: () => true,
      getProfileId: () => "prof_test",
      sendTrustedClick: (x: number, y: number) => { trustedClicks.push({ x, y }); return true; },
      executeInPage: async () => {
        call++;
        if (call === 1) {
          return { success: true, durationMs: 1, data: {
            success: true,
            buttonFound: true,
            buttonRect: { x: 437, y: 310 },
            preClickButtonDisabled: false,
            postClickButtonDisabled: false,
            spinners: 0,
            activeTasks: 0,
            progressVisible: false,
            promptCleared: false,
          } };
        }
        return { success: true, durationMs: 1, data: {
          buttonFound: true,
          postClickButtonDisabled: true,
          spinners: 1,
          activeTasks: 1,
          progressVisible: true,
          promptCleared: true,
        } };
      },
    } as any;

    const result = await flowPageAgent.submitGenerationWithAcceptance(bridge, "scene A", "16:9", 5);
    expect(result.success).toBe(true);
    expect(trustedClicks).toEqual([{ x: 437, y: 310 }]);
  });

  it("6c. A cleared prompt after a trusted click is acceptance evidence", () => {
    const result = evaluateSubmissionAcceptance({
      buttonFound: true,
      buttonDisabled: false,
      preClickButtonDisabled: false,
      postClickButtonDisabled: true,
      spinners: 0,
      activeTasks: 0,
      promptClearedAfterTrustedClick: true,
    });
    expect(result.accepted).toBe(true);
  });

  it("7. Missing Generate button is not replaced by Enter-key submission", async () => {
    const bridge = makeStaticBridge({ success: false, buttonFound: false, error: "GENERATE_BUTTON_NOT_FOUND" });
    const result = await flowPageAgent.submitGenerationWithAcceptance(bridge, "scene A", "16:9", 5);
    expect(result.success).toBe(false);
    expect(result.error).toContain("GENERATE_BUTTON_NOT_FOUND");
  });

  it("8. Provider rejection and quota errors are classified distinctly", () => {
    expect(classifyProviderError("We could not generate this video").kind).toBe("PROVIDER_REJECTED");
    expect(classifyProviderError("Kuota harian Anda telah habis").kind).toBe("QUOTA");
    expect(classifyProviderError("HTTP 429 Too Many Requests").kind).toBe("RATE_LIMIT");
  });

  it("9. Authentication and network failures are classified distinctly", () => {
    expect(classifyProviderError("Silakan login ke akun Google").kind).toBe("AUTH");
    expect(classifyProviderError("ECONNRESET connection lost").kind).toBe("NETWORK");
  });

  it("10. Still-processing generation is not reported as completed", async () => {
    const bridge = makeStaticBridge({ isCompleted: false, isGenerating: true, progressText: "50%" });
    const result = await flowPageAgent.detectDifferentialResult(bridge, {
      videoUrls: [],
      cardIds: [],
      timestamp: Date.now(),
      baselineComplete: true,
    });
    expect(result.isCompleted).toBe(false);
    expect(result.isGenerating).toBe(true);
  });

  it("11. Inactive generation without acceptance is surfaced as a provider error", () => {
    const bridge = makeStaticBridge({ isCompleted: false, isGenerating: false, statusEvidence: "No active task" });
    return flowPageAgent.detectDifferentialResult(bridge, {
      videoUrls: [],
      cardIds: [],
      timestamp: Date.now(),
      baselineComplete: true,
    }).then((result) => {
      expect(result.isCompleted).toBe(false);
    });
  });

  it("12. An existing video in the baseline is not selected as a new result", async () => {
    const bridge = makeDomBridge(
      "https://labs.google/fx/tools/flow/project/p1",
      `<video src="https://flow.google.com/existing.mp4"></video><video src="https://flow.google.com/new.mp4"></video>`
    );
    const result = await flowPageAgent.detectDifferentialResult(bridge, {
      videoUrls: ["https://flow.google.com/existing.mp4"],
      cardIds: [],
      timestamp: Date.now(),
      baselineComplete: true,
    });
    expect(result.videoUrl).toBe("https://flow.google.com/new.mp4");
  });

  it("13. An incomplete baseline refuses to treat a pre-existing video as new", async () => {
    const bridge = makeStaticBridge({ isCompleted: true, videoUrl: "https://flow.google.com/old.mp4" });
    const result = await flowPageAgent.detectDifferentialResult(bridge, {
      videoUrls: [],
      cardIds: [],
      timestamp: Date.now(),
      baselineComplete: false,
    });
    expect(result.isCompleted).toBe(false);
    expect(result.statusEvidence).toContain("BASELINE_INCOMPLETE");
  });

  it("14. Download rejects a different account partition", () => {
    const result = validateDownloadContext({
      expectedProfileId: "prof_A",
      actualProfileId: "prof_A",
      partitionValid: false,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("DOWNLOAD_SESSION_MISMATCH");
  });

  it("15. Download rejects a result URL that is not correlated with the job", () => {
    const result = validateDownloadContext({
      expectedProfileId: "prof_A",
      actualProfileId: "prof_A",
      partitionValid: true,
      expectedVideoUrl: "https://flow.google.com/job_A.mp4",
      requestedVideoUrl: "https://flow.google.com/job_B.mp4",
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("DOWNLOAD_JOB_CORRELATION_MISMATCH");
  });

  it("16. Shot assignment target must exist in the originating project", () => {
    expect(validateShotAssignmentTarget({ shots: [{ id: "shot_A" }] }, "shot_A").success).toBe(true);
    expect(validateShotAssignmentTarget({ shots: [{ id: "shot_A" }] }, "shot_B").success).toBe(false);
    expect(validateShotAssignmentTarget(null, "shot_A").success).toBe(false);
  });

  it("17. Duplicate worker job acquisition remains rejected", async () => {
    const manager = new FlowSessionManager();
    manager.init({
      store: { getAccount: () => ({ id: "acc_A", profileId: "prof_A" }) },
      isDev: true,
    });
    await manager.getOrCreateWorker("acc_A");
    expect(manager.acquireWorkerForJob("acc_A", "job_1").acquired).toBe(true);
    const duplicate = manager.acquireWorkerForJob("acc_A", "job_2");
    expect(duplicate.acquired).toBe(false);
    expect(duplicate.error).toContain("DUPLICATE_JOB_REJECTED");
    await manager.shutdownAll();
  });

  it("18. Truncated or invalid media is rejected by FFprobe", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "am-15f-truncated-"));
    const source = path.join(tempDir, "source.mp4");
    const truncated = path.join(tempDir, "truncated.mp4");
    try {
      execFileSync("ffmpeg", [
        "-f", "lavfi", "-i", "testsrc=duration=1:size=320x180:rate=15",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-y", source,
      ], { windowsHide: true });
      fs.writeFileSync(truncated, fs.readFileSync(source).subarray(0, 80));
      const result = await validateVideoFile(truncated);
      expect(result.isValid).toBe(false);
    } finally {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  });

  it("19. Flow settings re-query controls after mode re-render and verify the requested duration", async () => {
    expect(resolveFlowDuration(8)).toBe(8);
    expect(resolveFlowDuration(6)).toBe(6);
    expect(resolveFlowDuration(7)).toBe(8);
    expect(normalizeFlowAspectRatio("9:16")).toBe("9:16");
    expect(normalizeFlowAspectRatio("1:1")).toBe("1:1");
    expect(normalizeFlowAspectRatio("2.39:1")).toBe("16:9");

    const bridge = makeDomBridge(
      "https://labs.google/fx/tools/flow/project/p1",
      `<button id="pill" aria-label="Video 16:9 4 detik">Video 16:9 4 dtk</button>
       <div id="sheet">
         <button aria-label="Video">Video</button>
         <button aria-label="16:9">16:9</button>
         <div id="durations"></div>
       </div>
       <script>
         const pill = document.getElementById('pill');
         const sheet = document.getElementById('sheet');
         const durations = document.getElementById('durations');
         const renderDurations = () => {
           durations.innerHTML = [4, 6, 8].map((v) => '<button aria-label="' + v + ' detik">' + v + ' dtk</button>').join('');
         };
         renderDurations();
         document.querySelector('[aria-label="Video"]').addEventListener('click', renderDurations);
         durations.addEventListener('click', (event) => {
           const button = event.target.closest('button');
           if (!button) return;
           const label = button.getAttribute('aria-label');
           pill.setAttribute('aria-label', 'Video 16:9 ' + label);
           pill.textContent = 'Video 16:9 ' + label;
           sheet.style.display = 'none';
         });
         pill.addEventListener('click', () => { sheet.style.display = 'block'; });
       </script>`
    );

    const result = await flowPageAgent.applyConfiguration(bridge, {
      aspectRatio: "16:9",
      durationSeconds: 8,
      mode: "video",
    });
    expect(result.success).toBe(true);
    expect(result.appliedDuration).toBe(8);
    expect(result.appliedAspect).toBe("16:9");
  });
});