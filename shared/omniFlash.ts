/**
 * Omni Flash video model catalog.
 *
 * Google Flow exposes two Omni Flash revisions with different duration menus:
 * 1.2 renders any whole second from 3s to 15s, while 1.1 only offers
 * 4/6/8/10s. The storyboard and the Flow settings sheet must agree on the same
 * model before a shot is submitted, so the catalog lives here and is shared by
 * the Director, the Flow Canvas and the automation layer.
 */

export type OmniFlashModelId = "omni-flash-1.1" | "omni-flash-1.2";

export interface OmniFlashModel {
  id: OmniFlashModelId;
  /** Name shown in pickers. */
  label: string;
  /** Compact name for chips and status lines. */
  shortLabel: string;
  /** Version token Flow prints next to the model ("1.2"). */
  version: string;
  /** Every duration the provider offers for this model, ascending. */
  durations: readonly number[];
  /** Duration used when a shot has no explicit request. */
  defaultDuration: number;
  /** Human summary of the duration menu. */
  durationSummary: string;
}

function rangeSeconds(from: number, to: number): number[] {
  const values: number[] = [];
  for (let value = from; value <= to; value += 1) values.push(value);
  return values;
}

export const OMNI_FLASH_MODELS: readonly OmniFlashModel[] = [
  {
    id: "omni-flash-1.2",
    label: "Omni Flash 1.2",
    shortLabel: "Omni 1.2",
    version: "1.2",
    durations: rangeSeconds(3, 15),
    defaultDuration: 8,
    durationSummary: "3–15 dtk (bebas per 1 dtk)",
  },
  {
    id: "omni-flash-1.1",
    label: "Omni Flash 1.1",
    shortLabel: "Omni 1.1",
    version: "1.1",
    durations: [4, 6, 8, 10],
    defaultDuration: 8,
    durationSummary: "4/6/8/10 dtk",
  },
];

export const DEFAULT_OMNI_FLASH_MODEL_ID: OmniFlashModelId = "omni-flash-1.2";

/**
 * Resolves a stored value (id, label, or a Flow-style label such as
 * "Omni 1.2 Flash") to a catalog entry. Unknown values fall back to 1.2 so a
 * project saved before the picker existed keeps rendering.
 */
export function resolveOmniFlashModel(value?: string | null): OmniFlashModel {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return OMNI_FLASH_MODELS[0];
  if (/1[._\s-]?1/.test(raw) && /omni|flash|veo/.test(raw)) return OMNI_FLASH_MODELS[1];
  if (/1[._\s-]?2/.test(raw) && /omni|flash|veo/.test(raw)) return OMNI_FLASH_MODELS[0];
  const byId = OMNI_FLASH_MODELS.find((model) => model.id === raw);
  if (byId) return byId;
  const byLabel = OMNI_FLASH_MODELS.find((model) => model.label.toLowerCase() === raw);
  return byLabel || OMNI_FLASH_MODELS[0];
}

export function normalizeOmniFlashModelId(value?: string | null): OmniFlashModelId {
  return resolveOmniFlashModel(value).id;
}

export function omniFlashModelById(id?: string | null): OmniFlashModel {
  return resolveOmniFlashModel(id);
}

export function isOmniFlashModelId(value: string): value is OmniFlashModelId {
  return OMNI_FLASH_MODELS.some((model) => model.id === value);
}

export function omniFlashDurations(value?: string | null): readonly number[] {
  return resolveOmniFlashModel(value).durations;
}

export function isOmniFlashDurationSupported(value: string | null | undefined, seconds: number): boolean {
  const model = resolveOmniFlashModel(value);
  return model.durations.includes(Math.round(Number(seconds)));
}

/**
 * Snaps a requested duration up to the first option the model can render.
 * A request above the model maximum keeps the longest clip instead of failing,
 * matching Flow's behaviour.
 */
export function snapOmniFlashDuration(value: string | null | undefined, seconds?: number | null): number {
  const model = resolveOmniFlashModel(value);
  const requested = Number(seconds);
  if (!Number.isFinite(requested) || requested <= 0) return model.defaultDuration;
  const rounded = Math.max(1, Math.round(requested));
  return model.durations.find((option) => option >= rounded) ?? model.durations[model.durations.length - 1];
}

/** Next/previous option in the model's menu, clamped at both ends. */
export function stepOmniFlashDuration(
  value: string | null | undefined,
  seconds: number,
  direction: 1 | -1
): number {
  const model = resolveOmniFlashModel(value);
  const current = Math.round(Number(seconds));
  const index = model.durations.indexOf(current);
  if (index === -1) {
    const snapped = snapOmniFlashDuration(value, current);
    const snappedIndex = model.durations.indexOf(snapped);
    if (direction === 1) return snapped;
    return model.durations[Math.max(0, snappedIndex - 1)];
  }
  const next = Math.min(model.durations.length - 1, Math.max(0, index + direction));
  return model.durations[next];
}

/**
 * Re-fits a storyboard to a model's duration menu. Durations are snapped up so
 * a shot never becomes shorter than what was written for it, then the total is
 * pushed toward `targetTotal` (the episode target) without leaving the menu.
 * The result is deterministic, so the same storyboard always yields the same
 * durations.
 */
export function rebalanceOmniFlashDurations(
  value: string | null | undefined,
  durations: readonly number[],
  targetTotal?: number | null
): number[] {
  const model = resolveOmniFlashModel(value);
  if (!Array.isArray(durations) || durations.length === 0) return [];
  const list = durations.map((duration) => snapOmniFlashDuration(value, duration));

  const target = Number(targetTotal);
  if (!Number.isFinite(target) || target <= 0) return list;

  const total = () => list.reduce((sum, duration) => sum + duration, 0);
  const grow = () => {
    for (let index = 0; index < list.length; index += 1) {
      const next = stepOmniFlashDuration(value, list[index], 1);
      if (next > list[index]) {
        list[index] = next;
        return true;
      }
    }
    return false;
  };
  const shrink = () => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const next = stepOmniFlashDuration(value, list[index], -1);
      if (next < list[index]) {
        list[index] = next;
        return true;
      }
    }
    return false;
  };

  const guard = list.length * model.durations.length * 4 + 4;
  let steps = 0;
  while (total() < target && steps < guard) {
    steps += 1;
    if (!grow()) break;
  }
  while (total() > target && steps < guard) {
    steps += 1;
    if (!shrink()) break;
  }
  return list;
}
