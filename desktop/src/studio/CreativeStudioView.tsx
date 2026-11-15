import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Layers,
  Film,
  Sparkles,
  UserCheck,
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
import { StudioErrorBoundary } from "./StudioErrorBoundary";
import { STUDIO_TEMPLATES } from "./templates";
import { JobRecoveryPanel } from "./JobRecoveryPanel";

interface CreativeStudioViewProps {
  accounts: Account[];
  groups: Group[];
  onOpenAccountTab?: (accountId: string) => void;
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
}) => {
  // Current view mode: Flow Canvas or Studio Editor
  const [viewMode, setViewMode] = useState<StudioViewMode>("canvas");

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
  const saveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingProjectSavesRef = useRef<Map<string, StudioProject>>(new Map());
  const projectRefreshTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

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
    };
  }, [flushProjectSave]);

  // Active project reference
  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  // Find Google Flow accounts from user's groups/accounts
  const flowAccounts = React.useMemo(() => {
    // Look for groups with "flow", "google", or "fx" in name or url
    const flowGroups = groups.filter(
      (g) =>
        g.name.toLowerCase().includes("flow") ||
        g.url.toLowerCase().includes("flow") ||
        g.url.toLowerCase().includes("google") ||
        g.name.toLowerCase().includes("google")
    );
    const matched = accounts.filter((a) =>
      flowGroups.some((g) => g.id === a.groupId)
    );
    if (matched.length > 0) return matched;
    // Fallback to all accounts if none specifically labeled flow
    return accounts;
  }, [accounts, groups]);

  // Active Google One account for generation
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    flowAccounts[0]?.id || accounts[0]?.id || ""
  );

  // Synchronize selectedAccountId when flowAccounts/accounts become available or if current selection is invalid
  useEffect(() => {
    if (flowAccounts.length > 0) {
      if (!selectedAccountId || !flowAccounts.some((a) => a.id === selectedAccountId)) {
        setSelectedAccountId(flowAccounts[0].id);
      }
    } else if (accounts.length > 0) {
      if (!selectedAccountId || !accounts.some((a) => a.id === selectedAccountId)) {
        setSelectedAccountId(accounts[0].id);
      }
    }
  }, [flowAccounts, accounts, selectedAccountId]);

  // Synchronize activeProject.targetAccountId when selectedAccountId changes
  useEffect(() => {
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

  // Single-shot check on account switch (no infinite interval polling)
  useEffect(() => {
    let isMounted = true;
    if (!selectedAccountId || !(window as any).api?.studioCheckFlowStatus) return;
    (window as any).api
      .studioCheckFlowStatus(selectedAccountId)
      .then((res: any) => {
        if (isMounted && res) {
          setFlowStatus({
            status: res.status,
            isReady: Boolean(res.isReady),
            details: res.details,
          });
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [selectedAccountId]);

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
            // Overwrite localStorage snapshot to strictly match backend
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
            } catch {}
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
    if (!projectStoreReady) return;
    const existing = projects.find((project) => project.id === updated.id);
    const nextUpdated = invalidateStaleRender(existing, updated);
    setProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === nextUpdated.id);
      let next: StudioProject[];
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = nextUpdated;
        next = copy;
      } else {
        next = [nextUpdated, ...prev];
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
    if ((window as any).api?.studioSaveProject) {
      pendingProjectSavesRef.current.set(nextUpdated.id, nextUpdated);
      const existingTimer = saveTimersRef.current.get(nextUpdated.id);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => flushProjectSave(nextUpdated.id), 350);
      saveTimersRef.current.set(nextUpdated.id, timer);
    }
  }, [flushProjectSave, projectStoreReady, projects]);

  // Delete project handler (with optional file purge)
  const handleDeleteProject = (projectId: string, deleteFiles: boolean) => {
    const pendingTimer = saveTimersRef.current.get(projectId);
    if (pendingTimer) clearTimeout(pendingTimer);
    saveTimersRef.current.delete(projectId);
    pendingProjectSavesRef.current.delete(projectId);
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== projectId);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
    if ((window as any).api?.studioDeleteProject) {
      (window as any).api.studioDeleteProject({ id: projectId, deleteFiles }).catch(console.warn);
    }
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      setViewMode("canvas");
    }
  };

  // Switch to Tab 2: Studio Editor
  const handleOpenEditor = (proj: StudioProject) => {
    setActiveProjectId(proj.id);
    setViewMode("editor");
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0D0F12] text-text-primary overflow-hidden">
      {/* CREATIVE STUDIO SUB-HEADER */}
      <div className="h-12 px-5 bg-[#14161C] border-b border-[#232733] flex items-center justify-between shrink-0 z-20">
        {/* Left: Studio Branding & Tab Switcher */}
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg gold-btn-gradient flex items-center justify-center text-sidebar font-bold shadow-gold-glow">
              <Sparkles size={16} />
            </span>
            <span className="font-bold text-sm tracking-wide text-text-primary">
              Creative Studio
            </span>
          </div>

          {/* 2 Main Tabs: Flow Canvas vs Studio Editor */}
          <div className="flex items-center bg-[#0D0F12] border border-[#232733] rounded-xl p-0.5">
            <button
              onClick={() => setViewMode("canvas")}
              className={`h-7 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                viewMode === "canvas"
                  ? "bg-[#D4AF37] text-sidebar shadow-gold-glow"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              <Layers size={13} />
              <span>Flow Canvas</span>
            </button>
            <button
              onClick={() => {
                if (!activeProject && projects.length > 0) {
                  setActiveProjectId(projects[0].id);
                }
                setViewMode("editor");
              }}
              className={`h-7 px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                viewMode === "editor"
                  ? "bg-[#D4AF37] text-sidebar shadow-gold-glow"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              <Film size={13} />
              <span>Studio Editor</span>
            </button>
          </div>
        </div>

        {/* Right: Google Flow Account Session Selector & Live Connection Badge */}
        <div className="flex items-center gap-3">
          {/* Status lives on the Flow Canvas nodes and Activity panel; the sub-header
              keeps only the account session selector to avoid redundant polling UI. */}
          <div className="flex items-center gap-2 text-xs bg-[#0D0F12] border border-[#232733] px-2.5 py-1 rounded-xl">
            <UserCheck size={13} className="text-[#D4AF37]" />
            <span className="text-text-muted text-[11px]">Sesi Akun:</span>
            <select
              value={selectedAccountId || flowAccounts[0]?.id || accounts[0]?.id || ""}
              onChange={(e) => {
                const newAccId = e.target.value;
                setSelectedAccountId(newAccId);
                if (activeProject) {
                  handleSaveProject({
                    ...activeProject,
                    targetAccountId: newAccId,
                  });
                }
              }}
              className="bg-transparent text-text-primary text-xs font-medium focus:outline-none cursor-pointer"
            >
              {flowAccounts.length > 0 ? (
                flowAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id} className="bg-[#14161C] text-text-primary">
                    {acc.name}
                  </option>
                ))
              ) : (
                <option value="default" className="bg-[#14161C] text-text-primary">
                  Sesi Profil Aktif
                </option>
              )}
            </select>
          </div>

          {selectedAccountId && onOpenAccountTab && (
            <button
              onClick={() => onOpenAccountTab(selectedAccountId)}
              className="h-7 px-2 rounded-lg bg-surface border border-border text-[11px] text-text-muted hover:text-[#D4AF37] hover:border-[#D4AF37] transition-all"
              title="Buka Tab Google Flow Langsung di Browser App"
            >
              Buka Web Flow
            </button>
          )}

          <button
            onClick={() => setIsRecoveryPanelOpen(true)}
            className="h-7 px-2.5 rounded-lg bg-surface border border-border text-[11px] text-text-muted hover:text-[#D4AF37] hover:border-[#D4AF37] flex items-center gap-1.5 transition-all"
            title="Kelola & Pulihkan Pekerjaan Produksi (SQLite)"
          >
            <Clock size={12} className="text-[#D4AF37]" />
            <span>Pekerjaan</span>
          </button>
        </div>
      </div>

      {/* MAIN VIEW CONTENT AREA */}
      <div className="flex-1 flex flex-col min-h-0 relative overflow-hidden">
        {viewMode === "canvas" ? (
          <FlowCanvas
            projects={projects}
            activeProject={activeProject}
            onSelectProject={(proj) => setActiveProjectId(proj ? proj.id : null)}
            onSaveProject={handleSaveProject}
            onDeleteProject={handleDeleteProject}
            onOpenEditor={handleOpenEditor}
            availableAccounts={accounts.map((a) => ({ id: a.id, name: a.name, profileId: a.profileId }))}
            selectedAccountId={selectedAccountId}
            flowStatus={flowStatus}
            onUpdateFlowStatus={handleUpdateFlowStatus}
          />
        ) : activeProject && projectStoreReady ? (
          <StudioErrorBoundary onBackToCanvas={() => setViewMode("canvas")}>
            <StudioEditor
              project={activeProject}
              onUpdateProject={handleSaveProject}
              onBackToCanvas={() => setViewMode("canvas")}
              selectedAccountId={selectedAccountId}
              flowStatus={flowStatus}
            />
          </StudioErrorBoundary>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-text-muted">
            <Film size={40} className="text-[#D4AF37]/40 mb-3" />
            <div className="font-bold text-text-primary text-base">Tidak Ada Project Terpilih</div>
            <p className="text-xs text-text-muted mt-1 max-w-sm">
              Pilih flow dari Flow Canvas atau buat flow baru untuk memulai editing di Studio Editor.
            </p>
            <button
              onClick={() => setViewMode("canvas")}
              className="mt-4 px-4 py-2 rounded-xl gold-btn-gradient text-sidebar font-bold text-xs shadow-gold-glow"
            >
              Buka Flow Canvas
            </button>
          </div>
        )}
      </div>

      <JobRecoveryPanel
        isOpen={isRecoveryPanelOpen}
        onClose={() => setIsRecoveryPanelOpen(false)}
      />
    </div>
  );
};
