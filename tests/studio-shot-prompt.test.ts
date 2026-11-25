import { describe, it, expect } from "vitest";
import { buildExecutionContract } from "../desktop/electron/services/workflow/executionContract.js";
import { compileProjectToWorkflow } from "../desktop/electron/services/workflow/projectWorkflowCompiler";
import {
  addShotEdgeRecords,
  defaultCanvasEdges,
  flowBrowserNodeId,
  normalizeCanvasEdges,
  resolveCanvasEdges,
  shotNodeId,
} from "../desktop/src/studio/canvasGraph";
import {
  NO_BGM_PROMPT_DIRECTION,
  composeShotPrompt,
  resolveShotCharacterIds,
} from "../shared/shotPrompt";

const characters = [
  { id: "@hero", name: "Rina", description: "rambut pendek hitam, jaket kulit cokelat" },
  { id: "@rival", name: "Budi", description: "jenggot tipis, kemeja linen putih" },
];

function shot(overrides: Record<string, any> = {}) {
  return {
    id: "s1",
    shotNumber: 1,
    visualPrompt: "Wide shot, senja sinematik",
    characters: [],
    durationSeconds: 4,
    ...overrides,
  };
}

describe("Shot prompt composition", () => {
  it("adds the description of a character connected by a canvas edge", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters,
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(composed.prompt).toContain("Wide shot, senja sinematik");
    expect(composed.prompt).toContain("Rina: rambut pendek hitam, jaket kulit cokelat");
    expect(composed.prompt).not.toContain("Budi");
    expect(composed.characterIds).toEqual(["@hero"]);
  });

  it("merges shot assignment and canvas edge without duplicating a character", () => {
    const composed = composeShotPrompt({
      shot: shot({ characters: ["@hero", "@rival"] }),
      characters,
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(resolveShotCharacterIds({
      shot: shot({ characters: ["@hero"] }),
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    })).toEqual(["@hero"]);
    expect(composed.characterIds).toEqual(["@hero", "@rival"]);
    expect(composed.prompt.match(/Rina:/g)).toHaveLength(1);
  });

  it("leaves the visual prompt untouched when no character is attached", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters,
      edges: [{ source: "char-@hero", target: shotNodeId("s2") }],
    });

    expect(composed.prompt).toContain("Wide shot, senja sinematik");
    expect(composed.prompt).toContain(NO_BGM_PROMPT_DIRECTION);
    expect(composed.characterIds).toEqual([]);
  });

  it("applies the project visual style to every shot prompt", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      style: "3D animated storybook, soft lighting",
    });

    expect(composed.prompt).toContain("Wide shot, senja sinematik");
    expect(composed.prompt).toContain("Gaya visual konsisten");
    expect(composed.prompt).toContain("3D animated storybook, soft lighting");
  });

  it("resolves character imageRef as referenceImage for connected character", () => {
    const charsWithImage = [
      { id: "@hero", name: "Rina", description: "rambut pendek", imageRef: "data:image/png;base64,mockHero" },
    ];
    const composed = composeShotPrompt({
      shot: shot(),
      characters: charsWithImage,
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(composed.referenceImage).toBe("data:image/png;base64,mockHero");
  });

  it("collects every reference wired into the shot, primary reference first", () => {
    const composed = composeShotPrompt({
      shot: shot({ referenceImage: "C:/refs/opening_frame.png" }),
      characters: [
        {
          id: "@hero",
          name: "Rina",
          description: "rambut pendek hitam, jaket kulit cokelat",
          imageRef: "C:/refs/rina.png",
        },
      ],
      edges: [
        { source: "char-@hero", target: shotNodeId("s1") },
        { source: "node-prop-ring", target: shotNodeId("s1") },
      ],
      canvasNodes: [
        {
          id: "node-prop-ring",
          kind: "property",
          label: "Cincin",
          mediaUrl: "C:/refs/ring.png",
        },
      ],
    });

    expect(composed.referenceImages).toEqual([
      "C:/refs/opening_frame.png",
      "C:/refs/ring.png",
      "C:/refs/rina.png",
    ]);
    expect(composed.referenceImage).toBe("C:/refs/opening_frame.png");
  });

  it("drops duplicate references and caps how many chips a shot carries", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [
        { id: "@hero", name: "Rina", description: "rambut pendek", imageRef: "C:/refs/rina.png" },
        { id: "@rival", name: "Budi", description: "jenggot tipis", imageRef: "C:/refs/rina.png" },
      ],
      edges: [
        { source: "char-@hero", target: shotNodeId("s1") },
        { source: "char-@rival", target: shotNodeId("s1") },
        { source: "node-a", target: shotNodeId("s1") },
        { source: "node-b", target: shotNodeId("s1") },
        { source: "node-c", target: shotNodeId("s1") },
      ],
      canvasNodes: [
        { id: "node-a", kind: "image", label: "A", mediaUrl: "C:/refs/a.png" },
        { id: "node-b", kind: "image", label: "B", mediaUrl: "C:/refs/b.png" },
        { id: "node-c", kind: "image", label: "C", mediaUrl: "C:/refs/c.png" },
      ],
    });

    expect(composed.referenceImages).toEqual([
      "C:/refs/a.png",
      "C:/refs/b.png",
      "C:/refs/c.png",
    ]);
    expect(composed.referenceImages).not.toContain("C:/refs/rina.png");
  });

  it("prioritizes shot referenceImage over character imageRef", () => {
    const charsWithImage = [
      { id: "@hero", name: "Rina", description: "rambut pendek", imageRef: "data:image/png;base64,mockHero" },
    ];
    const composed = composeShotPrompt({
      shot: shot({ referenceImage: "C:/images/custom_shot_ref.png" }),
      characters: charsWithImage,
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(composed.referenceImage).toBe("C:/images/custom_shot_ref.png");
  });

  it("instructs the model to keep the character identical to the attached image", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [
        { id: "@hero", name: "Rina", description: "rambut pendek hitam", imageRef: "C:/refs/rina.png" },
      ],
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(composed.prompt).toContain("Konsistensi dengan gambar referensi (wajib):");
    expect(composed.prompt).toContain('Referensi 1 — gambar karakter "Rina"');
    expect(composed.prompt).toContain("wajib sama persis dengan gambar referensi");
    expect(composed.prompt).toContain("jangan mendesain ulang");
  });

  it("names each property reference and forbids changing its shape", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [],
      edges: [{ source: "node-prop-ring", target: shotNodeId("s1") }],
      canvasNodes: [
        { id: "node-prop-ring", kind: "property", label: "Cincin", mediaUrl: "C:/refs/ring.png" },
      ],
    });

    expect(composed.prompt).toContain("Referensi 1 — gambar properti \"Cincin\"");
    expect(composed.prompt).toContain("jangan mengganti, menambah, atau mengubah bentuknya");
  });

  it("numbers references in chip order so the prompt matches the Flow prompt bar", () => {
    const composed = composeShotPrompt({
      shot: shot({ referenceImage: "C:/refs/opening_frame.png" }),
      characters: [
        { id: "@hero", name: "Rina", description: "rambut pendek", imageRef: "C:/refs/rina.png" },
      ],
      edges: [
        { source: "char-@hero", target: shotNodeId("s1") },
        { source: "node-prop-ring", target: shotNodeId("s1") },
      ],
      canvasNodes: [
        { id: "node-prop-ring", kind: "property", label: "Cincin", mediaUrl: "C:/refs/ring.png" },
      ],
    });

    expect(composed.referenceImages).toEqual([
      "C:/refs/opening_frame.png",
      "C:/refs/ring.png",
      "C:/refs/rina.png",
    ]);
    expect(composed.prompt).toContain("Referensi 1 — gambar acuan shot");
    expect(composed.prompt).toContain('Referensi 2 — gambar properti "Cincin"');
    expect(composed.prompt).toContain('Referensi 3 — gambar karakter "Rina"');
  });

  it("adds no reference-consistency block without reference images", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters,
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(composed.referenceImages).toEqual([]);
    expect(composed.prompt).not.toContain("Konsistensi dengan gambar referensi");
  });
});

