import { describe, expect, it } from "vitest";
import { STUDIO_TEMPLATES } from "../desktop/src/studio/templates";
import { buildCanonicalTimeline } from "../desktop/src/studio/timelineHelper";
import {
  defaultCanvasPositions,
  flowBrowserNodeId,
  musicBrowserNodeId,
  normalizeCanvasEdges,
  soundtrackNodeId,
  shotNodeId,
  characterNodeId,
} from "../desktop/src/studio/canvasGraph";
import { validateCanvasGraph } from "../desktop/src/studio/graphValidator";
import { createHistory, pushHistoryEntry, undoHistory, redoHistory } from "../desktop/src/studio/historyState";
import { migrateStudioProject, ShotItem, StudioProject } from "../desktop/src/studio/types";

describe("Phase 14 — Product Experience & Timeline UX Qualification", () => {
  // =========================================================================
  // WORKSTREAM A: TEMPLATE DIFFERENTIATION TESTS
  // =========================================================================
  describe("Workstream A: Template Differentiation Suite", () => {
    it("provides 12 uniquely differentiated templates with varied shot counts", () => {
      expect(STUDIO_TEMPLATES).toHaveLength(12);

      const shotCounts = STUDIO_TEMPLATES.map((t) => t.defaultProject.shots?.length || 0);
      const uniqueShotCounts = new Set(shotCounts);
      // Shot counts vary from 1 (ambience looper) up to 7 (cinematic teaser)
      expect(uniqueShotCounts.size).toBeGreaterThanOrEqual(4);

      // Verify specific templates have their expected distinct production structure
      const viralShorts = STUDIO_TEMPLATES.find((t) => t.id === "viral-shorts")!;
      expect(viralShorts.defaultProject.shots).toHaveLength(6);
      expect(viralShorts.aspectRatio).toBe("9:16");

      const cinematicFilm = STUDIO_TEMPLATES.find((t) => t.id === "cinematic-film")!;
      expect(cinematicFilm.defaultProject.shots).toHaveLength(7);
      expect(cinematicFilm.aspectRatio).toBe("16:9");

      const deepDoc = STUDIO_TEMPLATES.find((t) => t.id === "deep-doc")!;
      expect(deepDoc.defaultProject.shots).toHaveLength(6);
      expect(deepDoc.aspectRatio).toBe("16:9");

      const storybook = STUDIO_TEMPLATES.find((t) => t.id === "children-storybook")!;
      expect(storybook.defaultProject.shots).toHaveLength(5);

      const saasAd = STUDIO_TEMPLATES.find((t) => t.id === "ads-b2b-saas")!;
      expect(saasAd.defaultProject.shots).toHaveLength(5);

      const lofiAmbience = STUDIO_TEMPLATES.find((t) => t.id === "lofi-ambience")!;
      expect(lofiAmbience.defaultProject.shots).toHaveLength(1);
    });

    it("ships motion templates with the mechanism their output needs", () => {
      const mograph = STUDIO_TEMPLATES.find((t) => t.id === "motion-graphics")!;
      // Typography is a timed T1 overlay layer, not baked into the plate.
      const mographOverlays = mograph.defaultProject.overlays || [];
      expect(mographOverlays.length).toBeGreaterThanOrEqual(5);
      expect(mographOverlays.every((o) => o.kind === "text" && Boolean(o.textStyle))).toBe(true);
      const mographTotal = (mograph.defaultProject.shots || []).reduce(
        (sum, s) => sum + (s.durationSeconds || 0),
        0
      );
      for (const overlay of mographOverlays) {
        expect(overlay.startTime + overlay.duration).toBeLessThanOrEqual(mographTotal);
      }
      // Every plate carries its own blend into the next card.
      expect(
        (mograph.defaultProject.shots || []).slice(1).every((s) => s.transitionIn?.type === "crossfade")
      ).toBe(true);

      const mocontrol = STUDIO_TEMPLATES.find((t) => t.id === "motion-control")!;
      const mocontrolShots = mocontrol.defaultProject.shots || [];
      // One continuous camera move per shot, tightened by a timeline crop.
      expect(mocontrolShots.filter((s) => Boolean(s.transform)).length).toBeGreaterThanOrEqual(4);
      expect(mocontrolShots.some((s) => s.transitionIn?.type === "slide-left")).toBe(true);
      expect(mocontrolShots.some((s) => s.transitionIn?.type === "crossfade")).toBe(true);
      expect(mocontrolShots.every((s) => !s.narration)).toBe(true);
      expect((mocontrol.defaultProject.overlays || []).length).toBe(1);
    });

    it("verifies template duration pacing reflects narrative purpose", () => {
      // Cinematic Film teaser has pacing summing to ~75s
      const cinematicFilm = STUDIO_TEMPLATES.find((t) => t.id === "cinematic-film")!;
      const filmTotalDur = cinematicFilm.defaultProject.shots!.reduce(
        (sum, s) => sum + (s.durationSeconds || 0),
        0
      );
      expect(filmTotalDur).toBe(75);

      // Flash sale ad is snappy (18s)
      const flashSale = STUDIO_TEMPLATES.find((t) => t.id === "ads-flash-sale")!;
      const flashSaleDur = flashSale.defaultProject.shots!.reduce(
        (sum, s) => sum + (s.durationSeconds || 0),
        0
      );
      expect(flashSaleDur).toBe(18);

      // B2B SaaS explainer is 35s
      const saasAd = STUDIO_TEMPLATES.find((t) => t.id === "ads-b2b-saas")!;
      const saasDur = saasAd.defaultProject.shots!.reduce(
        (sum, s) => sum + (s.durationSeconds || 0),
        0
      );
      expect(saasDur).toBe(35);
    });

    it("creates a fully hydrated multitrack timeline matching template parameters", () => {
      const template = STUDIO_TEMPLATES.find((t) => t.id === "cinematic-film")!;
      const project: StudioProject = {
        schemaVersion: 2,
        id: "proj_cinematic_instantiated",
        templateId: template.id,
        title: `${template.title} (Salinan)`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        aspectRatio: template.aspectRatio,
        directorPreset: template.badge,
        scriptPayload: "",
        characters: template.defaultProject.characters || [],
        shots: template.defaultProject.shots!.map((s, i) => ({
          ...s,
          id: `shot-${i + 1}`,
          shotNumber: i + 1,
        })),
        soundtrack: template.defaultProject.soundtrack as any,
        voiceover: template.defaultProject.voiceover as any,
        autoDuckingDb: -16,
        burnSubtitles: false,
        exportSettings: {
          format: "mp4",
          resolution: "1080p",
          fps: 30,
          bitrateMbps: 16,
        },
      };

      const timeline = buildCanonicalTimeline(project);
      expect(timeline.tracks).toHaveLength(5); // v1, v2, a1, a2, a3
      const v1Track = timeline.tracks.find((t) => t.id === "v1")!;
      expect(v1Track.clips).toHaveLength(7);
      expect(timeline.totalDurationSeconds).toBe(75);

      // Verify templateId survives project migration
      const migrated = migrateStudioProject(project);
      expect(migrated.templateId).toBe("cinematic-film");
      expect(migrated.shots).toHaveLength(7);
    });
  });

  // =========================================================================
  // WORKSTREAM B: BROWSER FLOW & FLOW MUSIC RESTORATION
  // =========================================================================
  describe("Workstream B: Browser Flow & Flow Music Suite", () => {
    it("registers flowBrowserNode and flowMusicBrowserNode in canvas layout positions", () => {
      const dummyProject: StudioProject = {
        schemaVersion: 2,
        id: "proj_canvas_test",
        title: "Canvas Node Test",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        aspectRatio: "16:9",
        directorPreset: "cinematic",
        scriptPayload: "",
        characters: [{ id: "hero", name: "Hero", description: "Protagonist" }],
        shots: [
          {
            id: "s1",
            shotNumber: 1,
            shotType: "Wide",
            characters: [],
            visualPrompt: "Establishing shot",
            durationSeconds: 5,
            status: "idle",
          },
        ],
        soundtrack: {
          prompt: "Lofi beat",
          genreOrMood: "Lofi",
          durationSeconds: 30,
          volume: 0.5,
          status: "idle",
        },
        voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
        autoDuckingDb: -18,
        burnSubtitles: true,
        exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
      };

      const positions = defaultCanvasPositions(dummyProject);
      expect(positions[flowBrowserNodeId()]).toBeDefined();
      expect(positions[flowBrowserNodeId()].y).toBe(560);

      expect(positions[musicBrowserNodeId()]).toBeDefined();
      expect(positions[musicBrowserNodeId()].y).toBe(560);
    });

    it("preserves flow and music nodes in canvas edges validation", () => {
      const dummyProject: StudioProject = {
        schemaVersion: 2,
        id: "proj_canvas_edges_test",
        title: "Canvas Edges Test",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        aspectRatio: "16:9",
        directorPreset: "cinematic",
        scriptPayload: "",
        characters: [],
        shots: [
          {
            id: "s1",
            shotNumber: 1,
            shotType: "Wide",
            characters: [],
            visualPrompt: "Shot 1",
            durationSeconds: 5,
            status: "idle",
          },
        ],
        soundtrack: {
          prompt: "Beat",
          genreOrMood: "Pop",
          durationSeconds: 15,
          volume: 0.5,
          status: "idle",
        },
        voiceover: { voiceName: "none", volume: 0, status: "completed" },
        autoDuckingDb: 0,
        burnSubtitles: false,
        exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
      };

      // Custom edge connecting shot to flow browser node
      const customEdges = [
        {
          id: "edge-s1-flow",
          source: shotNodeId("s1"),
          target: flowBrowserNodeId(),
          sourceHandle: "shot-out",
          targetHandle: "flow-in",
          animated: true,
        },
        {
          id: "edge-sound-music",
          source: soundtrackNodeId(),
          target: musicBrowserNodeId(),
          sourceHandle: "audio-out",
          targetHandle: "music-in",
          animated: true,
        },
      ];

      const normalized = normalizeCanvasEdges(dummyProject, customEdges);
      expect(normalized.some((e) => e.target === flowBrowserNodeId())).toBe(true);
      expect(normalized.some((e) => e.target === musicBrowserNodeId())).toBe(true);
    });

    it("passes graphValidator when flowBrowserNode is active on canvas", () => {
      const dummyProject: StudioProject = {
        schemaVersion: 2,
        id: "proj_val_test",
        title: "Validation Test",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        aspectRatio: "16:9",
        targetAccountId: "acc_active_test",
        directorPreset: "cinematic",
        scriptPayload: "",
        characters: [],
        shots: [
          {
            id: "s1",
            shotNumber: 1,
            shotType: "Wide",
            characters: [],
            visualPrompt: "Valid visual prompt of establishing scene",
            durationSeconds: 5,
            status: "idle",
          },
        ],
        soundtrack: { prompt: "Music", genreOrMood: "Rock", durationSeconds: 15, volume: 0.5, status: "idle" },
        voiceover: { voiceName: "none", volume: 0, status: "completed" },
        autoDuckingDb: -18,
        burnSubtitles: false,
        exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
      };

      const nodes = [
        { id: "node-script", type: "scriptNode", position: { x: 0, y: 0 }, data: {} },
        { id: "shot-s1", type: "shotNode", position: { x: 300, y: 0 }, data: {} },
        { id: flowBrowserNodeId(), type: "flowBrowserNode", position: { x: 300, y: 560 }, data: {} },
        { id: soundtrackNodeId(), type: "soundtrackNode", position: { x: 600, y: 0 }, data: {} },
        { id: musicBrowserNodeId(), type: "flowMusicBrowserNode", position: { x: 600, y: 560 }, data: {} },
        { id: "node-timeline-output", type: "timelineOutputNode", position: { x: 900, y: 0 }, data: {} },
      ];

      const edges = [
        { id: "e1", source: "node-script", target: "shot-s1" },
        { id: "e2", source: "shot-s1", target: soundtrackNodeId() },
      ];

      const res = validateCanvasGraph(nodes as any, edges as any, dummyProject, "acc_active_test");
      expect(res.valid).toBe(true);
      expect(res.errors).toHaveLength(0);
      expect(res.stats.hasFlowBrowserNode).toBe(true);
    });
  });

  // =========================================================================
  // WORKSTREAM C: STUDIO EDITOR TIMELINE UX TESTS
  // =========================================================================
  describe("Workstream C: Timeline Drag-and-Drop, Replacement & Manipulation", () => {
    function makeEditorProject(): StudioProject {
      return {
        schemaVersion: 2,
        id: "proj_editor_ux",
        title: "Timeline UX Test",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        aspectRatio: "16:9",
        directorPreset: "cinematic",
        scriptPayload: "",
        characters: [],
        shots: [
          {
            id: "shot-A",
            shotNumber: 1,
            shotType: "Wide",
            characters: [],
            visualPrompt: "First Shot A",
            durationSeconds: 4,
            trimStart: 0,
            trimEnd: 4,
            sourceDuration: 4,
            status: "completed",
            videoUrl: "C:/media/shot_a.mp4",
          },
          {
            id: "shot-B",
            shotNumber: 2,
            shotType: "Close-up",
            characters: [],
            visualPrompt: "Second Shot B",
            durationSeconds: 5,
            trimStart: 0,
            trimEnd: 5,
            sourceDuration: 5,
            status: "completed",
            videoUrl: "C:/media/shot_b.mp4",
          },
          {
            id: "shot-C",
            shotNumber: 3,
            shotType: "Medium",
            characters: [],
            visualPrompt: "Third Shot C",
            durationSeconds: 6,
            trimStart: 0,
            trimEnd: 6,
            sourceDuration: 6,
            status: "completed",
            videoUrl: "C:/media/shot_c.mp4",
          },
        ],
        soundtrack: {
          prompt: "Score",
          genreOrMood: "Epic",
          durationSeconds: 15,
          volume: 0.5,
          status: "idle",
        },
        voiceover: { voiceName: "id-ID-ArdiNeural", volume: 1, status: "idle" },
        autoDuckingDb: -18,
        burnSubtitles: true,
        exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
      };
    }

    it("[C1] simulates horizontal clip drag reordering with sequential re-indexing", () => {
      const initialProject = makeEditorProject();
      let history = createHistory(initialProject);

      // Drag shot-A (idx 0) and drop after shot-B (target index 2 in 0-indexed insert)
      const newShots = [...initialProject.shots];
      const [moved] = newShots.splice(0, 1);
      newShots.splice(1, 0, moved); // Insert between B and C -> [B, A, C]
      const reindexed = newShots.map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

      const movedProject = { ...initialProject, shots: reindexed, updatedAt: Date.now() };
      history = pushHistoryEntry(history, movedProject);

      const current = history.entries[history.index];
      expect(current.shots[0].id).toBe("shot-B");
      expect(current.shots[0].shotNumber).toBe(1);
      expect(current.shots[1].id).toBe("shot-A");
      expect(current.shots[1].shotNumber).toBe(2);
      expect(current.shots[2].id).toBe("shot-C");
      expect(current.shots[2].shotNumber).toBe(3);

      // Verify undo atomically restores original [A, B, C] order
      const undoRes = undoHistory(history);
      expect(undoRes).not.toBeNull();
      expect(undoRes!.project.shots[0].id).toBe("shot-A");
      expect(undoRes!.project.shots[0].shotNumber).toBe(1);

      // Verify redo atomically reapplies [B, A, C]
      const redoRes = redoHistory(undoRes!.state);
      expect(redoRes).not.toBeNull();
      expect(redoRes!.project.shots[0].id).toBe("shot-B");
      expect(redoRes!.project.shots[1].id).toBe("shot-A");
    });

    it("[C2] executes footage replacement preserving shot identity and settings", () => {
      const initialProject = makeEditorProject();
      let history = createHistory(initialProject);

      const targetShotId = "shot-B";
      const targetShot = initialProject.shots.find((s) => s.id === targetShotId)!;

      // Replacement with a 10s video asset
      const replacementAsset = {
        id: "asset_new_456",
        filename: "high_res_replacement.mp4",
        filePath: "C:/media/high_res_replacement.mp4",
        duration: 10.0,
      };

      const newSourceDur = Math.max(0.5, replacementAsset.duration);
      // Because new asset (10s) is longer than current duration (5s), preserve current duration
      const finalDur = Math.min(targetShot.durationSeconds, newSourceDur);

      const replacedShot: ShotItem = {
        ...targetShot,
        videoUrl: replacementAsset.filePath,
        assetId: replacementAsset.id,
        sourceDuration: newSourceDur,
        durationSeconds: finalDur,
        trimStart: 0,
        trimEnd: finalDur,
        status: "completed",
        visualPrompt: replacementAsset.filename,
      };

      const updatedProject = {
        ...initialProject,
        shots: initialProject.shots.map((s) => (s.id === targetShotId ? replacedShot : s)),
        updatedAt: Date.now(),
      };
      history = pushHistoryEntry(history, updatedProject);

      const current = history.entries[history.index];
      const replaced = current.shots.find((s) => s.id === targetShotId)!;
      expect(replaced.id).toBe("shot-B"); // Identity strictly preserved
      expect(replaced.shotNumber).toBe(2); // Sequence preserved
      expect(replaced.videoUrl).toBe("C:/media/high_res_replacement.mp4");
      expect(replaced.durationSeconds).toBe(5); // Compatible duration preserved
      expect(replaced.sourceDuration).toBe(10.0);

      // Undo restores original footage URL
      const undoRes = undoHistory(history);
      expect(undoRes!.project.shots.find((s) => s.id === targetShotId)!.videoUrl).toBe(
        "C:/media/shot_b.mp4"
      );
    });

    it("[C2] adapts clip duration when replacement footage is shorter than existing slot", () => {
      const initialProject = makeEditorProject();
      let history = createHistory(initialProject);

      const targetShotId = "shot-C"; // originally 6s
      const targetShot = initialProject.shots.find((s) => s.id === targetShotId)!;

      // Replacement with a shorter 2.5s clip
      const shortAsset = {
        id: "asset_short",
        filePath: "C:/media/short_clip.mp4",
        duration: 2.5,
      };

      const newSourceDur = shortAsset.duration;
      const finalDur = Math.min(targetShot.durationSeconds, newSourceDur); // Capped to 2.5s

      const replacedShot: ShotItem = {
        ...targetShot,
        videoUrl: shortAsset.filePath,
        assetId: shortAsset.id,
        sourceDuration: newSourceDur,
        durationSeconds: finalDur,
        trimStart: 0,
        trimEnd: finalDur,
        status: "completed",
      };

      const updatedProject = {
        ...initialProject,
        shots: initialProject.shots.map((s) => (s.id === targetShotId ? replacedShot : s)),
      };
      history = pushHistoryEntry(history, updatedProject);

      const current = history.entries[history.index];
      const replaced = current.shots.find((s) => s.id === targetShotId)!;
      expect(replaced.durationSeconds).toBe(2.5);
      expect(replaced.trimEnd).toBe(2.5);

      // Verify canonical timeline adapts total duration
      const timeline = buildCanonicalTimeline(current);
      // Shot A (4s) + Shot B (5s) + Shot C (2.5s) = 11.5s
      expect(timeline.totalDurationSeconds).toBe(11.5);
    });

    it("[C4] supports V2 overlay repositioning on timeline", () => {
      const initialProject = makeEditorProject();
      initialProject.overlays = [
        {
          id: "ov_1",
          kind: "text",
          title: "Title Lower Third",
          text: "Headline",
          startTime: 1.0,
          duration: 3.0,
          sourceDuration: 3.0,
          trimStart: 0,
          x: 0,
          y: 0.7,
          scale: 1,
          rotation: 0,
          opacity: 1,
          enabled: true,
        },
      ];

      let history = createHistory(initialProject);

      // Drag overlay to new startTime: 3.5s
      const movedOverlays = initialProject.overlays.map((o) =>
        o.id === "ov_1" ? { ...o, startTime: 3.5 } : o
      );
      history = pushHistoryEntry(history, { ...initialProject, overlays: movedOverlays });

      const current = history.entries[history.index];
      expect(current.overlays![0].startTime).toBe(3.5);
      expect(current.overlays![0].duration).toBe(3.0);

      // Timeline reflects new overlay position
      const timeline = buildCanonicalTimeline(current);
      const v2Track = timeline.tracks.find((t) => t.id === "v2")!;
      expect(v2Track.clips[0].startTime).toBe(3.5);
    });
  });
});
