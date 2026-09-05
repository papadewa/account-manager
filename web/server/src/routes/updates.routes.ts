import { Router, Request, Response, NextFunction } from "express";
import { VersionRepository } from "../repositories/versionRepository.js";
import { ApiSuccessResponse, ReleaseChannel, UpdateManifest } from "../../../../shared/api-types.js";
import { safeReleaseDownloadUrl } from "../services/releaseUrlPolicy.js";

/**
 * Semver comparison helper: returns 1 if vA > vB, -1 if vA < vB, 0 if equal
 */
export function compareSemver(vA: string, vB: string): number {
  const cleanA = vA.replace(/^v/, "").trim();
  const cleanB = vB.replace(/^v/, "").trim();
  const partsA = cleanA.split(".").map(n => parseInt(n, 10) || 0);
  const partsB = cleanB.split(".").map(n => parseInt(n, 10) || 0);

  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const a = partsA[i] || 0;
    const b = partsB[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

export function createUpdatesRoutes(versionRepo: VersionRepository): Router {
  const router = Router();

  /**
   * GET /api/v1/updates/check
   * Query params: version, platform, architecture, channel
   */
  router.get("/check", (req: Request, res: Response, next: NextFunction) => {
    try {
      const currentVersion = (req.query.version as string) || "1.0.0";
      const platform = (req.query.platform as string) || "win32";
      const architecture = (req.query.architecture as string) || "x64";
      const channel = ((req.query.channel as string) || "STABLE").toUpperCase() as ReleaseChannel;

      const latest = versionRepo.findLatest(platform, architecture, channel);

      if (!latest) {
        const manifest: UpdateManifest = {
          update_available: false,
          current_version: currentVersion,
          latest_version: currentVersion,
          mandatory: false,
          download_url: "",
          package_hash: "",
          release_notes: [],
          published_at: Date.now(),
        };
        const response: ApiSuccessResponse<UpdateManifest> = {
          success: true,
          data: manifest,
        };
        return res.json(response);
      }

      const safeDownloadUrl = safeReleaseDownloadUrl(latest.download_url);
      const isNewer = compareSemver(latest.version, currentVersion) > 0 && safeDownloadUrl !== null;
      const notesList = latest.release_notes
        ? latest.release_notes.split("\n").filter(line => line.trim().length > 0)
        : [];

      const manifest: UpdateManifest = {
        update_available: isNewer,
        current_version: currentVersion,
        latest_version: latest.version,
        mandatory: latest.mandatory,
        download_url: safeDownloadUrl || "",
        package_hash: latest.package_hash,
        release_notes: notesList,
        published_at: latest.published_at,
        signature: latest.signature,
        signing_key_id: latest.signing_key_id,
        signature_algorithm: latest.signature_algorithm,
      };

      const response: ApiSuccessResponse<UpdateManifest> = {
        success: true,
        data: manifest,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
