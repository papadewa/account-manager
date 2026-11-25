import { describe, expect, it } from "vitest";
import {
  DEFAULT_OMNI_FLASH_MODEL_ID,
  OMNI_FLASH_MODELS,
  omniFlashDurations,
  rebalanceOmniFlashDurations,
  resolveOmniFlashModel,
  snapOmniFlashDuration,
  stepOmniFlashDuration,
} from "../shared/omniFlash.js";

describe("Omni Flash model catalog", () => {
  it("exposes the two Flow revisions with their own duration menus", () => {
    expect(OMNI_FLASH_MODELS.map((model) => model.id)).toEqual([
      "omni-flash-1.2",
      "omni-flash-1.1",
    ]);
    expect(omniFlashDurations("omni-flash-1.1")).toEqual([4, 6, 8, 10]);
    expect(omniFlashDurations("omni-flash-1.2")).toEqual([
      3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ]);
    expect(DEFAULT_OMNI_FLASH_MODEL_ID).toBe("omni-flash-1.2");
  });

  it("resolves stored ids, picker labels and Flow labels, defaulting to 1.2", () => {
    expect(resolveOmniFlashModel("omni-flash-1.1").id).toBe("omni-flash-1.1");
    expect(resolveOmniFlashModel("Omni Flash 1.1").id).toBe("omni-flash-1.1");
    expect(resolveOmniFlashModel("Omni 1.1 Flash").id).toBe("omni-flash-1.1");
    expect(resolveOmniFlashModel("Omni 1.2 Flash").id).toBe("omni-flash-1.2");
    expect(resolveOmniFlashModel(undefined).id).toBe(DEFAULT_OMNI_FLASH_MODEL_ID);
    expect(resolveOmniFlashModel("Veo 3.1").id).toBe(DEFAULT_OMNI_FLASH_MODEL_ID);
  });

  it("snaps durations to the selected model menu", () => {
    expect(snapOmniFlashDuration("omni-flash-1.1", 3)).toBe(4);
    expect(snapOmniFlashDuration("omni-flash-1.1", 5)).toBe(6);
    expect(snapOmniFlashDuration("omni-flash-1.1", 7)).toBe(8);
    expect(snapOmniFlashDuration("omni-flash-1.1", 12)).toBe(10);
    expect(snapOmniFlashDuration("omni-flash-1.2", 5)).toBe(5);
    expect(snapOmniFlashDuration("omni-flash-1.2", 16)).toBe(15);
    expect(snapOmniFlashDuration("omni-flash-1.2", 0)).toBe(8);
  });

  it("steps within the menu instead of past its endpoints", () => {
    expect(stepOmniFlashDuration("omni-flash-1.1", 4, -1)).toBe(4);
    expect(stepOmniFlashDuration("omni-flash-1.1", 4, 1)).toBe(6);
    expect(stepOmniFlashDuration("omni-flash-1.1", 10, 1)).toBe(10);
    expect(stepOmniFlashDuration("omni-flash-1.2", 5, -1)).toBe(4);
    expect(stepOmniFlashDuration("omni-flash-1.2", 14, 1)).toBe(15);
  });

  it("rebalances a storyboard onto the model menu near the episode target", () => {
    const balanced11 = rebalanceOmniFlashDurations("omni-flash-1.1", [5, 5, 5], 15);
    expect(balanced11).toHaveLength(3);
    for (const seconds of balanced11) expect([4, 6, 8, 10]).toContain(seconds);
    const total11 = balanced11.reduce((sum, seconds) => sum + seconds, 0);
    expect(total11).toBeGreaterThanOrEqual(12);
    expect(total11).toBeLessThanOrEqual(18);

    const balanced12 = rebalanceOmniFlashDurations("omni-flash-1.2", [10, 10, 10], 30);
    expect(balanced12).toEqual([10, 10, 10]);
    expect(rebalanceOmniFlashDurations("omni-flash-1.2", [4.4, 9.7])).toEqual([4, 10]);
    expect(rebalanceOmniFlashDurations("omni-flash-1.2", [])).toEqual([]);
  });
});
