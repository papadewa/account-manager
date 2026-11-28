import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Layers,
  Film,
  Clapperboard,
  Sparkles,
  ChevronDown,
  Monitor,
  Share2,
  FolderOpen,
  Clock,
} from "lucide-react";
import type { Account, Group } from "../types";
import type { StudioProject, StudioViewMode, FlowConnectionStatus } from "./types";
import { migrateStudioProject } from "./types";
import { FlowCanvas } from "./FlowCanvas";
import { StudioEditor } from "./StudioEditor";
import { DirectorView } from "./director/DirectorView";
import { StudioErrorBoundary } from "./StudioErrorBoundary";
import { STUDIO_TEMPLATES } from "./templates";
import { JobRecoveryPanel } from "./JobRecoveryPanel";

interface CreativeStudioViewProps {
  accounts: Account[];
  groups: Group[];
  onOpenAccountTab?: (accountId: string) => void;
  onOpenTtsSettings?: () => void;
  onAutoPilotRunningChange?: (running: boolean) => void;
}

const STORAGE_KEY = "account_manager_studio_projects";

function mediaSignature(project: StudioProject): string {
  return JSON.stringify({
    shots: project.shots.map((shot) => [
      shot.id,
      shot.videoUrl,
      shot.durationSeconds,
      shot.trimStart,
      shot.trimEnd,
    ]),
    soundtrack: project.soundtrack?.audioUrl,
    voiceover: project.voiceover?.audioUrl,
    overlays: (project.overlays || []).map((item) => [item.id, item.mediaUrl, item.startTime, item.duration]),
    sfx: (project.sfxClips || []).map((item) => [item.id, item.mediaUrl, item.startTime, item.duration]),
  });
}

function invalidateStaleRender(existing: StudioProject | undefined, incoming: StudioProject): StudioProject {
  if (!existing?.renderState?.masterVideoPath) return incoming;
  if (incoming.renderState?.status === "outdated") return incoming;
  if (!incoming.renderState?.masterVideoPath) return incoming;
  if (existing.renderState.masterVideoPath !== incoming.renderState.masterVideoPath) return incoming;
  if (mediaSignature(existing) !== mediaSignature(incoming)) {
    return {
      ...incoming,
      renderState: { ...incoming.renderState, status: "outdated" },
    };
  }
  return incoming;
}

