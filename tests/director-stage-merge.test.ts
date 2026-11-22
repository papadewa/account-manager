import { describe, expect, it } from "vitest";
import {
  applyStagePatch,
  sliceStagePatch,
} from "../desktop/src/studio/director/directorStageMerge";
import type { DirectorData, DirectorScene } from "../desktop/src/studio/director/types";

function scene(shotNumber: number, overrides: Partial<DirectorScene> = {}): DirectorScene {
  return {
    id: `sc-${shotNumber}`,
    shotNumber,
    shotType: "Medium",
    camera: "50mm static",
    location: "Ruang tamu",
    characters: ["Maya"],
    action: `Aksi shot ${shotNumber}`,
    narration: "",
    visualPrompt: `Prompt awal shot ${shotNumber} yang cukup panjang untuk lolos ambang.`,
    durationSeconds: 4,
    sfxCue: "",
    bgmCue: "",
    ...overrides,
  };
}

function makeData(): DirectorData {
  return {
    schemaVersion: 1,
    concept: "Maya menemukan kontrak palsu yang menyeret keluarganya.",
    genre: "Thriller domestik",
    audience: "18-34",
    tone: "Tegang",
    visualStyle: "Sinematik realistis",
    targetEpisodeSeconds: 30,
    // Deliberately not the episode under revision: a stage patch must not switch it.
    activeEpisodeId: "ep-2",
    characters: [
      {
        id: "char-1",
        name: "Maya",
        role: "Protagonis",
        visualAnchor: "Wanita 27 tahun, rambut hitam lurus",
        wardrobe: "Blazer hitam",
        personality: "Tenang",
        portraitUrl: "media://maya-portrait.png",
        voiceBinding: "voice-maya",
      },
    ],
    episodes: [
      {
        id: "ep-1",
        number: 1,
        title: "Pembukaan",
        logline: "Kontrak palsu ditemukan.",
        hook: "Maya membuka amplop.",
        screenplay: "Naskah asli user.",
        handoffState: "Freeze di reaksi Maya.",
        lastFrameReference: "media://last-frame-ep1.mp4",
        studioProjectId: "proj_director_maya_ep1",
        scenes: [scene(1), scene(2), scene(3)],
      },
      {
        id: "ep-2",
        number: 2,
        title: "Eskalasi",
        logline: "Tekanan naik.",
        hook: "Pintu terbuka.",
        scenes: [scene(1)],
      },
    ],
    skills: ["short-drama-develop", "short-drama-storyboard"],
  };
}

