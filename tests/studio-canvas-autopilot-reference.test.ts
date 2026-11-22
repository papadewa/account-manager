// @vitest-environment jsdom
/**
 * Canvas Auto-Pilot: the Character node wired to a Shot must reach Google Flow
 * twice — its description inside the shot prompt, and its reference image as a
 * chip in the prompt column. These tests exercise the same contract the canvas
 * "1-Click Auto-Pilot" button uses (execution contract -> compiled shot node)
 * and the prompt-column attachment verifier, with a DOM fixture instead of a
 * live Google Flow session.
 */
import { describe, it, expect, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { buildExecutionContract } from "../desktop/electron/services/workflow/executionContract.js";
import { flowPageAgent } from "../desktop/electron/services/flowAutomation/flowPageAgent.js";
import { getDomTraversalHelperScript } from "../desktop/electron/services/flowAutomation/flowSelectorRegistry.js";
import { flowBrowserNodeId, characterNodeId, shotNodeId } from "../desktop/src/studio/canvasGraph";

const HERO_IMAGE = "data:image/png;base64,bW9jay1oZXJvLXJlZmVyZW5jZQ==";

function canvasProject() {
  return {
    id: "proj_canvas_autopilot",
    title: "Canvas Auto-Pilot reference",
    revision: 1,
    aspectRatio: "16:9",
    scriptPayload: "A short cinematic scene",
    characters: [
      {
        id: "@hero",
        name: "Rina",
        description: "rambut pendek hitam, jaket kulit cokelat",
        imageRef: HERO_IMAGE,
      },
      {
        id: "@rival",
        name: "Budi",
        description: "jenggot tipis, kemeja linen putih",
      },
    ],
    shots: [
      {
        id: "s1",
        shotNumber: 1,
        shotType: "Wide",
        visualPrompt: "Wide shot, senja sinematik di pelabuhan",
        characters: [],
        durationSeconds: 8,
      },
    ],
    soundtrack: { prompt: "ambient", genreOrMood: "Ambient", durationSeconds: 10 },
    voiceover: { voiceName: "id-ID-ArdiNeural" },
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 12 },
    canvasLayout: {
      version: 2,
      positions: {},
      edges: [
        { id: "e-char", source: characterNodeId("@hero"), target: shotNodeId("s1") },
        { id: "e-flow", source: shotNodeId("s1"), target: flowBrowserNodeId() },
      ],
    },
  };
}

describe("Canvas Auto-Pilot submits the character reference with the shot prompt", () => {
  it("compiles the connected character description and image into the shot node", () => {
    const contract = buildExecutionContract({
      project: canvasProject(),
      accountId: "acc_test",
      executionId: "exec_canvas_ref",
    });

    expect(contract.queuedShotIds).toEqual(["s1"]);
    const shotNode = contract.workflow.nodes.find((node) => node.id === "node-shot-s1");
    expect(shotNode).toBeTruthy();

    const prompt = String(shotNode?.config?.prompt || "");
    // Shot node prompt...
    expect(prompt).toContain("Wide shot, senja sinematik di pelabuhan");
    // ...plus the character wired to it, and only that character.
    expect(prompt).toContain("Rina: rambut pendek hitam, jaket kulit cokelat");
    expect(prompt).not.toContain("Budi");

    // The canvas Character node's image is what Flow must receive as the
    // reference for this shot.
    expect(shotNode?.config?.referenceImagePath).toBe(HERO_IMAGE);
    expect(shotNode?.config?.referenceImagePaths).toEqual([HERO_IMAGE]);
  });
});

const doms: JSDOM[] = [];

