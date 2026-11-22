/**
 * Pure policy helpers for Google Flow automation.
 *
 * These functions make the safety gates testable without a live provider. The
 * page agents still must collect the evidence from the real DOM; a gate never
 * treats a click or a JavaScript return value as provider acceptance by itself.
 */

export interface InputMetadata {
  tagName?: string;
  type?: string;
  placeholder?: string;
  ariaLabel?: string;
  role?: string;
  id?: string;
  className?: string;
  contentEditable?: string;
  inSearchRegion?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  visible?: boolean;
}

export type ProviderErrorKind =
  | "QUOTA"
  | "AUTH"
  | "POLICY"
  | "RATE_LIMIT"
  | "PROVIDER_REJECTED"
  | "NETWORK"
  | "UNKNOWN";

export interface ProviderErrorClassification {
  kind: ProviderErrorKind;
  message: string;
}

const SEARCH_TOKENS = /(^|\s)(search|cari|filter|find|temukan)(\s|$)/i;
const PROMPT_TOKENS = /(prompt|describe|description|create|generate|buat|apa yang|imagine|tulis|ceritakan|video)/i;

export function isSearchLikeInput(meta: InputMetadata): boolean {
  if (meta.inSearchRegion) return true;
  if ((meta.type || "").toLowerCase() === "search") return true;
  const text = `${meta.placeholder || ""} ${meta.ariaLabel || ""} ${meta.id || ""} ${meta.className || ""}`;
  return SEARCH_TOKENS.test(text);
}

export function isPromptInputMetadata(meta: InputMetadata): boolean {
  if (meta.disabled || meta.readOnly || meta.visible === false) return false;
  if (isSearchLikeInput(meta)) return false;

  const tag = (meta.tagName || "").toLowerCase();
  const type = (meta.type || "text").toLowerCase();
  const text = `${meta.placeholder || ""} ${meta.ariaLabel || ""} ${meta.role || ""}`;

  if (tag === "textarea") return true;
  if (meta.role === "textbox" || /true/i.test(String(meta.contentEditable || ""))) return true;
  if (tag === "input" && type === "text") return PROMPT_TOKENS.test(text);
  return false;
}

export interface PageInspection {
  isProjectPage: boolean;
  hasPromptInput: boolean;
  hasGenerateButton: boolean;
  isInputEditable: boolean;
  isGenerateButtonEnabled: boolean;
  projectCount?: number;
  searchFieldSelected?: boolean;
}

export function classifyPageInspection(
  url: string,
  title: string,
  inspection: PageInspection
): {
  pageType: "PAGE_EDITOR" | "PAGE_PROJECTS" | "PAGE_UNKNOWN";
  isReady: boolean;
  details: string;
} {
  if (!inspection.isProjectPage) {
    return {
      pageType: "PAGE_PROJECTS",
      isReady: false,
      details: "Halaman utama Google Flow (daftar project). Belum membuka kanvas editor project.",
    };
  }

  if (!inspection.hasPromptInput) {
    return {
      pageType: "PAGE_EDITOR",
      isReady: false,
      details: "Project Google Flow terbuka, tetapi input prompt generasi belum terdeteksi dengan aman.",
    };
  }

  // Google Flow hides/disables the Generate control while the prompt is empty.
  // The pre-submission gate must therefore accept a present, editable prompt;
  // the submission gate re-checks that the button became enabled after
  // injection. Requiring hasGenerateButton here blocks every empty editor.
  const ready = inspection.hasPromptInput && inspection.isInputEditable;

  return {
    pageType: "PAGE_EDITOR",
    isReady: ready,
    details: ready
      ? "Editor project Google Flow aktif dan siap digunakan."
      : "Editor project Google Flow aktif, menunggu kontrol generasi siap...",
  };
}

export function validatePromptReadback(
  expected: string,
  actual: string,
  meta: InputMetadata
): { success: boolean; error?: string } {
  if (!isPromptInputMetadata(meta)) {
    return { success: false, error: "PROMPT_INPUT_NOT_SAFE: Elemen yang dipilih bukan prompt generasi yang valid." };
  }
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  if (normalize(actual) !== normalize(expected)) {
    return { success: false, error: "PROMPT_READBACK_MISMATCH: Teks prompt tidak terbaca kembali secara identik." };
  }
  return { success: true };
}

