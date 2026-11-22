import { describe, expect, it } from "vitest";
import { dialogueOnly, narrationOnly, narrationWordBudget } from "../shared/narration";
import { generateLocalDirectorData } from "../desktop/electron/services/director/directorAgent";

describe("narrator-only voiceover", () => {
  it("strips quoted character dialogue from narration text", () => {
    expect(narrationOnly('Maya: "Aku tidak akan menandatangani ini!"')).toBe("");
    expect(
      narrationOnly('Maya: "Aku tidak akan menandatangani ini!" Hujan turun deras di luar jendela.')
    ).toBe("Hujan turun deras di luar jendela.");
    expect(narrationOnly("")).toBe("");
    expect(narrationOnly(undefined)).toBe("");
  });

  it("keeps premise dialogue out of the storyboard narration (audio lives in the video)", () => {
    const data = generateLocalDirectorData({
      concept:
        'Maya: "Aku tidak akan menandatangani kontrak ini!" Sarah tertawa sinis lalu mendorong dokumen ke seberang meja.',
      genre: "Drama Konglomerat",
      audience: "18-34",
      tone: "Tegang",
      visualStyle: "Sinematik realistis",
      episodeCount: 1,
      targetEpisodeSeconds: 60,
      skills: ["short-drama-develop", "short-drama-storyboard"],
    });

    const narration = data.episodes.flatMap((episode) =>
      episode.scenes.map((scene) => scene.narration).filter(Boolean)
    );

    expect(narration.length).toBeGreaterThan(0);
    expect(narration.every((line) => !line.includes('"'))).toBe(true);
    expect(narration.some((line) => line.includes("menandatangani kontrak ini"))).toBe(false);
    expect(data.episodes[0].screenplay).not.toContain("DIALOG / VO:");
    expect(data.episodes[0].screenplay).toContain("NARASI (VO):");
  });

  it("fills narration from a premise that has no dialogue at all", () => {
    const data = generateLocalDirectorData({
      concept:
        "Satio menemukan cincin batu akik merah peninggalan kakeknya di atas lemari. Ia masih berdiri mematung, rasa penasaran menghampirinya. Di luar, hujan turun deras dan lampu jalan berkedip pelan.",
      genre: "Fantasi Misteri Drama",
      audience: "18-34",
      tone: "Tegang, penasaran",
      visualStyle: "Sinematik realistis",
      episodeCount: 1,
      targetEpisodeSeconds: 30,
      skills: ["short-drama-develop", "short-drama-storyboard"],
    });

    const narration = data.episodes[0].scenes.map((scene) => scene.narration);
    expect(narration.every((line) => line.trim().length > 0)).toBe(true);
    expect(narration.some((line) => /cincin batu akik|hujan turun|mematung/i.test(line))).toBe(true);
  });

  it("writes story narration in the chosen style instead of copying the premise", () => {
    const base = {
      concept:
        "Satio menemukan cincin batu akik merah peninggalan kakeknya di atas lemari. Ia masih berdiri mematung, rasa penasaran menghampirinya. Di luar, hujan turun deras dan lampu jalan berkedip pelan.",
      genre: "Fantasi Misteri Drama",
      audience: "18-34",
      tone: "Tegang, penasaran",
      visualStyle: "Sinematik realistis",
      episodeCount: 1,
      targetEpisodeSeconds: 30,
      skills: ["short-drama-develop", "short-drama-storyboard"] as const,
    };
    const cinematic = generateLocalDirectorData({ ...base, skills: [...base.skills], narrationStyle: "sinematik" });
    const documentary = generateLocalDirectorData({ ...base, skills: [...base.skills], narrationStyle: "dokumenter" });

    const cinematicLines = cinematic.episodes[0].scenes.map((scene) => scene.narration).join(" ");
    const documentaryLines = documentary.episodes[0].scenes.map((scene) => scene.narration).join(" ");

    expect(cinematicLines).not.toBe(documentaryLines);
    expect(cinematicLines).toMatch(/Semuanya bermula|Ada satu peristiwa|Kita mulai dari sini/);
    expect(documentaryLines).toMatch(/Catatan lapangan|Yang terjadi adalah ini|Semua dimulai dari sebuah catatan/);
  });

  it("keeps every narrator line inside the shot word budget (2.5 words/second)", () => {
    const data = generateLocalDirectorData({
      concept:
        "Satio menemukan cincin batu akik merah peninggalan kakeknya di atas lemari. Ia masih berdiri mematung, rasa penasaran menghampirinya. Di luar, hujan turun deras dan lampu jalan berkedip pelan.",
      genre: "Fantasi Misteri Drama",
      audience: "18-34",
      tone: "Tegang, penasaran",
      visualStyle: "Sinematik realistis",
      episodeCount: 1,
      targetEpisodeSeconds: 60,
      skills: ["short-drama-develop", "short-drama-storyboard"],
    });

    for (const scene of data.episodes[0].scenes) {
      const words = scene.narration.split(/\s+/).filter(Boolean).length;
      expect(words).toBeLessThanOrEqual(narrationWordBudget(scene.durationSeconds));
    }
  });

  it("extracts only spoken dialogue, never narration prose", () => {
    expect(dialogueOnly('Maya: "Aku tidak akan menandatangani ini!"')).toBe(
      'Maya: "Aku tidak akan menandatangani ini!"'
    );
    expect(
      dialogueOnly('Maya: "Aku tidak akan menandatangani ini!" Hujan turun deras di luar jendela.')
    ).toBe('Maya: "Aku tidak akan menandatangani ini!"');
    expect(dialogueOnly("Hujan turun deras di luar jendela.")).toBe("");
    expect(dialogueOnly("Maya menahan pintu dengan seluruh tenaganya.")).toBe("");
    expect(dialogueOnly("")).toBe("");
    expect(dialogueOnly(undefined)).toBe("");
  });

  it("keeps screenplay shorthand and each speaker's own line", () => {
    expect(dialogueOnly("MAYA: Jangan pergi.")).toBe("MAYA: Jangan pergi.");
    expect(dialogueOnly('Maya: "Pergi!"\nBudi: "Tidak."')).toBe('Maya: "Pergi!"\nBudi: "Tidak."');
    expect(dialogueOnly('Dia berteriak, "Tolong!" lalu berlari.')).toBe('"Tolong!"');
  });

  it("produces no voiceover for a premise that is only dialogue", () => {
    const data = generateLocalDirectorData({
      concept: '"Aku tidak akan pergi." "Kamu harus pergi sekarang juga." "Tidak. Aku tinggal di sini."',
      genre: "Drama",
      audience: "18-34",
      tone: "Tegang",
      visualStyle: "Sinematik realistis",
      episodeCount: 1,
      targetEpisodeSeconds: 30,
      skills: ["short-drama-develop", "short-drama-storyboard"],
    });

    const narration = data.episodes[0].scenes.map((scene) => scene.narration);
    expect(narration.every((line) => line === "")).toBe(true);
  });
});
