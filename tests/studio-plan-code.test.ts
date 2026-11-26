import { describe, expect, it } from "vitest";
import { studioPlanCodeFor } from "../web/server/src/routes/studioQuota.routes.js";

describe("Creative Studio tier resolution", () => {
  it("returns LIFETIME for a lifetime license whose plan row is PRO", () => {
    expect(studioPlanCodeFor({ license_type: "LIFETIME" }, "PRO")).toBe("LIFETIME");
  });

  it("keeps PRO for a subscription license", () => {
    expect(studioPlanCodeFor({ license_type: "SUBSCRIPTION" }, "PRO")).toBe("PRO");
  });

  it("falls back to FREE without a license or plan code", () => {
    expect(studioPlanCodeFor(null, "PRO")).toBe("FREE");
    expect(studioPlanCodeFor({ license_type: "SUBSCRIPTION" }, null)).toBe("FREE");
  });
});
