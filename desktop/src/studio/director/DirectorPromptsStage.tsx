import React, { useEffect, useState } from "react";
import { Check, Copy, Sparkles, Wand2 } from "lucide-react";
import type { DirectorScene } from "./types";
import { MIN_VISUAL_PROMPT_LENGTH } from "./directorStages";
import { StageActionButton } from "./StageActionButton";

interface DirectorPromptsStageProps {
  scenes: DirectorScene[];
  onUpdatePrompt: (sceneId: string, visualPrompt: string) => void;
  onRewriteShot: (sceneId: string) => void;
  rewritingSceneId: string | null;
  revisionBusy: boolean;
  rewriteBlockedReason: string | null;
}

function promptStatus(value: string): { label: string; state: "idle" | "warn" | "pass" } {
  const length = value.trim().length;
  if (length === 0) return { label: "kosong", state: "idle" };
  if (length < MIN_VISUAL_PROMPT_LENGTH) return { label: "tipis", state: "warn" };
  return { label: "siap", state: "pass" };
}

export const DirectorPromptsStage: React.FC<DirectorPromptsStageProps> = ({
  scenes,
  onUpdatePrompt,
  onRewriteShot,
  rewritingSceneId,
  revisionBusy,
  rewriteBlockedReason,
}) => {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const signature = scenes.map((scene) => `${scene.id}:${scene.visualPrompt}`).join("|");
  useEffect(() => {
    setDrafts({});
  }, [signature]);

  const copyPrompt = async (scene: DirectorScene) => {
    try {
      await navigator.clipboard.writeText(drafts[scene.id] ?? scene.visualPrompt ?? "");
      setCopiedId(scene.id);
      setTimeout(() => setCopiedId((current) => (current === scene.id ? null : current)), 1500);
    } catch {}
  };

  if (scenes.length === 0) {
    return (
      <div className="v4-empty bg-[#202127] rounded-xl border border-dashed border-[#2D3139] p-8">
        <Sparkles size={24} className="text-[#D9AA37]/60 mx-auto mb-2" />
        <strong className="text-sm text-[#F1F1F1] mb-1">Belum Ada Shot di Episode Ini</strong>
        <p className="text-xs text-[#A0A0A0] max-w-sm mx-auto">
          Susun blueprint di tahap Develop atau bedah naskah di tahap Naskah sebelum menyempurnakan prompt.
        </p>
      </div>
    );
  }

  return (
    <ol className="v4-prompts space-y-3">
      {scenes.map((scene) => {
        const value = drafts[scene.id] ?? scene.visualPrompt ?? "";
        const status = promptStatus(value);
        return (
          <li key={scene.id} className="v4-prompt bg-[#202127] border border-[#2D3139] rounded-xl p-4 flex gap-3.5 transition-all hover:border-[#D9AA37]/40">
            <span className="v4-prompt__no shrink-0 font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-[#D9AA37]/15 text-[#D9AA37] border border-[#D9AA37]/30 h-fit">
              #{String(scene.shotNumber).padStart(2, "0")}
            </span>

            <div className="v4-prompt__body flex-1 min-w-0 space-y-2">
              <div className="v4-prompt__meta flex items-center gap-2 text-xs text-[#A0A0A0] flex-wrap">
                <span className="px-1.5 py-0.5 rounded bg-[#292D32] border border-[#2D3139] text-[#F1F1F1] font-semibold text-[11px]">
                  {scene.shotType}
                </span>
                <span className="font-mono text-[11px] text-[#D9AA37]">{scene.durationSeconds}s</span>
                {scene.camera && <span className="text-[11px] text-[#A0A0A0]">· {scene.camera}</span>}
                {scene.location && <span className="text-[11px] text-[#A0A0A0]">· {scene.location}</span>}
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#141519] border border-[#2D3139] text-[#6E7380] font-mono ml-auto">
                  9:16 VERTICAL
                </span>
              </div>

              <textarea
                value={value}
                onChange={(event) =>
                  setDrafts((current) => ({ ...current, [scene.id]: event.target.value }))
                }
                onBlur={() => {
                  const draft = drafts[scene.id];
                  if (typeof draft === "string" && draft !== (scene.visualPrompt || "")) {
                    onUpdatePrompt(scene.id, draft);
                  }
                }}
                placeholder="Subjek + anchor visual karakter, aksi gerak, lensa, pencahayaan volumetrik, 9:16 vertikal, tanpa teks..."
                className="w-full min-h-[75px] rounded-lg bg-[#141519] border border-[#2D3139] p-2.5 text-xs text-[#F1F1F1] font-mono outline-none focus:border-[#D9AA37] leading-relaxed resize-y select-text"
              />
            </div>

            <div className="v4-prompt__actions flex flex-col items-end gap-2 shrink-0">
              <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded ${
                status.state === "pass"
                  ? "bg-[#4ADE80]/15 text-[#4ADE80] border border-[#4ADE80]/30"
                  : status.state === "warn"
                  ? "bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30"
                  : "bg-[#292D32] text-[#6E7380] border border-[#2D3139]"
              }`}>
                {status.label}
              </span>

              <StageActionButton
                label="Tulis ulang"
                busyLabel="Menulis..."
                busy={rewritingSceneId === scene.id}
                blockedReason={
                  rewriteBlockedReason ||
                  (revisionBusy && rewritingSceneId !== scene.id
                    ? "Tunggu revisi lain selesai."
                    : null)
                }
                onClick={() => onRewriteShot(scene.id)}
              />

              <button
                type="button"
                onClick={() => void copyPrompt(scene)}
                className="v4-btn-ghost text-xs w-full justify-center"
                title="Salin prompt shot ini"
              >
                {copiedId === scene.id ? <Check size={11} className="text-[#4ADE80]" /> : <Copy size={11} />}
                <span>{copiedId === scene.id ? "Tersalin" : "Salin"}</span>
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
};