function makePromptBridge(html: string, onDrop: (dom: JSDOM) => void) {
  const dom = new JSDOM(html, {
    url: "https://labs.google/fx/tools/flow/project/p1",
    runScripts: "dangerously",
    pretendToBeVisual: true,
  });
  doms.push(dom);
  const proto = dom.window.HTMLElement.prototype as any;
  proto.getClientRects = function () { return [{ width: 200, height: 100 }]; };
  proto.getBoundingClientRect = function () {
    return { width: 200, height: 100, top: 0, left: 0, right: 200, bottom: 100, x: 0, y: 0 };
  };

  return {
    isAlive: () => true,
    executeInPage: async (body: string) => {
      try {
        const script = `(async function(){ ${getDomTraversalHelperScript()} ${body} })()`;
        const data = await dom.window.eval(script);
        return { success: true, data, durationMs: 1 };
      } catch (error: any) {
        return { success: false, error: error.message, durationMs: 1 };
      }
    },
    dispatchNativeDrop: async () => {
      onDrop(dom);
      return { success: true };
    },
    uploadViaFileChooser: async () => ({ success: false, error: "FILE_CHOOSER_UNAVAILABLE" }),
    setFileInputFiles: async () => ({ success: false, error: "FILE_INPUT_UNAVAILABLE" }),
  } as any;
}

const PROMPT_BOX_HTML = `
  <div class="prompt-box-content">
    <div contenteditable="true" aria-label="Apa yang ingin Anda buat?"></div>
  </div>
`;

afterEach(() => {
  while (doms.length) {
    try { doms.pop()!.window.close(); } catch {}
  }
});