describe("Video prompt speaks only explicit dialogue", () => {
  it("never turns narration into spoken dialogue", () => {
    const composed = composeShotPrompt({
      shot: shot({ narration: "Hari itu hujan turun tanpa henti di kota kecil." }),
      characters,
      edges: [{ source: "char-@hero", target: shotNodeId("s1") }],
    });

    expect(composed.prompt).toContain("Rina:");
    expect(composed.prompt).not.toContain("Dialog yang diucapkan");
    expect(composed.prompt).not.toContain("Hari itu hujan");
  });

  it("writes an explicit dialogue line into the lip-sync block", () => {
    const composed = composeShotPrompt({
      shot: shot({
        dialogue: 'MAYA: "Jangan pergi."',
        narration: "Maya menahan pintu dengan seluruh tenaganya.",
      }),
      characters: [{ id: "@maya", name: "Maya", description: "rambut pendek, kemeja putih" }],
      edges: [{ source: "char-@maya", target: shotNodeId("s1") }],
    });

    expect(composed.prompt).toContain("Dialog yang diucapkan oleh Maya");
    expect(composed.prompt).toContain('MAYA: "Jangan pergi."');
    // The line is already quoted, so the block must not add a second pair.
    expect(composed.prompt).not.toContain('"MAYA: "Jangan pergi.""');
    expect(composed.prompt).not.toContain("Maya menahan pintu");
  });

  it("quotes a screenplay-shorthand line exactly once", () => {
    const composed = composeShotPrompt({
      shot: shot({ dialogue: "Maya: Jangan pergi." }),
    });

    expect(composed.prompt).toContain('\n"Maya: Jangan pergi."');
  });

  it("adds no speech block for a shot without dialogue", () => {
    const composed = composeShotPrompt({ shot: shot() });

    expect(composed.prompt).toContain("Wide shot, senja sinematik");
    expect(composed.prompt).toContain(NO_BGM_PROMPT_DIRECTION);
    expect(composed.prompt).not.toContain("Dialog");
  });
});