export const CreativeStudioView: React.FC<CreativeStudioViewProps> = ({
  accounts,
  groups,
  onOpenAccountTab,
  onOpenTtsSettings,
  onAutoPilotRunningChange,
}) => {
  // Current view mode: Flow Canvas, Video Editor, or Creative Director
  const [viewMode, setViewMode] = useState<StudioViewMode>("canvas");
  // Explains a refused Auto-Pilot handoff (Flow Canvas / Flow account missing).
  const [handoffNotice, setHandoffNotice] = useState<string>("");

  // Projects list is owned by the backend (Data/database/studio_projects.json).
  // Initial state is empty so we don't accidentally resurrect deleted starter projects.
  const [projects, setProjects] = useState<StudioProject[]>(() => {
    // Only use local fallback if not in Electron environment
    if (typeof window !== "undefined" && !(window as any).api?.studioListProjects) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((p) => migrateStudioProject(p));
          }
        }
      } catch {}
    }
    return [];
  });

  // Active project being edited (or null if on the Hub view)
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  // Gates writes until the backend list has been merged in, so a stale
  // localStorage snapshot cannot overwrite newer saved project data.
  const [projectStoreReady, setProjectStoreReady] = useState(false);
  const [isRecoveryPanelOpen, setIsRecoveryPanelOpen] = useState(false);
  // Auto-Pilot runs inside the live Google Flow webview that belongs to the
  // Flow Canvas tab. Unmounting that tab destroys the webview and kills a
  // running render, so the canvas stays mounted (hidden) while a run is active.
  const [canvasAutoPilotRunning, setCanvasAutoPilotRunning] = useState(false);
  // Once opened, the canvas stays mounted for the rest of the session so the
  // Google Flow session, its opened project and any finished-shot state survive
  // every tab switch instead of reloading from scratch.
  const [canvasVisited, setCanvasVisited] = useState(viewMode === "canvas");
  useEffect(() => {
    if (viewMode === "canvas") setCanvasVisited(true);
  }, [viewMode]);
  const keepCanvasMounted = canvasVisited || canvasAutoPilotRunning;
  useEffect(() => {
    onAutoPilotRunningChange?.(canvasAutoPilotRunning);
  }, [canvasAutoPilotRunning, onAutoPilotRunningChange]);
  const saveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingProjectSavesRef = useRef<Map<string, StudioProject>>(new Map());
  const projectRefreshTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Typing in the Director commits on every keystroke. Reading the latest list
  // from a ref keeps handleSaveProject stable and keeps the (large) localStorage
  // mirror off that path: serializing the whole store per key stroke is what made
  // typing feel like it stalled and then appeared all at once.
  const projectsRef = useRef<StudioProject[]>(projects);
  const projectStoreReadyRef = useRef(false);
  const localMirrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  useEffect(() => {
    projectStoreReadyRef.current = projectStoreReady;
  }, [projectStoreReady]);

  const scheduleLocalMirror = useCallback((list: StudioProject[]) => {
    // The Electron backend owns the projects file; this snapshot only backs the
    // standalone web fallback, so never pay its cost while the backend is there.
    if ((window as any).api?.studioSaveProject) return;
    if (localMirrorTimerRef.current) clearTimeout(localMirrorTimerRef.current);
    localMirrorTimerRef.current = setTimeout(() => {
      localMirrorTimerRef.current = null;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      } catch {}
    }, 1500);
  }, []);

  const refreshProjectFromBackend = useCallback((projectId: string) => {
    if (!projectId || !(window as any).api?.studioGetProject) return;
    // A pending local save is newer than the execution snapshot. Let the save
    // flush first so background updates cannot clobber active manual edits.
    if (pendingProjectSavesRef.current.has(projectId)) return;
    const existing = projectRefreshTimersRef.current.get(projectId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
      projectRefreshTimersRef.current.delete(projectId);
      try {
        const backendProject = await (window as any).api.studioGetProject(projectId);
        if (!backendProject?.id) return;
        const migrated = migrateStudioProject(backendProject);
        setProjects((prev) => prev.map((project) => (project.id === migrated.id ? migrated : project)));
      } catch (err) {
        console.warn("[CreativeStudioView] Failed to refresh executed project:", err);
      }
    }, 250);
    projectRefreshTimersRef.current.set(projectId, timer);
  }, []);

  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onStudioExecutionEvent) return;
    const unsubscribe = api.onStudioExecutionEvent((payload: any) => {
      const execution = payload?.execution;
      if (execution?.projectId) refreshProjectFromBackend(execution.projectId);
    });
    return () => {
      unsubscribe?.();
      for (const timer of projectRefreshTimersRef.current.values()) clearTimeout(timer);
      projectRefreshTimersRef.current.clear();
    };
  }, [refreshProjectFromBackend]);

  // Auto-Pilot (the Director handoff path) writes every downloaded shot straight
  // to the backend. Refresh the renderer copy while the run progresses so the
  // Video Editor shows the flow-canvas footage even when a run stops early.
  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onStudioAutoPilotProgress) return;
    let lastRefreshAt = 0;
    const unsubProgress = api.onStudioAutoPilotProgress((session: any) => {
      const projectId = session?.projectId;
      if (!projectId) return;
      const now = Date.now();
      if (now - lastRefreshAt < 3000) return;
      lastRefreshAt = now;
      refreshProjectFromBackend(projectId);
    });
    const unsubCompleted = api.onStudioAutoPilotCompleted?.((data: any) => {
      const projectId = data?.project?.id || data?.session?.projectId;
      if (projectId) refreshProjectFromBackend(projectId);
    });
    return () => {
      unsubProgress?.();
      unsubCompleted?.();
    };
  }, [refreshProjectFromBackend]);

  const flushProjectSave = useCallback((projectId: string) => {
    const timer = saveTimersRef.current.get(projectId);
    if (timer) clearTimeout(timer);
    saveTimersRef.current.delete(projectId);
    const pending = pendingProjectSavesRef.current.get(projectId);
    pendingProjectSavesRef.current.delete(projectId);
    if (pending && (window as any).api?.studioSaveProject) {
      (window as any).api.studioSaveProject(pending).catch(console.warn);
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const projectId of Array.from(saveTimersRef.current.keys())) {
        flushProjectSave(projectId);
      }
      if (localMirrorTimerRef.current) clearTimeout(localMirrorTimerRef.current);
      localMirrorTimerRef.current = null;
    };
  }, [flushProjectSave]);

  // "Regenerate Shot" in the Video Editor submits through studio:flow:submit.
  // The main process downloads the rendered clip, writes it into the project
  // with studioProjectManager.updateShotMedia and broadcasts
  // studio:flowJobUpdated — but the renderer never listened for it, so the
  // editor kept showing the old footage (and a stuck "rendering" status until
  // the project was reloaded by hand).
  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onStudioFlowJobUpdated) return;
    const refreshWhenIdle = (projectId: string, attempt = 0) => {
      // A pending local save is newer than the backend snapshot; wait for the
      // debounce to flush instead of letting the fetch be skipped.
      if (pendingProjectSavesRef.current.has(projectId)) {
        if (attempt < 6) setTimeout(() => refreshWhenIdle(projectId, attempt + 1), 400);
        return;
      }
      refreshProjectFromBackend(projectId);
    };
    const unsubscribe = api.onStudioFlowJobUpdated((job: any) => {
      const projectId = job?.projectId;
      if (!projectId) return;
      const status = String(job?.status || "").toUpperCase();
      if (status === "COMPLETED") {
        refreshWhenIdle(projectId);
        return;
      }
      if (status === "FAILED" || status === "CANCELED") {
        // No footage was produced, so clear the pill the editor set before
        // submitting; otherwise the shot stays "rendering" forever.
        setProjects((prev) =>
          prev.map((project) =>
            project.id !== projectId
              ? project
              : {
                  ...project,
                  shots: project.shots.map((shot) =>
                    shot.id === job.shotId && shot.status === "rendering"
                      ? { ...shot, status: "error" as const }
                      : shot
                  ),
                }
          )
        );
      }
    });
    return () => unsubscribe?.();
  }, [refreshProjectFromBackend]);

  // Active project reference
  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  // Google Flow accounts only. LLM accounts (Dola, ChatGPT, Gemini chat, ...)
  // belong to the Director tab: their browser profile is signed into a
  // different Google identity, so putting one here would let Auto-Pilot drive
  // Flow in the background with an account the user never chose.
  const flowAccounts = React.useMemo(() => {
    const llmKeywords = [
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
    const flowGroups = groups.filter((g) => {
      const text = `${g.name || ""} ${g.url || ""}`.toLowerCase();
      return (
        text.includes("flow") ||
        text.includes("veo") ||
        text.includes("labs.google") ||
        text.includes("google") ||
        text.includes("fx")
      );
    });
    const looksLikeLlm = (account: Account) => {
      const group = groups.find((g) => g.id === account.groupId);
      const text = [
        account.name,
        (account as any).notes,
        group?.name,
        group?.url,
        (group as any)?.description,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return llmKeywords.some((kw) => text.includes(kw));
    };
    // No fallback to every account: an empty list is correct when the user has
    // not stored a Google Flow account yet.
    return accounts.filter(
      (a) => flowGroups.some((g) => g.id === a.groupId) && !looksLikeLlm(a)
    );
  }, [accounts, groups]);

  // Active Google Flow account for generation (never an LLM account)
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    flowAccounts[0]?.id || ""
  );

  // True only after the user picked an account in the dropdown. Without it the
  // startup default would be written back into the project binding.
  const accountPickedByUserRef = useRef(false);
  const lastProjectIdRef = useRef<string | null>(null);

  // The project's Flow binding is authoritative: a project remembers the
  // account it was rendered with. Defaulting to flowAccounts[0] on startup
  // silently rebound the project to the oldest/default account, so Auto-Pilot
  // dispatched to a different Google identity and opened that account's hidden
  // worker instead of the visible canvas.
  useEffect(() => {
    if (flowAccounts.length === 0) return;
    if (activeProject && lastProjectIdRef.current !== activeProject.id) {
      lastProjectIdRef.current = activeProject.id;
      accountPickedByUserRef.current = false;
    }
    if (!accountPickedByUserRef.current) {
      const boundId = activeProject?.targetAccountId || "";
      if (boundId && flowAccounts.some((a) => a.id === boundId)) {
        if (boundId !== selectedAccountId) setSelectedAccountId(boundId);
        return;
      }
    }
    if (!selectedAccountId || !flowAccounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(flowAccounts[0]?.id || "");
    }
  }, [flowAccounts, selectedAccountId, activeProject?.id, activeProject?.targetAccountId]);

  // Persist the selection only after an explicit account switch. Adopting a
  // project binding above must never rewrite that binding.
  useEffect(() => {
    if (flowAccounts.length === 0) return;
    if (!accountPickedByUserRef.current) return;
    if (activeProject && selectedAccountId && activeProject.targetAccountId !== selectedAccountId) {
      handleSaveProject({
        ...activeProject,
        targetAccountId: selectedAccountId,
      });
    }
  }, [selectedAccountId, activeProject?.id]);

  // Synchronize trusted Main Process Studio Auth Context
  useEffect(() => {
    const projId = activeProject?.id || activeProjectId;
    const selectedAcc = accounts.find((a) => a.id === selectedAccountId);
    const profileId = selectedAcc?.profileId || selectedAccountId;

    if (projId && profileId) {
      const api = (window as any).electronAPI || (window as any).api;
      if (api?.studioSetActiveAuthContext) {
        api.studioSetActiveAuthContext({ projectId: projId, accountProfileId: profileId }).catch(() => {});
      } else if (api?.invoke) {
        api.invoke("studio:auth:setActiveContext", { projectId: projId, accountProfileId: profileId }).catch(() => {});
      }
    }
  }, [activeProjectId, activeProject?.id, selectedAccountId, accounts]);

  // Live status of Google Flow connection
  const [flowStatus, setFlowStatus] = useState<{
    status: FlowConnectionStatus;
    isReady: boolean;
    details: string;
  }>({
    status: "NOT_INITIALIZED",
    isReady: false,
    details: "Sesi Google Flow dikelola langsung oleh node browser kanvas.",
  });
  const [isCheckingFlowStatus, setIsCheckingFlowStatus] = useState(false);

  const checkFlowStatus = useCallback(
    async (accountId?: string) => {
      const targetId = accountId || selectedAccountId;
      if (!targetId || !(window as any).api?.studioCheckFlowStatus) return;
      setIsCheckingFlowStatus(true);
      try {
        const res = await (window as any).api.studioCheckFlowStatus(targetId);
        if (res) {
          setFlowStatus({
            status: res.status,
            isReady: Boolean(res.isReady),
            details: res.details,
          });
        }
      } catch (err) {
        console.warn("[CreativeStudioView] studioCheckFlowStatus error:", err);
      } finally {
        setIsCheckingFlowStatus(false);
      }
    },
    [selectedAccountId]
  );

  // Check on account switch
  useEffect(() => {
    if (!selectedAccountId) return;
    checkFlowStatus(selectedAccountId);
  }, [selectedAccountId, checkFlowStatus]);

  // Re-check when window is refocused (e.g. after user logs in or views Flow in another window/tab)
  useEffect(() => {
    const handleFocus = () => {
      if (selectedAccountId && viewMode === "canvas") {
        checkFlowStatus(selectedAccountId);
      }
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [selectedAccountId, viewMode, checkFlowStatus]);

  // Gentle polling only when Flow is not ready yet, stopping once READY
  useEffect(() => {
    if (viewMode !== "canvas" || !selectedAccountId || flowStatus.isReady) return;
    const timer = setInterval(() => {
      checkFlowStatus(selectedAccountId);
    }, 5000);
    return () => clearInterval(timer);
  }, [viewMode, selectedAccountId, flowStatus.isReady, checkFlowStatus]);

  const handleOpenAccountTab = useCallback(
    (accId: string) => {
      onOpenAccountTab?.(accId);
      // Scheduled checks as the tab spins up and loads
      checkFlowStatus(accId);
      const t1 = setTimeout(() => checkFlowStatus(accId), 2000);
      const t2 = setTimeout(() => checkFlowStatus(accId), 5000);
      const t3 = setTimeout(() => checkFlowStatus(accId), 9000);
      const t4 = setTimeout(() => checkFlowStatus(accId), 14000);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
        clearTimeout(t3);
        clearTimeout(t4);
      };
    },
    [onOpenAccountTab, checkFlowStatus]
  );

  const handleUpdateFlowStatus = useCallback(
    (status: FlowConnectionStatus, isReady: boolean, details: string) => {
      setFlowStatus({ status, isReady, details });
    },
    []
  );

  // Synchronize projects with backend persistent storage (Data/database/studio_projects.json)
  useEffect(() => {
    let isMounted = true;
    async function syncBackend() {
      if ((window as any).api?.studioListProjects) {
        try {
          const backendList = await (window as any).api.studioListProjects();
          if (isMounted) {
            const list = Array.isArray(backendList) ? backendList : [];
            const migrated = list.map((p: any) => migrateStudioProject(p));
            migrated.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            setProjects(migrated);
            setProjectStoreReady(true);
            projectsRef.current = migrated;
            projectStoreReadyRef.current = true;
            return;
          }
        } catch (err) {
          console.warn("[CreativeStudioView] Failed to list projects from backend:", err);
        }
      }

      // Standalone web fallback only when Electron backend is unavailable
      if (isMounted) {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              setProjects(parsed.map((p) => migrateStudioProject(p)));
            }
          }
        } catch {}
        setProjectStoreReady(true);
      }
    }
    syncBackend();
    return () => {
      isMounted = false;
    };
  }, []);

  // Save / Update project handler
  const handleSaveProject = useCallback((updated: StudioProject) => {
    if (!updated || typeof updated.id !== "string" || !updated.id) {
      console.error("[CreativeStudioView] Refused invalid project save", updated);
      return;
    }
    if (!projectStoreReadyRef.current) return;
    const prev = projectsRef.current;
    const existing = prev.find((project) => project.id === updated.id);
    const nextUpdated = invalidateStaleRender(existing, updated);
    const idx = prev.findIndex((p) => p.id === nextUpdated.id);
    let next: StudioProject[];
    if (idx >= 0) {
      next = [...prev];
      next[idx] = nextUpdated;
    } else {
      next = [nextUpdated, ...prev];
    }
    projectsRef.current = next;
    setProjects(next);
    scheduleLocalMirror(next);
    if ((window as any).api?.studioSaveProject) {
      pendingProjectSavesRef.current.set(nextUpdated.id, nextUpdated);
      const existingTimer = saveTimersRef.current.get(nextUpdated.id);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => flushProjectSave(nextUpdated.id), 350);
      saveTimersRef.current.set(nextUpdated.id, timer);
    }
  }, [flushProjectSave, scheduleLocalMirror]);

  /**
   * Waits until the Flow Canvas webview for this account is registered in the
   * main process. Only then can Auto-Pilot drive the surface the user sees.
   */
  const waitForFlowCanvas = async (accountId: string, timeoutMs = 25000) => {
    const api = (window as any).api;
    if (!api?.studioCheckFlowCanvasReady) return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await api.studioCheckFlowCanvasReady(accountId);
        if (res?.ready) return true;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
  };

  // Delete project handler (with optional file purge)
  const handleDeleteProject = (projectId: string, deleteFiles: boolean) => {
    const pendingTimer = saveTimersRef.current.get(projectId);
    if (pendingTimer) clearTimeout(pendingTimer);
    saveTimersRef.current.delete(projectId);
    pendingProjectSavesRef.current.delete(projectId);
    const remaining = projectsRef.current.filter((p) => p.id !== projectId);
    projectsRef.current = remaining;
    setProjects(remaining);
    scheduleLocalMirror(remaining);
    if ((window as any).api?.studioDeleteProject) {
      (window as any).api.studioDeleteProject({ id: projectId, deleteFiles }).catch(console.warn);
    }
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      setViewMode("canvas");
    }
  };

  const handleCreateNewProject = useCallback(() => {
    const newId = `proj_${Date.now()}`;
    const newProj: StudioProject = {
      schemaVersion: 2,
      id: newId,
      title: "Project Baru",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      targetAccountId: selectedAccountId || flowAccounts[0]?.id || "",
      directorPreset: "Cinematic 4K",
      scriptPayload: "",
      characters: [
        {
          id: "@karakter_1",
          name: "Protagonis",
          description: "Karakter utama dengan gaya modern.",
        },
      ],
      shots: [
        {
          id: "shot_1",
          shotNumber: 1,
          shotType: "Wide",
          characters: ["@karakter_1"],
          visualPrompt: "Establishing shot, suasana senja sinematik, sudut pandang lebar.",
          narration: "Setiap petualangan selalu dimulai dengan sebuah langkah kecil.",
          durationSeconds: 4,
          status: "idle",
        },
        {
          id: "shot_2",
          shotNumber: 2,
          shotType: "Close-up",
          characters: ["@karakter_1"],
          visualPrompt: "Close-up wajah penuh determinasi, pantulan cahaya halus.",
          narration: "Dan tekad yang kokoh melampaui segala batas keraguan.",
          durationSeconds: 4,
          status: "idle",
        },
      ],
      soundtrack: {
        prompt: "Cinematic ambient with slow piano and rising electronic pads",
        genreOrMood: "Inspirational Cinematic",
        durationSeconds: 15,
        volume: 0.8,
        status: "idle",
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1.0,
        status: "idle",
      },
      autoDuckingDb: -18,
      burnSubtitles: true,
      exportSettings: {
        format: "mp4",
        resolution: "1080p",
        fps: 30,
        bitrateMbps: 16,
      },
    };
    handleSaveProject(newProj);
    setActiveProjectId(newId);
    return newProj;
  }, [handleSaveProject, selectedAccountId, flowAccounts]);

  // Switch to Tab 2: Video Editor
  const handleOpenEditor = (proj: StudioProject) => {
    setActiveProjectId(proj.id);
    setViewMode("editor");
  };

  // Director handoff: persist a new episode project, then open it or start Auto-Pilot.
  const handleOpenStudioProject = (
    next: StudioProject,
    options?: { autoPilot?: boolean; targetView?: "canvas" | "editor" }
  ) => {
    // The Flow account is the only valid generation target. A project carrying
    // an LLM account id (legacy Director handoff) is re-bound here, so the
    // automation can never run on the Director's browser profile.
    const requestedId = next.targetAccountId;
    const flowAccountId =
      (requestedId && flowAccounts.some((a) => a.id === requestedId) ? requestedId : "") ||
      selectedAccountId ||
      "";
    const boundProject = flowAccountId ? { ...next, targetAccountId: flowAccountId } : next;
    handleSaveProject(boundProject);
    setActiveProjectId(boundProject.id);

    if (!options?.autoPilot) {
      setViewMode(options?.targetView || "canvas");
      return;
    }

    const api = (window as any).api;
    setHandoffNotice("");
    // Auto-Pilot is only allowed to drive the visible Flow Canvas, so mount
    // that tab first instead of letting the backend open a hidden worker.
    setViewMode("canvas");
    if (!api?.studioStartAutoPilot) {
      setHandoffNotice("Backend Auto-Pilot tidak tersedia di lingkungan ini.");
      return;
    }
    if (!flowAccountId) {
      setHandoffNotice(
        "Belum ada akun Google Flow tersimpan. Tambahkan akun Google Flow di Flow Canvas lalu jalankan Auto-Pilot lagi."
      );
      return;
    }
    void (async () => {
      const ready = await waitForFlowCanvas(flowAccountId);
      if (!ready) {
        setHandoffNotice(
          "Flow Canvas belum siap. Pastikan node Google Flow pada Tab Flow Canvas terbuka dan akunnya sudah login, lalu jalankan Auto-Pilot lagi."
        );
        return;
      }
      try {
        if (api.studioSaveProject) await api.studioSaveProject(boundProject);
        await api.studioStartAutoPilot({ project: boundProject, accountId: flowAccountId });
      } catch (error: any) {
        console.warn("[CreativeStudioView] Auto-Pilot handoff failed", error);
        setHandoffNotice(error?.message || "Gagal memulai Auto-Pilot.");
      }
    })();
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-bg-2 text-text-primary overflow-hidden">
      {/* CREATIVE STUDIO SUB-HEADER */}
      <div className="h-12 px-3 xl:px-5 bg-bg-2 border-b border-border flex items-center justify-between gap-3 shrink-0 z-20">
        {/* Left: Studio Branding & Tab Switcher */}
        <div className="flex items-center gap-3 xl:gap-6 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-accent to-accent-hover flex items-center justify-center text-accent-ink font-bold shadow-[0_0_12px_rgba(217,170,55,0.35)]">
              <Sparkles size={16} />
            </span>
            <span className="hidden xl:inline font-bold text-sm tracking-wide text-text-primary">
              Creative Studio
            </span>
          </div>

          {/* Main Tabs: Director (Paling Kiri), Flow Canvas (Tengah), Video Editor (Kanan) */}
          <div className="flex items-center bg-surface border border-border rounded-xl p-0.5 shrink-0">
            <button
              onClick={() => {
                if (!activeProject && projects.length > 0) {
                  setActiveProjectId(projects[0].id);
                }
                setViewMode("director");
              }}
              className={`h-7 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === "director"
                  ? "bg-gradient-to-r from-accent to-accent-hover text-accent-ink font-bold shadow-[0_0_10px_rgba(217,170,55,0.3)]"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              <Clapperboard size={13} />
              <span>Director</span>
            </button>
            <button
              onClick={() => setViewMode("canvas")}
              className={`h-7 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === "canvas"
                  ? "bg-gradient-to-r from-accent to-accent-hover text-accent-ink font-bold shadow-[0_0_10px_rgba(217,170,55,0.3)]"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {canvasAutoPilotRunning && viewMode !== "canvas" ? (
                <span className="relative flex w-2 h-2" title="Auto-Pilot masih berjalan di tab ini">
                  <span className="absolute inline-flex w-full h-full rounded-full bg-accent opacity-70 animate-ping" />
                  <span className="relative inline-flex w-2 h-2 rounded-full bg-accent" />
                </span>
              ) : (
                <Layers size={13} />
              )}
              <span>Flow Canvas</span>
              {canvasAutoPilotRunning && viewMode !== "canvas" && (
                <span className="text-[9px] font-bold uppercase tracking-wide text-accent">live</span>
              )}
            </button>
            <button
              onClick={() => {
                if (!activeProject && projects.length > 0) {
                  setActiveProjectId(projects[0].id);
                }
                setViewMode("editor");
              }}
              className={`h-7 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                viewMode === "editor"
                  ? "bg-gradient-to-r from-accent to-accent-hover text-accent-ink font-bold shadow-[0_0_10px_rgba(217,170,55,0.3)]"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              <Film size={13} />
              <span>Video Editor</span>
            </button>
          </div>
        </div>

        {/* Right: production recovery */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsRecoveryPanelOpen(true)}
            className="h-7 px-2.5 rounded-lg bg-surface border border-border text-[11px] text-text-secondary hover:text-accent hover:border-accent flex items-center gap-1.5 transition-all cursor-pointer"
            title="Kelola & Pulihkan Pekerjaan Produksi (SQLite)"
          >
            <Clock size={12} className="text-accent" />
            <span>Pekerjaan</span>
          </button>
        </div>
      </div>

      {/* MAIN VIEW CONTENT AREA */}
      <div className="flex-1 flex flex-col min-h-0 relative overflow-hidden">
        {keepCanvasMounted && (
          <div
            className={
              viewMode === "canvas"
                ? "flex-1 flex flex-col min-h-0"
                : // Keep the canvas laid out at full size but invisible: a hidden
                  // webview keeps its page, its session and any running automation.
                  "absolute inset-0 flex flex-col min-h-0 opacity-0 pointer-events-none -z-10"
            }
            style={viewMode !== "canvas" ? { visibility: "hidden", pointerEvents: "none" } : undefined}
            aria-hidden={viewMode !== "canvas"}
          >
            {handoffNotice && (
              <div className="shrink-0 px-4 py-2 bg-[#2A1B12] border-b border-accent/40 text-[11px] text-[#F5C86B] flex items-start justify-between gap-3">
                <span>{handoffNotice}</span>
                <button
                  onClick={() => setHandoffNotice("")}
                  className="text-[#F5C86B] hover:text-white shrink-0"
                  title="Tutup pemberitahuan"
                >
                  ✕
                </button>
              </div>
            )}
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <FlowCanvas
                projects={projects}
                activeProject={activeProject}
                onSelectProject={(proj) => setActiveProjectId(proj ? proj.id : null)}
                onSaveProject={handleSaveProject}
                onDeleteProject={handleDeleteProject}
                onOpenEditor={handleOpenEditor}
                availableAccounts={flowAccounts.map((a) => ({ id: a.id, name: a.name, profileId: a.profileId }))}
                selectedAccountId={selectedAccountId}
                onSelectAccount={(newAccId) => {
                  accountPickedByUserRef.current = true;
                  setSelectedAccountId(newAccId);
                  if (activeProject) {
                    handleSaveProject({ ...activeProject, targetAccountId: newAccId });
                  }
                }}
                onOpenAccountTab={handleOpenAccountTab}
                flowStatus={flowStatus}
                onUpdateFlowStatus={handleUpdateFlowStatus}
                onRefreshFlowStatus={() => checkFlowStatus(selectedAccountId)}
                isCheckingFlowStatus={isCheckingFlowStatus}
                onOpenTtsSettings={onOpenTtsSettings}
                onAutoPilotRunningChange={setCanvasAutoPilotRunning}
                isActive={viewMode === "canvas"}
              />
            </div>
          </div>
        )}

        {viewMode !== "canvas" &&
          (viewMode === "director" && activeProject && projectStoreReady ? (
          <div className="relative z-10 flex-1 flex flex-col min-h-0 bg-bg-2">
            <StudioErrorBoundary onBackToCanvas={() => setViewMode("canvas")}>
              <DirectorView
                project={activeProject}
                projects={projects}
                onSelectProject={(proj) => setActiveProjectId(proj ? proj.id : null)}
                onCreateProject={handleCreateNewProject}
                onUpdateProject={handleSaveProject}
                onOpenStudioProject={handleOpenStudioProject}
                selectedAccountId={selectedAccountId}
                accounts={accounts}
                groups={groups}
                onOpenAccountTab={handleOpenAccountTab}
              />
            </StudioErrorBoundary>
          </div>
        ) : activeProject && projectStoreReady ? (
          <div className="relative z-10 flex-1 flex flex-col min-h-0 bg-bg-2">
            <StudioErrorBoundary onBackToCanvas={() => setViewMode("canvas")}>
              <StudioEditor
                project={activeProject}
                onUpdateProject={handleSaveProject}
                onBackToCanvas={() => setViewMode("canvas")}
                selectedAccountId={selectedAccountId}
                flowStatus={flowStatus}
              />
            </StudioErrorBoundary>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-text-muted">
            <Film size={40} className="text-accent/40 mb-3" />
            <div className="font-bold text-text-primary text-base">Tidak Ada Project Terpilih</div>
            <p className="text-xs text-text-muted mt-1 max-w-sm">
              Pilih flow dari Flow Canvas atau buat flow baru untuk memulai di Director / Video Editor.
            </p>
            <button
              onClick={() => setViewMode("canvas")}
              className="mt-4 px-4 py-2 rounded-xl gold-btn-gradient text-accent-ink font-bold text-xs shadow-gold-glow"
            >
              Buka Flow Canvas
            </button>
          </div>
          ))}
      </div>

      <JobRecoveryPanel
        isOpen={isRecoveryPanelOpen}
        onClose={() => setIsRecoveryPanelOpen(false)}
      />
    </div>
  );
};
