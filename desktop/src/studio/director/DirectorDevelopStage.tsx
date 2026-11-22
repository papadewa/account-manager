import React, { useRef } from "react";
import { ClipboardPaste, Clapperboard, Edit2, Loader2, MapPin, Package, Plus, Sparkles, Trash2, Upload, Users, Wand2 } from "lucide-react";
import type { DirectorCharacter, DirectorData, DirectorLocation, DirectorProp } from "./types";
import { NARRATION_STYLES } from "../../../../shared/narration.js";
import { VISUAL_STYLE_PRESETS } from "../visualStylePresets";

/** Absolute URLs/data URLs pass through; local paths use the media protocol. */
export function mediaPreview(path?: string): string | undefined {
  if (!path) return undefined;
  if (/^(data:|https?:|media:)/i.test(path)) return path;
  return `media:///${path.replace(/\\/g, "/")}`;
}

interface DirectorDevelopStageProps {
  data: DirectorData;
  generating: boolean;
  characterBible: Array<{ character: DirectorCharacter; shotCount: number }>;
  locationBible: Array<{ location: DirectorLocation; shotCount: number }>;
  propBible: Array<{ prop: DirectorProp; shotCount: number }>;
  onPatch: (patch: Partial<DirectorData>) => void;
  onGenerate: () => void;
  onImportFile: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenCharacter: (character: DirectorCharacter) => void;
  onCreateCharacter: () => void;
  onDeleteCharacter?: (character: DirectorCharacter) => void;
  onOpenLocation: (location: DirectorLocation) => void;
  onCreateLocation: () => void;
  onOpenProp: (prop: DirectorProp) => void;
  onCreateProp: () => void;
  onNotice: (message: string) => void;
}