describe("Canvas edges gate provider execution", () => {
  it("does not re-add provider edges to an existing layout", () => {
    const project: any = {
      id: "proj_edges",
      shots: [shot()],
      characters,
      soundtrack: { prompt: "ambient" },
      canvasLayout: { version: 2, positions: {}, edges: [] },
    };
    project.canvasLayout.edges = defaultCanvasEdges(project);

    const disconnected = project.canvasLayout.edges.filter(
      (edge: any) => !(edge.source === shotNodeId("s1") && edge.target === flowBrowserNodeId())
    );
    const normalized = normalizeCanvasEdges(project, disconnected);
    expect(
      normalized.some(
        (edge) => edge.source === shotNodeId("s1") && edge.target === flowBrowserNodeId()
      )
    ).toBe(false);

    // Version 2 is authoritative, so resolving keeps the user's disconnect.
    expect(
      resolveCanvasEdges(project, { ...project.canvasLayout, edges: normalized }).some(
        (edge) => edge.target === flowBrowserNodeId()
      )
    ).toBe(false);
  });

  it("migrates a version 1 layout once so legacy projects keep running", () => {
    const project: any = {
      id: "proj_legacy_layout",
      shots: [shot()],
      characters: [],
      soundtrack: { prompt: "ambient" },
      canvasLayout: { version: 1, positions: {}, edges: [] },
    };
    project.canvasLayout.edges = defaultCanvasEdges(project);
    const disconnected = project.canvasLayout.edges.filter(
      (edge: any) => !(edge.source === shotNodeId("s1") && edge.target === flowBrowserNodeId())
    );

    const migrated = resolveCanvasEdges(project, { ...project.canvasLayout, edges: disconnected });
    expect(migrated.some((edge) => edge.target === flowBrowserNodeId())).toBe(true);
  });

  it("adds a new shot without silently wiring it to the provider", () => {
    const project: any = {
      id: "proj_add_shot",
      shots: [shot()],
      characters: [],
      soundtrack: { prompt: "ambient" },
      canvasLayout: { version: 2, positions: {}, edges: [] },
    };
    project.canvasLayout.edges = defaultCanvasEdges(project);
    const withNewShot = {
      ...project,
      shots: [...project.shots, shot({ id: "s2", shotNumber: 2 })],
    };

    const edges = addShotEdgeRecords(withNewShot, project.canvasLayout.edges, "s2");
    // The existing shot keeps its provider wiring; the new shot starts unwired
    // and the card offers an explicit "sambungkan" action.
    expect(
      edges.some((edge) => edge.source === shotNodeId("s1") && edge.target === flowBrowserNodeId())
    ).toBe(true);
    expect(
      edges.some((edge) => edge.source === shotNodeId("s2") && edge.target === flowBrowserNodeId())
    ).toBe(false);
    expect(
      edges.some((edge) => edge.source === shotNodeId("s1") && edge.target === shotNodeId("s2"))
    ).toBe(true);
    expect(
      edges.some((edge) => edge.source === shotNodeId("s2") && edge.target === "node-soundtrack")
    ).toBe(true);
  });
});