export function classifyProviderError(text: string): ProviderErrorClassification {
  const message = (text || "").replace(/\s+/g, " ").trim();
  const lower = message.toLowerCase();

  if (/quota|kuota|limit harian|daily limit|exceeded.*quota|batas.*kuota/.test(lower)) {
    return { kind: "QUOTA", message: message || "Kuota Google Flow telah habis." };
  }
  if (/sign in|login|session|sesi|auth|credential|kredensial|401|403/.test(lower)) {
    return { kind: "AUTH", message: message || "Sesi Google Flow memerlukan autentikasi." };
  }
  if (/policy|kebijakan|blocked|diblokir|violat|safety|keamanan/.test(lower)) {
    return { kind: "POLICY", message: message || "Permintaan ditolak oleh kebijakan provider." };
  }
  if (/rate limit|too many requests|429/.test(lower)) {
    return { kind: "RATE_LIMIT", message: message || "Provider membatasi laju permintaan." };
  }
  if (/network|econnreset|timeout|offline|koneksi|jaringan/.test(lower)) {
    return { kind: "NETWORK", message: message || "Koneksi ke provider terputus." };
  }
  if (/error|gagal|fail|unable|could not|cannot|can't|tidak dapat|tidak bisa|reject|ditolak|invalid/.test(lower)) {
    return { kind: "PROVIDER_REJECTED", message: message || "Provider menolak permintaan." };
  }
  return { kind: "UNKNOWN", message };
}

export function evaluateSubmissionAcceptance(input: {
  buttonFound: boolean;
  buttonDisabled: boolean;
  preClickButtonDisabled: boolean;
  postClickButtonDisabled: boolean;
  spinners: number;
  activeTasks: number;
  errorText?: string;
  promptClearedAfterTrustedClick?: boolean;
}): { accepted: boolean; error?: string; outcome?: "ACCEPTED" | "REJECTED" | "QUOTA" | "AUTH" | "POLICY" } {
  if (!input.buttonFound) return { accepted: false, error: "GENERATE_BUTTON_NOT_FOUND" };
  if (input.buttonDisabled || input.preClickButtonDisabled) {
    return { accepted: false, error: "GENERATE_BUTTON_DISABLED" };
  }
  if (input.errorText && input.errorText.trim()) {
    const classified = classifyProviderError(input.errorText);
    return { accepted: false, error: `${classified.kind}: ${classified.message}`, outcome: classified.kind as any };
  }
  // A disabled button alone can also mean the UI rejected the click, so it is
  // not sufficient. Require an independent active-work signal.
  const accepted =
    input.spinners > 0 ||
    input.activeTasks > 0 ||
    input.promptClearedAfterTrustedClick === true;
  return accepted
    ? { accepted: true, outcome: "ACCEPTED" }
    : { accepted: false, error: "SUBMISSION_NOT_ACCEPTED: Tidak ada bukti penerimaan setelah klik. Prompt tidak boleh dianggap terkirim." };
}

/**
 * The monitor polls every 2.5s. Flow paints a pending tile within seconds of an
 * accepted submission, so ~90s of silence means the click never produced a
 * render and waiting for the 10-minute generation window only hides the failure.
 */
export const STALLED_GENERATION_POLLS = 36;

export function shouldFailStalledGeneration(input: {
  pollCount: number;
  generationObserved: boolean;
}): boolean {
  return !input.generationObserved && input.pollCount >= STALLED_GENERATION_POLLS;
}

export function validateDownloadContext(input: {
  expectedProfileId: string;
  actualProfileId: string;
  partitionValid: boolean;
  expectedVideoUrl?: string | null;
  requestedVideoUrl?: string | null;
}): { success: boolean; error?: string } {
  if (!input.partitionValid) {
    return { success: false, error: "DOWNLOAD_SESSION_MISMATCH: Partisi sesi tidak sesuai dengan profil akun job." };
  }
  if (!input.expectedProfileId || input.actualProfileId !== input.expectedProfileId) {
    return { success: false, error: "DOWNLOAD_SESSION_MISMATCH: Bridge unduhan tidak menggunakan profil akun job." };
  }
  if (input.expectedVideoUrl && input.requestedVideoUrl && input.expectedVideoUrl !== input.requestedVideoUrl) {
    return { success: false, error: "DOWNLOAD_JOB_CORRELATION_MISMATCH: URL hasil tidak terkait dengan job ini." };
  }
  return { success: true };
}

export function validateShotAssignmentTarget(
  project: { shots?: Array<{ id: string }> } | null | undefined,
  shotId: string | null | undefined
): { success: boolean; error?: string } {
  if (!project) return { success: false, error: "JOB_PROJECT_NOT_FOUND: Project job tidak ditemukan." };
  if (!shotId) return { success: false, error: "JOB_SHOT_MISSING: Job tidak memiliki ShotItem tujuan." };
  if (!Array.isArray(project.shots) || !project.shots.some((shot) => shot.id === shotId)) {
    return { success: false, error: "JOB_SHOT_CORRELATION_MISMATCH: Shot tujuan job tidak ditemukan pada project." };
  }
  return { success: true };
}