export const DirectorDevelopStage: React.FC<DirectorDevelopStageProps> = ({
  data,
  generating,
  characterBible,
  locationBible,
  propBible,
  onPatch,
  onGenerate,
  onImportFile,
  onOpenCharacter,
  onCreateCharacter,
  onDeleteCharacter,
  onOpenLocation,
  onCreateLocation,
  onOpenProp,
  onCreateProp,
  onNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        onNotice("Clipboard kosong. Salin teks terlebih dahulu.");
        return;
      }
      onPatch({ concept: text });
      onNotice(`✓ Naskah berhasil ditempel dari clipboard (${text.length} karakter).`);
    } catch {
      onNotice("Gunakan kombinasi keyboard Ctrl+V untuk menempel.");
    }
  };

  return (
    <div className="v4-stage space-y-5">
      {/* 1. Story Brief & Premise Card */}
      <div className="v4-brief">
        <div className="v4-brief__head">
          <span className="v4-eyebrow">
            <Clapperboard size={14} className="text-[#D9AA37]" />
            <span>Premis &amp; Naskah Cerita</span>
          </span>
          <div className="v4-brief__tools">
            <button
              type="button"
              onClick={pasteFromClipboard}
              className="v4-btn-ghost text-xs"
              title="Tempel naskah langsung dari clipboard"
            >
              <ClipboardPaste size={12} />
              <span>Tempel</span>
            </button>
            <input
              type="file"
              ref={fileInputRef}
              onChange={onImportFile}
              accept=".txt,.md,.json"
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="v4-btn-ghost text-xs"
              title="Impor file naskah (.txt / .md)"
            >
              <Upload size={12} />
              <span>Impor</span>
            </button>
          </div>
        </div>

        <textarea
          value={data.concept}
          onChange={(event) => onPatch({ concept: event.target.value })}
          placeholder="Tuliskan naskah novel, sinopsis, atau tempel cerita di sini... AI Director akan mendeteksi genre, tone, karakter, naskah adegan berdialog, dan membedah shotdeck sinematik 9:16 vertikal."
          className="v4-textarea v4-brief__concept text-xs"
        />

        {/* Story Metadata Parameters Grid */}
        <div className="v4-grid mt-3">
          <label className="v4-field">
            <span className="text-[11px] font-medium text-[#A0A0A0]">Genre Cerita</span>
            <input
              value={data.genre}
              onChange={(event) => onPatch({ genre: event.target.value })}
              placeholder="Dideteksi AI (misal: Fantasi Misteri Drama)"
              className="v4-input text-xs"
            />
          </label>
          <label className="v4-field">
            <span className="text-[11px] font-medium text-[#A0A0A0]">Target Durasi Episode</span>
            <span className="v4-unit">
              <input
                type="number"
                min={15}
                max={600}
                value={data.targetEpisodeSeconds}
                onChange={(event) =>
                  onPatch({ targetEpisodeSeconds: Number(event.target.value) || 60 })
                }
                className="v4-input w-full text-xs"
              />
              <em>dtk</em>
            </span>
          </label>
          <label className="v4-field">
            <span className="text-[11px] font-medium text-[#A0A0A0]">Tone &amp; Ritme Emosi</span>
            <input
              value={data.tone}
              onChange={(event) => onPatch({ tone: event.target.value })}
              placeholder="misal: Tegang, Penasaran, Misterius"
              className="v4-input text-xs"
            />
          </label>
          <label className="v4-field">
            <span className="text-[11px] font-medium text-[#A0A0A0]">Gaya Sinematik Visual</span>
            <input
              value={data.visualStyle}
              onChange={(event) => onPatch({ visualStyle: event.target.value })}
              placeholder="misal: Format vertikal 9:16, pencahayaan dramatis"
              className="v4-input text-xs"
            />
            <select
              value={VISUAL_STYLE_PRESETS.some((preset) => preset.value === data.visualStyle) ? data.visualStyle : ""}
              onChange={(event) => {
                if (event.target.value) onPatch({ visualStyle: event.target.value });
              }}
              className="v4-input text-xs cursor-pointer mt-1"
              title="Preset gaya visual, sama seperti pada Flow Canvas"
            >
              <option value="">Preset gaya visual...</option>
              {VISUAL_STYLE_PRESETS.filter((preset) => preset.value).map((preset) => (
                <option key={preset.label} value={preset.value}>
                  {preset.label} — {preset.category}
                </option>
              ))}
            </select>
          </label>
          <label className="v4-field">
            <span className="text-[11px] font-medium text-[#A0A0A0]">Gaya Narasi (Voiceover)</span>
            <select
              value={data.narrationStyle}
              onChange={(event) => onPatch({ narrationStyle: event.target.value })}
              className="v4-input text-xs cursor-pointer"
              title={NARRATION_STYLES.find((style) => style.id === data.narrationStyle)?.description}
            >
              {NARRATION_STYLES.map((style) => (
                <option key={style.id} value={style.id}>
                  {style.label}
                </option>
              ))}
            </select>
          </label>
          <label className="v4-field">
            <span className="text-[11px] font-medium text-[#A0A0A0]">Target Audience</span>
            <input
              value={data.audience}
              onChange={(event) => onPatch({ audience: event.target.value })}
              placeholder="misal: 18-34 dewasa muda"
              className="v4-input text-xs"
            />
          </label>
        </div>

        <p className="v4-brief__foot text-[11px] text-[#6E7380] mt-2">
          Brief ini menjadi acuan AI Director saat memproduksi naskah adegan berdialog dan membedah shotdeck.
        </p>

        {/* Generate Director Blueprint CTA Button */}
        <div className="mt-3">
          <button
            onClick={onGenerate}
            disabled={generating}
            className="w-full h-10 rounded-xl bg-gradient-to-r from-[#D9AA37] to-[#ECC359] text-[#141519] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-[0_4px_16px_rgba(217,170,55,0.25)] hover:brightness-110 disabled:opacity-50 transition-all"
          >
            {generating ? <Loader2 size={15} className="animate-spin" /> : <Wand2 size={15} />}
            <span>{generating ? "Menganalisis naskah & merancang blueprint..." : "Generate Director Blueprint"}</span>
          </button>
        </div>
      </div>

      {/* 2. Character Bible Preview Section */}
      <div className="v4-section">
        <div className="v4-section__head flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-[#F1F1F1] flex items-center gap-1.5">
            <Users size={14} className="text-[#D9AA37]" />
            <span>Karakter Terdaftar ({characterBible.length})</span>
          </h3>
          <button
            type="button"
            onClick={onCreateCharacter}
            className="v4-btn-ghost text-xs flex items-center gap-1"
          >
            <Plus size={11} className="text-[#D9AA37]" />
            <span>Tambah Karakter</span>
          </button>
        </div>

        {characterBible.length === 0 ? (
          <p className="text-xs text-[#6E7380] text-center py-4 bg-[#141519]/40 rounded-xl border border-dashed border-[#2D3139]">
            Belum ada tokoh terdaftar. Tokoh terdeteksi otomatis saat blueprint disusun, atau tambahkan manual agar konsistensi wajah &amp; pakaian terjaga.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {characterBible.map(({ character, shotCount }) => (
              <div key={character.id || character.name} className="v4-charrow p-3 bg-[#141519] border border-[#2D3139] rounded-xl flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      {character.portraitUrl ? (
                        <img
                          src={mediaPreview(character.portraitUrl)}
                          alt={character.name}
                          className="w-9 h-9 rounded-lg object-cover border border-[#D9AA37]/35 shrink-0"
                        />
                      ) : (
                        <span className="w-9 h-9 rounded-lg bg-[#D9AA37]/15 border border-[#D9AA37]/35 text-[#D9AA37] text-xs font-bold flex items-center justify-center shrink-0">
                          {character.name?.charAt(0)?.toUpperCase() || "T"}
                        </span>
                      )}
                      <div>
                        <div className="text-xs font-semibold text-[#F1F1F1]">{character.name}</div>
                        <div className="text-[10px] text-[#A0A0A0]">{character.role || "Tokoh"} · {shotCount} shot</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenCharacter(character)}
                      className="v4-btn-ghost h-6 px-2 text-[11px]"
                    >
                      <Edit2 size={10} />
                      <span>Edit</span>
                    </button>
                  </div>

                  <p className="text-xs text-[#A0A0A0] line-clamp-2 mt-1 leading-relaxed">
                    {character.visualAnchor || "Anchor visual belum diisi."}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Environment / Location Bible */}
      <div className="v4-section">
        <div className="v4-section__head flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-[#F1F1F1] flex items-center gap-1.5">
            <MapPin size={14} className="text-[#D9AA37]" />
            <span>Environment / Lokasi ({locationBible.length})</span>
          </h3>
          <button
            type="button"
            onClick={onCreateLocation}
            className="v4-btn-ghost text-xs flex items-center gap-1"
          >
            <Plus size={11} className="text-[#D9AA37]" />
            <span>Tambah Lokasi</span>
          </button>
        </div>

        <p className="text-[11px] text-[#6E7380] mb-2 leading-relaxed">
          Lokasi terdeteksi otomatis dari label tempat tiap shot. Unggah foto acuan agar setiap shot di tempat ini
          memakai environment yang sama, termasuk setelah dilempar ke Flow Canvas.
        </p>

        {locationBible.length === 0 ? (
          <p className="text-xs text-[#6E7380] text-center py-4 bg-[#141519]/40 rounded-xl border border-dashed border-[#2D3139]">
            Belum ada lokasi. Lokasi muncul saat storyboard memiliki label tempat, atau tambahkan manual.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {locationBible.map(({ location, shotCount }) => (
              <div
                key={location.id || location.name}
                className="v4-charrow p-3 bg-[#141519] border border-[#2D3139] rounded-xl flex flex-col justify-between"
              >
                <div className="flex items-start gap-2">
                  {location.referenceImage ? (
                    <img
                      src={mediaPreview(location.referenceImage)}
                      alt={location.name}
                      className="w-14 h-14 rounded-lg object-cover border border-[#2D3139] shrink-0"
                    />
                  ) : (
                    <span className="w-14 h-14 rounded-lg bg-[#D9AA37]/10 border border-dashed border-[#D9AA37]/30 text-[#D9AA37]/70 flex items-center justify-center shrink-0">
                      <MapPin size={16} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#F1F1F1] truncate">{location.name}</div>
                    <div className="text-[10px] text-[#A0A0A0]">{shotCount} shot</div>
                    <p className="text-[11px] text-[#A0A0A0] line-clamp-2 mt-0.5 leading-relaxed">
                      {location.description || "Deskripsi environment belum diisi."}
                    </p>
                  </div>
                </div>
                <div className="flex justify-end mt-2 pt-1 border-t border-[#2D3139]/40">
                  <button
                    type="button"
                    onClick={() => onOpenLocation(location)}
                    className="v4-btn-ghost h-6 px-2 text-[11px]"
                  >
                    <Edit2 size={10} />
                    <span>Edit</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Props & Assets Bible */}
      <div className="v4-section">
        <div className="v4-section__head flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-[#F1F1F1] flex items-center gap-1.5">
            <Package size={14} className="text-[#D9AA37]" />
            <span>Properti &amp; Aset ({propBible.length})</span>
          </h3>
          <button
            type="button"
            onClick={onCreateProp}
            className="v4-btn-ghost text-xs flex items-center gap-1"
          >
            <Plus size={11} className="text-[#D9AA37]" />
            <span>Tambah Properti</span>
          </button>
        </div>

        <p className="text-[11px] text-[#6E7380] mb-2 leading-relaxed">
          Benda yang dipegang atau dipakai karakter: cincin, kontrak, senjata, mobil. Satu foto acuan per properti,
          dan setiap shot yang menyebut namanya otomatis memakainya.
        </p>

        {propBible.length === 0 ? (
          <p className="text-xs text-[#6E7380] text-center py-4 bg-[#141519]/40 rounded-xl border border-dashed border-[#2D3139]">
            Belum ada properti. Tambahkan benda penting cerita agar bentuk dan warnanya konsisten di semua shot.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {propBible.map(({ prop, shotCount }) => (
              <div
                key={prop.id || prop.name}
                className="v4-charrow p-3 bg-[#141519] border border-[#2D3139] rounded-xl flex flex-col justify-between"
              >
                <div className="flex items-start gap-2">
                  {prop.referenceImage ? (
                    <img
                      src={mediaPreview(prop.referenceImage)}
                      alt={prop.name}
                      className="w-14 h-14 rounded-lg object-cover border border-[#2D3139] shrink-0"
                    />
                  ) : (
                    <span className="w-14 h-14 rounded-lg bg-[#D9AA37]/10 border border-dashed border-[#D9AA37]/30 text-[#D9AA37]/70 flex items-center justify-center shrink-0">
                      <Package size={16} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#F1F1F1] truncate">{prop.name}</div>
                    <div className="text-[10px] text-[#A0A0A0]">{shotCount} shot</div>
                    <p className="text-[11px] text-[#A0A0A0] line-clamp-2 mt-0.5 leading-relaxed">
                      {prop.description || "Deskripsi properti belum diisi."}
                    </p>
                  </div>
                </div>
                <div className="flex justify-end mt-2 pt-1 border-t border-[#2D3139]/40">
                  <button
                    type="button"
                    onClick={() => onOpenProp(prop)}
                    className="v4-btn-ghost h-6 px-2 text-[11px]"
                  >
                    <Edit2 size={10} />
                    <span>Edit</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