describe("Canvas text and reference cards reach the prompt", () => {
  it("appends a wired text card as an extra direction", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [],
      edges: [{ source: "text_1", target: shotNodeId("s1") }],
      canvasNodes: [{ id: "text_1", kind: "text", text: "Gerakan kamera lambat, tanpa cuts" }],
    });

    expect(composed.prompt).toContain("Arahan tambahan:");
    expect(composed.prompt).toContain("- Gerakan kamera lambat, tanpa cuts");
  });

  it("appends a wired image reference description and the shot reference note", () => {
    const composed = composeShotPrompt({
      shot: shot({ referenceNote: "Wajah menghadap kiri, tinggi badan proporsional" }),
      characters: [],
      edges: [
        { source: "media_1", target: shotNodeId("s1") },
        { source: "media_2", target: shotNodeId("s2") },
      ],
      canvasNodes: [
        { id: "media_1", kind: "image", label: "Botol Aroma", text: "Botol kristal dengan tutup emas" },
        { id: "media_2", kind: "video", label: "Kota", text: "Tidak boleh ikut" },
      ],
    });

    expect(composed.prompt).toContain("Referensi visual:");
    expect(composed.prompt).toContain("- Acuan shot: Wajah menghadap kiri, tinggi badan proporsional");
    expect(composed.prompt).toContain("- Botol Aroma (gambar): Botol kristal dengan tutup emas");
    expect(composed.prompt).not.toContain("Tidak boleh ikut");
  });

  it("ignores unwired text and media cards", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [],
      edges: [{ source: "text_1", target: shotNodeId("s2") }],
      canvasNodes: [
        { id: "text_1", kind: "text", text: "Arahan untuk shot lain" },
        { id: "media_9", kind: "image", text: "Tidak tersambung" },
      ],
    });

    expect(composed.prompt).toContain("Wide shot, senja sinematik");
    expect(composed.prompt).toContain(NO_BGM_PROMPT_DIRECTION);
  });
});