describe("Character reference image lands in the Google Flow prompt column", () => {
  it("reports success only after the dropped character image becomes a prompt chip", async () => {
    const bridge = makePromptBridge(PROMPT_BOX_HTML, (dom) => {
      const box = dom.window.document.querySelector(".prompt-box-content")!;
      box.insertAdjacentHTML(
        "beforeend",
        '<flow-ingredient-chip><img src="https://flow.example/hero-reference.png"></flow-ingredient-chip>'
      );
    });

    const result = await flowPageAgent.attachReferenceImage(bridge, {
      filePath: "C:/refs/hero.png",
      mimeType: "image/png",
    });

    expect(result.success).toBe(true);
    expect(result.method).toBe("native_drag_and_drop");
    // The receipt proves which image reached the prompt column.
    expect(result.evidence?.chipCountBefore).toBe(0);
    expect(result.evidence?.chipCountAfter).toBe(1);
    expect(result.evidence?.chipImageSrc).toBe("https://flow.example/hero-reference.png");
    expect(result.evidence?.thumbnailConfirmed).toBe(true);
    expect(result.evidence?.warning).toBeUndefined();
  }, 20000);

  it("waits for the chip of an accepted native drop while Flow processes the upload", async () => {
    // Live Flow accepts the dropped file immediately but creates the prompt chip
    // only after processing the upload, which took longer than the picker's
    // short verification window and made the image attach twice.
    const bridge = makePromptBridge(PROMPT_BOX_HTML, (dom) => {
      setTimeout(() => {
        dom.window.document.querySelector(".prompt-box-content")!.insertAdjacentHTML(
          "beforeend",
          '<flow-ingredient-chip><img src="https://flow.example/slow-hero.png"></flow-ingredient-chip>'
        );
      }, 2000);
    });

    const result = await flowPageAgent.attachReferenceImage(
      bridge,
      { filePath: "C:/refs/hero.png", mimeType: "image/png" },
      { chipTimeoutMs: 800, thumbnailTimeoutMs: 2000, dropChipTimeoutMs: 6000 }
    );

    expect(result.success).toBe(true);
    expect(result.method).toBe("native_drag_and_drop");
    expect(result.evidence?.chipImageSrc).toBe("https://flow.example/slow-hero.png");
  }, 20000);

  it("warns when the chip exists but Flow has not rendered its image yet", async () => {
    const bridge = makePromptBridge(PROMPT_BOX_HTML, (dom) => {
      dom.window.document
        .querySelector(".prompt-box-content")!
        .insertAdjacentHTML("beforeend", "<flow-ingredient-chip></flow-ingredient-chip>");
    });

    const result = await flowPageAgent.attachReferenceImage(
      bridge,
      { filePath: "C:/refs/hero.png", mimeType: "image/png" },
      { chipTimeoutMs: 1200, thumbnailTimeoutMs: 600, dropChipTimeoutMs: 1200 }
    );

    expect(result.success).toBe(true);
    expect(result.evidence?.chipCountAfter).toBe(1);
    expect(result.evidence?.thumbnailConfirmed).toBe(false);
    expect(String(result.evidence?.warning || "")).toMatch(/THUMBNAIL_UNCONFIRMED/);
  }, 20000);

  it("adds a second reference next to the existing chip instead of replacing it", async () => {
    let drops = 0;
    const bridge = makePromptBridge(PROMPT_BOX_HTML, (dom) => {
      drops += 1;
      dom.window.document
        .querySelector(".prompt-box-content")!
        .insertAdjacentHTML(
          "beforeend",
          `<flow-ingredient-chip><img src="https://flow.example/ref-${drops}.png"></flow-ingredient-chip>`
        );
    });

    const first = await flowPageAgent.attachReferenceImage(
      bridge,
      { filePath: "C:/refs/hero.png", mimeType: "image/png" },
      { chipTimeoutMs: 1200, thumbnailTimeoutMs: 600, dropChipTimeoutMs: 1200 }
    );
    const second = await flowPageAgent.attachReferenceImage(
      bridge,
      { filePath: "C:/refs/ring.png", mimeType: "image/png" },
      { preserveExistingChips: true, chipTimeoutMs: 1200, thumbnailTimeoutMs: 600, dropChipTimeoutMs: 1200 }
    );

    expect(first.evidence?.chipCountAfter).toBe(1);
    expect(second.success).toBe(true);
    expect(second.evidence?.chipCountBefore).toBe(1);
    expect(second.evidence?.chipCountAfter).toBe(2);
    expect(second.evidence?.thumbnailConfirmed).toBe(true);
  }, 20000);

  it("clears the previous shot's reference chip before dropping this shot's image", async () => {
    // Live evidence (shot #4, 21 Nov 2026): the native drop added its chip next
    // to the one shot #3 left behind, so Flow rendered with two references.
    let domRef: JSDOM | null = null;
    const staleChip = `
      <flow-ingredient-chip>
        <span class="hover-icon-overlay"><mat-icon>cancel</mat-icon></span>
        <img src="https://flow.example/previous-shot-character.png">
      </flow-ingredient-chip>
      <script>
        document.querySelector('.hover-icon-overlay').addEventListener('click', function () {
          this.closest('flow-ingredient-chip').remove();
        });
      </script>
    `;
    const bridge = makePromptBridge(`${PROMPT_BOX_HTML}${staleChip}`, (dom) => {
      domRef = dom;
      dom.window.document.querySelector(".prompt-box-content")!.insertAdjacentHTML(
        "beforeend",
        '<flow-ingredient-chip><img src="https://flow.example/shot-4-character.png"></flow-ingredient-chip>'
      );
    });

    const result = await flowPageAgent.attachReferenceImage(
      bridge,
      { filePath: "C:/refs/shot-4.png", mimeType: "image/png" },
      { chipTimeoutMs: 1200, thumbnailTimeoutMs: 600, dropChipTimeoutMs: 1200 }
    );

    expect(result.success).toBe(true);
    expect(result.evidence?.clearedChips).toBe(1);
    expect(result.evidence?.chipCountBefore).toBe(0);
    expect(result.evidence?.chipCountAfter).toBe(1);
    expect(result.evidence?.chipImageSrc).toBe("https://flow.example/shot-4-character.png");
    expect(domRef!.window.document.querySelectorAll("flow-ingredient-chip").length).toBe(1);
  }, 20000);

  it("does not pass off a stale chip from a previous shot as this shot's character image", async () => {
    const bridge = makePromptBridge(
      `${PROMPT_BOX_HTML}<flow-ingredient-chip><img src="https://flow.example/previous-shot-character.png"></flow-ingredient-chip>`,
      () => {
        // The provider accepted the drop but never created a new chip.
      }
    );

    const result = await flowPageAgent.attachReferenceImage(
      bridge,
      {
        filePath: "C:/refs/hero.png",
        base64Data: "bW9jaw==",
        mimeType: "image/png",
      },
      { chipTimeoutMs: 1200, thumbnailTimeoutMs: 600, dropChipTimeoutMs: 1200 }
    );

    expect(result.success).toBe(false);
    expect(String(result.error || "")).toMatch(/belum terunggah|stale/i);
  }, 20000);
});
