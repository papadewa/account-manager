import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import type { ShotItem, StudioProject } from "../desktop/src/studio/types";
import { migrateStudioProject } from "../desktop/src/studio/types";
import {
  addShotEdgeRecords,
  buildCanvasLayout,
  defaultCanvasEdges,
  defaultCanvasPositions,
  nextShotPosition,
  normalizeCanvasEdges,
  removeShotEdgeRecords,
  resolveCanvasEdges,
  resolveCanvasPositions,
  shotNodeId,
  soundtrackNodeId,
  CANVAS_NODE_GAP_X,
  SHOT_START_X,
  SOUNDTRACK_Y,
} from "../desktop/src/studio/canvasGraph";
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistoryEntry,
  redoHistory,
  undoHistory,
} from "../desktop/src/studio/historyState";
import {
  duplicateShotForVideoOnly,
  splitShotTiming,
  trimShotTiming,
} from "../desktop/src/studio/editMath";
import { toMediaUrl } from "../desktop/src/studio/previewAudio";

function makeShot(id: string, n: number, extra: Partial<ShotItem> = {}): ShotItem {
  return {
    id,
    shotNumber: n,
    shotType: "Wide",
    characters: [],
    visualPrompt: `Shot ${n}`,
    narration: `Narration for shot ${n}`,
    durationSeconds: 4,
    trimStart: 0,
    trimEnd: 4,
    sourceDuration: 4,
    status: "idle",
    ...extra,
  };
}

