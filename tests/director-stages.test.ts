import { describe, expect, it } from "vitest";
import {
  countReadyPrompts,
  stageReadiness,
} from "../desktop/src/studio/director/directorStages";
import type { DirectorData, DirectorEpisode, DirectorScene } from "../desktop/src/studio/director/types";

function shots(count: number, duration = 4, promptLength = 60): DirectorScene[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `sc-${index + 1}`,
    shotNumber: index + 1,
    shotType: "Medium" as const,
    camera: "50mm",
    location: "Ruang tamu",
    characters: ["Maya"],
    action: `Aksi ${index + 1}`,
    narration: "",
    visualPrompt: "P".repeat(promptLength),
    durationSeconds: duration,
  }));
}

function episodeWith(scenes: DirectorScene[]): DirectorEpisode {
  return {
    id: "ep-1",
    number: 1,
    title: "Pembukaan",
    logline: "Logline",
    hook: "Hook",
    screenplay: "Naskah adegan yang cukup panjang untuk lolos gerbang naskah.",
    scenes,
  };
}

function makeData(episode: DirectorEpisode, targetEpisodeSeconds = 32): DirectorData {
  return {
    schemaVersion: 1,
    concept: "Maya menemukan kontrak palsu.",
    genre: "Thriller domestik",
    audience: "18-34",
    tone: "Tegang",
    visualStyle: "Sinematik realistis",
    targetEpisodeSeconds,
    activeEpisodeId: "ep-1",
    characters: [],
    episodes: [episode],
    skills: ["short-drama-develop"],
  };
}

describe("Director stage readiness", () => {
  it("develop requires concept, genre, and visual style", () => {
    const episode = episodeWith(shots(8));
    const empty = stageReadiness(
      { ...makeData(episode), concept: "  ", genre: "", visualStyle: "" },
      episode,
      "develop"
    );
    expect(empty.ready).toBe(false);
    expect(empty.reasons).toHaveLength(3);

    expect(stageReadiness(makeData(episode), episode, "develop").ready).toBe(true);
  });

  it("write requires a screenplay and a hook", () => {
    const episode = { ...episodeWith(shots(8)), screenplay: "", hook: "" };
    const readiness = stageReadiness(makeData(episode), episode, "write");
    expect(readiness.ready).toBe(false);
    expect(readiness.reasons).toHaveLength(2);
  });

  it("storyboard requires 8 shots within the duration tolerance", () => {
    const short = episodeWith(shots(3));
    const shortResult = stageReadiness(makeData(short, 12), short, "storyboard");
    expect(shortResult.ready).toBe(false);
    expect(shortResult.reasons[0]).toContain("Minimal 8 shot");

    const ready = episodeWith(shots(8, 4));
    expect(stageReadiness(makeData(ready, 32), ready, "storyboard").ready).toBe(true);

    const tooLong = episodeWith(shots(8, 5));
    const tooLongResult = stageReadiness(makeData(tooLong, 32), tooLong, "storyboard");
    expect(tooLongResult.ready).toBe(false);
    expect(tooLongResult.reasons[0]).toContain("Total durasi 40 dtk");
  });

  it("prompts count only prompts at or above the minimum length", () => {
    const episode = episodeWith([...shots(2), ...shots(2, 4, 10)]);
    expect(countReadyPrompts(episode)).toBe(2);
    const readiness = stageReadiness(makeData(episode), episode, "prompts");
    expect(readiness.ready).toBe(false);
    expect(readiness.reasons[0]).toContain("2 dari 4 shot");
  });

  it("edit reports an episode with no duration", () => {
    const episode = episodeWith(shots(8));
    episode.scenes[2] = { ...episode.scenes[2], durationSeconds: 0 };
    const readiness = stageReadiness(makeData(episode), episode, "edit");
    expect(readiness.ready).toBe(false);
    expect(readiness.reasons.join(" ")).toContain("belum punya durasi");
  });

  it("refuses every stage when no episode is selected", () => {
    const readiness = stageReadiness(makeData(episodeWith(shots(1))), undefined, "storyboard");
    expect(readiness.ready).toBe(false);
    expect(readiness.reasons).toEqual(["Belum ada episode yang dipilih."]);
  });
});
