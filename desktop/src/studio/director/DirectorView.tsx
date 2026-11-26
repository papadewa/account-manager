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
  Clock,
  Copy,
  Edit2,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  FolderTree,
  Globe,
  GripVertical,
  Layers,
  Link2,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  Package,
  PanelLeft,
  PanelRight,
  Plus,
  Save,
  Settings,
  ShieldCheck,
  Sliders,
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
  DirectorLocation,
  DirectorProp,
  DirectorScene,
  DirectorShotType,
} from "./types";
import type { DirectorStageId } from "./types";
import { createDefaultDirectorData, migrateDirectorData } from "./types";
import { buildStudioProjectFromEpisode, sumEpisodeDuration } from "./directorBridge";
import {
  DIRECTOR_STAGES,
  buildEpisodeSnapshot,
  countReadyPrompts,
  stageReadiness,
} from "./directorStages";
import type { StageReadiness } from "./directorStages";
import { applyStagePatch } from "./directorStageMerge";
import { StageActionButton } from "./StageActionButton";
import "./director-v4.css";
import { DirectorDevelopStage, mediaPreview } from "./DirectorDevelopStage";
import { DirectorPromptsStage } from "./DirectorPromptsStage";
import {
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isRoleLabelName,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";
import { narrationWordBudget } from "../../../../shared/narration.js";
import {
  OMNI_FLASH_MODELS,
  rebalanceOmniFlashDurations,
  resolveOmniFlashModel,
  snapOmniFlashDuration,
  type OmniFlashModelId,
} from "../../../../shared/omniFlash.js";
import { dedupePropRecords, propsForScene } from "../../../../shared/directorProps.js";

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

const STAGE_CONTRACTS: Record<DirectorStageId, string> = {
  develop: "Premis cerita, karakter, genre, tone, dan target durasi.",
  write: "Naskah adegan berdialog lengkap: hook 3 detik, konflik, dan cliffhanger.",
  storyboard: "Daftar shot deck, variasi lensa, gerak kamera, dan durasi.",
  prompts: "Prompt AI per shot: format 9:16 vertikal, anchor visual konsisten, pencahayaan.",
  edit: "Pacing dramatis, evaluasi durasi total, dan gerbang handoff produksi.",
};

function StageShell({
  stage,
  readiness,
  notice,
  action,
  children,
}: {
  stage: DirectorStageId;
  readiness: StageReadiness;
  notice?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const meta = DIRECTOR_STAGES.find((item) => item.id === stage);
  const gateState = readiness.ready ? "pass" : "warn";

  return (
    <section className="v4-panel" aria-labelledby={`v4-stage-heading-${stage}`}>
      <header className="v4-panel__head">
        <div className="v4-panel__title">
          <h2 id={`v4-stage-heading-${stage}`}>
            {meta?.label || stage}
          </h2>
          <p className="v4-panel__contract">{STAGE_CONTRACTS[stage]}</p>
          {!readiness.ready && readiness.reasons.length > 0 && (
            <p className="v4-panel__gate" role="status">
              <i className="v4-gate-dot" data-state={gateState} />
              <span>{readiness.reasons[0]}</span>
            </p>
          )}
        </div>
        {action && <div className="v4-panel__actions">{action}</div>}
      </header>

      {notice && (
        <div className="v4-notice" role="alert">
          {notice}
        </div>
      )}

      {children}
    </section>
  );
}

/**
 * Director storyboards are written, prompted and handed off in portrait. The
 * handoff (directorBridge) writes 9:16 onto the studio project, so every shot
 * this tab produces is vertical regardless of the project's stored ratio.
 */
const DIRECTOR_OUTPUT_ASPECT = "9:16";

export const DirectorView: React.FC<DirectorViewProps> = ({
  project,
  onUpdateProject,
  onOpenStudioProject,
  selectedAccountId,
  accounts = [],
  groups = [],
  onOpenAccountTab,
  projects,
  onSelectProject,
  onCreateProject,
}) => {
  const [data, setData] = useState<DirectorData>(() => {
    return migrateDirectorData(project.directorData) || createDefaultDirectorData();
  });

  const [projectTitleInput, setProjectTitleInput] = useState(project.title || "");
  const [isTitleDirty, setIsTitleDirty] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);

  useEffect(() => {
    setProjectTitleInput(project.title || "");
    setIsTitleDirty(false);
  }, [project.id, project.title]);

  const handleSaveTitle = () => {
    const trimmed = projectTitleInput.trim();
    if (trimmed && trimmed !== project.title) {
      onUpdateProject({ ...project, title: trimmed, updatedAt: Date.now() });
    }
    setIsTitleDirty(false);
    setSavedJustNow(true);
    setTimeout(() => setSavedJustNow(false), 2000);
  };

  const dataRef = useRef(data);
  dataRef.current = data;

  const [generating, setGenerating] = useState(false);
  const [revisal, setRevisal] = useState<{ stage: DirectorStageId; shotId?: string } | null>(null);
  const [useSession, setUseSession] = useState(true);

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

  // Gemini is the default Director target: Dola answers a rejected prompt by
  // wiping the profile login (/chat/?from_logout=1), so it must not be chosen
  // automatically just because it is first in the workspace.
  const defaultLlmAccountId = useMemo(() => {
    const gemini = llmAccounts.find((account) => {
      const group = groups.find((g) => g.id === account.groupId);
      const text = [account.name, account.notes, group?.name, group?.url]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return /gemini|bard/.test(text);
    });
    return gemini?.id || llmAccounts[0]?.id || "local";
  }, [llmAccounts, groups]);

  const [currentAccountId, setCurrentAccountId] = useState<string>(() => {
    if (selectedAccountId && accounts.some((a) => a.id === selectedAccountId)) {
      const isLlm = llmAccounts.some((a) => a.id === selectedAccountId);
      if (isLlm) return selectedAccountId;
    }
    return defaultLlmAccountId;
  });

  const [notice, setNotice] = useState<string>("");
  const [editingCharacter, setEditingCharacter] = useState<DirectorCharacter | null>(null);
  const [isCreatingCharacter, setIsCreatingCharacter] = useState(false);
  const [characterForm, setCharacterForm] = useState<Partial<DirectorCharacter>>({});
  const [editingLocation, setEditingLocation] = useState<DirectorLocation | null>(null);
  const [isCreatingLocation, setIsCreatingLocation] = useState(false);
  const [locationForm, setLocationForm] = useState<Partial<DirectorLocation>>({});
  const [editingProp, setEditingProp] = useState<DirectorProp | null>(null);
  const [isCreatingProp, setIsCreatingProp] = useState(false);
  const [propForm, setPropForm] = useState<Partial<DirectorProp>>({});
  const characterImageInputRef = useRef<HTMLInputElement>(null);
  const locationImageInputRef = useRef<HTMLInputElement>(null);
  const propImageInputRef = useRef<HTMLInputElement>(null);
  const [draggedSceneIndex, setDraggedSceneIndex] = useState<number | null>(null);
  const [dragOverSceneIndex, setDragOverSceneIndex] = useState<number | null>(null);
  const [stage, setStage] = useState<DirectorStageId>(() => {
    const first =
      data.episodes.find((item) => item.id === data.activeEpisodeId) || data.episodes[0];
    return first?.scenes.length ? "storyboard" : "develop";
  });
  const [focusedSceneId, setFocusedSceneId] = useState<string | null>(null);

  // Modern collapsible drawer & panel states
  const [railOpen, setRailOpen] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1200
  );
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1320
  );
  const [aiAssistantOpen, setAiAssistantOpen] = useState<boolean>(false);

  // Track expanded episodes in Project Navigator
  const [expandedEpisodeIds, setExpandedEpisodeIds] = useState<Record<string, boolean>>(() => {
    const activeId = project.directorData?.activeEpisodeId || "ep1";
    return { [activeId]: true };
  });

  useEffect(() => {
    if (data.activeEpisodeId) {
      setExpandedEpisodeIds((prev) => ({ ...prev, [data.activeEpisodeId]: true }));
    }
  }, [data.activeEpisodeId]);

  const toggleEpisodeExpand = (epId: string) => {
    setExpandedEpisodeIds((prev) => ({ ...prev, [epId]: !prev[epId] }));
  };

  useEffect(() => {
    setFocusedSceneId(null);
  }, [data.activeEpisodeId]);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1180) setRailOpen(false);
      if (window.innerWidth < 1280) setInspectorOpen(false);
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
        setCurrentAccountId(defaultLlmAccountId);
      }
    }
  }, [llmAccounts, currentAccountId, defaultLlmAccountId]);

  const episode = useMemo(
    () => data.episodes.find((item) => item.id === data.activeEpisodeId) || data.episodes[0],
    [data]
  );

  const prevEpisode = useMemo(() => {
    if (!episode || episode.number <= 1) return null;
    return data.episodes.find((e) => e.number === episode.number - 1) || null;
  }, [data.episodes, episode]);

  const focusedScene = useMemo(() => {
    if (!episode) return null;
    return episode.scenes.find((scene) => scene.id === focusedSceneId) || episode.scenes[0] || null;
  }, [episode, focusedSceneId]);

  const currentShotIndex = useMemo(() => {
    if (!episode || !focusedScene) return 0;
    const idx = episode.scenes.findIndex((s) => s.id === focusedScene.id);
    return idx >= 0 ? idx : 0;
  }, [episode, focusedScene]);

  const goToPrevShot = () => {
    if (episode && currentShotIndex > 0) {
      setFocusedSceneId(episode.scenes[currentShotIndex - 1].id);
    }
  };

  const goToNextShot = () => {
    if (episode && currentShotIndex < episode.scenes.length - 1) {
      setFocusedSceneId(episode.scenes[currentShotIndex + 1].id);
    }
  };

  const activeLlmAccount = useMemo(() => {
    return llmAccounts.find((a) => a.id === currentAccountId) || null;
  }, [llmAccounts, currentAccountId]);

  const activeLlmGroup = useMemo(() => {
    if (!activeLlmAccount) return null;
    return groups.find((g) => g.id === activeLlmAccount.groupId) || null;
  }, [groups, activeLlmAccount]);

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

  const locationBible = useMemo(() => {
    const stored = data.locations || [];
    const entries: Array<{ location: DirectorLocation; shotCount: number }> = [];
    const key = (value: string) => value.trim().toLowerCase();
    const findIndex = (name: string) =>
      entries.findIndex((entry) => key(entry.location.name) === key(name));

    for (const location of stored) {
      entries.push({ location, shotCount: 0 });
    }

    for (const ep of data.episodes) {
      for (const scene of ep.scenes) {
        const name = scene.location?.trim();
        if (!name) continue;
        const index = findIndex(name);
        if (index >= 0) {
          entries[index].shotCount += 1;
          continue;
        }
        entries.push({
          location: {
            id: `loc-detected-${entries.length + 1}`,
            name,
            description: "",
          },
          shotCount: 1,
        });
      }
    }
    return entries;
  }, [data.locations, data.episodes]);

  const propBible = useMemo(() => {
    const stored = dedupePropRecords(data.props || []);
    const all = data.episodes.flatMap((ep) => ep.scenes);
    return stored.map((prop) => {
      let shotCount = 0;
      for (const scene of all) {
        if (propsForScene(stored, scene).some((used) => used.name === prop.name)) shotCount += 1;
      }
      return { prop, shotCount };
    });
  }, [data.props, data.episodes]);

  const focusedProps = useMemo(() => {
    if (!focusedScene) return [] as DirectorProp[];
    return propsForScene(dedupePropRecords(data.props || []), focusedScene);
  }, [focusedScene, data.props]);

  const focusedCast = useMemo(() => {
    if (!focusedScene) return [] as DirectorCharacter[];
    return focusedScene.characters
      .map(
        (name) =>
          characterBible.find(({ character }) => isSameCharacterName(character.name, name))?.character
      )
      .filter((character): character is DirectorCharacter => Boolean(character));
  }, [focusedScene, characterBible]);

  const focusedLocation = useMemo(() => {
    const name = focusedScene?.location?.trim().toLowerCase();
    if (!name) return undefined;
    return locationBible.find(({ location }) => location.name.trim().toLowerCase() === name)?.location;
  }, [focusedScene, locationBible]);

  // Director has no rendered frame yet. Show the strongest visual reference the
  // shot already owns so the panel is a storyboard frame, not a dead player.
  const focusedReference = focusedScene?.referenceImage || focusedLocation?.referenceImage;

  const commit = useCallback(
    (next: DirectorData) => {
      setData(next);
      onUpdateProject({ ...project, directorData: next, updatedAt: Date.now() });
    },
    [onUpdateProject, project]
  );

  const patchData = (patch: Partial<DirectorData>) => commit({ ...data, ...patch });

  /**
   * Switching the Omni revision rewrites storyboard durations to that model's
   * menu (1.1 only renders 4/6/8/10s) and stores the choice on the project so
   * the Flow Canvas and the automation submit the same model.
   */
  const changeVideoModel = (videoModel: OmniFlashModelId) => {
    const nextData: DirectorData = {
      ...data,
      videoModel,
      episodes: data.episodes.map((item) => {
        const snapped = rebalanceOmniFlashDurations(
          videoModel,
          item.scenes.map((scene) => scene.durationSeconds),
          item.scenes.reduce((sum, scene) => sum + (scene.durationSeconds || 0), 0)
        );
        return {
          ...item,
          scenes: item.scenes.map((scene, index) => ({
            ...scene,
            durationSeconds: snapped[index] ?? scene.durationSeconds,
          })),
        };
      }),
    };
    setData(nextData);
    onUpdateProject({ ...project, videoModel, directorData: nextData, updatedAt: Date.now() });
  };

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
      location: locationBible[0]?.location.name || "Interior",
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

  const handleDeleteCharacter = (character: DirectorCharacter) => {
    const sameName = (a?: string, b?: string) => isSameCharacterName(a || "", b || "");
    const nextList = (data.characters || []).filter(
      (entry) => entry.id !== character.id && !sameName(entry.name, character.name)
    );
    // Shots reference characters by name, so the tokens have to go with the profile.
    const episodes = data.episodes.map((ep) => ({
      ...ep,
      scenes: ep.scenes.map((scene) => ({
        ...scene,
        characters: (scene.characters || []).filter((tag) => !sameName(tag, character.name)),
      })),
    }));
    commit({ ...data, characters: nextList, episodes });
    if (editingCharacter && (editingCharacter.id === character.id || sameName(editingCharacter.name, character.name))) {
      setEditingCharacter(null);
      setIsCreatingCharacter(false);
      setCharacterForm({});
    }
    setNotice(`Tokoh "${character.name}" dihapus dari Character Bible dan tag shot-nya.`);
  };

  const handleSaveLocation = () => {
    const name = locationForm.name?.trim();
    if (!name) return;
    const id = locationForm.id || `loc-${Date.now()}`;
    const updatedLocation: DirectorLocation = {
      id,
      name,
      description: locationForm.description?.trim() || "",
      referenceImage: locationForm.referenceImage?.trim() || undefined,
    };

    const existing = data.locations || [];
    const previous = editingLocation;
    const sameName = (a?: string, b?: string) =>
      Boolean(a && b) && a!.trim().toLowerCase() === b!.trim().toLowerCase();

    const nextList: DirectorLocation[] = [];
    let placed = false;
    for (const entry of existing) {
      const isTarget = entry.id === id || (previous && entry.id === previous.id) || sameName(entry.name, name);
      if (isTarget) {
        if (!placed) {
          nextList.push({ ...updatedLocation, id: entry.id });
          placed = true;
        }
        continue;
      }
      nextList.push(entry);
    }
    if (!placed) nextList.push(updatedLocation);

    // Shots reference the place by its label, so renaming the bible entry must
    // relabel the shots that already point at it.
    const episodes = data.episodes.map((ep) => ({
      ...ep,
      scenes: ep.scenes.map((scene) =>
        previous && !sameName(previous.name, name) && sameName(scene.location, previous.name)
          ? { ...scene, location: name }
          : scene
      ),
    }));

    commit({ ...data, locations: nextList, episodes });
    setEditingLocation(null);
    setIsCreatingLocation(false);
    setLocationForm({});
    setNotice(`✓ Lokasi "${name}" tersimpan di Environment Bible.`);
  };

  const handleDeleteLocation = () => {
    if (!editingLocation) return;
    commit({
      ...data,
      locations: (data.locations || []).filter((entry) => entry.id !== editingLocation.id),
    });
    setNotice(`Lokasi "${editingLocation.name}" dihapus dari Environment Bible.`);
    setEditingLocation(null);
    setIsCreatingLocation(false);
    setLocationForm({});
  };

  const handleSaveProp = () => {
    const name = propForm.name?.trim();
    if (!name) return;
    const id = propForm.id || `prop-${Date.now()}`;
    const updatedProp: DirectorProp = {
      id,
      name,
      description: propForm.description?.trim() || "",
      referenceImage: propForm.referenceImage?.trim() || undefined,
    };

    const existing = data.props || [];
    const previous = editingProp;
    const sameName = (a?: string, b?: string) =>
      Boolean(a && b) && a!.trim().toLowerCase() === b!.trim().toLowerCase();

    const nextList: DirectorProp[] = [];
    let placed = false;
    for (const entry of existing) {
      const isTarget = entry.id === id || (previous && entry.id === previous.id) || sameName(entry.name, name);
      if (isTarget) {
        if (!placed) {
          nextList.push({ ...updatedProp, id: entry.id });
          placed = true;
        }
        continue;
      }
      nextList.push(entry);
    }
    if (!placed) nextList.push(updatedProp);

    // Explicit prop tags on shots follow a rename; name detection in the shot
    // text keeps working without touching the text.
    const episodes = data.episodes.map((ep) => ({
      ...ep,
      scenes: ep.scenes.map((scene) =>
        Array.isArray(scene.props)
          ? {
              ...scene,
              props: scene.props.map((tag) =>
                previous && !sameName(previous.name, name) && sameName(tag, previous.name) ? name : tag
              ),
            }
          : scene
      ),
    }));

    commit({ ...data, props: nextList, episodes });
    setEditingProp(null);
    setIsCreatingProp(false);
    setPropForm({});
    setNotice(`✓ Properti "${name}" tersimpan di Prop & Asset Bible.`);
  };

  const handleDeleteProp = () => {
    if (!editingProp) return;
    const remaining = (data.props || []).filter((entry) => entry.id !== editingProp.id);
    commit({
      ...data,
      props: remaining,
      episodes: data.episodes.map((ep) => ({
        ...ep,
        scenes: ep.scenes.map((scene) =>
          Array.isArray(scene.props)
            ? {
                ...scene,
                props: scene.props.filter(
                  (tag) => tag.trim().toLowerCase() !== editingProp.name.trim().toLowerCase()
                ),
              }
            : scene
        ),
      })),
    });
    setNotice(`Properti "${editingProp.name}" dihapus dari Prop & Asset Bible.`);
    setEditingProp(null);
    setIsCreatingProp(false);
    setPropForm({});
  };

  const togglePropInScene = (sceneId: string, propName: string) => {
    const scene = episode.scenes.find((item) => item.id === sceneId);
    if (!scene) return;
    const key = propName.trim().toLowerCase();
    // Materialise the currently effective list before editing, so removing an
    // auto-detected prop actually sticks instead of being re-detected.
    const current = propsForScene(dedupePropRecords(data.props || []), scene);
    const exists = current.some((prop) => prop.name.trim().toLowerCase() === key);
    const names = exists
      ? current.filter((prop) => prop.name.trim().toLowerCase() !== key).map((prop) => prop.name)
      : [...current.map((prop) => prop.name), propName.trim()];
    patchScene(sceneId, { props: names });
  };

  /**
   * Portraits and environment photos are picked through the same media import
   * as Flow Canvas shots, so they are stored as project-local files instead of
   * bloating directorData with base64. Browsers without the Electron bridge
   * fall back to a normal file input.
   */
  const importImageFor = async (target: "character" | "location" | "prop") => {
    const api = (window as any).api;
    if (api?.studioImportMedia) {
      try {
        const res = await api.studioImportMedia("image");
        if (res && !res.canceled && res.asset?.filePath) {
          if (target === "character") {
            setCharacterForm((prev) => ({ ...prev, portraitUrl: res.asset.filePath }));
          } else if (target === "location") {
            setLocationForm((prev) => ({ ...prev, referenceImage: res.asset.filePath }));
          } else {
            setPropForm((prev) => ({ ...prev, referenceImage: res.asset.filePath }));
          }
          return;
        }
        if (res?.canceled) return;
      } catch {}
    }
    (target === "character"
      ? characterImageInputRef
      : target === "location"
      ? locationImageInputRef
      : propImageInputRef
    ).current?.click();
  };

  const handleImageFilePicked = (
    event: React.ChangeEvent<HTMLInputElement>,
    target: "character" | "location" | "prop"
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (loadEvent) => {
      const result = loadEvent.target?.result as string;
      if (!result) return;
      if (target === "character") {
        setCharacterForm((prev) => ({ ...prev, portraitUrl: result }));
      } else if (target === "location") {
        setLocationForm((prev) => ({ ...prev, referenceImage: result }));
      } else {
        setPropForm((prev) => ({ ...prev, referenceImage: result }));
      }
    };
    reader.readAsDataURL(file);
    event.target.value = "";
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
          "narration": "Kalimat narator (voiceover TTS), bukan dialog karakter",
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
    const placeName = sc.location?.trim().toLowerCase();
    const place = placeName
      ? locationBible.find(({ location }) => location.name.trim().toLowerCase() === placeName)?.location
      : undefined;
    const environmentVisual = place
      ? `[Environment: ${place.name}${place.description ? ` — ${place.description}` : ""}]`
      : `[Lokasi: ${sc.location || "interior"}]`;
    const propVisuals = propsForScene(dedupePropRecords(data.props || []), sc)
      .map((prop) => `[Properti: ${prop.name}${prop.description ? ` — ${prop.description}` : ""}]`)
      .join(", ");

    const polished = `${charVisual}, ${environmentVisual}, ${propVisuals ? `${propVisuals}, ` : ""}${sc.action || "aksi adegan"}, ${framing}, ${style}, pencahayaan volumetrik dramatis, fotografi tajam natural 4k, ekspresi emosional intens, tanpa teks atau watermark di layar`;

    patchScene(sceneId, { visualPrompt: polished });
    setNotice(`✓ Prompt video AI untuk Shot #${sc.shotNumber} berhasil dipoles dengan standar Short Drama Prompts!`);
  };

  const handleDecomposeScreenplayToStoryboard = () => {
    const sp = episode.screenplay;
    if (!sp || !sp.trim()) {
      setNotice("Tuliskan atau lengkapi naskah adegan terlebih dahulu pada tab Screenplay.");
      return;
    }
    const shotRegex = /\[SHOT\s*(\d+)(?::\s*([^-]+?)\s*-\s*([^\]]+))?\]([\s\S]*?)(?=(?:\[SHOT\s*\d+|$|---))/gi;
    const matches = Array.from(sp.matchAll(shotRegex));
    if (matches.length >= 2) {
      const validTypes: DirectorShotType[] = ["Wide", "Close-up", "Medium", "Drone", "POV", "Over-the-shoulder"];
      let previousLocation = "";
      const newScenes: DirectorScene[] = matches.slice(0, 24).map((m, idx) => {
        const shotNum = parseInt(m[1], 10) || idx + 1;
        const rawLocation = m[2]?.trim();
        const rawType = m[3]?.trim();
        const block = m[4] || "";

        const cameraMatch = block.match(/KAMERA:\s*([^\n|]+)/i);
        const durationMatch = block.match(/DURASI:\s*(\d+)s?/i);
        const charMatch = block.match(/KARAKTER:\s*([^\n]+)/i);
        const actionMatch = block.match(/AKSI:\s*([^\n]+)/i);
        const narratorMatch = block.match(/(?:NARASI|VO)\s*(?:\([^)]*\))?\s*:\s*([^\n]+)/i);
        const sfxMatch = block.match(/SFX:\s*([^\n]+)/i);

        const action = actionMatch ? actionMatch[1].trim() : block.split("\n").filter((l) => l.trim() && !l.includes(":")).join(" ").trim().slice(0, 240) || `Aksi Shot #${shotNum}`;
        // Dialogue lines are not voiced by Studio: their audio is already in
        // the generated video, so only NARASI/VO feeds the A1 narrator track.
        const narration = narratorMatch ? narratorMatch[1].trim() : "";
        const sfxCue = sfxMatch ? sfxMatch[1].trim() : "";
        const camera = cameraMatch ? cameraMatch[1].trim() : "50mm tracking shot";
        // A placeholder label from the screenplay must never become a real
        // storyboard location: keep the shot in the last place it was in.
        const isPlaceholder =
          !rawLocation || /^(lokasi|area|tempat|scene|location)\s*(utama|umum)?$/i.test(rawLocation);
        const location = isPlaceholder ? previousLocation || "Interior" : rawLocation;
        if (!isPlaceholder) previousLocation = location;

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
      setStage("storyboard");
      setNotice(`✓ Berhasil membedah Naskah Adegan menjadi ${newScenes.length} Shot Kamera di Storyboard!`);
    } else {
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
          narration: textChunk.replace(/"[^"]*"/g, " ").replace(/\s+/g, " ").trim().slice(0, 200),
          sfxCue: idx === 0 ? "Gebrakan pintu / langkah terburu-buru" : idx === shotCount - 1 ? "Hening mendadak / detak tegang" : "",
          bgmCue: idx === 0 ? "BGM intro tegang" : "BGM ritme cepat dramatis",
          visualPrompt: `[Subjek: ${defaultChar}], ${textChunk.slice(0, 160)}, format 9:16 vertikal, ${preset.cam}, pencahayaan sinematik dramatis 4k, tanpa teks`,
          durationSeconds: Math.max(2, Math.min(5, Math.round(data.targetEpisodeSeconds / shotCount) || 3)),
        });
      }
      patchEpisode({ scenes: newScenes });
      setStage("storyboard");
      setNotice(`✓ Berhasil membedah paragraf naskah menjadi ${newScenes.length} Shot Kamera di Storyboard!`);
    }
  };

  const generateBlueprint = async () => {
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
        narrationStyle: data.narrationStyle,
        videoModel: resolveOmniFlashModel(data.videoModel || project.videoModel).id,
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
        narrationStyle: data.narrationStyle,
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
            ? `⚠ Sesi browser gagal (${result.sessionError}) — blueprint disusun agent lokal. Detail jawaban tersimpan di Data/logs/director.`
            : "✓ Blueprint serial disusun agent lokal dari premis (tanpa sesi LLM). Aktifkan sesi web untuk variasi sinematik yang lebih kaya."
      );
    } catch (error: any) {
      setNotice(error?.message || "Gagal membuat blueprint serial.");
    } finally {
      setGenerating(false);
    }
  };

  const stageLabel = (stageId: DirectorStageId) =>
    DIRECTOR_STAGES.find((meta) => meta.id === stageId)?.label || stageId;

  const sessionReady = useSession && currentAccountId !== "local";
  const revisionBlockedReason = sessionReady
    ? null
    : "Butuh sesi LLM: pilih akun LLM dan aktifkan sesi web di panel kanan.";

  const reviseStage = async (stageId: DirectorStageId, shotId?: string) => {
    const api = (window as any).api;
    if (!api?.directorGenerate) {
      setNotice("Backend Director belum tersedia di mode web.");
      return;
    }
    if (!sessionReady) {
      setNotice(
        "Revisi tahap membutuhkan sesi LLM. Pilih akun LLM lalu aktifkan sesi web di panel kanan."
      );
      return;
    }
    if (!episode) {
      setNotice("Belum ada episode yang dipilih.");
      return;
    }

    const current = dataRef.current;
    const currentEpisode = current.episodes.find((item) => item.id === episode.id) || episode;
    const shot = shotId
      ? currentEpisode.scenes.find((scene) => scene.id === shotId)
      : undefined;
    if (shotId && !shot) {
      setNotice("Shot tidak ditemukan di episode ini.");
      return;
    }

    const snapshot = buildEpisodeSnapshot(currentEpisode);
    const scopedSnapshot = shot
      ? {
          ...snapshot,
          scenes: snapshot.scenes.filter((scene) => scene.shotNumber === shot.shotNumber),
        }
      : snapshot;

    setRevisal({ stage: stageId, shotId });
    setNotice("");
    try {
      const input: DirectorGenerateInput = {
        concept: current.concept,
        genre: current.genre,
        audience: current.audience,
        tone: current.tone,
        visualStyle: current.visualStyle,
        narrationStyle: current.narrationStyle,
        videoModel: resolveOmniFlashModel(current.videoModel || project.videoModel).id,
        episodeCount: Math.max(1, current.episodes.length),
        targetEpisodeSeconds: current.targetEpisodeSeconds,
        skills: current.skills,
        accountId: currentAccountId !== "local" ? currentAccountId : undefined,
        mode: "session",
        stage: stageId,
        episodeId: currentEpisode.id,
        episodeSnapshot: scopedSnapshot,
      };
      const result: DirectorGenerateResult = await api.directorGenerate(input);
      const subject = shot ? `shot ${shot.shotNumber}` : `tahap ${stageLabel(stageId)}`;

      if (!result?.patch) {
        setNotice(
          `Revisi ${subject} gagal: ${result?.sessionError || "sesi tidak mengembalikan data."}`
        );
        return;
      }

      const merged = applyStagePatch(dataRef.current, result.patch, currentEpisode.id);
      if (merged.applied === 0) {
        setNotice(
          `Revisi ${subject} tidak mengubah apa pun.${
            merged.dropped.length ? ` ${merged.dropped[0]}` : ""
          }`
        );
        return;
      }
      commit(merged.data);
      setNotice(
        `✓ Revisi ${subject} selesai: ${merged.applied} field diperbarui.${
          merged.dropped.length
            ? ` ${merged.dropped.length} usulan ditolak (${merged.dropped[0]})`
            : ""
        }`
      );
    } catch (error: any) {
      setNotice(error?.message || `Gagal merevisi tahap ${stageLabel(stageId)}.`);
    } finally {
      setRevisal(null);
    }
  };

  const sendToStudio = async (autoPilot: boolean, targetView: "canvas" | "editor" = "editor") => {
    if (!episode?.scenes.length) {
      setNotice("Tambahkan minimal satu shot di episode ini sebelum dieksekusi.");
      return;
    }
    if (!selectedAccountId) {
      setNotice(
        "Belum ada akun Google Flow tersimpan. Tambahkan akun Google Flow di Tab Flow Canvas, lalu jalankan lagi."
      );
      return;
    }
    const api = (window as any).api;
    let existingProject: StudioProject | undefined;
    if (episode.studioProjectId) {
      if (api?.studioExecutionActive) {
        try {
          const active = await api.studioExecutionActive(episode.studioProjectId);
          if (active) {
            setNotice(
              "Auto-Pilot masih berjalan untuk project ini. Tunggu selesai sebelum handoff ulang."
            );
            return;
          }
        } catch {}
      }
      if (api?.studioGetProject) {
        try {
          existingProject = await api.studioGetProject(episode.studioProjectId);
        } catch {}
      }
    }

    const studioProject = buildStudioProjectFromEpisode(data, episode, {
      existingProjectId: episode.studioProjectId,
      existingProject,
      targetAccountId: selectedAccountId,
    });

    if (studioProject.id && studioProject.id !== episode.studioProjectId) {
      patchEpisode({ studioProjectId: studioProject.id });
    }

    if (api?.studioSaveProject) {
      try {
        await api.studioSaveProject(studioProject);
      } catch (error: any) {
        console.warn("[DirectorView] studioSaveProject failed", error);
      }
    }

    onOpenStudioProject(studioProject, { autoPilot, targetView });
  };

  const sceneCount = episode?.scenes.length || 0;
  const durationDelta = episode ? sumEpisodeDuration(episode) - data.targetEpisodeSeconds : 0;
  const stageCounters: Record<DirectorStageId, string> = {
    develop: `${characterBible.length} tokoh`,
    write: episode?.screenplay ? "siap" : "draf",
    storyboard: `${sceneCount}`,
    prompts: `${countReadyPrompts(episode)}/${sceneCount}`,
    edit: `${episode ? sumEpisodeDuration(episode) : 0}/${data.targetEpisodeSeconds} dtk`,
  };

  return (
    <div
      id="director-root"
      className="flex-1 min-h-0 flex flex-col bg-bg-2 text-text-primary overflow-hidden"
    >
      {/* =========================================================================
          AREA A: GLOBAL SUB-BAR (Director Context & Quick Controls)
      ========================================================================= */}
      <div className="v4-topbar">
        {/* Left: Project selector & quick save */}
        <div className="v4-topbar__id">
          <Film size={15} className="text-accent shrink-0" />
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="v4-topbar__title font-semibold text-sm">
              {project.title || "Projek Video"}
            </span>
            <span
              className="text-[10px] px-1.5 py-0.5 rounded bg-surface-2 border border-border text-text-secondary font-mono"
              title="Format output Director (vertikal). Handoff ke Flow Canvas menyetel projek ke 9:16."
            >
              {DIRECTOR_OUTPUT_ASPECT}
            </span>
          </div>

          <span className="v4-topbar__meta hidden sm:inline">
            {episode
              ? `· EP ${String(episode.number).padStart(2, "0")} (${episode.scenes.length} shot · ${sumEpisodeDuration(episode)}s)`
              : ""}
          </span>
        </div>

        {/* Right Tools: AI Assistant Pill + Sidebar Toggles */}
        <div className="v4-topbar__tools">
          {/* AI Assistant Contextual Button */}
          <button
            type="button"
            onClick={() => setAiAssistantOpen((prev) => !prev)}
            className={`h-7 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              aiAssistantOpen
                ? "bg-accent text-accent-ink border-accent shadow-[0_0_12px_rgba(217,170,55,0.35)]"
                : "bg-surface border-border text-text-secondary hover:text-accent hover:border-accent"
            }`}
            title="Buka Contextual AI Assistant & Konfigurasi LLM"
          >
            <Sparkles size={13} className={aiAssistantOpen ? "text-accent-ink" : "text-accent"} />
            <span>AI Assistant</span>
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                sessionReady ? "bg-success" : "bg-warning"
              }`}
            />
          </button>

          <div className="w-[1px] h-4 bg-border mx-1" />

          {/* Toggle Left Sidebar */}
          <button
            type="button"
            onClick={() => setRailOpen((val) => !val)}
            aria-label={railOpen ? "Sembunyikan Project Navigator" : "Tampilkan Project Navigator"}
            aria-pressed={railOpen}
            className="v4-iconbtn"
            title={railOpen ? "Sembunyikan Navigator" : "Tampilkan Navigator"}
          >
            <PanelLeft size={14} />
          </button>

          {/* Toggle Right Inspector */}
          <button
            type="button"
            onClick={() => setInspectorOpen((val) => !val)}
            aria-label={inspectorOpen ? "Sembunyikan Preview & Inspector" : "Tampilkan Preview & Inspector"}
            aria-pressed={inspectorOpen}
            className="v4-iconbtn"
            title={inspectorOpen ? "Sembunyikan Inspector" : "Tampilkan Inspector"}
          >
            <PanelRight size={14} />
          </button>
        </div>
      </div>

      {/* =========================================================================
          WORKBENCH BODY (3 ZONES: Navigator · Workspace · Inspector)
      ========================================================================= */}
      <div className="v4-workbench">
        {/* =======================================================================
            AREA B: PROJECT NAVIGATOR — LEFT SIDEBAR
        ======================================================================= */}
        {railOpen && (
          <aside className="v4-reel" style={{ "--rail-w": "280px" } as React.CSSProperties}>
            {/* 1. Project Management Section */}
            <div className="v4-reel__block">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5 font-semibold text-xs text-text-primary">
                  <FolderOpen size={13} className="text-accent" />
                  <span>Projek Video</span>
                </span>
                {onCreateProject && (
                  <button
                    type="button"
                    onClick={onCreateProject}
                    className="h-6 px-2 rounded-md bg-surface-2 border border-border text-[11px] text-text-secondary hover:text-accent hover:border-accent flex items-center gap-1 transition-all"
                    title="Buat projek video baru"
                  >
                    <Plus size={11} className="text-accent" />
                    <span>Baru</span>
                  </button>
                )}
              </div>

              {/* Project Switcher */}
              {projects && projects.length > 0 && (
                <select
                  value={project.id}
                  onChange={(e) => {
                    const target = projects.find((p) => p.id === e.target.value);
                    if (target && onSelectProject) onSelectProject(target);
                  }}
                  className="v4-input w-full mb-2 cursor-pointer text-xs"
                  title="Pilih projek video aktif"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title || `Projek #${p.id.slice(-4)}`}
                    </option>
                  ))}
                </select>
              )}

              {/* Title editor with save feedback */}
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
                  className="v4-input flex-1 text-xs"
                />
                <button
                  type="button"
                  onClick={handleSaveTitle}
                  className="v4-iconbtn"
                  style={{
                    color: savedJustNow || isTitleDirty ? "var(--brass-2)" : undefined,
                    borderColor: savedJustNow || isTitleDirty ? "var(--brass-dim)" : undefined,
                  }}
                  title={savedJustNow ? "Tersimpan" : "Simpan nama projek"}
                >
                  {savedJustNow ? <Check size={13} className="text-success" /> : <Save size={13} />}
                </button>
              </div>
            </div>

            {/* 2. Episode & Shot List Hierarchy */}
            <div className="v4-reel__top">
              <span className="flex items-center gap-1.5 text-xs text-text-primary">
                <Film size={12} className="text-accent" />
                <span>Episode &amp; Shot</span>
              </span>
              <span className="v4-reel__count">{data.episodes.length} ep</span>
            </div>

            <div className="v4-reel__list">
              {data.episodes.map((item) => {
                const isActive = item.id === episode?.id;
                const duration = sumEpisodeDuration(item);
                const isExpanded = expandedEpisodeIds[item.id] ?? false;

                return (
                  <div key={item.id} className="v4-ep" aria-current={isActive}>
                    <div className="flex items-center justify-between w-full pr-1.5">
                      <button
                        type="button"
                        onClick={() => patchData({ activeEpisodeId: item.id })}
                        className="v4-ep__main"
                      >
                        <span className="v4-ep__no">EP {String(item.number).padStart(2, "0")}</span>
                        <div className="min-w-0 flex-1 text-left">
                          <div className="v4-ep__title">{item.title}</div>
                          <div className="v4-ep__dur">{item.scenes.length} shot · {duration}s</div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {/* Toggle expand/collapse shots */}
                        <button
                          type="button"
                          onClick={() => toggleEpisodeExpand(item.id)}
                          className="w-5 h-5 rounded hover:bg-surface text-text-secondary hover:text-text-primary flex items-center justify-center transition-colors"
                          title={isExpanded ? "Tutup shot list" : "Buka shot list"}
                        >
                          {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>

                        {data.episodes.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeEpisode(item.id)}
                            className="v4-ep__del"
                            title="Hapus episode ini"
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Expandable Shots List */}
                    {isExpanded && item.scenes.length > 0 && (
                      <div className="flex flex-col gap-0.5 pb-1 border-t border-border/40 bg-bg-2/40">
                        {item.scenes.map((sc, idx) => {
                          const isEpisodeActive = data.activeEpisodeId === item.id;
                          const isShotActive = isEpisodeActive && (
                            focusedScene?.id ? focusedScene.id === sc.id : idx === 0
                          );
                          return (
                            <div
                              key={`${item.id}-${sc.id}-${idx}`}
                              onClick={() => {
                                if (data.activeEpisodeId !== item.id) {
                                  patchData({ activeEpisodeId: item.id });
                                }
                                setFocusedSceneId(sc.id);
                              }}
                              className={`v4-shot-tree-item ${isShotActive ? "active" : ""}`}
                            >
                              <span className="font-mono text-[10px] opacity-60">
                                #{String(idx + 1).padStart(2, "0")}
                              </span>
                              <span className="truncate flex-1 font-medium">{sc.shotType}</span>
                              <span className="font-mono text-[10px] text-text-secondary">{sc.durationSeconds}s</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              <button
                onClick={addEpisode}
                className="v4-btn-ghost w-full mt-1.5 flex items-center justify-center gap-1.5 text-xs"
                title="Tambah episode baru"
              >
                <Plus size={11} className="text-accent" />
                <span>Tambah Episode</span>
              </button>
            </div>

            {/* 3. Character Bible Section */}
            <div className="v4-reel__top border-t border-border/50 mt-1 pt-3">
              <span className="flex items-center gap-1.5 text-xs text-text-primary">
                <Users size={12} className="text-accent" />
                <span>Character Bible</span>
              </span>
              <span className="v4-reel__count">{characterBible.length} tokoh</span>
            </div>

            <div className="v4-reel__block pt-1">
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
                className="v4-btn-ghost w-full mb-2 flex items-center justify-center gap-1.5 text-xs"
                title="Tambah profil tokoh baru"
              >
                <Plus size={11} className="text-accent" />
                <span>Tambah Tokoh</span>
              </button>

              <div className="v4-charlist">
                {characterBible.length > 0 ? (
                  characterBible.map(({ character: char, shotCount: count }) => (
                    <div key={char.id || char.name} className="v4-charrow">
                      <div className="v4-charrow__main">
                        {char.portraitUrl ? (
                          <img
                            src={mediaPreview(char.portraitUrl)}
                            alt={char.name}
                            className="w-6 h-6 rounded-md object-cover border border-accent/30 shrink-0"
                          />
                        ) : (
                          <span className="w-6 h-6 rounded-md bg-accent/15 border border-accent/30 text-accent text-xs font-bold flex items-center justify-center shrink-0">
                            {char.name?.charAt(0)?.toUpperCase() || "T"}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="v4-charrow__name truncate">{char.name}</span>
                            <span className="v4-charrow__role">{char.role || "Tokoh"}</span>
                          </div>
                          <span className="v4-charrow__count">{count} shot</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 mt-2 pt-1 border-t border-border/40">
                        <button
                          onClick={() => addCharacterToScene(char.name)}
                          className="text-[11px] text-text-secondary hover:text-accent flex items-center gap-0.5 cursor-pointer"
                          title="Tag karakter ke shot pertama"
                        >
                          <Plus size={10} /> <span>Tag</span>
                        </button>
                        <button
                          onClick={() => {
                            setEditingCharacter(char);
                            setCharacterForm({ ...char });
                          }}
                          className="text-[11px] text-text-secondary hover:text-accent flex items-center gap-0.5 cursor-pointer"
                          title="Edit profil lengkap karakter"
                        >
                          <Edit2 size={10} /> <span>Edit</span>
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-text-muted text-center py-2">
                    Belum ada tokoh tersimpan.
                  </p>
                )}
              </div>
            </div>

            {/* 4. Omni Flash revision picker — sticky so it stays reachable
                while the navigator list scrolls. Only the model lives here; the
                project's aspect ratio and episode target are not model props. */}
            <div className="sticky bottom-0 z-10 mt-auto p-3 border-t border-border/60 text-xs text-text-secondary space-y-1 bg-bg-2 shadow-[0_-10px_18px_rgba(0,0,0,0.35)]">
              <div className="flex items-center justify-between text-[11px] gap-2">
                <span className="shrink-0">Versi Omni Flash</span>
                <select
                  value={resolveOmniFlashModel(data.videoModel || project.videoModel).id}
                  onChange={(event) => changeVideoModel(event.target.value as OmniFlashModelId)}
                  title="Versi Omni Flash yang dipakai saat handoff ke Flow Canvas dan saat Auto-Pilot mengirim shot"
                  className="min-w-0 flex-1 px-1.5 py-1 rounded bg-bg border border-border text-[11px] text-text-primary focus:border-accent focus:outline-none cursor-pointer"
                >
                  {OMNI_FLASH_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label} — {model.durationSummary}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-[9px] leading-snug text-text-muted">
                Menu durasi shot mengikuti versi ini. Handoff ke Flow Canvas dan Auto-Pilot
                memakai versi yang sama.
              </p>
            </div>
          </aside>
        )}

        {/* =======================================================================
            AREA C: MAIN WORKSPACE — PRODUCTION CENTER
        ======================================================================= */}
        <main className="v4-main">
          {episode ? (
            <>
              {/* Previous Episode Cliffhanger Notice */}
              {prevEpisode && prevEpisode.handoffState && (
                <div className="px-4 py-2 bg-bg-2 border-b border-border flex items-center justify-between text-xs text-text-secondary">
                  <span className="flex items-center gap-1.5">
                    <Link2 size={12} className="text-accent" />
                    <span>Anchor Handoff: <em>"{prevEpisode.handoffState}"</em></span>
                  </span>
                  <span className="font-mono text-[10px] text-accent">
                    EP {prevEpisode.number} → Shot 1
                  </span>
                </div>
              )}

              {/* 5 PRODUCTION STEPS NAVIGATION */}
              <div role="tablist" aria-label="Tahap Produksi" className="v4-stages--strip">
                {DIRECTOR_STAGES.map((meta) => {
                  const active = stage === meta.id;
                  const stageIcon =
                    meta.id === "develop" ? (
                      <Users size={13} className={active ? "text-accent" : "text-text-secondary"} />
                    ) : meta.id === "write" ? (
                      <FileText size={13} className={active ? "text-accent" : "text-text-secondary"} />
                    ) : meta.id === "storyboard" ? (
                      <Film size={13} className={active ? "text-accent" : "text-text-secondary"} />
                    ) : meta.id === "prompts" ? (
                      <Sparkles size={13} className={active ? "text-accent" : "text-text-secondary"} />
                    ) : (
                      <Zap size={13} className={active ? "text-accent" : "text-text-secondary"} />
                    );

                  return (
                    <button
                      key={meta.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStage(meta.id)}
                      className="v4-stage-tab"
                    >
                      <span className="v4-stage-no">
                        {String(DIRECTOR_STAGES.findIndex((item) => item.id === meta.id) + 1).padStart(2, "0")}
                      </span>
                      {stageIcon}
                      <span className="v4-stage-tab__text">
                        <span className="v4-stage-tab__label">{meta.label}</span>
                        <span className="v4-stage-count">{stageCounters[meta.id]}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Stage Workspace Shell */}
              <div className="v4-panelbody">
                <StageShell
                  stage={stage}
                  readiness={stageReadiness(data, episode, stage)}
                  notice={notice}
                  action={
                    <StageActionButton
                      label="Tulis ulang tahap"
                      busyLabel="Menyusun..."
                      busy={revisal?.stage === stage && !revisal.shotId}
                      blockedReason={revisionBlockedReason}
                      onClick={() => void reviseStage(stage)}
                    />
                  }
                >
                  {/* STEP 1: DEVELOP */}
                  {stage === "develop" && (
                    <DirectorDevelopStage
                      data={data}
                      generating={generating}
                      characterBible={characterBible}
                      locationBible={locationBible}
                      propBible={propBible}
                      onPatch={patchData}
                      onGenerate={() => void generateBlueprint()}
                      onImportFile={handleImportFile}
                      onOpenCharacter={(character) => {
                        setEditingCharacter(character);
                        setCharacterForm(character);
                      }}
                      onCreateCharacter={() => {
                        setCharacterForm({
                          name: "",
                          role: "Protagonis",
                          visualAnchor: "",
                          wardrobe: "",
                          personality: "",
                        });
                        setIsCreatingCharacter(true);
                      }}
                      onDeleteCharacter={handleDeleteCharacter}
                      onOpenLocation={(location) => {
                        setEditingLocation(location);
                        setLocationForm({ ...location });
                      }}
                      onCreateLocation={() => {
                        setLocationForm({ name: "", description: "" });
                        setIsCreatingLocation(true);
                      }}
                      onOpenProp={(prop) => {
                        setEditingProp(prop);
                        setPropForm({ ...prop });
                      }}
                      onCreateProp={() => {
                        setPropForm({ name: "", description: "" });
                        setIsCreatingProp(true);
                      }}
                      onNotice={setNotice}
                    />
                  )}

                  {/* STEP 2: NASKAH (SCREENPLAY) */}
                  {stage === "write" && (
                    <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-border pb-3">
                        <div>
                          <h3 className="text-sm font-semibold text-text-primary flex items-center gap-1.5">
                            <FileText size={15} className="text-accent" />
                            Naskah Adegan Berdialog
                          </h3>
                          <p className="text-xs text-text-secondary mt-0.5">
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
                            className="v4-btn-ghost text-xs"
                            title="Tempel naskah adegan dari clipboard"
                          >
                            <ClipboardPaste size={12} />
                            <span>Tempel Naskah</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleDecomposeScreenplayToStoryboard}
                            className="h-8 px-3.5 rounded-lg bg-gradient-to-r from-accent to-accent-hover text-accent-ink text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-[0_2px_10px_rgba(217,170,55,0.25)] hover:brightness-110"
                          >
                            <Wand2 size={13} />
                            <span>Bedah Menjadi Shot Deck</span>
                          </button>
                        </div>
                      </div>

                      <div className="relative">
                        <textarea
                          value={episode.screenplay || ""}
                          onChange={(e) => patchEpisode({ screenplay: e.target.value })}
                          placeholder={`[SCENE: Ruang Kerja Mewah - Malam]\n[KARAKTER: Satrio, Maya]\n\n[SHOT 1 | KAMERA: 35mm wide follow | DURASI: 3s]\nAKSI: Satrio melempar dokumen restrukturisasi ke atas meja kaca dengan tatapan dingin tanpa berkedip.\nDIALOG: "Kamu pikir aku tidak tahu siapa yang membocorkan tender ini?"\nSFX: Gebrakan map dokumen menghantam kaca meja yang berdering nyaring.\n\n[SHOT 2 | KAMERA: 85mm extreme close up | DURASI: 2s]\nAKSI: Pupil mata Maya melebar, senyum sinisnya membeku seketika.\nDIALOG: "Buktikan kalau kamu bisa, Mas Satrio."\nSFX: Detak jam dinding melambat, hening tegang.`}
                          className="w-full h-[520px] rounded-xl bg-bg-2 border border-border p-4 text-[13px] font-mono text-text-primary outline-none focus:border-accent leading-relaxed resize-y select-text"
                        />
                        {!episode.screenplay && (
                          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 bg-bg-2/90 backdrop-blur-[2px] rounded-xl border border-dashed border-border pointer-events-none text-center">
                            <FileText size={36} className="text-accent/50 mb-2" />
                            <div className="text-sm font-semibold text-text-primary">Naskah Adegan Belum Tersedia</div>
                            <p className="text-xs text-text-secondary max-w-md mt-1 mb-4 leading-relaxed">
                              Klik <strong>Susun blueprint</strong> di tahap Develop untuk memproduksi naskah adegan berdialog lengkap secara otomatis oleh AI Director, atau tempel naskah yang Anda miliki.
                            </p>
                            <button
                              type="button"
                              onClick={() => void generateBlueprint()}
                              className="pointer-events-auto h-8 px-4 rounded-xl bg-gradient-to-r from-accent to-accent-hover text-accent-ink text-xs font-semibold flex items-center gap-2 cursor-pointer"
                            >
                              <Wand2 size={13} />
                              <span>Tulis naskah otomatis</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="p-3 rounded-xl bg-bg-2 border border-border flex items-center justify-between text-xs text-text-secondary">
                        <span><strong>Tips short drama:</strong> Strukturkan naskah dengan blok [SHOT # | KAMERA: ...] agar saat dibedah otomatis terisi lensa dan durasinya.</span>
                        <button
                          type="button"
                          onClick={handleDecomposeScreenplayToStoryboard}
                          className="text-accent hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <span>Konversi Otomatis ke Storyboard →</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* STEP 3: STORYBOARD (SHOT DECK) */}
                  {stage === "storyboard" && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between px-1">
                        <div className="flex items-center gap-2">
                          <Video size={15} className="text-accent" />
                          <span className="text-xs font-semibold text-text-primary">
                            Shot Deck ({episode.scenes.length})
                          </span>
                        </div>
                        <button
                          onClick={addScene}
                          className="v4-btn-ghost text-xs"
                        >
                          <Plus size={12} className="text-accent" />
                          <span>Tambah Shot</span>
                        </button>
                      </div>

                      {/* Contact Sheet Quick-Jump Bar */}
                      {episode.scenes.length > 0 && (
                        <div
                          role="tablist"
                          aria-label="Contact sheet shot"
                          className="flex items-center gap-1.5 overflow-x-auto pb-1"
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
                                title={`Shot ${index + 1} · ${scene.shotType} · ${scene.durationSeconds}s`}
                                className={`shrink-0 w-16 rounded-lg border px-2 py-1.5 text-left transition-all cursor-pointer ${
                                  active
                                    ? "border-accent bg-accent/15 shadow-[0_0_10px_rgba(217,170,55,0.15)]"
                                    : "border-border bg-surface hover:border-text-muted"
                                }`}
                              >
                                <span className={`block font-mono text-xs font-semibold ${active ? "text-accent" : "text-text-primary"}`}>
                                  {String(index + 1).padStart(2, "0")}
                                </span>
                                <span className="block font-mono text-[10px] text-text-secondary truncate">
                                  {scene.durationSeconds}s
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Empty state if no scenes */}
                      {episode.scenes.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border bg-surface/60 p-8 text-center space-y-4">
                          <div className="w-12 h-12 rounded-xl bg-accent/10 border border-accent/30 flex items-center justify-center mx-auto text-accent">
                            <Film size={24} />
                          </div>
                          <div>
                            <div className="text-sm font-semibold text-text-primary">Belum Ada Shot di Episode Ini</div>
                            <p className="text-xs text-text-secondary max-w-md mx-auto mt-1 leading-relaxed">
                              Susun blueprint di tahap Develop atau tambahkan adegan shot pertama secara manual.
                            </p>
                          </div>
                          <div className="flex items-center justify-center gap-3 pt-2">
                            <button
                              onClick={() => void generateBlueprint()}
                              disabled={generating}
                              className="v4-btn-primary text-xs"
                            >
                              <Wand2 size={13} />
                              <span>Generate Blueprint Otomatis</span>
                            </button>
                            <button
                              onClick={addScene}
                              className="v4-btn-ghost text-xs"
                            >
                              + Tambah Shot Manual
                            </button>
                          </div>
                        </div>
                      ) : (
                        /* Shot Cards List with Drag & Drop */
                        <div className="space-y-3">
                          {episode.scenes.map((scene, index) => (
                            <div
                              key={scene.id}
                              onDragOver={(e) => handleDragOver(e, index)}
                              onDragLeave={() => {
                                if (dragOverSceneIndex === index) setDragOverSceneIndex(null);
                              }}
                              onDrop={(e) => handleDrop(e, index)}
                              className={`rounded-xl border p-4 space-y-3 transition-all ${
                                draggedSceneIndex === index
                                  ? "opacity-30 border-dashed border-accent bg-surface"
                                  : dragOverSceneIndex === index
                                  ? "border-accent ring-2 ring-accent/40 bg-surface-2"
                                  : focusedScene?.id === scene.id
                                  ? "bg-surface border-accent/60 shadow-[0_4px_20px_rgba(0,0,0,0.3)]"
                                  : "bg-surface border-border hover:border-text-muted"
                              }`}
                            >
                              {/* Shot Header Meta */}
                              <div className="space-y-2 border-b border-border pb-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <div
                                      draggable
                                      onDragStart={(e) => handleDragStart(e, index)}
                                      onDragEnd={handleDragEnd}
                                      className="p-1 -ml-1 text-text-muted hover:text-accent cursor-grab active:cursor-grabbing transition-colors rounded hover:bg-accent/10"
                                      title="Tahan dan geser (drag & drop) untuk mengatur urutan shot"
                                    >
                                      <GripVertical size={16} />
                                    </div>
                                    <span className="w-6 h-6 rounded-lg bg-accent text-accent-ink text-xs font-bold flex items-center justify-center shrink-0">
                                      {index + 1}
                                    </span>
                                    <select
                                      value={scene.shotType}
                                      onChange={(event) =>
                                        patchScene(scene.id, { shotType: event.target.value as DirectorShotType })
                                      }
                                      className="v4-input text-xs font-semibold text-accent cursor-pointer"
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
                                      className="v4-input w-44 text-xs"
                                    />
                                    <input
                                      value={scene.location}
                                      onChange={(event) => patchScene(scene.id, { location: event.target.value })}
                                      placeholder="Lokasi"
                                      className="v4-input w-32 text-xs"
                                    />
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      onClick={() => duplicateScene(index)}
                                      className="v4-btn-ghost text-xs"
                                      title="Duplikasi shot ini"
                                    >
                                      <Copy size={12} />
                                      <span className="hidden sm:inline">Duplikat</span>
                                    </button>
                                    <div className="flex items-center gap-1 bg-bg-2 border border-border rounded-lg px-2 h-7">
                                      <input
                                        type="number"
                                        min={1}
                                        max={30}
                                        value={scene.durationSeconds}
                                        onChange={(event) =>
                                          patchScene(scene.id, { durationSeconds: Number(event.target.value) || 1 })
                                        }
                                        onBlur={() =>
                                          patchScene(scene.id, {
                                            durationSeconds: snapOmniFlashDuration(
                                              data.videoModel || project.videoModel,
                                              scene.durationSeconds
                                            ),
                                          })
                                        }
                                        className="w-7 bg-transparent text-xs text-text-primary outline-none text-center font-semibold"
                                      />
                                      <span className="text-[10px] text-text-secondary">dtk</span>
                                    </div>
                                    <button
                                      onClick={() => removeScene(scene.id)}
                                      className="w-7 h-7 rounded-lg text-text-muted hover:text-danger hover:bg-danger/10 flex items-center justify-center transition-all cursor-pointer"
                                      title="Hapus shot ini"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </div>

                                {/* 1-Click Lens Presets */}
                                <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-border/50">
                                  <span className="text-[11px] text-text-secondary font-medium mr-1">Lensa:</span>
                                  {CAMERA_PRESETS.map((p) => (
                                    <button
                                      key={p.label}
                                      type="button"
                                      onClick={() => patchScene(scene.id, { camera: p.val })}
                                      className={`px-1.5 py-0.5 rounded text-[11px] border transition-all cursor-pointer ${
                                        scene.camera === p.val
                                          ? "bg-accent/20 border-accent text-accent font-semibold"
                                          : "bg-bg-2 border-border text-text-secondary hover:text-text-primary hover:border-text-muted"
                                      }`}
                                      title={`Terapkan setelan kamera: ${p.val}`}
                                    >
                                      {p.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {/* Shot Fields */}
                              <div className="space-y-2">
                                <div>
                                  <div className="flex items-center justify-between mb-1">
                                    <label className="text-xs text-text-secondary font-medium block">
                                      Aksi Adegan
                                    </label>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          const text = await navigator.clipboard.readText();
                                          if (text) patchScene(scene.id, { action: text });
                                        } catch {}
                                      }}
                                      className="text-[11px] text-text-secondary hover:text-accent flex items-center gap-1 transition-colors cursor-pointer"
                                    >
                                      <ClipboardPaste size={10} /> Tempel
                                    </button>
                                  </div>
                                  <textarea
                                    value={scene.action}
                                    onChange={(event) => patchScene(scene.id, { action: event.target.value })}
                                    placeholder="Deskripsi aksi karakter: titik awal gerakan → konfrontasi → titik henti..."
                                    className="w-full h-14 resize-none rounded-lg bg-bg-2 border border-border p-2 text-xs text-text-primary outline-none focus:border-accent leading-relaxed select-text"
                                  />
                                </div>

                                {/* Dialogue spoken in the video (not the narrator) */}
                                <div>
                                  <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1 mb-1">
                                    <MessageSquare size={11} className="text-accent" /> Dialog Karakter
                                    <span className="text-[10px] font-normal text-text-muted ml-auto">
                                      kosongkan bila shot bisu
                                    </span>
                                  </label>
                                  <input
                                    value={scene.dialogue || ""}
                                    onChange={(event) => patchScene(scene.id, { dialogue: event.target.value })}
                                    placeholder={'misal: MAYA: "Jangan pergi."'}
                                    className="v4-input w-full text-xs"
                                  />
                                </div>

                                {/* Voiceover, SFX, BGM */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                                  <div>
                                    <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1 mb-1">
                                      <Mic size={11} className="text-accent" /> Voiceover Narator (TTS)
                                      <span className="text-[10px] font-normal text-text-muted ml-auto">
                                        maks ~{narrationWordBudget(scene.durationSeconds)} kata
                                      </span>
                                    </label>
                                    <input
                                      value={scene.narration}
                                      onChange={(event) => patchScene(scene.id, { narration: event.target.value })}
                                      placeholder="Kalimat narator..."
                                      className="v4-input w-full text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1 mb-1">
                                      <Volume2 size={11} className="text-accent" /> SFX Cue
                                    </label>
                                    <input
                                      value={scene.sfxCue || ""}
                                      onChange={(event) => patchScene(scene.id, { sfxCue: event.target.value })}
                                      placeholder="misal: Gebrakan meja..."
                                      className="v4-input w-full text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1 mb-1">
                                      <Layers size={11} className="text-warning" /> BGM Mood &amp; Ducking
                                    </label>
                                    <input
                                      value={scene.bgmCue || ""}
                                      onChange={(event) => patchScene(scene.id, { bgmCue: event.target.value })}
                                      placeholder="misal: Piano melankolis..."
                                      className="v4-input w-full text-xs"
                                    />
                                  </div>
                                </div>

                                {/* Props used in this shot */}
                                <div>
                                  <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1 mb-1">
                                    <Package size={11} className="text-accent" /> Properti Terlibat
                                    <span className="text-[10px] text-text-muted font-normal ml-1">
                                      (terdeteksi dari aksi/narasi, bisa diatur manual)
                                    </span>
                                  </label>
                                  <div className="flex flex-wrap items-center gap-1 min-h-[32px] p-1 rounded-lg bg-bg-2 border border-border">
                                    {propsForScene(dedupePropRecords(data.props || []), scene).map((prop) => (
                                      <span
                                        key={prop.id || prop.name}
                                        className="inline-flex items-center gap-1 pl-1 pr-1.5 py-0.5 rounded bg-accent/15 border border-accent/40 text-accent text-[11px] font-semibold"
                                      >
                                        {prop.referenceImage && (
                                          <img
                                            src={mediaPreview(prop.referenceImage)}
                                            alt={prop.name}
                                            className="w-4 h-4 rounded object-cover"
                                          />
                                        )}
                                        {prop.name}
                                        <button
                                          type="button"
                                          onClick={() => togglePropInScene(scene.id, prop.name)}
                                          className="hover:text-danger cursor-pointer text-text-secondary"
                                          title={`Lepas ${prop.name} dari shot ini`}
                                        >
                                          <X size={10} />
                                        </button>
                                      </span>
                                    ))}
                                    {propBible
                                      .filter(
                                        ({ prop }) =>
                                          !propsForScene(dedupePropRecords(data.props || []), scene).some(
                                            (used) => used.name === prop.name
                                          )
                                      )
                                      .slice(0, 4)
                                      .map(({ prop }) => (
                                        <button
                                          key={prop.id || prop.name}
                                          type="button"
                                          onClick={() => togglePropInScene(scene.id, prop.name)}
                                          className="text-[10px] text-text-secondary hover:text-accent px-1 py-0.5 rounded border border-dashed border-border hover:border-accent transition-colors cursor-pointer"
                                          title={`Tambahkan ${prop.name} ke shot ini`}
                                        >
                                          + {prop.name}
                                        </button>
                                      ))}
                                    {propBible.length === 0 && (
                                      <span className="text-[10px] text-text-muted px-1">
                                        Belum ada properti di Prop &amp; Asset Bible.
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Video Prompt & Character Tagging */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                                  <div className="md:col-span-2">
                                    <div className="flex items-center justify-between mb-1">
                                      <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1">
                                        <Sparkles size={11} className="text-accent" /> AI Video Prompt
                                      </label>
                                      <button
                                        type="button"
                                        onClick={() => handlePolishShotPrompt(scene.id)}
                                        className="text-[11px] px-2 py-0.5 rounded bg-accent/15 border border-accent/40 text-accent hover:bg-accent/25 flex items-center gap-1 font-semibold transition-all cursor-pointer"
                                        title="Poles prompt shot ini dengan Character Bible, anchor visual, dan framing sinematik 9:16 vertikal"
                                      >
                                        <Sparkles size={10} />
                                        <span>Poles Prompt</span>
                                      </button>
                                    </div>
                                    <input
                                      value={scene.visualPrompt}
                                      onChange={(event) => patchScene(scene.id, { visualPrompt: event.target.value })}
                                      placeholder="Prompt sinematik untuk model video: subjek, lensa, pencahayaan, arah pandang..."
                                      className="v4-input w-full font-mono text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[11px] text-text-secondary font-medium flex items-center gap-1 mb-1">
                                      <Users size={11} className="text-accent" /> Tokoh Terlibat ({scene.characters.length})
                                    </label>
                                    <div className="flex flex-wrap items-center gap-1 min-h-[32px] p-1 rounded-lg bg-bg-2 border border-border">
                                      {scene.characters.map((charName) => (
                                        <span
                                          key={charName}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent/15 border border-accent/40 text-accent text-[11px] font-semibold"
                                        >
                                          {charName}
                                          <button
                                            type="button"
                                            onClick={() => toggleCharacterInScene(scene.id, charName)}
                                            className="hover:text-danger cursor-pointer text-text-secondary"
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
                                            className="text-[10px] text-text-secondary hover:text-accent px-1 py-0.5 rounded border border-dashed border-border hover:border-accent transition-colors cursor-pointer"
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
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 4: PROMPT (PROMPTS STUDIO) */}
                  {stage === "prompts" && (
                    <DirectorPromptsStage
                      scenes={episode.scenes}
                      onUpdatePrompt={(sceneId, visualPrompt) => patchScene(sceneId, { visualPrompt })}
                      onRewriteShot={(sceneId) => void reviseStage("prompts", sceneId)}
                      rewritingSceneId={revisal?.stage === "prompts" ? revisal.shotId || null : null}
                      revisionBusy={Boolean(revisal)}
                      rewriteBlockedReason={revisionBlockedReason}
                    />
                  )}

                  {/* STEP 5: EDIT (PACING & DRAMATURGI) */}
                  {stage === "edit" && (
                    <div className="v4-stage">
                      <div className="v4-metrics">
                        <div className="v4-metric">
                          <b>
                            {sumEpisodeDuration(episode)}
                            <span>dtk</span>
                          </b>
                          <small>Durasi Total Episode</small>
                        </div>
                        <div className="v4-metric">
                          <b>
                            {data.targetEpisodeSeconds}
                            <span>dtk</span>
                          </b>
                          <small>Target Durasi</small>
                        </div>
                        <div className="v4-metric" data-state={durationDelta === 0 ? "pass" : "warn"}>
                          <b>
                            {durationDelta > 0 ? "+" : ""}
                            {durationDelta}
                            <span>dtk</span>
                          </b>
                          <small>Selisih dari Target</small>
                        </div>
                      </div>

                      <div className="v4-editgrid">
                        <div className="v4-editcol">
                          <h3>
                            <Zap size={12} className="text-accent inline mr-1" />
                            Hook 0–3 Detik
                          </h3>
                          <p>Tangkap perhatian sebelum penonton scrolling.</p>
                          <textarea
                            value={episode.hook}
                            onChange={(event) => patchEpisode({ hook: event.target.value })}
                            placeholder="Mulai langsung dari tindakan ekstrem yang sedang berjalan, bukan eksposisi lambat..."
                            className="v4-textarea select-text"
                          />
                          <p className="v4-editcol__foot">
                            Aturan emas drama vertikal: jangan buang waktu memperkenalkan karakter di awal.
                          </p>
                        </div>

                        <div className="v4-editcol">
                          <h3>Alur Konflik &amp; Logline</h3>
                          <p>Konflik utama yang memaksa tokoh memilih tindakan berisiko.</p>
                          <textarea
                            value={episode.logline}
                            onChange={(event) => patchEpisode({ logline: event.target.value })}
                            placeholder="Konflik utama yang memaksa karakter memilih tindakan berisiko tinggi..."
                            className="v4-textarea select-text"
                          />
                          <p className="v4-editcol__foot">
                            Taruhan emosional (stakes): apa yang dipertaruhkan jika tokoh gagal?
                          </p>
                        </div>

                        <div className="v4-editcol">
                          <h3>Cliffhanger &amp; Handoff</h3>
                          <p>Keadaan gantung yang dioper ke detik 0 episode berikutnya.</p>
                          <textarea
                            value={episode.handoffState || ""}
                            onChange={(event) => patchEpisode({ handoffState: event.target.value })}
                            placeholder="Keadaan gantung detik terakhir yang dioper ke detik 0 episode berikutnya..."
                            className="v4-textarea select-text"
                          />
                          <p className="v4-editcol__foot">
                            Frame render terakhir otomatis menjadi visual anchor episode berikutnya.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </StageShell>
              </div>
            </>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-text-secondary">
              Belum ada episode yang dipilih.
            </div>
          )}
        </main>

        {/* =======================================================================
            AREA D: PREVIEW & INSPECTOR — RIGHT PANEL
        ======================================================================= */}
        {inspectorOpen && (
          <aside className="v4-inspector">
            {/* Inspector Header with Shot Navigation */}
            <div className="v4-monitor__head">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-text-primary">
                <Clapperboard size={13} className="text-accent" />
                <span>Preview &amp; Inspector</span>
              </span>
              <span className="v4-monitor__live">
                <i className="v4-dot" data-state={focusedScene ? "pass" : undefined} />
                <span>{focusedScene ? "Shot Terpilih" : "Belum Ada Shot"}</span>
              </span>
            </div>

            {/* 9:16 CONCEPT FRAME — storyboard reference, not a rendered video */}
            <div className="v4-frame-916">
              {focusedReference && (
                <>
                  <img
                    src={mediaPreview(focusedReference)}
                    alt={focusedLocation?.name || focusedScene?.location || "Referensi shot"}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/25" />
                </>
              )}

              <div className="relative flex items-center justify-between w-full">
                <span className="v4-frame-hud-tl">
                  00:00:{String(focusedScene?.durationSeconds || 0).padStart(2, "0")}
                </span>
                <span className="v4-frame-hud-tr">
                  KONSEP · 9:16
                </span>
              </div>

              {/* Center Slate */}
              <div className="relative flex-1 flex flex-col items-center justify-center p-3 text-center">
                {!focusedReference && (
                  <div className="w-10 h-10 rounded-full bg-accent/15 border border-accent/40 flex items-center justify-center text-accent mb-2 shadow-[0_0_15px_rgba(217,170,55,0.2)]">
                    <Film size={18} />
                  </div>
                )}
                <div className="text-xs font-semibold text-text-primary line-clamp-2 px-1 drop-shadow">
                  {focusedScene?.action || "Aksi Shot"}
                </div>
                {focusedScene?.narration && (
                  <div className="text-[10px] text-text-primary italic mt-1.5 line-clamp-1 flex items-center gap-1">
                    <Mic size={10} className="text-accent shrink-0" />
                    <span>"{focusedScene.narration}"</span>
                  </div>
                )}
                {focusedReference ? (
                  <span className="mt-2 px-1.5 py-0.5 rounded bg-black/65 border border-accent/35 text-[9px] text-accent tracking-wider uppercase">
                    {focusedLocation?.name || focusedScene?.location || "Referensi visual"}
                  </span>
                ) : (
                  <span className="mt-2 px-1.5 py-0.5 rounded bg-black/55 border border-border text-[9px] text-text-secondary leading-tight">
                    Pratinjau konsep — belum dirender
                  </span>
                )}
              </div>

              <div className="relative flex items-center justify-between w-full">
                <span className="v4-frame-hud-bl">
                  SHOT {String(currentShotIndex + 1).padStart(2, "0")} · {focusedScene?.shotType?.toUpperCase() || "WIDE"}
                </span>
                <span className="v4-frame-hud-br">
                  {focusedScene?.camera?.split(",")[0] || "35mm"}
                </span>
              </div>
            </div>

            {/* Cast & Environment that will travel to Flow Canvas */}
            {focusedScene && (
              <div className="mx-3.5 mb-2 p-2 rounded-lg bg-bg-2 border border-border space-y-1.5">
                <div className="flex items-center gap-1.5 text-[10px] text-text-secondary uppercase tracking-wider">
                  <Users size={11} className="text-accent" />
                  <span>Cast · Environment · Properti</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {focusedCast.length > 0 ? (
                    focusedCast.map((character) => (
                      <span
                        key={character.id}
                        className="flex items-center gap-1 pl-0.5 pr-1.5 py-0.5 rounded-full bg-bg-2 border border-border text-[10px] text-text-primary"
                        title={character.visualAnchor || character.name}
                      >
                        {character.portraitUrl ? (
                          <img
                            src={mediaPreview(character.portraitUrl)}
                            alt={character.name}
                            className="w-4 h-4 rounded-full object-cover"
                          />
                        ) : (
                          <span className="w-4 h-4 rounded-full bg-accent/20 text-accent text-[9px] font-bold flex items-center justify-center">
                            {character.name.charAt(0).toUpperCase()}
                          </span>
                        )}
                        {character.name}
                      </span>
                    ))
                  ) : (
                    <span className="text-[10px] text-text-muted">Belum ada tokoh ter-tag.</span>
                  )}
                </div>
                {focusedProps.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {focusedProps.map((prop) => (
                      <span
                        key={prop.id || prop.name}
                        className="flex items-center gap-1 pl-0.5 pr-1.5 py-0.5 rounded-full bg-bg-2 border border-border text-[10px] text-text-primary"
                        title={prop.description || prop.name}
                      >
                        {prop.referenceImage ? (
                          <img
                            src={mediaPreview(prop.referenceImage)}
                            alt={prop.name}
                            className="w-4 h-4 rounded-full object-cover"
                          />
                        ) : (
                          <span className="w-4 h-4 rounded-full bg-accent/20 text-accent flex items-center justify-center">
                            <Package size={9} />
                          </span>
                        )}
                        {prop.name}
                      </span>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (focusedLocation) {
                      setEditingLocation(focusedLocation);
                      setLocationForm({ ...focusedLocation });
                    } else {
                      setLocationForm({
                        name: focusedScene.location || "",
                        description: "",
                      });
                      setIsCreatingLocation(true);
                    }
                  }}
                  className="flex items-center gap-1.5 text-[10px] text-text-secondary hover:text-accent cursor-pointer w-full text-left"
                  title="Buka Environment Bible untuk lokasi shot ini"
                >
                  {focusedLocation?.referenceImage ? (
                    <img
                      src={mediaPreview(focusedLocation.referenceImage)}
                      alt={focusedLocation.name}
                      className="w-7 h-7 rounded object-cover border border-border shrink-0"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded bg-accent/10 border border-dashed border-accent/30 text-accent/70 flex items-center justify-center shrink-0">
                      <MapPin size={11} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {focusedScene.location || "Lokasi belum diisi"}
                    {focusedLocation?.description ? ` · ${focusedLocation.description}` : ""}
                  </span>
                </button>
              </div>
            )}

            {/* Prev / Next Shot Navigation Bar */}
            <div className="flex items-center justify-between px-3 py-1 bg-bg-2 rounded-lg border border-border mx-3 mb-2">
              <button
                type="button"
                disabled={currentShotIndex <= 0}
                onClick={goToPrevShot}
                className="h-6 px-2 rounded text-xs text-text-secondary hover:text-text-primary disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft size={13} />
                <span>Prev</span>
              </button>
              <span className="text-xs font-mono font-semibold text-accent">
                Shot {currentShotIndex + 1} / {episode?.scenes.length || 0}
              </span>
              <button
                type="button"
                disabled={!episode || currentShotIndex >= episode.scenes.length - 1}
                onClick={goToNextShot}
                className="h-6 px-2 rounded text-xs text-text-secondary hover:text-text-primary disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight size={13} />
              </button>
            </div>

            {/* Shot Information Meta */}
            {focusedScene ? (
              <>
                <dl className="v4-shotmeta">
                  <dt>Durasi</dt>
                  <dd className="font-mono text-text-primary">{focusedScene.durationSeconds}s</dd>
                  <dt>Kamera</dt>
                  <dd>{focusedScene.camera || "—"}</dd>
                  <dt>Lokasi</dt>
                  <dd>{focusedScene.location || "—"}</dd>
                  <dt>Tokoh</dt>
                  <dd>{focusedScene.characters.length ? focusedScene.characters.join(", ") : "—"}</dd>
                </dl>

                {/* Prompt Inspector */}
                <div className="flex items-center justify-between mx-3.5 mt-2">
                  <span className="text-[11px] font-semibold text-text-secondary uppercase tracking-wider">
                    AI Video Prompt
                  </span>
                  {focusedScene.visualPrompt && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(focusedScene.visualPrompt);
                          setNotice("✓ Prompt video shot disalin ke clipboard.");
                        } catch {}
                      }}
                      className="text-[11px] text-text-secondary hover:text-accent flex items-center gap-1 cursor-pointer"
                      title="Salin prompt video"
                    >
                      <Copy size={11} /> <span>Salin</span>
                    </button>
                  )}
                </div>
                <p className="v4-monitor__prompt">
                  {focusedScene.visualPrompt || "Prompt belum diisi untuk shot ini."}
                </p>

                {/* Narration & Sound Cue */}
                <div className="mx-3.5 mt-2">
                  <span className="text-[11px] font-semibold text-text-secondary uppercase tracking-wider">
                    Voiceover Narator &amp; SFX
                  </span>
                </div>
                <p className="v4-monitor__prompt">
                  {focusedScene.narration ? `"${focusedScene.narration}"` : "—"}
                  {focusedScene.sfxCue ? ` · SFX: ${focusedScene.sfxCue}` : ""}
                </p>
              </>
            ) : (
              <div className="p-4 text-center text-xs text-text-muted">
                Belum ada shot yang dipilih.
              </div>
            )}

            {/* Production Actions Hub (Bottom of Inspector) */}
            <div className="v4-inspector-actions">
              {notice && (
                <div className="v4-notice mb-1 text-[11px] p-2">
                  {notice}
                </div>
              )}

              {/* Action 1: Handoff to Flow Canvas */}
              <button
                type="button"
                onClick={() => sendToStudio(false, "canvas")}
                className="w-full h-8 rounded-lg border border-border bg-surface-2 text-xs font-semibold text-text-primary hover:border-accent hover:text-accent flex items-center justify-center gap-2 transition-all cursor-pointer"
                title="Buka episode ini langsung di Flow Canvas"
              >
                <Layers size={13} className="text-accent" />
                <span>Buka di Flow Canvas</span>
              </button>

              {/* Action 2: 1-Click Auto-Pilot Render */}
              <button
                type="button"
                onClick={() => sendToStudio(true, "editor")}
                className="v4-autopilot"
                title="Handoff langsung ke Auto-Pilot Video Render"
              >
                <ArrowRight size={14} />
                <span>1-Click Auto-Pilot Render</span>
              </button>
            </div>
          </aside>
        )}

        {/* =======================================================================
            AREA E: CONTEXTUAL AI ASSISTANT & CONFIGURATION DRAWER
        ======================================================================= */}
        {aiAssistantOpen && (
          <>
            {/* Backdrop */}
            <div
              className="fixed inset-0 bg-black/40 z-40 backdrop-blur-[2px]"
              onClick={() => setAiAssistantOpen(false)}
            />

            {/* Slide-over Drawer */}
            <div className="v4-ai-drawer">
              {/* Header */}
              <div className="p-4 border-b border-border flex items-center justify-between bg-surface">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-accent/15 border border-accent/40 flex items-center justify-center text-accent">
                    <Sparkles size={14} />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-text-primary">AI Director Studio</h3>
                    <p className="text-[11px] text-text-secondary flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${sessionReady ? "bg-success" : "bg-warning"}`} />
                      <span>{sessionReady ? "Sesi Web Siap" : "Offline / Local Rules"}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAiAssistantOpen(false)}
                  className="w-7 h-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-2 flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Drawer Content: Saran & Asisten + Konfigurasi Mesin dalam satu halaman */}
              <div className="p-4 flex-1 overflow-y-auto space-y-4">
                    {/* Contextual Suggestion Card for Active Stage */}
                    <div className="p-3.5 rounded-xl bg-surface border border-border space-y-2">
                      <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
                        <Wand2 size={13} />
                        <span>Saran Tahap {stageLabel(stage)}</span>
                      </div>
                      <p className="text-xs text-text-secondary leading-relaxed">
                        {stage === "develop"
                          ? "Kembangkan premis cerita menjadi naskah utuh. Gunakan tombol 'Generate Director Blueprint' untuk membuat naskah adegan berdialog dan membedah 6 shot secara otomatis."
                          : stage === "write"
                          ? "Periksa dialog dan subteks dramaturgi. Setelah naskah siap, klik 'Bedah Menjadi Shot Deck' untuk otomatis mengonversi naskah menjadi shot kamera storyboard."
                          : stage === "storyboard"
                          ? "Pastikan komposisi lensa bervariasi (Wide follow → Shallow close-up) untuk menjaga tempo emosional short drama vertikal."
                          : stage === "prompts"
                          ? "Poles prompt tiap shot agar visual anchor wajah tokoh Satrio / Maya konsisten dan framing 9:16 vertikal tajam tanpa teks."
                          : "Pastikan durasi total episode mendekati target (±15%). Cek hook 3 detik pertama agar penonton tidak scrolling."}
                      </p>
                    </div>

                    {/* Quick Trigger: Generate Blueprint */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => void generateBlueprint()}
                        disabled={generating}
                        className="w-full h-9 rounded-lg bg-gradient-to-r from-accent to-accent-hover text-accent-ink text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-[0_2px_12px_rgba(217,170,55,0.25)] hover:brightness-110 disabled:opacity-50"
                      >
                        {generating ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                        <span>{generating ? "Menganalisis & Menyusun..." : "Generate Director Blueprint"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCopyPrompt}
                        className="w-full h-8 rounded-lg border border-border bg-surface text-xs text-text-secondary hover:text-accent hover:border-accent flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                      >
                        <ClipboardPaste size={12} />
                        <span>Salin Prompt Sutradara Lengkap</span>
                      </button>

                      {onOpenAccountTab && activeLlmAccount && (
                        <button
                          type="button"
                          onClick={() => onOpenAccountTab(activeLlmAccount.id)}
                          className="w-full h-8 rounded-lg border border-border bg-surface text-xs text-accent hover:bg-accent/10 flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                        >
                          <span>Buka Tab Web Chat Profil ({activeLlmAccount.name})</span>
                          <ExternalLink size={11} />
                        </button>
                      )}
                    </div>

                    {/* Execution Error Banner if any */}
                    {data.lastGeneration?.sessionError && (
                      <div className="p-3 rounded-lg bg-surface-2 border border-warning/40 text-xs text-warning space-y-1">
                        <div className="font-semibold flex items-center gap-1">
                          <span>Catatan Sesi Otomatis:</span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-text-secondary">
                          Sesi browser ke {activeLlmAccount?.name || "LLM"} dialihkan ke Local Rules Agent ({data.lastGeneration.sessionError}). Blueprint tetap berhasil disusun.
                        </p>
                      </div>
                    )}
                {/* Konfigurasi Mesin */}
                <div className="border-t border-border pt-4">
                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-text-primary block mb-1.5 flex items-center gap-1.5">
                          <Globe size={13} className="text-accent" />
                          <span>Akun / Mesin LLM</span>
                        </label>
                        <select
                          value={currentAccountId}
                          onChange={(e) => {
                            const id = e.target.value;
                            setCurrentAccountId(id);
                            if (id === "local") setUseSession(false);
                            else setUseSession(true);
                          }}
                          className="v4-input w-full cursor-pointer text-xs"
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
                            Local Agent (Offline / Aturan Deterministik)
                          </option>
                        </select>
                      </div>

                      <label className="flex items-start gap-2 p-3 rounded-lg bg-surface border border-border cursor-pointer text-xs text-text-secondary hover:text-text-primary">
                        <input
                          type="checkbox"
                          checked={useSession}
                          onChange={(event) => setUseSession(event.target.checked)}
                          disabled={currentAccountId === "local"}
                          className="mt-0.5 accent-accent"
                        />
                        <span>
                          Gunakan sesi web browser tersimpan (tanpa API key). Fallback ke rule lokal jika sesi web belum siap.
                        </span>
                      </label>

                      {activeLlmAccount && (
                        <div className="p-3 rounded-lg bg-surface border border-border text-xs text-text-secondary space-y-1">
                          <div className="text-[11px] text-text-muted uppercase tracking-wider font-semibold">
                            Info Profil Aktif
                          </div>
                          <div className="font-semibold text-text-primary">
                            {activeLlmGroup?.name ? `${activeLlmGroup.name} · ` : ""}{activeLlmAccount.name}
                          </div>
                          <div className="text-[11px] text-text-muted">
                            Isolated Session ID: persist:{activeLlmAccount.profileId}
                          </div>
                        </div>
                      )}
                    </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* =========================================================================
          CHARACTER PROFILE EDITOR MODAL
      ========================================================================= */}
      {(editingCharacter || isCreatingCharacter) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border border-accent/50 bg-surface shadow-2xl p-5 space-y-4 text-text-primary">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-accent/20 border border-accent/40 text-accent font-semibold flex items-center justify-center text-sm">
                  {characterForm.name?.charAt(0)?.toUpperCase() || "T"}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    {isCreatingCharacter ? "Tambah Tokoh Baru" : `Edit Profil: ${characterForm.name || "Karakter"}`}
                  </h3>
                  <p className="text-xs text-text-secondary">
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
                className="w-7 h-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-2 flex items-center justify-center cursor-pointer transition-colors"
                title="Tutup editor karakter"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-text-secondary font-medium block mb-1">
                    Nama Tokoh
                  </label>
                  <input
                    value={characterForm.name || ""}
                    onChange={(e) => setCharacterForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="misal: Maya Ardiansyah"
                    className="v4-input w-full text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs text-text-secondary font-medium block mb-1">
                    Peran / Role
                  </label>
                  <select
                    value={characterForm.role || "Protagonis"}
                    onChange={(e) => setCharacterForm((prev) => ({ ...prev, role: e.target.value }))}
                    className="v4-input w-full text-xs cursor-pointer"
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
                <label className="text-xs text-text-secondary font-medium flex items-center justify-between mb-1">
                  <span>Visual Anchor (Deskripsi Fisik Pengunci Wajah &amp; Tubuh)</span>
                  <span className="text-[11px] text-accent">Penting untuk Konsistensi AI</span>
                </label>
                <textarea
                  value={characterForm.visualAnchor || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, visualAnchor: e.target.value }))}
                  placeholder="misal: Wanita 27 tahun, wajah oval, rambut hitam lurus sebahu, tatapan tajam dan dingin, kulit sawo matang bersih..."
                  className="v4-textarea w-full h-20 text-xs resize-none"
                />
                <p className="text-[11px] text-text-muted mt-0.5">
                  Deskripsi ini otomatis disuntikkan ke AI Video Prompt agar wajah tokoh tidak berubah-ubah antar shot.
                </p>
              </div>

              <div>
                <label className="text-xs text-text-secondary font-medium block mb-1">
                  Pakaian Khas (Wardrobe Continuity)
                </label>
                <input
                  value={characterForm.wardrobe || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, wardrobe: e.target.value }))}
                  placeholder="misal: Blazer hitam formal dengan kemeja sutra putih gading"
                  className="v4-input w-full text-xs"
                />
              </div>

              <div>
                <label className="text-xs text-text-secondary font-medium block mb-1">
                  Watak &amp; Motivasi Karakter
                </label>
                <input
                  value={characterForm.personality || ""}
                  onChange={(e) => setCharacterForm((prev) => ({ ...prev, personality: e.target.value }))}
                  placeholder="misal: Tenang di luar, menyimpan luka mendalam dan rencana pembalasan terukur"
                  className="v4-input w-full text-xs"
                />
              </div>

              <div className="rounded-lg border border-border bg-bg-2 p-2.5">
                <label className="text-xs text-text-secondary font-medium flex items-center justify-between mb-1.5">
                  <span>Character Sheet — Foto Wajah Acuan</span>
                  <span className="text-[10px] text-accent">Dipakai Flow Canvas</span>
                </label>
                <div className="flex items-center gap-2.5">
                  {characterForm.portraitUrl ? (
                    <img
                      src={mediaPreview(characterForm.portraitUrl)}
                      alt={characterForm.name || "Karakter"}
                      className="w-16 h-16 rounded-lg object-cover border border-accent/35 shrink-0"
                    />
                  ) : (
                    <span className="w-16 h-16 rounded-lg bg-accent/10 border border-dashed border-accent/35 text-accent/70 flex flex-col items-center justify-center shrink-0">
                      <Upload size={14} />
                      <span className="text-[9px] mt-0.5">Belum ada</span>
                    </span>
                  )}
                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void importImageFor("character")}
                        className="v4-btn-ghost h-7 px-2 text-[11px] flex items-center gap-1"
                        title="Unggah foto wajah karakter (maks 1 foto, dipakai sebagai acuan visual)"
                      >
                        <Upload size={11} />
                        <span>{characterForm.portraitUrl ? "Ganti Foto" : "Unggah Foto"}</span>
                      </button>
                      {characterForm.portraitUrl && (
                        <button
                          type="button"
                          onClick={() => setCharacterForm((prev) => ({ ...prev, portraitUrl: undefined }))}
                          className="text-[11px] text-text-secondary hover:text-danger flex items-center gap-0.5 cursor-pointer"
                          title="Hapus foto acuan"
                        >
                          <Trash2 size={10} /> Hapus
                        </button>
                      )}
                    </div>
                    <input
                      value={characterForm.portraitUrl || ""}
                      onChange={(e) => setCharacterForm((prev) => ({ ...prev, portraitUrl: e.target.value }))}
                      placeholder="atau tempel URL / path gambar"
                      className="v4-input w-full font-mono text-[10px]"
                    />
                    <input
                      ref={characterImageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleImageFilePicked(e, "character")}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-text-muted mt-1.5">
                  Foto ini ikut terbawa ke Flow Canvas sebagai gambar pada node Karakter, jadi wajah tokoh sudah terkunci
                  sebelum shot dibuat.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
              {editingCharacter ? (
                <button
                  type="button"
                  onClick={() => handleDeleteCharacter(editingCharacter)}
                  className="text-[11px] text-text-secondary hover:text-danger flex items-center gap-1 cursor-pointer"
                  title="Hapus karakter dari Character Bible"
                >
                  <Trash2 size={11} /> Hapus Karakter
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingCharacter(null);
                    setIsCreatingCharacter(false);
                    setCharacterForm({});
                  }}
                  className="v4-btn-ghost text-xs"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveCharacter}
                  disabled={!characterForm.name?.trim()}
                  className="v4-btn-primary text-xs"
                >
                  <Check size={13} />
                  <span>Simpan Karakter</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          ENVIRONMENT (LOCATION) BIBLE EDITOR MODAL
      ========================================================================= */}
      {(editingLocation || isCreatingLocation) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border border-accent/50 bg-surface shadow-2xl p-5 space-y-4 text-text-primary">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-accent/20 border border-accent/40 text-accent flex items-center justify-center">
                  <MapPin size={15} />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    {isCreatingLocation ? "Tambah Lokasi" : `Environment: ${locationForm.name || "Lokasi"}`}
                  </h3>
                  <p className="text-xs text-text-secondary">
                    Foto acuan tempat agar environment konsisten di setiap shot dan di Flow Canvas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingLocation(null);
                  setIsCreatingLocation(false);
                  setLocationForm({});
                }}
                className="w-7 h-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-2 flex items-center justify-center cursor-pointer transition-colors"
                title="Tutup editor lokasi"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div>
                <label className="text-xs text-text-secondary font-medium block mb-1">Nama Lokasi</label>
                <input
                  value={locationForm.name || ""}
                  onChange={(e) => setLocationForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="misal: Ruang Kerja Satrio"
                  className="v4-input w-full text-xs"
                />
                <p className="text-[11px] text-text-muted mt-0.5">
                  Harus sama dengan label Lokasi pada shot agar dikenali otomatis.
                </p>
              </div>

              <div>
                <label className="text-xs text-text-secondary font-medium block mb-1">
                  Deskripsi Environment
                </label>
                <textarea
                  value={locationForm.description || ""}
                  onChange={(e) => setLocationForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="misal: Kantor direksi lantai 32, kaca panorama malam, meja kayu gelap..."
                  className="v4-textarea w-full h-20 text-xs resize-none"
                />
                <p className="text-[11px] text-text-muted mt-0.5">
                  Deskripsi disuntikkan ke prompt shot sebagai [Lokasi: ...], sehingga tempat tidak berubah antar shot.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-bg-2 p-2.5">
                <label className="text-xs text-text-secondary font-medium flex items-center justify-between mb-1.5">
                  <span>Foto Acuan Environment</span>
                  <span className="text-[10px] text-accent">Referensi visual shot</span>
                </label>
                <div className="flex items-center gap-2.5">
                  {locationForm.referenceImage ? (
                    <img
                      src={mediaPreview(locationForm.referenceImage)}
                      alt={locationForm.name || "Lokasi"}
                      className="w-20 h-14 rounded-lg object-cover border border-accent/35 shrink-0"
                    />
                  ) : (
                    <span className="w-20 h-14 rounded-lg bg-accent/10 border border-dashed border-accent/35 text-accent/70 flex flex-col items-center justify-center shrink-0">
                      <MapPin size={15} />
                      <span className="text-[9px] mt-0.5">Belum ada</span>
                    </span>
                  )}
                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void importImageFor("location")}
                        className="v4-btn-ghost h-7 px-2 text-[11px] flex items-center gap-1"
                        title="Unggah foto lokasi"
                      >
                        <Upload size={11} />
                        <span>{locationForm.referenceImage ? "Ganti Foto" : "Unggah Foto"}</span>
                      </button>
                      {locationForm.referenceImage && (
                        <button
                          type="button"
                          onClick={() => setLocationForm((prev) => ({ ...prev, referenceImage: undefined }))}
                          className="text-[11px] text-text-secondary hover:text-danger flex items-center gap-0.5 cursor-pointer"
                          title="Hapus foto acuan"
                        >
                          <Trash2 size={10} /> Hapus
                        </button>
                      )}
                    </div>
                    <input
                      value={locationForm.referenceImage || ""}
                      onChange={(e) => setLocationForm((prev) => ({ ...prev, referenceImage: e.target.value }))}
                      placeholder="atau tempel URL / path gambar"
                      className="v4-input w-full font-mono text-[10px]"
                    />
                    <input
                      ref={locationImageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleImageFilePicked(e, "location")}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-text-muted mt-1.5">
                  Foto ini menjadi gambar acuan shot yang memakai lokasi ini saat dilempar ke Flow Canvas.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
              {editingLocation ? (
                <button
                  type="button"
                  onClick={handleDeleteLocation}
                  className="text-[11px] text-text-secondary hover:text-danger flex items-center gap-1 cursor-pointer"
                  title="Hapus lokasi dari Environment Bible"
                >
                  <Trash2 size={11} /> Hapus Lokasi
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingLocation(null);
                    setIsCreatingLocation(false);
                    setLocationForm({});
                  }}
                  className="v4-btn-ghost text-xs"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveLocation}
                  disabled={!locationForm.name?.trim()}
                  className="v4-btn-primary text-xs"
                >
                  <Check size={13} />
                  <span>Simpan Lokasi</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          PROP / ASSET BIBLE EDITOR MODAL
      ========================================================================= */}
      {(editingProp || isCreatingProp) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border border-accent/50 bg-surface shadow-2xl p-5 space-y-4 text-text-primary">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="w-8 h-8 rounded-xl bg-accent/20 border border-accent/40 text-accent flex items-center justify-center">
                  <Package size={15} />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">
                    {isCreatingProp ? "Tambah Properti" : `Properti: ${propForm.name || "Aset"}`}
                  </h3>
                  <p className="text-xs text-text-secondary">
                    Benda yang dipegang karakter — foto acuannya ikut ke node Properti di Flow Canvas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingProp(null);
                  setIsCreatingProp(false);
                  setPropForm({});
                }}
                className="w-7 h-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-2 flex items-center justify-center cursor-pointer transition-colors"
                title="Tutup editor properti"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div>
                <label className="text-xs text-text-secondary font-medium block mb-1">Nama Properti</label>
                <input
                  value={propForm.name || ""}
                  onChange={(e) => setPropForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="misal: Cincin Batu Akik Merah"
                  className="v4-input w-full text-xs"
                />
                <p className="text-[11px] text-text-muted mt-0.5">
                  Shot yang menyebut nama ini di aksi, narasi, atau prompt otomatis memakai properti ini.
                </p>
              </div>

              <div>
                <label className="text-xs text-text-secondary font-medium block mb-1">Deskripsi Visual Properti</label>
                <textarea
                  value={propForm.description || ""}
                  onChange={(e) => setPropForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="misal: Batu akik merah tua, cincin perak berukir motif naga, sedikit tergores di sisi kiri..."
                  className="v4-textarea w-full h-20 text-xs resize-none"
                />
                <p className="text-[11px] text-text-muted mt-0.5">
                  Dikirim ke prompt sebagai [Properti: ...] dan ke node Properti sebagai referensi visual.
                </p>
              </div>

              <div className="rounded-lg border border-border bg-bg-2 p-2.5">
                <label className="text-xs text-text-secondary font-medium flex items-center justify-between mb-1.5">
                  <span>Foto Acuan Properti</span>
                  <span className="text-[10px] text-accent">Chip referensi Flow</span>
                </label>
                <div className="flex items-center gap-2.5">
                  {propForm.referenceImage ? (
                    <img
                      src={mediaPreview(propForm.referenceImage)}
                      alt={propForm.name || "Properti"}
                      className="w-16 h-16 rounded-lg object-cover border border-accent/35 shrink-0"
                    />
                  ) : (
                    <span className="w-16 h-16 rounded-lg bg-accent/10 border border-dashed border-accent/35 text-accent/70 flex flex-col items-center justify-center shrink-0">
                      <Package size={15} />
                      <span className="text-[9px] mt-0.5">Belum ada</span>
                    </span>
                  )}
                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void importImageFor("prop")}
                        className="v4-btn-ghost h-7 px-2 text-[11px] flex items-center gap-1"
                        title="Unggah foto properti"
                      >
                        <Upload size={11} />
                        <span>{propForm.referenceImage ? "Ganti Foto" : "Unggah Foto"}</span>
                      </button>
                      {propForm.referenceImage && (
                        <button
                          type="button"
                          onClick={() => setPropForm((prev) => ({ ...prev, referenceImage: undefined }))}
                          className="text-[11px] text-text-secondary hover:text-danger flex items-center gap-0.5 cursor-pointer"
                          title="Hapus foto acuan"
                        >
                          <Trash2 size={10} /> Hapus
                        </button>
                      )}
                    </div>
                    <input
                      value={propForm.referenceImage || ""}
                      onChange={(e) => setPropForm((prev) => ({ ...prev, referenceImage: e.target.value }))}
                      placeholder="atau tempel URL / path gambar"
                      className="v4-input w-full font-mono text-[10px]"
                    />
                    <input
                      ref={propImageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleImageFilePicked(e, "prop")}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
              {editingProp ? (
                <button
                  type="button"
                  onClick={handleDeleteProp}
                  className="text-[11px] text-text-secondary hover:text-danger flex items-center gap-1 cursor-pointer"
                  title="Hapus properti dari Prop & Asset Bible"
                >
                  <Trash2 size={11} /> Hapus Properti
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingProp(null);
                    setIsCreatingProp(false);
                    setPropForm({});
                  }}
                  className="v4-btn-ghost text-xs"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveProp}
                  disabled={!propForm.name?.trim()}
                  className="v4-btn-primary text-xs"
                >
                  <Check size={13} />
                  <span>Simpan Properti</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