describe("Director stage merge", () => {
  it("develop writes only brief fields and keeps uploaded character assets", () => {
    const data = makeData();
    const before = data.episodes[0].scenes[0];
    const result = applyStagePatch(
      data,
      {
        stage: "develop",
        develop: {
          genre: "Romance Revenge",
          tone: "Dingin dan terukur",
          characters: [
            { name: "maya", role: "Protagonis", wardrobe: "Gaun hitam" },
            { name: "Reyhan", role: "Antagonis", visualAnchor: "Pria 30 tahun" },
          ],
        },
      },
      "ep-1"
    );

    expect(result.data.genre).toBe("Romance Revenge");
    expect(result.data.tone).toBe("Dingin dan terukur");
    expect(result.data.concept).toBe(data.concept);
    expect(result.data.episodes).toBe(data.episodes);
    expect(result.data.activeEpisodeId).toBe("ep-2");

    const maya = result.data.characters?.find((character) => character.name === "Maya");
    expect(maya?.id).toBe("char-1");
    expect(maya?.portraitUrl).toBe("media://maya-portrait.png");
    expect(maya?.voiceBinding).toBe("voice-maya");
    expect(maya?.wardrobe).toBe("Gaun hitam");
    expect(result.data.characters).toHaveLength(2);
    expect(result.data.episodes[0].scenes[0]).toBe(before);
    expect(result.applied).toBe(4);
    expect(result.dropped).toEqual([]);
  });

  it("write changes episode text only and never touches shots or episode count", () => {
    const data = makeData();
    const result = applyStagePatch(
      data,
      {
        stage: "write",
        episode: {
          title: "Judul baru",
          logline: "Logline baru",
          hook: "Aksi baru",
          screenplay: "Naskah baru user",
          handoffState: "Handoff baru",
        },
      },
      "ep-1"
    );

    const episode = result.data.episodes.find((item) => item.id === "ep-1")!;
    expect(episode.title).toBe("Judul baru");
    expect(episode.screenplay).toBe("Naskah baru user");
    expect(episode.scenes).toEqual(data.episodes[0].scenes);
    expect(episode.studioProjectId).toBe("proj_director_maya_ep1");
    expect(result.data.episodes).toHaveLength(2);
    expect(result.data.episodes.find((item) => item.id === "ep-2")).toEqual(data.episodes[1]);
    expect(result.data.activeEpisodeId).toBe("ep-2");
    expect(result.applied).toBe(5);
  });

  it("storyboard keeps duration, prompt, and reference image, and never deletes shots", () => {
    const data = makeData();
    data.episodes[0].scenes[1].referenceImage = "media://ref.png";
    const result = applyStagePatch(
      data,
      {
        stage: "storyboard",
        scenes: [
          {
            shotNumber: 2,
            shotType: "Close-up",
            camera: "85mm handheld",
            location: "Koridor",
            characters: ["Maya", "Reyhan", "Maya"],
            action: "Maya menahan pintu.",
            dialogue: "Maya: \"Jangan.\"",
            narration: "Pintu itu hampir tertutup.",
            sfxCue: "Pintu berderit",
            bgmCue: "Drone rendah",
            // Out-of-stage fields must be ignored even if an agent sends them.
            durationSeconds: 9,
            visualPrompt: "Prompt dari agen yang tidak boleh dipakai",
          },
          { shotNumber: 9, action: "Shot yang tidak ada" },
        ],
      },
      "ep-1"
    );

    const episode = result.data.episodes.find((item) => item.id === "ep-1")!;
    expect(episode.scenes).toHaveLength(3);

    const shot2 = episode.scenes[1];
    expect(shot2.shotType).toBe("Close-up");
    expect(shot2.camera).toBe("85mm handheld");
    expect(shot2.location).toBe("Koridor");
    expect(shot2.characters).toEqual(["Maya", "Reyhan"]);
    expect(shot2.action).toBe("Maya menahan pintu.");
    expect(shot2.dialogue).toBe("Maya: \"Jangan.\"");
    expect(shot2.narration).toBe("Pintu itu hampir tertutup.");
    expect(shot2.sfxCue).toBe("Pintu berderit");
    expect(shot2.bgmCue).toBe("Drone rendah");
    expect(shot2.durationSeconds).toBe(4);
    expect(shot2.visualPrompt).toBe(data.episodes[0].scenes[1].visualPrompt);
    expect(shot2.referenceImage).toBe("media://ref.png");

    expect(episode.scenes[0]).toEqual(data.episodes[0].scenes[0]);
    expect(episode.scenes[2]).toEqual(data.episodes[0].scenes[2]);
    expect(result.applied).toBe(1);
    expect(result.dropped).toEqual(["Shot 9: tidak ada di episode ini."]);
  });

  it("storyboard refuses an unknown shotType but still writes its other fields", () => {
    const data = makeData();
    const result = applyStagePatch(
      data,
      {
        stage: "storyboard",
        scenes: [{ shotNumber: 1, shotType: "Zoom ekstrem", action: "Aksi baru" }],
      },
      "ep-1"
    );

    const shot1 = result.data.episodes[0].scenes[0];
    expect(shot1.shotType).toBe("Medium");
    expect(shot1.action).toBe("Aksi baru");
    expect(result.dropped).toEqual(['Shot 1: shotType "Zoom ekstrem" tidak dikenal.']);
  });

  it("prompts rewrites only visualPrompt", () => {
    const data = makeData();
    const result = applyStagePatch(
      data,
      {
        stage: "prompts",
        scenes: [{ shotNumber: 3, visualPrompt: "Prompt sinematik baru, 9:16 vertikal, tanpa teks." }],
      },
      "ep-1"
    );

    const shot3 = result.data.episodes[0].scenes[2];
    expect(shot3.visualPrompt).toBe("Prompt sinematik baru, 9:16 vertikal, tanpa teks.");
    expect(shot3.action).toBe("Aksi shot 3");
    expect(shot3.durationSeconds).toBe(4);
    expect(result.applied).toBe(1);
  });

  it("edit clamps durations and the episode target without touching text", () => {
    const data = makeData();
    const result = applyStagePatch(
      data,
      {
        stage: "edit",
        targetEpisodeSeconds: 900,
        scenes: [
          { shotNumber: 1, durationSeconds: 42 },
          { shotNumber: 2, durationSeconds: 0 },
        ],
      },
      "ep-1"
    );

    const episode = result.data.episodes.find((item) => item.id === "ep-1")!;
    expect(episode.scenes[0].durationSeconds).toBe(10);
    expect(episode.scenes[1].durationSeconds).toBe(4);
    expect(episode.scenes[0].action).toBe("Aksi shot 1");
    expect(result.data.targetEpisodeSeconds).toBe(600);
    expect(result.applied).toBe(2);
    expect(result.dropped).toEqual(["Shot 2: durationSeconds tidak valid."]);
  });

  it("returns the same data reference when a patch has nothing to write", () => {
    const data = makeData();
    const unchanged = applyStagePatch(
      data,
      { stage: "prompts", scenes: [{ shotNumber: 1, visualPrompt: data.episodes[0].scenes[0].visualPrompt }] },
      "ep-1"
    );
    expect(unchanged.data).toBe(data);
    expect(unchanged.applied).toBe(0);

    const empty = applyStagePatch(data, { stage: "write", episode: {} }, "ep-1");
    expect(empty.data).toBe(data);
    expect(empty.applied).toBe(0);
  });

  it("round-trips sliceStagePatch without crossing stage ownership", () => {
    const data = makeData();
    const revised: DirectorData = {
      ...data,
      genre: "Genre hasil revisi",
      episodes: data.episodes.map((episode) =>
        episode.id !== "ep-1"
          ? episode
          : {
              ...episode,
              title: "Judul hasil revisi",
              scenes: episode.scenes.map((item) => ({
                ...item,
                action: `Aksi revisi ${item.shotNumber}`,
                dialogue: `Tokoh: "Revisi ${item.shotNumber}."`,
                durationSeconds: 7,
              })),
            }
      ),
    };

    const storyboard = applyStagePatch(
      data,
      sliceStagePatch("storyboard", revised, 1),
      "ep-1"
    );
    const storyboardEpisode = storyboard.data.episodes.find((item) => item.id === "ep-1")!;
    expect(storyboardEpisode.scenes[0].action).toBe("Aksi revisi 1");
    expect(storyboardEpisode.scenes[0].dialogue).toBe('Tokoh: "Revisi 1."');
    expect(storyboardEpisode.scenes[0].durationSeconds).toBe(4);
    expect(storyboardEpisode.title).toBe("Pembukaan");
    expect(storyboard.data.genre).toBe("Thriller domestik");

    const edit = applyStagePatch(data, sliceStagePatch("edit", revised, 1), "ep-1");
    const editEpisode = edit.data.episodes.find((item) => item.id === "ep-1")!;
    expect(editEpisode.scenes[0].durationSeconds).toBe(7);
    expect(editEpisode.scenes[0].action).toBe("Aksi shot 1");

    const write = applyStagePatch(data, sliceStagePatch("write", revised, 1), "ep-1");
    const writeEpisode = write.data.episodes.find((item) => item.id === "ep-1")!;
    expect(writeEpisode.title).toBe("Judul hasil revisi");
    expect(writeEpisode.scenes).toEqual(data.episodes[0].scenes);

    const develop = applyStagePatch(data, sliceStagePatch("develop", revised, 1), "ep-1");
    expect(develop.data.genre).toBe("Genre hasil revisi");
    expect(develop.data.episodes).toBe(data.episodes);
  });
});
