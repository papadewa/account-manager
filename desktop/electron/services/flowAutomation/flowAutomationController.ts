/**
 * Flow Automation Controller
 * High-level automation coordinator (analogous to extension background service worker).
 * Orchestrates sequential shot queues, correlation IDs, recovery checkpoints, and status events.
 */

import { FlowBrowserBridge } from "./flowBrowserBridge.js";
import { flowPageAgent } from "./flowPageAgent.js";
import { flowPageDetector } from "./flowPageDetector.js";
import { flowCapabilityInspector } from "./flowCapabilityInspector.js";
import {
  FlowAutomationState,
  FlowAutomationCheckpoint,
  FlowGenerationConfig,
  FlowSubmissionEvidence,
  PageDetectionResult,
  FlowCapabilities,
} from "./flowAutomationTypes.js";
import { flowLogger } from "./flowAutomationLogger.js";

export interface QueueItem {
  jobId: string;
  shotId: string;
  projectId: string;
  nodeId?: string;
  accountId: string;
  profileId: string;
  prompt: string;
  config: FlowGenerationConfig;
  shotNumber: number;
  correlationId: string;
  createdAt: number;
}

export class FlowAutomationController {
  private queue: QueueItem[] = [];
  private checkpoints: Map<string, FlowAutomationCheckpoint> = new Map();
  private isProcessing: boolean = false;

  /**
   * Generates a unique, non-fabricated internal correlation ID.
   */
  public generateCorrelationId(shotNumber: number, shotId: string): string {
    const timestamp = Date.now();
    const rand = Math.random().toString(36).substring(2, 7);
    return `corr_shot${shotNumber}_${shotId.substring(0, 8)}_${timestamp}_${rand}`;
  }

  /**
   * Sets or updates a recovery checkpoint.
   */
  public setCheckpoint(checkpoint: FlowAutomationCheckpoint): void {
    this.checkpoints.set(checkpoint.jobId, checkpoint);
    flowLogger.info(
      `[Checkpoint] Job ${checkpoint.jobId} -> State: ${checkpoint.state} (Corr: ${checkpoint.correlationId})`
    );
  }

  /**
   * Retrieves a recovery checkpoint.
   */
  public getCheckpoint(jobId: string): FlowAutomationCheckpoint | undefined {
    return this.checkpoints.get(jobId);
  }

  /**
   * Enqueues a generation item into the sequential queue.
   */
  public enqueue(item: QueueItem): void {
    this.queue.push(item);
    this.setCheckpoint({
      jobId: item.jobId,
      shotId: item.shotId,
      correlationId: item.correlationId,
      state: "IDLE",
      timestamp: Date.now(),
      retries: 0,
    });
    flowLogger.info(`Enqueued generation for Shot #${item.shotNumber} (Job ${item.jobId})`);
  }

  /**
   * Inspects page readiness and auto-navigates to the project editor canvas if necessary.
   */
  public async prepareEditorCanvas(bridge: FlowBrowserBridge): Promise<{
    ready: boolean;
    pageResult: PageDetectionResult;
    error?: string;
  }> {
    if (!bridge.validateSessionPartition()) {
      return {
        ready: false,
        pageResult: {
          pageType: "PAGE_ERROR",
          url: bridge.getUrl(),
          title: bridge.getTitle(),
          hasPromptInput: false,
          hasGenerateButton: false,
          isInputEditable: false,
          isGenerateButtonEnabled: false,
          details: "Partisi sesi WebContents tidak cocok dengan profil akun terpilih.",
        },
        error: "Sesi browser tidak terisolasi dengan benar.",
      };
    }

    let detection = await flowPageDetector.detectPage(bridge);
    if (detection.pageType === "PAGE_PROJECTS" || detection.pageType === "PAGE_UNKNOWN") {
      flowLogger.info(`Currently on ${detection.pageType}. Navigating to project editor...`);
      await flowPageDetector.ensureProjectEditor(bridge);
      detection = await flowPageDetector.detectPage(bridge);
    }

    const ready =
      detection.pageType === "PAGE_EDITOR" &&
      detection.hasPromptInput &&
      detection.hasGenerateButton &&
      detection.isInputEditable;
    return {
      ready,
      pageResult: detection,
    };
  }

  /**
   * Discovers active capabilities on the page.
   */
  public async getCapabilities(bridge: FlowBrowserBridge): Promise<FlowCapabilities> {
    return await flowCapabilityInspector.inspectCapabilities(bridge);
  }

  /**
   * Executes prompt submission with full pre/post verification.
   */
  public async executeSubmission(
    bridge: FlowBrowserBridge,
    item: QueueItem
  ): Promise<{ success: boolean; evidence?: FlowSubmissionEvidence; error?: string }> {
    this.setCheckpoint({
      jobId: item.jobId,
      shotId: item.shotId,
      correlationId: item.correlationId,
      state: "CONFIGURING",
      timestamp: Date.now(),
      retries: 0,
    });

    // 1. Apply configuration
    const configRes = await flowPageAgent.applyConfiguration(bridge, item.config);
    if (!configRes.success) {
      flowLogger.warn(`Configuration rejected: ${configRes.error}`);
      this.setCheckpoint({
        jobId: item.jobId,
        shotId: item.shotId,
        correlationId: item.correlationId,
        state: "FAILED",
        timestamp: Date.now(),
        retries: 0,
        error: configRes.error || "FLOW_CONFIGURATION_FAILED",
      });
      return { success: false, error: configRes.error || "FLOW_CONFIGURATION_FAILED" };
    }

    this.setCheckpoint({
      jobId: item.jobId,
      shotId: item.shotId,
      correlationId: item.correlationId,
      state: "PROMPT_READY",
      timestamp: Date.now(),
      retries: 0,
    });

    // 2. Inject & verify prompt
    const injectRes = await flowPageAgent.injectAndVerifyPrompt(bridge, item.prompt);
    if (!injectRes.success) {
      this.setCheckpoint({
        jobId: item.jobId,
        shotId: item.shotId,
        correlationId: item.correlationId,
        state: "FAILED",
        timestamp: Date.now(),
        retries: 0,
        error: injectRes.error,
      });
      return { success: false, error: injectRes.error };
    }

    this.setCheckpoint({
      jobId: item.jobId,
      shotId: item.shotId,
      correlationId: item.correlationId,
      state: "SUBMITTING",
      timestamp: Date.now(),
      retries: 0,
    });

    // 3. Submit with acceptance gate
    const subRes = await flowPageAgent.submitGenerationWithAcceptance(
      bridge,
      injectRes.verifiedText,
      item.config.aspectRatio,
      item.config.durationSeconds
    );

    if (!subRes.success || !subRes.evidence?.isAccepted) {
      this.setCheckpoint({
        jobId: item.jobId,
        shotId: item.shotId,
        correlationId: item.correlationId,
        state: "FAILED",
        timestamp: Date.now(),
        retries: 0,
        error: subRes.error || "SUBMISSION_NOT_ACCEPTED",
      });
      return { success: false, error: subRes.error || "SUBMISSION_NOT_ACCEPTED" };
    }

    this.setCheckpoint({
      jobId: item.jobId,
      shotId: item.shotId,
      correlationId: item.correlationId,
      state: "SUBMITTED",
      timestamp: Date.now(),
      retries: 0,
    });

    return {
      success: true,
      evidence: subRes.evidence,
    };
  }
}

export const flowAutomationController = new FlowAutomationController();
