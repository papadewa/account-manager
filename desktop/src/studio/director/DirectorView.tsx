import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  ClipboardPaste,
  Copy,
  Edit2,
  FileText,
  Film,
  FolderOpen,
  GripVertical,
  Layers,
  Link2,
  Loader2,
  Mic,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Video,
  Volume2,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import type { StudioProject } from "../types";
import type { Account, Group } from "../../types";
import type {
  DirectorCharacter,
  DirectorData,
  DirectorEpisode,
  DirectorGenerateInput,
  DirectorGenerateResult,
  DirectorScene,
  DirectorShotType,
} from "./types";
import { createDefaultDirectorData, migrateDirectorData } from "./types";
import { buildStudioProjectFromEpisode, sumEpisodeDuration } from "./directorBridge";
import {
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isRoleLabelName,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";

const SHOT_TYPES: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];

interface DirectorViewProps {
  project: StudioProject;
  onUpdateProject: (project: StudioProject) => void;
  onOpenStudioProject: (
    project: StudioProject,
    options?: { autoPilot?: boolean; targetView?: "canvas" | "editor" }
  ) => void;
  selectedAccountId?: string;
  accounts?: Account[];
  groups?: Group[];
  onOpenAccountTab?: (accountId: string) => void;
  projects?: StudioProject[];
  onSelectProject?: (project: StudioProject | null) => void;
  onCreateProject?: () => void;
}

function nextSceneId(episode: DirectorEpisode): string {
  const highest = episode.scenes.reduce((max, scene) => {
    const match = scene.id.match(/(\d+)$/);
    return Math.max(max, match ? Number(match[1]) : 0);
  }, 0);
  return `ep${episode.number}-sc${highest + 1}`;
}