describe("Compiled workflow carries character references", () => {
  const project: any = {
    id: "proj_compile_chars",
    title: "Character compile",
    aspectRatio: "16:9",
    shots: [shot()],
    characters,
    soundtrack: { prompt: "ambient", genreOrMood: "Ambient" },
    exportSettings: { resolution: "1080p", fps: 30, format: "mp4" },
    canvasLayout: { version: 2, positions: {}, edges: [] },
  };
  project.canvasLayout.edges = [
    { id: "edge-char-hero", source: "char-@hero", target: shotNodeId("s1") },
    { id: "edge-shot-flow", source: shotNodeId("s1"), target: flowBrowserNodeId() },
    { id: "edge-music", source: "node-soundtrack", target: "node-music-browser" },
  ];

  it("injects the connected character description into the shot node prompt", () => {
    const workflow = compileProjectToWorkflow(project);
    const shotNode = workflow.nodes.find((node) => node.id === "node-shot-s1");
    expect(String(shotNode?.config?.prompt)).toContain("rambut pendek hitam, jaket kulit cokelat");
    expect(String(shotNode?.config?.prompt)).not.toContain("kemeja linen putih");
  });

  it("carries a connected text card into the compiled shot prompt", () => {
    const withText = JSON.parse(JSON.stringify(project));
    withText.canvasNodes = [{ id: "text_1", kind: "text", text: "Gunakan lensa 35mm" }];
    withText.canvasLayout.edges.push({ id: "edge-text", source: "text_1", target: shotNodeId("s1") });

    const workflow = compileProjectToWorkflow(withText);
    const shotNode = workflow.nodes.find((node) => node.id === "node-shot-s1");
    expect(String(shotNode?.config?.prompt)).toContain("Arahan tambahan:");
    expect(String(shotNode?.config?.prompt)).toContain("Gunakan lensa 35mm");
  });

  it("counts only connected shots in the execution contract", () => {
    const contract = buildExecutionContract({
      project,
      accountId: "acc_1",
      executionId: "exec_chars",
    });
    expect(contract.queuedShotIds).toEqual(["s1"]);
    const shotNode = contract.workflow.nodes.find((node) => node.id === "node-shot-s1");
    expect(String(shotNode?.config?.prompt)).toContain("Rina");
  });

  it("drops music from the contract when Soundtrack is disconnected from Flow Music", () => {
    const disconnected = JSON.parse(JSON.stringify(project));
    disconnected.canvasLayout.edges = disconnected.canvasLayout.edges.filter(
      (edge: any) => edge.id !== "edge-music"
    );

    const contract = buildExecutionContract({
      project: disconnected,
      accountId: "acc_1",
      executionId: "exec_no_music",
    });
    expect(contract.workflow.nodes.some((node) => node.kind === "musicfx")).toBe(false);
    expect(
      contract.workflow.edges.some((edge) => edge.sourceNodeId === "node-musicfx-soundtrack")
    ).toBe(false);
  });
});

describe("Unfilled character cards never reach the prompt", () => {
  const untouched = {
    id: "@karakter_1",
    name: "Karakter 1",
    description: "Deskripsi ciri visual...",
  };

  it("skips a freshly added character whose description is still the input hint", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [untouched],
      edges: [{ source: "char-@karakter_1", target: shotNodeId("s1") }],
    });

    expect(composed.prompt).toContain("Wide shot, senja sinematik");
    expect(composed.prompt).toContain(NO_BGM_PROMPT_DIRECTION);
    expect(composed.characterIds).toEqual([]);
  });

  it("keeps the placeholder out of the compiled workflow prompt", () => {
    const project: any = {
      id: "proj_placeholder",
      title: "Placeholder",
      aspectRatio: "16:9",
      shots: [shot()],
      characters: [untouched],
      soundtrack: { prompt: "ambient", genreOrMood: "Ambient" },
      exportSettings: { resolution: "1080p", fps: 30, format: "mp4" },
      canvasLayout: {
        version: 2,
        positions: {},
        edges: [
          { id: "edge-char", source: "char-@karakter_1", target: shotNodeId("s1") },
          { id: "edge-flow", source: shotNodeId("s1"), target: flowBrowserNodeId() },
        ],
      },
    };

    const workflow = compileProjectToWorkflow(project);
    const prompt = String(
      workflow.nodes.find((node) => node.id === "node-shot-s1")?.config?.prompt
    );
    expect(prompt).toContain("Wide shot, senja sinematik");
    expect(prompt).toContain(NO_BGM_PROMPT_DIRECTION);
    expect(prompt).not.toContain("Deskripsi ciri visual");
  });

  it("still uses a filled-in character next to an untouched one", () => {
    const composed = composeShotPrompt({
      shot: shot(),
      characters: [
        untouched,
        { id: "@hero", name: "Rina", description: "rambut pendek hitam, jaket kulit cokelat" },
      ],
      edges: [
        { source: "char-@karakter_1", target: shotNodeId("s1") },
        { source: "char-@hero", target: shotNodeId("s1") },
      ],
    });

    expect(composed.prompt).toContain("Rina: rambut pendek hitam, jaket kulit cokelat");
    expect(composed.prompt).not.toContain("Karakter 1");
    expect(composed.characterIds).toEqual(["@hero"]);
  });
});