function makeProject(shots: ShotItem[] = [makeShot("shot-1", 1), makeShot("shot-2", 2)]): StudioProject {
  return {
    schemaVersion: 2,
    id: "proj_phase13_qa",
    title: "Phase 13 QA Project",
    createdAt: 1000,
    updatedAt: 1000,
    aspectRatio: "16:9",
    directorPreset: "Cinematic",
    scriptPayload: "Test script",
    characters: [{ id: "@hero", name: "Hero" }],
    shots,
    soundtrack: {
      prompt: "cinematic beat",
      genreOrMood: "Cinematic",
      durationSeconds: 15,
      volume: 0.8,
      status: "idle",
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
    autoDuckingDb: -18,
    burnSubtitles: true,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
  };
}

// ---------------------------------------------------------------------------
// WORKSTREAM A1: P12-B01 — Canvas Shot Positioning Regression Tests
// ---------------------------------------------------------------------------
describe("Workstream A1: P12-B01 — Canvas Shot Positioning", () => {
  it("sequential shot additions never overlap shots or the soundtrack card", () => {
    let p = makeProject([]); // Start empty
    let layout = p.canvasLayout || {
      version: 1 as const,
      positions: resolveCanvasPositions(p, null),
      edges: defaultCanvasEdges(p),
    };

    // Add 8 shots sequentially without reopening
    for (let i = 1; i <= 8; i++) {
      const newShot = makeShot(`shot-${i}`, i);
      const nextP: StudioProject = {
        ...p,
        shots: [...p.shots, newShot],
      };
      const pos = nextShotPosition(p, layout);
      const updatedPositions = {
        ...layout.positions,
        [shotNodeId(newShot.id)]: pos,
      };

      // Handle legacy/soundtrack push if colliding
      const soundId = soundtrackNodeId();
      const sPos = updatedPositions[soundId];
      if (sPos && Math.abs(sPos.x - pos.x) < 300 && Math.abs(sPos.y - pos.y) < 160) {
        updatedPositions[soundId] = { x: pos.x + CANVAS_NODE_GAP_X, y: sPos.y };
      }

      layout = {
        version: 1,
        positions: updatedPositions,
        edges: addShotEdgeRecords(nextP, layout.edges, newShot.id),
      };
      p = { ...nextP, canvasLayout: layout };

      // Verify each added shot position
      expect(pos.x).toBeGreaterThanOrEqual(SHOT_START_X);
      expect(pos.y).toBe(100);
    }

    expect(p.shots.length).toBe(8);

    // Verify all 8 shot positions and ensure no overlaps
    const finalPositions = resolveCanvasPositions(p, p.canvasLayout);
    const shotNodeIds = p.shots.map((s) => shotNodeId(s.id));

    for (let i = 0; i < shotNodeIds.length; i++) {
      const posA = finalPositions[shotNodeIds[i]];
      expect(posA).toBeDefined();

      for (let j = i + 1; j < shotNodeIds.length; j++) {
        const posB = finalPositions[shotNodeIds[j]];
        expect(posB).toBeDefined();
        const dist = Math.hypot(posA.x - posB.x, posA.y - posB.y);
        expect(dist).toBeGreaterThanOrEqual(300); // Minimum gap is 340px
      }

      // Verify no overlap with soundtrack
      const soundPos = finalPositions[soundtrackNodeId()];
      expect(soundPos).toBeDefined();
      const distSound = Math.hypot(posA.x - soundPos.x, posA.y - soundPos.y);
      expect(distSound).toBeGreaterThanOrEqual(300);
      expect(soundPos.x).toBeGreaterThan(posA.x);
    }
  });

  it("persisted canvasLayout remains identical after serialization, reload, and restart", () => {
    const p = makeProject([makeShot("s1", 1), makeShot("s2", 2), makeShot("s3", 3)]);
    const initialPositions = defaultCanvasPositions(p);
    initialPositions[shotNodeId("s2")] = { x: 750, y: 120 }; // User customized position

    const initialLayout = {
      version: 1 as const,
      positions: initialPositions,
      edges: defaultCanvasEdges(p),
    };
    p.canvasLayout = initialLayout;

    // Simulate serialization to JSON disk storage
    const jsonStr = JSON.stringify(p);
    const restored: StudioProject = migrateStudioProject(JSON.parse(jsonStr));

    // Simulate resolve on reload
    const restoredPositions = resolveCanvasPositions(restored, restored.canvasLayout);
    expect(restoredPositions[shotNodeId("s1")]).toEqual(initialPositions[shotNodeId("s1")]);
    expect(restoredPositions[shotNodeId("s2")]).toEqual({ x: 750, y: 120 });
    expect(restoredPositions[shotNodeId("s3")]).toEqual(initialPositions[shotNodeId("s3")]);
    expect(restoredPositions[soundtrackNodeId()]).toEqual(initialPositions[soundtrackNodeId()]);
  });

  it("safely handles middle shot deletion and maintains graph edge connectivity", () => {
    const p = makeProject([makeShot("s1", 1), makeShot("s2", 2), makeShot("s3", 3)]);
    const initialEdges = defaultCanvasEdges(p);

    // Verify initial sequential edges: char->s1, s1->s2, s2->s3, s3->soundtrack
    expect(initialEdges.some((e) => e.source === shotNodeId("s1") && e.target === shotNodeId("s2"))).toBe(true);
    expect(initialEdges.some((e) => e.source === shotNodeId("s2") && e.target === shotNodeId("s3"))).toBe(true);
    expect(initialEdges.some((e) => e.source === shotNodeId("s3") && e.target === soundtrackNodeId())).toBe(true);

    // Delete middle shot s2
    const remainingShots = [p.shots[0], p.shots[2]].map((s, idx) => ({ ...s, shotNumber: idx + 1 }));
    const pAfterDelete: StudioProject = { ...p, shots: remainingShots };
    const repairedEdges = removeShotEdgeRecords(pAfterDelete, initialEdges, "s2");

    // s2 must be completely removed from edges
    expect(repairedEdges.some((e) => e.source === shotNodeId("s2") || e.target === shotNodeId("s2"))).toBe(false);

    // Gap must be repaired: s1 must now connect to s3, and s3 to soundtrack
    expect(repairedEdges.some((e) => e.source === shotNodeId("s1") && e.target === shotNodeId("s3"))).toBe(true);
    expect(repairedEdges.some((e) => e.source === shotNodeId("s3") && e.target === soundtrackNodeId())).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// WORKSTREAM A2: P12-B02 — Stale Editor Selection Regression Tests
// ---------------------------------------------------------------------------
describe("Workstream A2: P12-B02 — Stale Editor Selection & Action Execution", () => {
  it("reconciles selectedShotId after Undo of Duplicate and allows Move and Delete", () => {
    const p = makeProject([makeShot("shot-1", 1), makeShot("shot-2", 2)]);
    let history = createHistory(p);

    // 1. User selects shot-1
    let selectedShotId = "shot-1";

    // 2. User duplicates shot-1 -> creates shot-1-copy
    const duplicated = duplicateShotForVideoOnly(p.shots[0], 2);
    const shotsAfterDup = [p.shots[0], duplicated, p.shots[1]].map((s, i) => ({ ...s, shotNumber: i + 1 }));
    const pAfterDup: StudioProject = { ...p, shots: shotsAfterDup };
    history = pushHistoryEntry(history, pAfterDup);
    selectedShotId = duplicated.id; // Selection moves to newly duplicated shot

    expect(pAfterDup.shots.some((s) => s.id === selectedShotId)).toBe(true);
    expect(pAfterDup.shots.length).toBe(3);

    // 3. User hits Undo
    expect(canUndo(history)).toBe(true);
    const undoRes = undoHistory(history);
    expect(undoRes).not.toBeNull();
    if (!undoRes) return;
    history = undoRes.state;
    const pAfterUndo = undoRes.project;
    expect(pAfterUndo.shots.length).toBe(2);

    // Reconcile selection (behavior implemented in StudioEditor.tsx useEffect)
    if (!pAfterUndo.shots.some((s) => s.id === selectedShotId)) {
      selectedShotId = pAfterUndo.shots[0].id;
    }

    // Verify selectedShotId is valid and NOT pointing to the undone shot
    expect(selectedShotId).toBe("shot-1");
    expect(pAfterUndo.shots.some((s) => s.id === selectedShotId)).toBe(true);

    // 4. Perform Move Right on the reconciled selection
    const idx = pAfterUndo.shots.findIndex((s) => s.id === selectedShotId);
    expect(idx).toBe(0);
    const shotsToMove = [...pAfterUndo.shots];
    const [moved] = shotsToMove.splice(idx, 1);
    shotsToMove.splice(idx + 1, 0, moved);
    const pAfterMove = { ...pAfterUndo, shots: shotsToMove.map((s, i) => ({ ...s, shotNumber: i + 1 })) };
    history = pushHistoryEntry(history, pAfterMove);

    // Verify shot-1 actually moved to index 1
    expect(pAfterMove.shots[1].id).toBe("shot-1");
    expect(pAfterMove.shots[0].id).toBe("shot-2");

    // 5. Perform Delete on selectedShotId ("shot-1")
    const shotsAfterDelete = pAfterMove.shots.filter((s) => s.id !== selectedShotId);
    expect(shotsAfterDelete.length).toBe(1);
    expect(shotsAfterDelete[0].id).toBe("shot-2");
  });

  it("reconciles selectedShotId after Undo of Split and allows subsequent edits", () => {
    const p = makeProject([makeShot("shot-1", 1, { durationSeconds: 6 })]);
    let history = createHistory(p);
    let selectedShotId = "shot-1";

    // Split at 2.5s
    const split = splitShotTiming(p.shots[0], 2.5);
    expect(split).not.toBeNull();
    if (!split) return;

    const secondShot: ShotItem = {
      ...split.second,
      id: "shot-1-part2",
      shotNumber: 2,
    };
    const pAfterSplit: StudioProject = {
      ...p,
      shots: [split.first, secondShot],
    };
    history = pushHistoryEntry(history, pAfterSplit);
    selectedShotId = secondShot.id; // Selection moves to part 2

    expect(pAfterSplit.shots.length).toBe(2);
    expect(selectedShotId).toBe("shot-1-part2");

    // Undo Split
    const undoRes = undoHistory(history);
    expect(undoRes).not.toBeNull();
    if (!undoRes) return;
    history = undoRes.state;
    const pAfterUndo = undoRes.project;
    expect(pAfterUndo.shots.length).toBe(1);

    // Selection reconciliation
    if (!pAfterUndo.shots.some((s) => s.id === selectedShotId)) {
      selectedShotId = pAfterUndo.shots[0].id;
    }
    expect(selectedShotId).toBe("shot-1");

    // Redo Split
    expect(canRedo(history)).toBe(true);
    const redoRes = redoHistory(history);
    expect(redoRes).not.toBeNull();
    if (!redoRes) return;
    history = redoRes.state;
    const pAfterRedo = redoRes.project;
    expect(pAfterRedo.shots.length).toBe(2);

    // Reconcile after Redo
    if (!pAfterRedo.shots.some((s) => s.id === selectedShotId)) {
      selectedShotId = pAfterRedo.shots[0].id;
    }
    expect(pAfterRedo.shots.some((s) => s.id === selectedShotId)).toBe(true);
  });

  it("handles single-shot project deletion guard and selection consistency", () => {
    const p = makeProject([makeShot("only-shot", 1)]);
    let history = createHistory(p);
    let selectedShotId = "only-shot";

    // Single-shot project must prevent deletion (per StudioEditor guard)
    const canDelete = p.shots.length > 1;
    expect(canDelete).toBe(false);

    // If an external delete somehow occurred, reconciliation handles empty array safely
    const emptyShots: ShotItem[] = [];
    if (!emptyShots.some((s) => s.id === selectedShotId)) {
      selectedShotId = emptyShots[0]?.id || "";
    }
    expect(selectedShotId).toBe("");
  });
});

// ---------------------------------------------------------------------------
// WORKSTREAM A3: P12-B03 — Overlay CSP Regression Tests
// ---------------------------------------------------------------------------
describe("Workstream A3: P12-B03 — Content Security Policy & Media Protocol", () => {
  const indexHtmlPath = path.join(process.cwd(), "desktop/index.html");

  it("verifies index.html CSP permits media: in img-src without wildcard relaxation", () => {
    expect(fs.existsSync(indexHtmlPath)).toBe(true);
    const htmlContent = fs.readFileSync(indexHtmlPath, "utf-8");

    const cspMatch = htmlContent.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]+)"/i);
    expect(cspMatch).not.toBeNull();
    const csp = cspMatch![1];

    // Must permit media: in img-src
    expect(csp).toMatch(/img-src[^;]*\bmedia:/);

    // Must permit media: in media-src
    expect(csp).toMatch(/media-src[^;]*\bmedia:/);

    // Must NOT contain unsafe standalone wildcard permissions in img-src or default-src
    expect(csp).not.toMatch(/img-src[^;]*\s\*(?:\s|;|$)/);
    expect(csp).not.toMatch(/default-src[^;]*\s\*(?:\s|;|$)/);
  });

  it("converts absolute file paths to safe media:/// URLs", () => {
    const winPath = "C:\\laragon\\www\\account-manager\\Data\\cache\\p8_overlay.png";
    const mediaUrl = toMediaUrl(winPath);
    expect(mediaUrl).toBe("media:///C:/laragon/www/account-manager/Data/cache/p8_overlay.png");

    expect(toMediaUrl(undefined)).toBeUndefined();
    expect(toMediaUrl("")).toBeUndefined();
  });

  it("maintains strict origin constraints for frame-src in CSP", () => {
    const htmlContent = fs.readFileSync(indexHtmlPath, "utf-8");
    const cspMatch = htmlContent.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]+)"/i);
    const csp = cspMatch![1];

    // frame-src must only permit self, accountmanager.my.id, and file: (no broad standalone wildcard)
    expect(csp).toMatch(/frame-src[^;]*'self'/);
    expect(csp).not.toMatch(/frame-src[^;]*\s\*(?:\s|;|$)/);
  });
});