export const DirectorView: React.FC<DirectorViewProps> = ({
  project,
  onUpdateProject,
  onOpenStudioProject,
  selectedAccountId,
  accounts = [],
  groups = [],
  onOpenAccountTab,
  projects = [],
  onSelectProject,
  onCreateProject,
}) => {
  const [data, setData] = useState<DirectorData>(
    () => migrateDirectorData(project.directorData) || createDefaultDirectorData()
  );
  const [projectTitleInput, setProjectTitleInput] = useState<string>(project.title || "Projek Video");
  const [isTitleDirty, setIsTitleDirty] = useState<boolean>(false);
  const [savedJustNow, setSavedJustNow] = useState<boolean>(false);

  useEffect(() => {
    setData(migrateDirectorData(project.directorData) || createDefaultDirectorData());
    setProjectTitleInput(project.title || "Projek Video");
    setIsTitleDirty(false);
  }, [project.id]);

  const handleSaveTitle = useCallback(() => {
    const trimmed = projectTitleInput.trim() || "Projek Video";
    onUpdateProject({
      ...project,
      title: trimmed,
      directorData: data,
      updatedAt: Date.now(),
    });
    setIsTitleDirty(false);
    setSavedJustNow(true);
    setTimeout(() => setSavedJustNow(false), 2000);
  }, [projectTitleInput, onUpdateProject, project, data]);

  const [generating, setGenerating] = useState(false);
  const [useSession, setUseSession] = useState(true);

  // Filter accounts strictly to LLM services (ChatGPT, Gemini, Claude, Grok, Qwen, DeepSeek, Dola, etc.)
  const llmAccounts = useMemo(() => {
    const keywords = [
      "chatgpt",
      "openai",
      "gpt",
      "gemini",
      "claude",
      "anthropic",
      "grok",
      "xai",
      "qwen",
      "tongyi",
      "deepseek",
      "perplexity",
      "copilot",
      "mistral",
      "lechat",
      "dola",
      "llm",
      "ai chat",
      "bard",
    ];

    return accounts.filter((account) => {
      const group = groups.find((g) => g.id === account.groupId);
      const text = [
        account.name,
        account.notes,
        group?.name,
        group?.url,
        group?.description,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return keywords.some((kw) => text.includes(kw));
    });
  }, [accounts, groups]);

  const [currentAccountId, setCurrentAccountId] = useState<string>(() => {
    if (selectedAccountId && accounts.some((a) => a.id === selectedAccountId)) {
      const isLlm = llmAccounts.some((a) => a.id === selectedAccountId);
      if (isLlm) return selectedAccountId;
    }
    return llmAccounts[0]?.id || "local";
  });

  const [notice, setNotice] = useState<string>("");
  const [newCharacterInput, setNewCharacterInput] = useState("");
  const [editingCharacter, setEditingCharacter] = useState<DirectorCharacter | null>(null);
  const [isCreatingCharacter, setIsCreatingCharacter] = useState(false);
  const [characterForm, setCharacterForm] = useState<Partial<DirectorCharacter>>({});
  const [draggedSceneIndex, setDraggedSceneIndex] = useState<number | null>(null);
  const [dragOverSceneIndex, setDragOverSceneIndex] = useState<number | null>(null);
  const [centerViewMode, setCenterViewMode] = useState<"storyboard" | "screenplay" | "pacing">("storyboard");
  const [focusedSceneId, setFocusedSceneId] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1180
  );
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1360
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFocusedSceneId(null);
  }, [data.activeEpisodeId]);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1180) setRailOpen(false);
      if (window.innerWidth < 1360) setInspectorOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    setData(migrateDirectorData(project.directorData) || createDefaultDirectorData());
  }, [project.id]);

  useEffect(() => {
    if (llmAccounts.length > 0) {
      if (!currentAccountId || (!llmAccounts.some((a) => a.id === currentAccountId) && currentAccountId !== "local")) {
        setCurrentAccountId(llmAccounts[0].id);
      }
    }
  }, [llmAccounts, currentAccountId]);

  const episode = useMemo(
    () => data.episodes.find((item) => item.id === data.activeEpisodeId) || data.episodes[0],
    [data]
  );

  const prevEpisode = useMemo(() => {
    if (!episode || episode.number <= 1) return null;
    return data.episodes.find((e) => e.number === episode.number - 1) || null;
  }, [data.episodes, episode]);

  // Hero slate: the shot the director is currently looking at. Falls back to
  // the first shot so the stage always has a focal subject.
  const focusedScene = useMemo(() => {
    if (!episode) return null;
    return episode.scenes.find((scene) => scene.id === focusedSceneId) || episode.scenes[0] || null;
  }, [episode, focusedSceneId]);

  const activeLlmAccount = useMemo(() => {
    return llmAccounts.find((a) => a.id === currentAccountId) || null;
  }, [llmAccounts, currentAccountId]);

  const activeLlmGroup = useMemo(() => {
    if (!activeLlmAccount) return null;
    return groups.find((g) => g.id === activeLlmAccount.groupId) || null;
  }, [groups, activeLlmAccount]);

  // Character Bible: one card per person. A concept may spell the same name
  // twice ("Satio"/"Satrio") and scenes may leak role labels ("Saksi"), so the
  // stored profiles and the shot tags are merged through one canonical key.
  const characterBible = useMemo(() => {
    const stored = dedupeCharacterRecords(data.characters || []);
    const sceneNames: string[] = [];
    const shotCounts: number[] = [];
    const groupIndex = (name: string) => {
      const index = sceneNames.findIndex((known) => isSameCharacterName(known, name));
      if (index >= 0) return index;
      sceneNames.push(name);
      shotCounts.push(0);
      return sceneNames.length - 1;
    };

    for (const ep of data.episodes) {
      for (const sc of ep.scenes) {
        const counted = new Set<number>();
        for (const raw of sc.characters) {
          const name = normalizeCharacterName(raw);
          if (!name || isRoleLabelName(name)) continue;
          const index = groupIndex(name);
          if (counted.has(index)) continue;
          counted.add(index);
          shotCounts[index] += 1;
        }
      }
    }

    const entries: Array<{ character: DirectorCharacter; shotCount: number }> = [];
    for (const character of stored) {
      const index = sceneNames.findIndex((name) => isSameCharacterName(name, character.name));
      entries.push({ character, shotCount: index >= 0 ? shotCounts[index] : 0 });
    }
    sceneNames.forEach((name, index) => {
      if (entries.some((entry) => isSameCharacterName(entry.character.name, name))) return;
      entries.push({
        character: {
          id: `char-detected-${index + 1}`,
          name,
          role: "Pendukung",
          visualAnchor: "",
          wardrobe: "",
          personality: "",
        },
        shotCount: shotCounts[index],
      });
    });
    return entries;
  }, [data.characters, data.episodes]);

  const commit = useCallback(
    (next: DirectorData) => {
      setData(next);
      onUpdateProject({ ...project, directorData: next, updatedAt: Date.now() });
    },
    [onUpdateProject, project]
  );

  const patchData = (patch: Partial<DirectorData>) => commit({ ...data, ...patch });

  const patchEpisode = (patch: Partial<DirectorEpisode>) => {
    commit({
      ...data,
      episodes: data.episodes.map((item) => (item.id === episode.id ? { ...item, ...patch } : item)),
    });
  };

  const patchScene = (sceneId: string, patch: Partial<DirectorScene>) => {
    patchEpisode({
      scenes: episode.scenes.map((scene) => (scene.id === sceneId ? { ...scene, ...patch } : scene)),
    });
  };

  const addEpisode = () => {
    const number = data.episodes.length + 1;
    const next: DirectorEpisode = {
      id: `ep-${Date.now()}`,
      number,
      title: `Episode ${number}`,
      logline: "",
      hook: "",
      handoffState: "",
      scenes: [],
    };
    commit({ ...data, episodes: [...data.episodes, next], activeEpisodeId: next.id });
  };

  const removeEpisode = (episodeId: string) => {
    if (data.episodes.length <= 1) return;
    const remaining = data.episodes.filter((e) => e.id !== episodeId);
    commit({
      ...data,
      episodes: remaining,
      activeEpisodeId: remaining[0]?.id || "",
    });
  };

  const addScene = () => {
    const defaultChar = characterBible.length > 0 ? characterBible[0].character.name : "Tokoh Utama";
    const scene: DirectorScene = {
      id: nextSceneId(episode),
      shotNumber: episode.scenes.length + 1,
      shotType: "Medium",
      camera: "50mm, fixed",
      location: "Interior",
      characters: [defaultChar],
      action: "",
      narration: "",
      sfxCue: "",
      bgmCue: "",
      visualPrompt: "",
      durationSeconds: 4,
    };
    patchEpisode({ scenes: [...episode.scenes, scene] });
  };

  const removeScene = (sceneId: string) => {
    patchEpisode({
      scenes: episode.scenes
        .filter((scene) => scene.id !== sceneId)
        .map((scene, index) => ({ ...scene, shotNumber: index + 1 })),
    });
  };

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedSceneIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", index.toString());
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverSceneIndex !== index) {
      setDragOverSceneIndex(index);
    }
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    if (draggedSceneIndex === null || draggedSceneIndex === dropIndex) {
      setDraggedSceneIndex(null);
      setDragOverSceneIndex(null);
      return;
    }
    const reordered = [...episode.scenes];
    const [removed] = reordered.splice(draggedSceneIndex, 1);
    reordered.splice(dropIndex, 0, removed);
    patchEpisode({
      scenes: reordered.map((sc, i) => ({ ...sc, shotNumber: i + 1 })),
    });
    setDraggedSceneIndex(null);
    setDragOverSceneIndex(null);
  };

  const handleDragEnd = () => {
    setDraggedSceneIndex(null);
    setDragOverSceneIndex(null);
  };

  const moveScene = (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= episode.scenes.length) return;
    const reordered = [...episode.scenes];
    const temp = reordered[index];
    reordered[index] = reordered[targetIndex];
    reordered[targetIndex] = temp;
    patchEpisode({
      scenes: reordered.map((sc, i) => ({ ...sc, shotNumber: i + 1 })),
    });
  };

  const duplicateScene = (sceneIndex: number) => {
    const original = episode.scenes[sceneIndex];
    if (!original) return;
    const duplicate: DirectorScene = {
      ...original,
      id: nextSceneId(episode),
      shotNumber: sceneIndex + 2,
    };
    const updated = [...episode.scenes];
    updated.splice(sceneIndex + 1, 0, duplicate);
    patchEpisode({
      scenes: updated.map((sc, i) => ({ ...sc, shotNumber: i + 1 })),
    });
  };

  const addCharacterToScene = (characterName: string) => {
    if (!characterName.trim() || !episode?.scenes.length) return;
    const targetScene = episode.scenes[0];
    if (!targetScene.characters.some((n) => n.toLowerCase() === characterName.trim().toLowerCase())) {
      patchScene(targetScene.id, {
        characters: [...targetScene.characters, characterName.trim()],
      });
    }
  };

  const toggleCharacterInScene = (sceneId: string, charName: string) => {
    const sc = episode.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    const exists = sc.characters.some((n) => isSameCharacterName(n, charName));
    const updated = exists
      ? sc.characters.filter((n) => !isSameCharacterName(n, charName))
      : [...sc.characters, normalizeCharacterName(charName)];
    patchScene(sceneId, { characters: updated });
  };

  const handleSaveCharacter = () => {
    if (!characterForm.name?.trim()) return;
    const name = characterForm.name.trim();
    const id = characterForm.id || `char-${Date.now()}`;
    const updatedChar: DirectorCharacter = {
      id,
      name,
      role: characterForm.role?.trim() || "Protagonis",
      visualAnchor: characterForm.visualAnchor?.trim() || "",
      wardrobe: characterForm.wardrobe?.trim() || "",
      personality: characterForm.personality?.trim() || "",
      portraitUrl: characterForm.portraitUrl?.trim() || undefined,
      voiceBinding: characterForm.voiceBinding?.trim() || undefined,
    };

    const existing = data.characters || [];
    const match = existing.find((c) => c.id === id || isSameCharacterName(c.name, name));
    const targetId = match?.id || id;
    const nextList: DirectorCharacter[] = [];
    let placed = false;
    for (const entry of existing) {
      if (entry.id === targetId || isSameCharacterName(entry.name, name)) {
        if (!placed) {
          nextList.push({ ...updatedChar, id: targetId });
          placed = true;
        }
        continue;
      }
      nextList.push(entry);
    }
    if (!placed) nextList.push({ ...updatedChar, id: targetId });
    // Point shot tags at the saved spelling so a stale variant cannot resurface.
    const episodes = data.episodes.map((ep) => ({
      ...ep,
      scenes: ep.scenes.map((scene) => ({
        ...scene,
        characters: dedupeCharacterNames(
          scene.characters.map((tag) => (isSameCharacterName(tag, name) ? name : tag))
        ),
      })),
    }));
    commit({ ...data, characters: nextList, episodes });
    setEditingCharacter(null);
    setIsCreatingCharacter(false);
    setCharacterForm({});
    setNotice(`✓ Tokoh "${name}" berhasil disimpan di Character Bible.`);
  };

  const handleDeleteCharacter = (charId: string, charName: string) => {
    const nextList = (data.characters || []).filter(
      (c) => c.id !== charId && !isSameCharacterName(c.name, charName)
    );
    const cleanedEpisodes = data.episodes.map((ep) => ({
      ...ep,
      scenes: ep.scenes.map((sc) => ({
        ...sc,
        characters: sc.characters.filter((n) => !isSameCharacterName(n, charName)),
      })),
    }));
    commit({
      ...data,
      characters: nextList,
      episodes: cleanedEpisodes,
    });
    setNotice(`Tokoh "${charName}" dihapus.`);
  };

  const addQuickCharacter = () => {
    const name = normalizeCharacterName(newCharacterInput);
    if (!name) return;
    const existing = (data.characters || []).find((c) => isSameCharacterName(c.name, name));
    setNewCharacterInput("");
    if (existing) {
      setEditingCharacter(existing);
      setCharacterForm(existing);
      setNotice(`Tokoh "${existing.name}" sudah ada di Character Bible.`);
      return;
    }
    const newChar: DirectorCharacter = {
      id: `char-${Date.now()}`,
      name,
      role: "Protagonis",
      visualAnchor: `${name}, usia 26-30 tahun, wajah berkarakter kuat, ekspresi intens`,
      wardrobe: "Pakaian formal modern",
      personality: "Tokoh kunci",
    };
    patchData({ characters: [...(data.characters || []), newChar] });
    setEditingCharacter(newChar);
    setCharacterForm(newChar);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        patchData({ concept: text });
        setNotice(`✓ Naskah berhasil diimpor dari "${file.name}" (${text.length} karakter).`);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleCopyPrompt = async () => {
    const promptText = `Anda adalah Creative Director serial drama pendek profesional. Analisis naskah berikut dan susun Blueprint Serial & Karakter dalam format JSON:

NASKAH CERITA:
${data.concept || "(Belum ada naskah)"}

PARAMETER:
- Genre: ${data.genre}
- Tone: ${data.tone}
- Target Audiens: ${data.audience}
- Gaya Visual: ${data.visualStyle}
- Target durasi per Episode: ${data.targetEpisodeSeconds} detik

FORMAT JSON YANG DIHARAPKAN:
{
  "detectedGenre": "...",
  "detectedTone": "...",
  "detectedAudience": "...",
  "detectedVisualStyle": "...",
  "characters": [
    {
      "id": "char-1",
      "name": "Nama Tokoh",
      "role": "Protagonis | Antagonis | Saksi",
      "visualAnchor": "Deskripsi fisik wajah & tubuh konsisten",
      "wardrobe": "Busana khas",
      "personality": "Watak & motivasi"
    }
  ],
  "episodes": [
    {
      "number": 1,
      "title": "Episode 1",
      "logline": "...",
      "hook": "...",
      "scenes": [
        {
          "shotNumber": 1,
          "shotType": "Wide | Close-up | Medium | POV",
          "camera": "Lensa & gerak kamera",
          "location": "Lokasi",
          "characters": ["Nama Tokoh"],
          "action": "Aksi visual di depan kamera",
          "narration": "Dialog atau monolog",
          "visualPrompt": "Deskripsi prompt gambar AI detail",
          "durationSeconds": 4
        }
      ]
    }
  ]
}`;

    try {
      await navigator.clipboard.writeText(promptText);
      setNotice("✓ Prompt AI Director berhasil disalin ke clipboard! Buka Tab Web akun LLM dan tempel (Ctrl+V) di chat.");
    } catch {
      setNotice("Gagal menyalin prompt otomatis.");
    }
  };

  const CAMERA_PRESETS = [
    { label: "35mm Wide", val: "35mm wide follow" },
    { label: "50mm Normal", val: "50mm eye-level tracking" },
    { label: "85mm Close-Up", val: "85mm static shallow depth of field" },
    { label: "100mm Macro", val: "100mm macro fokus mikro-ekspresi" },
    { label: "Push-In", val: "50mm slow dramatic push-in" },
    { label: "POV", val: "40mm handheld POV rack focus" },
    { label: "OTS", val: "50mm over-the-shoulder dolly" },
    { label: "Dutch Tilt", val: "35mm Dutch tilt miring dramatis" },
  ];

  const handlePolishShotPrompt = (sceneId: string) => {
    const sc = episode.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    const activeCharName = sc.characters[0];
    const charRecord = activeCharName
      ? characterBible.find(({ character }) => isSameCharacterName(character.name, activeCharName))?.character
      : characterBible[0]?.character;

    const charVisual = charRecord?.visualAnchor
      ? `[Subjek: ${charRecord.name} (${charRecord.visualAnchor}, pakaian: ${charRecord.wardrobe || "pakaian formal"})]`
      : `[Subjek: ${sc.characters.join(" & ") || "Tokoh"}]`;

    const cameraMotion = sc.camera || "50mm cinematic slow push-in";
    const framing = `format 9:16 vertikal, sudut ${sc.shotType}, lensa ${cameraMotion}`;
    const style = data.visualStyle || "sinematik realistis kontras hangat";

    const polished = `${charVisual}, ${sc.action || "aksi adegan"}, ${framing}, ${style}, pencahayaan volumetrik dramatis, fotografi tajam natural 4k, ekspresi emosional intens, tanpa teks atau watermark di layar`;

    patchScene(sceneId, { visualPrompt: polished });
    setNotice(`✓ Prompt video AI untuk Shot #${sc.shotNumber} berhasil dipoles dengan standar Short Drama Prompts!`);
  };

  const handleDecomposeScreenplayToStoryboard = () => {
    const sp = episode.screenplay;
    if (!sp || !sp.trim()) {
      setNotice("Tuliskan atau lengkapi naskah adegan terlebih dahulu pada tab Screenplay.");
      return;
    }
    // Match headers like [SHOT 1: AREA UTAMA - WIDE] and the lines up until the next shot or divider
    const shotRegex = /\[SHOT\s*(\d+)(?::\s*([^-]+?)\s*-\s*([^\]]+))?\]([\s\S]*?)(?=(?:\[SHOT\s*\d+|$|---))/gi;
    const matches = Array.from(sp.matchAll(shotRegex));
    if (matches.length >= 2) {
      const validTypes: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];
      const newScenes: DirectorScene[] = matches.slice(0, 24).map((m, idx) => {
        const shotNum = parseInt(m[1], 10) || idx + 1;
        const rawLocation = m[2]?.trim();
        const rawType = m[3]?.trim();
        const block = m[4] || "";

        const cameraMatch = block.match(/KAMERA:\s*([^\n|]+)/i);
        const durationMatch = block.match(/DURASI:\s*(\d+)s?/i);
        const charMatch = block.match(/KARAKTER:\s*([^\n]+)/i);
        const actionMatch = block.match(/AKSI:\s*([^\n]+)/i);
        const dialogMatch = block.match(/DIALOG\s*(?:\/\s*VO)?:\s*([^\n]+)/i);
        const sfxMatch = block.match(/SFX:\s*([^\n]+)/i);

        const action = actionMatch ? actionMatch[1].trim() : block.split("\n").filter((l) => l.trim() && !l.includes(":")).join(" ").trim().slice(0, 240) || `Aksi Shot #${shotNum}`;
        const narration = dialogMatch ? dialogMatch[1].trim() : "";
        const sfxCue = sfxMatch ? sfxMatch[1].trim() : "";
        const camera = cameraMatch ? cameraMatch[1].trim() : "50mm tracking shot";
        const location = rawLocation || "Area Utama";

        let shotType: DirectorShotType = "Medium";
        if (rawType) {
          const matched = validTypes.find((t) => t.toLowerCase() === rawType.toLowerCase());
          if (matched) shotType = matched;
        } else {
          shotType = idx === 0 ? "Wide" : idx === 1 ? "Close-up" : idx % 2 === 0 ? "Medium" : "Close-up";
        }

        const characters = charMatch
          ? charMatch[1].split(/[,&]+/).map((c) => c.trim()).filter((c) => c && c !== "-")
          : [];
        const defaultChar = characters[0] || characterBible[idx % Math.max(1, characterBible.length)]?.character.name || "Tokoh Utama";
        const finalCharacters = characters.length ? characters : [defaultChar];

        const duration = durationMatch
          ? Math.max(2, Math.min(8, parseInt(durationMatch[1], 10)))
          : Math.max(2, Math.min(5, Math.round(data.targetEpisodeSeconds / matches.length) || 3));

        return {
          id: `ep${episode.number}-sc${shotNum}`,
          shotNumber: shotNum,
          shotType,
          camera,
          location,
          characters: finalCharacters,
          action,
          narration,
          sfxCue,
          visualPrompt: `[Subjek: ${finalCharacters.join(" & ")}], ${action}, format 9:16 vertikal, shot ${shotType}, ${camera}, kualitas sinematik 4k, pencahayaan dramatis`,
          durationSeconds: duration,
        };
      });
      patchEpisode({ scenes: newScenes });
      setCenterViewMode("storyboard");
      setNotice(`✓ Berhasil membedah Naskah Adegan menjadi ${newScenes.length} Shot Kamera di Storyboard!`);
    } else {
      // Split by paragraphs or sentences into cinematic vertical shots
      const lines = sp.split(/\n+/).map((s) => s.trim()).filter((s) => s.length > 10);
      const chunks = lines.length >= 3 ? lines : sp.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 10);
      const shotCount = Math.max(4, Math.min(12, chunks.length));
      const newScenes: DirectorScene[] = [];
      const presets = [
        { type: "Wide" as DirectorShotType, cam: "35mm wide follow" },
        { type: "Medium" as DirectorShotType, cam: "50mm normal eye-level" },
        { type: "Close-up" as DirectorShotType, cam: "85mm shallow close-up" },
        { type: "Medium" as DirectorShotType, cam: "50mm slow dolly in" },
        { type: "Close-up" as DirectorShotType, cam: "100mm macro facial tension" },
        { type: "POV" as DirectorShotType, cam: "40mm subjective POV" },
        { type: "Close-up" as DirectorShotType, cam: "85mm intense Dutch tilt" },
        { type: "Medium" as DirectorShotType, cam: "50mm over-the-shoulder" },
      ];
      for (let idx = 0; idx < shotCount; idx++) {
        const textChunk = chunks[idx] || chunks[chunks.length - 1] || "Aksi adegan intens dramatis";
        const preset = presets[idx % presets.length];
        const defaultChar = characterBible[idx % Math.max(1, characterBible.length)]?.character.name || "Tokoh Utama";
        newScenes.push({
          id: `ep${episode.number}-sc${idx + 1}`,
          shotNumber: idx + 1,
          shotType: preset.type,
          camera: preset.cam,
          location: "Interior",
          characters: [defaultChar],
          action: textChunk.slice(0, 200),
          narration: textChunk.includes('"') ? textChunk.split('"')[1] || "" : "",
          sfxCue: idx === 0 ? "Gebrakan pintu / langkah terburu-buru" : idx === shotCount - 1 ? "Hening mendadak / detak tegang" : "",
          bgmCue: idx === 0 ? "BGM intro tegang" : "BGM ritme cepat dramatis",
          visualPrompt: `[Subjek: ${defaultChar}], ${textChunk.slice(0, 160)}, format 9:16 vertikal, ${preset.cam}, pencahayaan sinematik dramatis 4k, tanpa teks`,
          durationSeconds: Math.max(2, Math.min(5, Math.round(data.targetEpisodeSeconds / shotCount) || 3)),
        });
      }
      patchEpisode({ scenes: newScenes });
      setCenterViewMode("storyboard");
      setNotice(`✓ Berhasil membedah paragraf naskah menjadi ${newScenes.length} Shot Kamera di Storyboard!`);
    }
  };

  const generate = async () => {
    const api = (window as any).api;
    if (!api?.directorGenerate) {
      setNotice("Backend Director belum tersedia di mode web.");
      return;
    }
    if (!data.concept.trim()) {
      setNotice("Tuliskan konsep atau naskah cerita terlebih dahulu pada panel kiri.");
      return;
    }
    setGenerating(true);
    setNotice("");
    try {
      const input: DirectorGenerateInput = {
        concept: data.concept,
        genre: data.genre,
        audience: data.audience,
        tone: data.tone,
        visualStyle: data.visualStyle,
        episodeCount: Math.max(1, data.episodes.length),
        targetEpisodeSeconds: data.targetEpisodeSeconds,
        skills: data.skills,
        accountId: currentAccountId !== "local" ? currentAccountId : undefined,
        mode: useSession && currentAccountId !== "local" ? "session" : "local",
      };
      const result: DirectorGenerateResult = await api.directorGenerate(input);
      const migrated = migrateDirectorData(result.data) || createDefaultDirectorData();
      commit({
        ...migrated,
        concept: data.concept,
        characters: migrated.characters && migrated.characters.length > 0 ? migrated.characters : data.characters,
        genre: migrated.genre || data.genre,
        tone: migrated.tone || data.tone,
        audience: migrated.audience || data.audience,
        visualStyle: migrated.visualStyle || data.visualStyle,
        activeEpisodeId: migrated.episodes[0]?.id || data.activeEpisodeId,
        lastGeneration: {
          engine: result.engine,
          at: Date.now(),
          sessionError: result.sessionError,
          provider: result.sessionProvider,
        },
      });
      setNotice(
        result.engine === "browser-session"
          ? `✓ Blueprint & deteksi genre/tone berhasil disusun dari sesi ${result.sessionProvider || "browser LLM"} (tanpa API key).`
          : result.sessionError
            ? `Sesi browser dialihkan ke agent lokal: ${result.sessionError}`
            : "✓ Blueprint serial & deteksi genre/tone berhasil disusun oleh AI Director."
      );
    } catch (error: any) {
      setNotice(error?.message || "Gagal membuat blueprint serial.");
    } finally {
      setGenerating(false);
    }
  };

  const sendToStudio = (autoPilot: boolean, targetView: "canvas" | "editor" = "editor") => {
    if (!episode?.scenes.length) {
      setNotice("Tambahkan minimal satu shot di episode ini sebelum dieksekusi.");
      return;
    }
    // The Director's LLM account (e.g. Dola) must never become the generation
    // account: it is a different browser profile signed into a different
    // Google identity. Flow production always uses the Flow Canvas account.
    if (!selectedAccountId) {
      setNotice(
        "Belum ada akun Google Flow tersimpan. Tambahkan akun Google Flow di Tab Flow Canvas, lalu jalankan lagi."
      );
      return;
    }
    const studioProject = buildStudioProjectFromEpisode(data, episode, {
      targetAccountId: selectedAccountId,
    });
    onOpenStudioProject(studioProject, { autoPilot, targetView });
  };

  return (
    <div
      id="director-root"
      className="flex-1 min-h-0 flex flex-col bg-bg text-text-primary overflow-hidden"
    >
      {/* Header: project context · three working modes · handoff kept separate */}
      <div className="border-b border-text-muted/20 bg-bg px-4 py-2.5 flex items-center gap-3 shrink-0 overflow-x-auto">
        <div className="flex items-baseline gap-2 min-w-0 shrink-0">
          <span className="text-[15px] font-semibold text-text-primary truncate max-w-[220px]">
            {project.title || "Projek Video"}
          </span>
          <span className="text-xs font-mono text-text-muted">{project.aspectRatio}</span>
          {episode && (
            <span className="text-xs font-mono text-text-muted">
              {episode.scenes.length} shot · {sumEpisodeDuration(episode)} dtk
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setRailOpen((value) => !value)}
          aria-label={railOpen ? "Sembunyikan panel episode" : "Tampilkan panel episode"}
          aria-pressed={railOpen}
          className="w-7 h-7 rounded-md text-text-muted hover:text-text-primary flex items-center justify-center shrink-0 cursor-pointer"
        >
          <ChevronLeft size={15} />
        </button>

        <div
          role="tablist"
          aria-label="Mode kerja director"
          className="ml-auto flex items-center gap-0.5 rounded-lg border border-text-muted/20 bg-surface p-0.5 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={centerViewMode === "pacing"}
            onClick={() => setCenterViewMode("pacing")}
            className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              centerViewMode === "pacing"
                ? "bg-accent/15 text-accent"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            Develop · {characterBible.length} tokoh
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={centerViewMode === "screenplay"}
            onClick={() => setCenterViewMode("screenplay")}
            className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              centerViewMode === "screenplay"
                ? "bg-accent/15 text-accent"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            Naskah · {episode?.screenplay ? "siap" : "draf"}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={centerViewMode === "storyboard"}
            onClick={() => setCenterViewMode("storyboard")}
            className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              centerViewMode === "storyboard"
                ? "bg-accent/15 text-accent"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            Storyboard · {episode?.scenes.length || 0}
          </button>
        </div>

        <span className="w-px h-7 bg-text-muted/20 shrink-0" />

        <button
          type="button"
          onClick={() => sendToStudio(false, "canvas")}
          className="h-7 px-2.5 rounded-md text-xs font-medium text-text-secondary hover:text-accent flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <ArrowRight size={12} />
          Handoff ke Flow Canvas
        </button>

        <button
          type="button"
          onClick={() => setInspectorOpen((value) => !value)}
          aria-label={inspectorOpen ? "Sembunyikan inspector" : "Tampilkan inspector"}
          aria-pressed={inspectorOpen}
          className="w-7 h-7 rounded-md text-text-muted hover:text-text-primary flex items-center justify-center shrink-0 cursor-pointer"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <div
        className="flex-1 min-h-0 grid overflow-hidden"
        style={{
          gridTemplateColumns: `${railOpen ? 280 : 0}px minmax(0,1fr) ${inspectorOpen ? 340 : 0}px`,
        }}
      >

        {/* =========================================================================
            ZONE 1: LEFT PANEL — EPISODE NAVIGATOR & CHARACTER BIBLE
        ========================================================================= */}
        {railOpen && (
        <aside className="min-h-0 flex flex-col border-r border-text-muted/20 bg-bg-2">
          {/* Project Selector, Switcher & Save */}
          <div className="p-3 border-b border-text-muted/20 bg-bg-2 space-y-2 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-muted font-semibold flex items-center gap-1.5">
                <FolderOpen size={13} className="text-accent" />
                Projek Video
              </span>
              {onCreateProject && (
                <button
                  type="button"
                  onClick={onCreateProject}
                  className="h-7 px-2 rounded-md bg-surface-2 hover:bg-surface-3 border border-text-muted/25 hover:border-accent text-xs font-semibold text-accent flex items-center gap-1 transition-all cursor-pointer"
                  title="Buat Projek Video Baru"
                >
                  <Plus size={11} />
                  <span>Baru</span>
                </button>
              )}
            </div>

            {/* Project Switcher Dropdown */}
            {projects && projects.length > 0 && (
              <div className="relative">
                <select
                  value={project.id}
                  onChange={(e) => {
                    const target = projects.find((p) => p.id === e.target.value);
                    if (target && onSelectProject) {
                      onSelectProject(target);
                    }
                  }}
                  className="w-full h-7.5 rounded-lg bg-surface border border-text-muted/25 px-2.5 pr-7 text-xs text-text-primary appearance-none outline-none focus:border-accent cursor-pointer"
                  title="Pilih dan Buka Projek"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-surface text-text-primary">
                      {p.title || `Projek #${p.id.slice(-4)}`}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={13}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
                />
              </div>
            )}

            {/* Project Title Input with Save Button */}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={projectTitleInput}
                onChange={(e) => {
                  setProjectTitleInput(e.target.value);
                  setIsTitleDirty(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveTitle();
                }}
                placeholder="Nama projek video..."
                className="flex-1 h-7 rounded-lg bg-surface border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={handleSaveTitle}
                className={`h-7 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                  savedJustNow
                    ? "bg-success/20 text-success border border-success/40"
                    : isTitleDirty
                    ? "bg-accent text-bg hover:brightness-110"
                    : "bg-surface-2 hover:bg-surface-3 border border-text-muted/25 text-text-muted hover:text-text-primary"
                }`}
                title="Simpan Nama & Data Projek"
              >
                {savedJustNow ? <Check size={12} /> : <Save size={12} />}
                <span>{savedJustNow ? "Tersimpan" : "Simpan"}</span>
              </button>
            </div>
          </div>

          {/* Episode Map List */}
          <div className="px-3 py-2 flex items-center justify-between border-b border-text-muted/20 bg-bg-2 shrink-0">
            <span className="text-xs text-accent font-semibold flex items-center gap-1.5">
              <Film size={12} />
              Peta Episode ({data.episodes.length})
            </span>
            <button
              onClick={addEpisode}
              className="h-7 px-2 rounded border border-text-muted/25 text-xs text-text-muted hover:text-accent hover:border-accent flex items-center gap-1 transition-all cursor-pointer"
              title="Tambah episode baru"
            >
              <Plus size={10} /> <span>Episode</span>
            </button>
          </div>

          <div className="max-h-[30%] overflow-y-auto p-2 space-y-1.5 border-b border-text-muted/20 shrink-0">
            {data.episodes.map((item) => {
              const isActive = item.id === episode?.id;
              const duration = sumEpisodeDuration(item);
              return (
                <button
                  key={item.id}
                  onClick={() => patchData({ activeEpisodeId: item.id })}
                  className={`w-full text-left rounded-xl border p-2.5 transition-all cursor-pointer ${
                    isActive
                      ? "border-accent bg-accent/10"
                      : "border-text-muted/20 bg-bg hover:border-text-muted/45"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className={`text-xs font-semibold truncate ${isActive ? "text-accent" : "text-text-primary"}`}>
                      EP {String(item.number).padStart(2, "0")} · {item.title}
                    </span>
                    {data.episodes.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeEpisode(item.id);
                        }}
                        className="p-1 rounded text-text-muted hover:text-danger hover:bg-danger/10 cursor-pointer"
                        aria-label="Hapus episode ini"
                        title="Hapus episode ini"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between mt-1 text-xs text-text-muted">
                    <span>{item.scenes.length} shot</span>
                    <span className="font-mono">{duration} detik</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* CHARACTER BIBLE SECTION (Cast & Continuity Anchors) */}
          <div className="flex-1 min-h-0 flex flex-col p-3 overflow-hidden">
            <div className="flex items-center justify-between pb-1 shrink-0">
              <div className="flex items-center gap-1.5 text-xs text-accent font-semibold">
                <Users size={12} /> Character Bible ({characterBible.length})
              </div>
              <button
                onClick={() => {
                  setCharacterForm({
                    name: "",
                    role: "Protagonis",
                    visualAnchor: "",
                    wardrobe: "",
                    personality: "",
                  });
                  setIsCreatingCharacter(true);
                }}
                className="h-7 px-1.5 rounded border border-text-muted/25 text-xs text-text-muted hover:text-accent hover:border-accent flex items-center gap-1 transition-all cursor-pointer"
                title="Tambah profil tokoh baru"
              >
                <Plus size={10} /> Tambah
              </button>
            </div>
            <p className="text-xs text-text-muted leading-relaxed pb-2 border-b border-text-muted/20 shrink-0">
              Konsistensi wajah, pakaian, dan peran tokoh lintas episode.
            </p>

            <div className="flex-1 overflow-y-auto space-y-2 py-2 pr-0.5">
              {characterBible.length > 0 ? (
                characterBible.map(({ character: char, shotCount: count }) => (
                  <div
                    key={char.id || char.name}
                    className="rounded-xl border border-text-muted/20 bg-bg p-2.5 space-y-1.5 hover:border-text-muted/45 transition-all"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="w-7 h-7 rounded-lg bg-accent/15 border border-accent/30 text-accent text-xs font-semibold flex items-center justify-center shrink-0">
                          {char.name.charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-xs font-semibold text-text-primary truncate">{char.name}</span>
                            <span className="text-xs px-1.5 py-0.2 rounded bg-surface-2 text-accent border border-text-muted/25 font-medium shrink-0">
                              {char.role || "Tokoh"}
                            </span>
                          </div>
                          <div className="text-xs text-text-muted">Muncul di {count} shot</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          onClick={() => addCharacterToScene(char.name)}
                          className="h-7 px-1.5 rounded border border-text-muted/25 text-xs text-text-muted hover:text-accent hover:border-accent transition-all cursor-pointer flex items-center gap-0.5"
                          title="Tag karakter ke shot pertama"
                        >
                          +Tag
                        </button>
                        <button
                          onClick={() => {
                            setEditingCharacter(char);
                            setCharacterForm({ ...char });
                          }}
                          className="w-7 h-7 rounded border border-text-muted/25 text-text-muted hover:text-accent hover:border-accent flex items-center justify-center transition-all cursor-pointer"
                          aria-label="Edit profil karakter"
                          title="Edit profil lengkap karakter"
                        >
                          <Edit2 size={10} />
                        </button>
                        <button
                          onClick={() => handleDeleteCharacter(char.id, char.name)}
                          className="w-7 h-7 rounded border border-text-muted/25 text-text-muted hover:text-danger hover:border-danger flex items-center justify-center transition-all cursor-pointer"
                          aria-label="Hapus karakter ini"
                          title="Hapus karakter ini"
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                    </div>

                    {(char.visualAnchor || char.wardrobe) && (
                      <div className="text-xs text-text-secondary bg-surface p-2 rounded-lg border border-text-muted/15 space-y-0.5 leading-relaxed">
                        {char.visualAnchor && (
                          <div className="line-clamp-2">
                            <span className="text-text-muted font-semibold">Fisik: </span>
                            <span>{char.visualAnchor}</span>
                          </div>
                        )}
                        {char.wardrobe && (
                          <div className="truncate">
                            <span className="text-text-muted font-semibold">Pakaian: </span>
                            <span>{char.wardrobe}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="p-3 rounded-xl border border-dashed border-text-muted/25 text-center text-xs text-text-muted">
                  Belum ada karakter terdaftar.
                </div>
              )}
            </div>

            <div className="pt-2 flex items-center gap-1 shrink-0 border-t border-text-muted/20">
              <input
                value={newCharacterInput}
                onChange={(e) => setNewCharacterInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addQuickCharacter();
                }}
                placeholder="Tambah tokoh cepat..."
                className="flex-1 h-7 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent"
              />
              <button
                onClick={addQuickCharacter}
                className="h-7 px-2 rounded-lg border border-text-muted/25 text-xs text-accent hover:border-accent transition-all cursor-pointer"
                aria-label="Tambah tokoh"
                title="Tambah tokoh"
              >
                +
              </button>
            </div>
          </div>
        </aside>
        )}

      {/* =========================================================================
          CENTER PANEL: DIRECTOR'S STAGE (SCRIPT, PACING & SHOT DECK)
      ========================================================================= */}
      <main className="min-h-0 flex flex-col overflow-y-auto bg-bg">
        {episode ? (
          <div className="p-5 max-w-4xl w-full mx-auto space-y-4">
            {/* Episode Header */}
            <div className="rounded-xl border border-text-muted/20 bg-surface p-4 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <input
                  value={episode.title}
                  onChange={(event) => patchEpisode({ title: event.target.value })}
                  placeholder="Judul Episode"
                  className="flex-1 bg-transparent text-[20px] font-semibold text-text-primary outline-none focus:border-b border-accent"
                />
                <div className="flex items-center gap-2">
                  <span className="text-xs px-2.5 py-1 rounded-lg bg-bg border border-text-muted/25 text-accent font-mono font-semibold">
                    {episode.scenes.length} Shot · {sumEpisodeDuration(episode)} Detik
                  </span>
                  {data.episodes.length > 1 && (
                    <button
                      onClick={() => removeEpisode(episode.id)}
                      className="p-1.5 rounded-lg text-text-muted hover:text-danger hover:bg-danger/10 transition-all cursor-pointer"
                      aria-label="Hapus episode ini"
                      title="Hapus episode ini"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              {/* CONTINUITY HANDOFF BANNER (If Episode > 1) */}
              {prevEpisode && (
                <div className="rounded-xl border border-accent/30 bg-accent/10 p-3 flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
                      <Link2 size={12} /> Kontinuitas handoff dari episode {prevEpisode.number}
                    </div>
                    <p className="text-xs text-text-primary leading-relaxed truncate">
                      {prevEpisode.handoffState || prevEpisode.hook || "Melanjutkan adegan persis dari cliffhanger episode sebelumnya."}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-xs px-2 py-0.5 rounded bg-bg border border-accent/40 text-accent font-mono">
                      Frame Render Ep {prevEpisode.number} → Anchor Visual Shot 1
                    </span>
                  </div>
                </div>
              )}

              </div>

              {/* VIEW 1: PACING & DRAMATURGI (STAGE 1) */}
              {centerViewMode === "pacing" && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-text-muted/20 bg-surface p-4 space-y-4 shadow-sm">
                    <div>
                      <h3 className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                        <Zap size={14} className="text-accent" />
                        Dramaturgi & struktur ketegangan
                      </h3>
                      <p className="text-xs text-text-muted mt-0.5">
                        Fondasi narasi drama vertikal 9:16: tangkap perhatian di detik 0–3, bangun tensi konflik, dan gantung penonton di detik terakhir.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="rounded-xl bg-bg border border-text-muted/20 p-3 space-y-2">
                        <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
                          <span>Hook 0–3 detik</span>
                        </div>
                        <textarea
                          value={episode.hook}
                          onChange={(event) => patchEpisode({ hook: event.target.value })}
                          placeholder="Mulai langsung dari tindakan ekstrem yang sedang berjalan, bukan eksposisi lambat..."
                          className="w-full h-24 resize-none bg-transparent text-xs text-text-primary outline-none placeholder:text-text-muted/50 leading-relaxed select-text"
                        />
                        <p className="text-xs text-text-muted border-t border-text-muted/15 pt-1.5">
                          Aturan emas drama vertikal: Jangan buang waktu memperkenalkan karakter di awal.
                        </p>
                      </div>

                      <div className="rounded-xl bg-bg border border-text-muted/20 p-3 space-y-2">
                        <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
                          <span>Alur konflik & logline</span>
                        </div>
                        <textarea
                          value={episode.logline}
                          onChange={(event) => patchEpisode({ logline: event.target.value })}
                          placeholder="Konflik utama yang memaksa karakter memilih tindakan berisiko tinggi..."
                          className="w-full h-24 resize-none bg-transparent text-xs text-text-primary outline-none placeholder:text-text-muted/50 leading-relaxed select-text"
                        />
                        <p className="text-xs text-text-muted border-t border-text-muted/15 pt-1.5">
                          Taruhan emosional (stakes): Apa yang dipertaruhkan jika tokoh gagal?
                        </p>
                      </div>

                      <div className="rounded-xl bg-bg border border-text-muted/20 p-3 space-y-2">
                        <div className="text-xs font-semibold text-warning flex items-center gap-1.5">
                          <span>Cliffhanger & handoff</span>
                        </div>
                        <textarea
                          value={episode.handoffState || ""}
                          onChange={(event) => patchEpisode({ handoffState: event.target.value })}
                          placeholder="Keadaan gantung detik terakhir yang dioper ke detik 0 episode berikutnya..."
                          className="w-full h-24 resize-none bg-transparent text-xs text-text-primary outline-none placeholder:text-text-muted/50 leading-relaxed select-text"
                        />
                        <p className="text-xs text-text-muted border-t border-text-muted/15 pt-1.5">
                          Handoff frame render otomatis menjadi visual anchor awal episode berikutnya.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

            {/* SCREENPLAY EDITOR VIEW (STAGE 2) */}
            {centerViewMode === "screenplay" ? (
              <div className="rounded-xl border border-text-muted/20 bg-surface p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-text-muted/20 pb-3">
                  <div>
                    <h3 className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                      <FileText size={14} className="text-accent" />
                      Naskah adegan berdialog
                    </h3>
                    <p className="text-xs text-text-muted mt-0.5">
                      Naskah adegan berdialog lengkap dengan aksi fisik konkret, subteks dramaturgi, dan petunjuk shot.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const text = await navigator.clipboard.readText();
                          if (text) {
                            patchEpisode({ screenplay: text });
                            setNotice(`✓ Naskah berhasil ditempel (${text.length} karakter).`);
                          }
                        } catch {
                          setNotice("Gunakan Ctrl+V untuk menempel naskah adegan.");
                        }
                      }}
                      className="h-7 px-2.5 rounded-lg bg-bg border border-text-muted/25 text-text-muted hover:text-accent hover:border-accent flex items-center gap-1 text-xs transition-all cursor-pointer"
                      title="Tempel naskah adegan dari clipboard"
                    >
                      <ClipboardPaste size={12} />
                      <span>Tempel Naskah</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDecomposeScreenplayToStoryboard}
                      className="h-7 px-3.5 rounded-lg gold-btn-gradient text-sidebar text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 size={12} />
                      <span>Bedah Menjadi Shot Deck</span>
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <textarea
                    value={episode.screenplay || ""}
                    onChange={(e) => patchEpisode({ screenplay: e.target.value })}
                    placeholder={`[SCENE: Ruang Kerja Mewah - Malam]\n[KARAKTER: Satrio, Maya]\n\n[SHOT 1 | KAMERA: 35mm wide follow | DURASI: 3s]\nAKSI: Satrio melempar dokumen restrukturisasi ke atas meja kaca dengan tatapan dingin tanpa berkedip.\nDIALOG: "Kamu pikir aku tidak tahu siapa yang membocorkan tender ini?"\nSFX: Gebrakan map dokumen menghantam kaca meja yang berdering nyaring.\n\n[SHOT 2 | KAMERA: 85mm extreme close up | DURASI: 2s]\nAKSI: Pupil mata Maya melebar, senyum sinisnya membeku seketika.\nDIALOG: "Buktikan kalau kamu bisa, Mas Satrio."\nSFX: Detak jam dinding melambat, hening tegang.`}
                    className="w-full h-[480px] rounded-xl bg-bg border border-text-muted/20 p-4 text-[13px] font-mono text-text-primary outline-none focus:border-accent leading-relaxed resize-y select-text"
                  />
                  {!episode.screenplay && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-6 bg-bg/90 backdrop-blur-[2px] rounded-xl border border-dashed border-text-muted/25 pointer-events-none text-center">
                      <FileText size={32} className="text-accent/50 mb-2" />
                      <div className="text-sm font-semibold text-text-primary">Naskah Adegan Belum Tersedia</div>
                      <p className="text-xs text-text-muted max-w-md mt-1 mb-4 leading-relaxed">
                        Klik <strong>Generate director blueprint</strong> di panel kiri untuk memproduksi naskah adegan berdialog lengkap secara otomatis oleh LLM Director, atau tempel naskah yang Anda miliki di sini.
                      </p>
                      <button
                        type="button"
                        onClick={generate}
                        className="pointer-events-auto h-8 px-4 rounded-xl gold-btn-gradient text-sidebar text-xs font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Wand2 size={13} />
                        <span>Tulis naskah otomatis</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-bg border border-text-muted/20 flex items-center justify-between text-xs text-text-muted">
                  <span><strong>Tips short drama:</strong> Strukturkan naskah dengan blok [SHOT # | KAMERA: ...] agar saat dibedah langsung otomatis terisi lensa dan durasinya.</span>
                  <button
                    type="button"
                    onClick={handleDecomposeScreenplayToStoryboard}
                    className="text-accent hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <span>Konversi Otomatis ke Storyboard →</span>
                  </button>
                </div>
              </div>
            ) : (
              /* SHOT DECK (STORYBOARD LIST) */
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <Video size={14} className="text-accent" />
                    <span className="text-xs font-semibold text-text-primary">
                      Shot deck ({episode.scenes.length})
                    </span>
                  </div>
                  <button
                    onClick={addScene}
                    className="h-7 px-3 rounded-lg border border-text-muted/25 text-text-primary text-xs font-medium flex items-center gap-1.5 hover:border-accent hover:text-accent transition-colors cursor-pointer"
                  >
                    <Plus size={12} /> <span>Tambah shot</span>
                  </button>
                </div>

                {focusedScene && (
                  <section className="rounded-xl border border-text-muted/20 bg-surface p-4 space-y-3">
                    <div className="flex flex-col md:flex-row gap-4">
                      <div className="w-28 shrink-0">
                        <div className="relative aspect-[9/16] w-28 rounded-lg border border-text-muted/25 bg-bg overflow-hidden">
                          <div
                            className="absolute inset-0"
                            style={{
                              background:
                                "linear-gradient(160deg, rgba(212,175,55,0.16), rgba(0,0,0,0.35) 60%)",
                            }}
                          />
                          <div className="absolute top-2 left-2 font-mono text-xs px-1.5 py-0.5 rounded bg-accent text-bg">
                            {String(episode.scenes.indexOf(focusedScene) + 1).padStart(2, "0")}
                          </div>
                          <div className="absolute inset-x-0 bottom-0 p-2 flex items-end justify-between font-mono text-xs text-text-secondary">
                            <span>{project.aspectRatio}</span>
                            <span>{focusedScene.durationSeconds} dtk</span>
                          </div>
                        </div>
                      </div>
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-text-muted">
                          <span>{focusedScene.shotType}</span>
                          <span>{focusedScene.camera || "Lensa belum diisi"}</span>
                          <span>{focusedScene.location || "Lokasi belum diisi"}</span>
                        </div>
                        <p className="text-[15px] leading-relaxed text-text-primary select-text">
                          {focusedScene.action || "Belum ada aksi adegan untuk shot ini."}
                        </p>
                        <p className="text-[13px] leading-relaxed text-text-secondary select-text">
                          <span className="text-text-muted">Dialog · </span>
                          {focusedScene.narration || "—"}
                        </p>
                        <p className="text-xs text-text-muted select-text">
                          <span>SFX · </span>
                          {focusedScene.sfxCue || "—"}
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {episode.scenes.length > 0 && (
                  <div
                    role="tablist"
                    aria-label="Contact sheet shot"
                    className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
                  >
                    {episode.scenes.map((scene, index) => {
                      const active = focusedScene?.id === scene.id;
                      return (
                        <button
                          key={scene.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setFocusedSceneId(scene.id)}
                          onFocus={() => setFocusedSceneId(scene.id)}
                          title={`Shot ${index + 1} · ${scene.shotType} · ${scene.durationSeconds} dtk`}
                          className={`shrink-0 w-14 rounded-md border px-1.5 py-1 text-left transition-colors cursor-pointer ${
                            active
                              ? "border-accent bg-accent/10"
                              : "border-text-muted/20 bg-bg hover:border-text-muted/45"
                          }`}
                        >
                          <span
                            className={`block font-mono text-xs ${
                              active ? "text-accent" : "text-text-muted"
                            }`}
                          >
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <span className="block font-mono text-xs text-text-muted truncate">
                            {scene.durationSeconds}s
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {episode.scenes.length === 0 ? (
                  /* INSPIRING EMPTY STATE (No dead space) */
                  <div className="rounded-xl border border-dashed border-text-muted/25 bg-surface/50 p-8 text-center space-y-4">
                    <div className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/30 flex items-center justify-center mx-auto text-accent">
                      <Film size={24} />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-text-primary">Belum Ada Shot di Episode Ini</div>
                      <p className="text-xs text-text-muted max-w-md mx-auto mt-1 leading-relaxed">
                        Sutradarai episode ini dengan menekan tombol <strong>Generate director blueprint</strong> di panel kiri, atau tambahkan adegan shot pertama secara manual.
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-3 pt-2">
                      <button
                        onClick={generate}
                        disabled={generating}
                        className="h-8 px-4 rounded-xl gold-btn-gradient text-sidebar text-xs font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Wand2 size={13} />
                        <span>Generate blueprint otomatis</span>
                      </button>
                      <button
                        onClick={addScene}
                        className="h-8 px-4 rounded-xl border border-text-muted/25 text-text-primary text-xs font-medium hover:border-accent hover:text-accent transition-all cursor-pointer"
                      >
                        + Tambah shot Manual
                      </button>
                    </div>
                  </div>
                ) : (
                  /* SHOT CARDS LIST (With Drag & Drop Reordering) */
                  <>
                  {episode.scenes.map((scene, index) => (
                    <div
                      key={scene.id}
                      onDragOver={(e) => handleDragOver(e, index)}
                      onDragLeave={() => {
                        if (dragOverSceneIndex === index) setDragOverSceneIndex(null);
                      }}
                      onDrop={(e) => handleDrop(e, index)}
                      className={`rounded-xl border p-4 space-y-3 transition-all shadow-sm ${
                        draggedSceneIndex === index
                          ? "opacity-30 border-dashed border-accent bg-surface"
                          : dragOverSceneIndex === index
                          ? "border-accent ring-2 ring-accent/40 bg-surface-3"
                          : index % 2 === 0
                          ? "bg-surface border-text-muted/20 hover:border-text-muted/45"
                          : "bg-surface-2 border-text-muted/25 hover:border-text-muted/45"
                      }`}
                    >
                      {/* Shot Header Meta */}
                      <div className="space-y-2 border-b border-text-muted/20 pb-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {/* Drag Handle */}
                            <div
                              draggable
                              onDragStart={(e) => handleDragStart(e, index)}
                              onDragEnd={handleDragEnd}
                              className="p-1 -ml-1 text-text-muted hover:text-accent cursor-grab active:cursor-grabbing transition-colors rounded hover:bg-accent/10"
                              title="Tahan dan geser (drag & drop) untuk mengatur susunan urutan shot"
                            >
                              <GripVertical size={16} />
                            </div>
                            <span className="w-6 h-6 rounded-lg bg-accent text-bg text-xs font-semibold flex items-center justify-center shrink-0">
                              {index + 1}
                            </span>
                            <select
                              value={scene.shotType}
                              onChange={(event) =>
                                patchScene(scene.id, { shotType: event.target.value as DirectorShotType })
                              }
                              className="h-7 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs font-semibold text-accent outline-none cursor-pointer"
                            >
                              {SHOT_TYPES.map((type) => (
                                <option key={type} value={type} className="bg-surface text-text-primary">
                                  {type}
                                </option>
                              ))}
                            </select>
                            <input
                              value={scene.camera}
                              onChange={(event) => patchScene(scene.id, { camera: event.target.value })}
                              placeholder="Lensa & Gerak Kamera"
                              className="h-7 w-40 rounded-lg bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent"
                            />
                            <input
                              value={scene.location}
                              onChange={(event) => patchScene(scene.id, { location: event.target.value })}
                              placeholder="Lokasi"
                              className="h-7 w-28 rounded-lg bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => duplicateScene(index)}
                              className="h-7 px-2 rounded-lg bg-bg border border-text-muted/25 text-text-muted hover:text-accent hover:border-accent flex items-center gap-1 text-xs transition-all cursor-pointer"
                              title="Duplikasi shot ini"
                            >
                              <Copy size={12} />
                              <span className="hidden sm:inline">Duplikat</span>
                            </button>
                            <div className="flex items-center gap-1 bg-bg border border-text-muted/25 rounded-lg px-2 h-7">
                              <input
                                type="number"
                                min={1}
                                max={30}
                                value={scene.durationSeconds}
                                onChange={(event) =>
                                  patchScene(scene.id, { durationSeconds: Number(event.target.value) || 1 })
                                }
                                className="w-7 bg-transparent text-xs text-text-primary outline-none text-center font-semibold"
                              />
                              <span className="text-xs text-text-muted">dtk</span>
                            </div>
                            <button
                              onClick={() => removeScene(scene.id)}
                              className="w-7 h-7 rounded-lg text-text-muted hover:text-danger hover:bg-danger/10 flex items-center justify-center transition-all cursor-pointer"
                              aria-label="Hapus shot ini"
                              title="Hapus shot ini"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        {/* 1-Click Lens Presets (Awesome Short Drama Stage 3) */}
                        <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-text-muted/15">
                          <span className="text-xs text-text-muted font-semibold mr-1">Lensa:</span>
                          {CAMERA_PRESETS.map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() => patchScene(scene.id, { camera: p.val })}
                              className={`px-1.5 py-0.5 rounded text-xs border transition-all cursor-pointer ${
                                scene.camera === p.val
                                  ? "bg-accent/20 border-accent text-accent font-semibold"
                                  : "bg-bg border-text-muted/25 text-text-muted hover:text-text-primary hover:border-text-muted/45"
                              }`}
                              title={`Terapkan setelan kamera: ${p.val}`}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Shot Content Fields */}
                      <div className="space-y-2">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs text-text-muted font-semibold block">
                              Aksi adegan
                            </label>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const text = await navigator.clipboard.readText();
                                  if (text) patchScene(scene.id, { action: text });
                                } catch {}
                              }}
                              className="text-xs text-text-muted hover:text-accent flex items-center gap-1 transition-colors cursor-pointer"
                              title="Tempel teks aksi dari clipboard"
                            >
                              <ClipboardPaste size={10} /> Tempel
                            </button>
                          </div>
                          <textarea
                            value={scene.action}
                            onChange={(event) => patchScene(scene.id, { action: event.target.value })}
                            placeholder="Deskripsi aksi karakter: titik awal gerakan → konfrontasi → titik henti..."
                            className="w-full h-14 resize-none rounded-xl bg-bg border border-text-muted/20 p-2.5 text-[13px] text-text-primary outline-none focus:border-accent/70 leading-relaxed select-text"
                          />
                        </div>

                        {/* Dialogue, SFX, and BGM Controls (Stage 5 Edit & Sound) */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-xs text-text-muted font-semibold flex items-center gap-1">
                                <Mic size={11} className="text-accent" /> Voiceover / dialog TTS
                              </label>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const text = await navigator.clipboard.readText();
                                    if (text) patchScene(scene.id, { narration: text });
                                  } catch {}
                                }}
                                className="text-xs text-text-muted hover:text-accent flex items-center gap-1 transition-colors cursor-pointer"
                                title="Tempel dialog dari clipboard"
                              >
                                <ClipboardPaste size={10} /> Tempel
                              </button>
                            </div>
                            <input
                              value={scene.narration}
                              onChange={(event) => patchScene(scene.id, { narration: event.target.value })}
                              placeholder="Kalimat yang diucapkan karakter..."
                              className="w-full h-8 rounded-lg bg-bg border border-text-muted/20 px-2.5 text-xs text-text-primary outline-none focus:border-accent/70 select-text"
                            />
                          </div>
                          <div>
                            <label className="text-xs text-text-muted font-semibold flex items-center gap-1 mb-1">
                              <Volume2 size={11} className="text-accent" /> SFX cue
                            </label>
                            <input
                              value={scene.sfxCue || ""}
                              onChange={(event) => patchScene(scene.id, { sfxCue: event.target.value })}
                              placeholder="misal: Gebrakan meja, tamparan map, hening mendadak..."
                              className="w-full h-8 rounded-lg bg-bg border border-text-muted/20 px-2.5 text-xs text-text-primary outline-none focus:border-accent/70 select-text"
                            />
                          </div>
                          <div>
                            <label className="text-xs text-text-muted font-semibold flex items-center gap-1 mb-1">
                              <Layers size={11} className="text-warning" /> BGM mood & ducking
                            </label>
                            <input
                              value={scene.bgmCue || ""}
                              onChange={(event) => patchScene(scene.id, { bgmCue: event.target.value })}
                              placeholder="misal: Piano melankolis pelan, transisi bass tegang..."
                              className="w-full h-8 rounded-lg bg-bg border border-text-muted/20 px-2.5 text-xs text-text-primary outline-none focus:border-accent/70 select-text"
                            />
                          </div>
                        </div>

                        {/* Video Prompt with 1-Click Polish (Stage 4) */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          <div className="md:col-span-2">
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-xs text-text-muted font-semibold flex items-center gap-1">
                                <Sparkles size={11} className="text-accent" /> AI video prompt
                              </label>
                              <button
                                type="button"
                                onClick={() => handlePolishShotPrompt(scene.id)}
                                className="text-xs px-2 py-0.5 rounded bg-accent/15 border border-accent/40 text-accent hover:bg-accent/25 flex items-center gap-1 font-semibold transition-all cursor-pointer shadow-sm"
                                title="Poles prompt shot ini dengan Character Bible, anchor visual, dan framing sinematik 9:16 vertikal (Stage 4)"
                              >
                                <Sparkles size={10} />
                                <span>Poles prompt</span>
                              </button>
                            </div>
                            <input
                              value={scene.visualPrompt}
                              onChange={(event) => patchScene(scene.id, { visualPrompt: event.target.value })}
                              placeholder="Prompt sinematik untuk model video: subjek, lensa, pencahayaan, arah pandang..."
                              className="w-full h-8 rounded-lg bg-bg border border-text-muted/20 px-2.5 text-xs text-text-primary outline-none focus:border-accent/70 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-xs text-text-muted font-semibold flex items-center gap-1 mb-1">
                              <Users size={11} className="text-accent" /> Karakter terlibat ({scene.characters.length})
                            </label>
                            <div className="flex flex-wrap items-center gap-1 min-h-[32px] p-1 rounded-lg bg-bg border border-text-muted/20">
                              {scene.characters.map((charName) => (
                                <span
                                  key={charName}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent/15 border border-accent/40 text-accent text-xs font-semibold"
                                >
                                  {charName}
                                  <button
                                    type="button"
                                    onClick={() => toggleCharacterInScene(scene.id, charName)}
                                    className="hover:text-danger cursor-pointer text-text-muted"
                                    aria-label={`Hapus ${charName} dari shot ini`}
                                    title={`Hapus ${charName} dari shot ini`}
                                  >
                                    <X size={10} />
                                  </button>
                                </span>
                              ))}
                              {characterBible
                                .filter(
                                  ({ character }) =>
                                    !scene.characters.some((name) => isSameCharacterName(name, character.name))
                                )
                                .slice(0, 3)
                                .map(({ character }) => (
                                  <button
                                    key={character.id || character.name}
                                    type="button"
                                    onClick={() => toggleCharacterInScene(scene.id, character.name)}
                                    className="text-xs text-text-muted hover:text-accent px-1.5 py-0.5 rounded border border-dashed border-text-muted/25 hover:border-accent/50 transition-colors cursor-pointer"
                                    title={`Tambahkan ${character.name} ke shot ini`}
                                  >
                                    + {character.name}
                                  </button>
                                ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-text-muted">
            Belum ada episode yang dipilih.
          </div>
        )}
      </main>

      {/* =========================================================================
          ZONE 3: RIGHT PANEL — AI DIRECTOR INSPECTOR, ENGINE & PRODUCTION HANDOFF
      ========================================================================= */}
      {inspectorOpen && (
      <aside className="min-h-0 flex flex-col overflow-y-auto border-l border-text-muted/20 bg-bg-2">
        {/* Header & Status */}
        <div className="p-3.5 border-b border-text-muted/20 bg-bg-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-xs text-accent font-semibold">
            <Sparkles size={14} /> AI Director Studio
          </div>
          {data.lastGeneration?.engine === "browser-session" ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-success/10 border border-success/30 text-success font-medium flex items-center gap-1">
              <Check size={10} /> Sesi Web
            </span>
          ) : data.lastGeneration?.sessionError ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-warning/10 border border-warning/30 text-warning font-medium">
              Local rules
            </span>
          ) : currentAccountId === "local" ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-accent/10 border border-accent/30 text-accent font-medium">
              Offline rules
            </span>
          ) : (
            <span className="text-xs px-2 py-0.5 rounded-full bg-surface-2 border border-text-muted/30 text-text-secondary font-medium">
              Browser Ready
            </span>
          )}
        </div>

        {/* MESIN AI & AKUN SELECTOR */}
        <div className="p-3.5 border-b border-text-muted/20 space-y-2.5 shrink-0">
          <div>
            <label className="text-xs text-text-muted font-semibold block mb-1">
              Akun / mesin LLM
            </label>
            <select
              value={currentAccountId}
              onChange={(e) => {
                const id = e.target.value;
                setCurrentAccountId(id);
                if (id === "local") {
                  setUseSession(false);
                } else {
                  setUseSession(true);
                }
              }}
              className="w-full h-8 rounded-xl bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent cursor-pointer"
            >
              {llmAccounts.length > 0 ? (
                llmAccounts.map((acc) => {
                  const grp = groups.find((g) => g.id === acc.groupId);
                  const prefix = grp?.name ? `${grp.name} · ` : "";
                  return (
                    <option key={acc.id} value={acc.id} className="bg-surface text-text-primary">
                      Sesi LLM: {prefix}{acc.name}
                    </option>
                  );
                })
              ) : (
                <option disabled value="" className="bg-surface text-text-muted">
                  (Tidak ada akun LLM terdeteksi)
                </option>
              )}
              <option value="local" className="bg-surface text-accent">
                Local agent (Offline / Aturan Deterministik)
              </option>
            </select>
          </div>

          {currentAccountId !== "local" && activeLlmAccount && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs bg-bg border border-text-muted/20 px-2.5 py-1.5 rounded-xl">
                <span className="text-text-muted truncate">
                  {activeLlmGroup?.name ? `${activeLlmGroup.name} · ` : ""}{activeLlmAccount.name}
                </span>
                <div className="flex items-center gap-2 shrink-0 ml-2">
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    className="text-text-muted hover:text-accent text-xs font-medium cursor-pointer"
                    title="Salin prompt sutradara lengkap untuk ditempel manual di chat web"
                  >
                    Salin Prompt
                  </button>
                  {onOpenAccountTab && (
                    <button
                      onClick={() => onOpenAccountTab(activeLlmAccount.id)}
                      className="text-accent hover:underline text-xs font-medium cursor-pointer"
                      title="Buka tab web profil untuk cek status login atau chat langsung"
                    >
                      Buka Tab Web ↗
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Explanation Banner if Fallback Occurred */}
          {data.lastGeneration?.sessionError && (
            <div className="rounded-xl bg-warning/10 border border-warning/25 p-2.5 space-y-1.5 text-xs text-warning/90 leading-relaxed">
              <div className="font-semibold flex items-center gap-1.5 text-warning">
                <span>Catatan eksekusi otomatis:</span>
              </div>
              <p>
                Sesi browser headless ke <strong>{activeLlmAccount?.name || "LLM"}</strong> tidak dapat menyelesaikan proses ({data.lastGeneration.sessionError}).
              </p>
              <p className="text-warning/70">
                AI Director dialihkan ke <strong>Local Rules Agent</strong> agar blueprint tetap selesai.
              </p>
              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="h-7 px-2 rounded bg-warning/20 hover:bg-warning/30 text-warning font-medium transition-colors cursor-pointer"
                >
                  Salin Prompt untuk Web Chat
                </button>
              </div>
            </div>
          )}

          <label className="flex items-start gap-2 text-xs text-text-muted cursor-pointer leading-relaxed">
            <input
              type="checkbox"
              checked={useSession}
              onChange={(event) => setUseSession(event.target.checked)}
              disabled={currentAccountId === "local"}
              className="mt-0.5 accent-accent"
            />
            <span>Gunakan sesi web browser tersimpan (tanpa API Key). Fallback ke rule lokal jika sesi web belum siap.</span>
          </label>
        </div>

        {/* STORY BRIEF (KONSEP / NASKAH UTAMA) */}
        <div className="p-3.5 border-b border-text-muted/20 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs text-accent font-semibold flex items-center gap-1.5">
              <Clapperboard size={12} /> Director story brief
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const text = await navigator.clipboard.readText();
                    if (text && text.trim()) {
                      patchData({ concept: text });
                      setNotice(`✓ Naskah berhasil ditempel dari clipboard (${text.length} karakter).`);
                    } else {
                      setNotice("Clipboard kosong. Salin teks terlebih dahulu.");
                    }
                  } catch {
                    setNotice("Gunakan kombinasi keyboard Ctrl+V untuk menempel.");
                  }
                }}
                className="h-7 px-1.5 rounded bg-bg border border-text-muted/25 text-xs text-text-muted hover:text-accent hover:border-accent flex items-center gap-1 transition-all cursor-pointer"
                title="Tempel naskah langsung dari clipboard"
              >
                <ClipboardPaste size={10} /> <span>Tempel</span>
              </button>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleImportFile}
                accept=".txt,.md,.json"
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-1.5 rounded bg-bg border border-text-muted/25 text-xs text-text-muted hover:text-accent hover:border-accent flex items-center gap-1 transition-all cursor-pointer"
                title="Impor file naskah (.txt / .md)"
              >
                <Upload size={10} /> <span>Impor</span>
              </button>
            </div>
          </div>

          <textarea
            value={data.concept}
            onChange={(event) => patchData({ concept: event.target.value })}
            placeholder="Tuliskan naskah novel, sinopsis, atau tempel cerita di sini... AI Director akan mendeteksi genre, tone, karakter, naskah adegan, dan membedah shot."
            className="w-full h-28 resize-none rounded-xl bg-bg border border-text-muted/25 p-2.5 text-xs text-text-primary placeholder:text-text-muted/60 focus:border-accent outline-none leading-relaxed transition-all"
          />

          {/* PARAMETER SINEMATIK AI */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-text-muted font-semibold block mb-1">
                Genre
              </label>
              <input
                value={data.genre}
                onChange={(event) => patchData({ genre: event.target.value })}
                placeholder="Dideteksi AI"
                className="w-full h-7 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="text-xs text-text-muted font-semibold block mb-1">
                Target durasi
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={15}
                  max={600}
                  value={data.targetEpisodeSeconds}
                  onChange={(event) => patchData({ targetEpisodeSeconds: Number(event.target.value) || 60 })}
                  className="w-full h-7 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent text-center"
                />
                <span className="text-xs text-text-muted">dtk</span>
              </div>
            </div>
            <div className="col-span-2">
              <label className="text-xs text-text-muted font-semibold block mb-1">
                Tone & ritme emosi
              </label>
              <input
                value={data.tone}
                onChange={(event) => patchData({ tone: event.target.value })}
                placeholder="misal: Tegang, dramatis, emosional"
                className="w-full h-7 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent"
              />
            </div>
            <div className="col-span-2">
              <label className="text-xs text-text-muted font-semibold block mb-1">
                Gaya sinematik visual
              </label>
              <input
                value={data.visualStyle}
                onChange={(event) => patchData({ visualStyle: event.target.value })}
                placeholder="misal: Sinematik realistis 9:16, kontras hangat, gerak dinamis"
                className="w-full h-7 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent"
              />
            </div>
          </div>

          <button
            onClick={generate}
            disabled={generating}
            className="w-full h-9 rounded-xl gold-btn-gradient text-sidebar text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-all cursor-pointer"
          >
            {generating ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
            <span>{generating ? "Menganalisis Naskah & Merancang Shot..." : "Generate director blueprint"}</span>
          </button>

          {notice && (
            <div className="text-xs leading-relaxed rounded-lg border border-accent/30 bg-accent/10 p-2 text-accent">
              {notice}
            </div>
          )}
        </div>

        {/* PRODUCTION HANDOFF ACTION CENTER */}
        <div className="mt-auto p-3.5 border-t border-text-muted/20 space-y-2 shrink-0 bg-bg-2">
          <div className="flex items-center justify-between text-xs pb-1">
            <span className="text-text-muted text-xs">Episode Aktif:</span>
            <span className="text-accent font-semibold font-mono text-xs">
              {episode ? `${episode.scenes.length} Shot · ${sumEpisodeDuration(episode)}s` : "0s"}
            </span>
          </div>

          {/* Action 1: Kirim ke Flow Canvas */}
          <button
            onClick={() => sendToStudio(false, "canvas")}
            className="w-full h-8 rounded-xl border border-accent/60 text-xs font-semibold text-accent hover:bg-accent/10 flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <Layers size={13} />
            <span>Buka di Flow Canvas</span>
          </button>

          {/* Action 2: 1-Click Auto-Pilot Master Render */}
          <button
            onClick={() => sendToStudio(true, "editor")}
            className="w-full h-10 rounded-xl gold-btn-gradient text-sidebar text-[13px] font-semibold flex items-center justify-center gap-2 shadow-gold-glow cursor-pointer transition-all"
          >
            <ArrowRight size={14} />
            <span>1-Click Auto-Pilot Render</span>
          </button>

          <div className="text-xs text-text-muted flex items-center justify-center gap-1.5 pt-1.5 border-t border-text-muted/20">
            <ShieldCheck size={12} className="text-success" />
            <span className="font-mono">
              {project.aspectRatio}
              {episode ? ` · ${episode.scenes.length} shot · ${sumEpisodeDuration(episode)} dtk` : " · belum ada episode"}
            </span>
          </div>
        </div>
      </aside>
      )}
      </div>

      {/* CHARACTER PROFILE EDITOR MODAL */}
      {(editingCharacter || isCreatingCharacter) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border border-accent/50 bg-surface shadow-2xl p-5 space-y-4 text-text-primary animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-text-muted/20 pb-3">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-accent/20 border border-accent/40 text-accent font-semibold flex items-center justify-center text-sm">
                  {characterForm.name?.charAt(0)?.toUpperCase() || "T"}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    {isCreatingCharacter ? "Tambah Tokoh Baru" : `Edit Profil: ${characterForm.name || "Karakter"}`}
                  </h3>
                  <p className="text-xs text-text-muted">
                    Kunci konsistensi identitas fisik dan wajah untuk AI Video Generator
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingCharacter(null);
                  setIsCreatingCharacter(false);
                  setCharacterForm({});
                }}
                className="w-7 h-7 rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-3 flex items-center justify-center cursor-pointer"
                aria-label="Tutup editor karakter"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-text-muted font-semibold block mb-1">
                    Nama Tokoh
                  </label>
                  <input
                    value={characterForm.name || ""}
                    onChange={(e) => setCharacterForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="misal: Maya Ardiansyah"
                    className="w-full h-8 rounded-lg bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="text-xs text-text-muted font-semibold block mb-1">
                    Peran / Role
                  </label>
                  <select
                    value={characterForm.role || "Protagonis"}
                    onChange={(e) => setCharacterForm((prev) => ({ ...prev, role: e.target.value }))}
                    className="w-full h-8 rounded-lg bg-bg border border-text-muted/25 px-2 text-xs text-text-primary outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="Protagonis">Protagonis (Tokoh Utama)</option>
                    <option value="Antagonis / Penantang">Antagonis / Penantang</option>
                    <option value="Saksi / Pengamat">Saksi / Pengamat</option>
                    <option value="Pasangan / Kepentingan">Pasangan / Kepentingan</option>
                    <option value="Pewaris / Konglomerat">Pewaris / Konglomerat</option>
                    <option value="Pendukung">Pendukung</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs text-text-muted font-semibold flex items-center justify-between mb-1">
                  <span>Visual Anchor (Deskripsi Fisik Pengunci Wajah & Tubuh)</span>
                  <span className="text-xs text-accent">Penting untuk Konsistensi AI</span>
                </label>
                <textarea
                  value={characterForm.visualAnchor || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, visualAnchor: e.target.value }))}
                  placeholder="misal: Wanita 27 tahun, wajah oval, rambut hitam lurus sebahu, tatapan tajam dan dingin, kulit sawo matang bersih..."
                  className="w-full h-18 rounded-lg bg-bg border border-text-muted/25 p-2 text-xs text-text-primary outline-none focus:border-accent resize-none leading-relaxed"
                />
                <p className="text-xs text-text-muted mt-0.5">
                  Deskripsi ini otomatis disuntikkan ke AI Video Prompt agar wajah tokoh tidak berubah-ubah antar shot.
                </p>
              </div>

              <div>
                <label className="text-xs text-text-muted font-semibold block mb-1">
                  Pakaian Khas (Wardrobe Continuity)
                </label>
                <input
                  value={characterForm.wardrobe || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, wardrobe: e.target.value }))}
                  placeholder="misal: Blazer hitam formal dengan kemeja sutra putih gading"
                  className="w-full h-8 rounded-lg bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="text-xs text-text-muted font-semibold block mb-1">
                  Watak & Motivasi Karakter
                </label>
                <input
                  value={characterForm.personality || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, personality: e.target.value }))}
                  placeholder="misal: Tenang di luar, menyimpan luka mendalam dan rencana pembalasan terukur"
                  className="w-full h-8 rounded-lg bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="text-xs text-text-muted font-semibold block mb-1">
                  URL / Path Foto Portret Referensi (Opsional)
                </label>
                <input
                  value={characterForm.portraitUrl || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, portraitUrl: e.target.value }))}
                  placeholder="https://... atau path/ke/foto-wajah.jpg (untuk acuan Image-to-Video)"
                  className="w-full h-8 rounded-lg bg-bg border border-text-muted/25 px-2.5 text-xs text-text-primary outline-none focus:border-accent font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-text-muted/20">
              <button
                type="button"
                onClick={() => {
                  setEditingCharacter(null);
                  setIsCreatingCharacter(false);
                  setCharacterForm({});
                }}
                className="px-3.5 py-1.5 rounded-xl border border-text-muted/25 text-xs text-text-muted hover:text-text-primary hover:border-text-muted/45 transition-all cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveCharacter}
                disabled={!characterForm.name?.trim()}
                className="px-4 py-1.5 rounded-xl gold-btn-gradient text-sidebar text-xs font-semibold disabled:opacity-50 transition-all cursor-pointer flex items-center gap-1.5"
              >
                <Check size={13} />
                <span>Simpan Karakter</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
