import { describe, it, expect } from "vitest";
import { buildCanvasOverlayClips } from "../shared/canvasOverlays";

const shots = [
  { id: "s1", shotNumber: 1, durationSeconds: 4 },
  { id: "s2", shotNumber: 2, durationSeconds: 6 },
];

describe("Canvas media cards become timeline overlays", () => {
  it("places a connected video over its shot window and an image inset on the next shot", () => {
    const clips = buildCanvasOverlayClips({
      shots,
      nodes: [
        { id: "media_v", kind: "video", label: "B-roll kota", mediaUrl: "C:/media/kota.mp4" },
        { id: "media_i", kind: "image", label: "Botol Aroma", mediaUrl: "C:/media/botol.png" },
      ],
      edges: [
        { source: "media_v", target: "shot-s1" },
        { source: "media_i", target: "shot-s2" },
      ],
    });

    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({
      id: "ov-canvas-s1-media_v",
      kind: "video",
      startTime: 0,
      duration: 4,
      scale: 1,
      mediaUrl: "C:/media/kota.mp4",
    });
    expect(clips[1]).toMatchObject({
      id: "ov-canvas-s2-media_i",
      kind: "image",
      startTime: 4,
      duration: 6,
      scale: 0.45,
    });
  });

  it("ignores unwired cards and cards without a media file", () => {
    const clips = buildCanvasOverlayClips({
      shots,
      nodes: [
        { id: "media_a", kind: "image", mediaUrl: "C:/media/a.png" },
        { id: "media_b", kind: "video", mediaUrl: "   " },
        { id: "text_1", kind: "text" },
      ],
      edges: [{ source: "media_a", target: "shot-s1" }],
    });

    expect(clips.map((clip) => clip.id)).toEqual(["ov-canvas-s1-media_a"]);
  });

  it("repeats a card wired to several shots at each shot's own window", () => {
    const clips = buildCanvasOverlayClips({
      shots,
      nodes: [{ id: "media_logo", kind: "image", mediaUrl: "C:/media/logo.png" }],
      edges: [
        { source: "media_logo", target: "shot-s1" },
        { source: "media_logo", target: "shot-s2" },
      ],
    });

    expect(clips.map((clip) => [clip.startTime, clip.duration])).toEqual([
      [0, 4],
      [4, 6],
    ]);
  });
});
