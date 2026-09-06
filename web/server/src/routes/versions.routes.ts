import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { VersionRepository } from "../repositories/versionRepository.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse, ApplicationVersionEntity, ReleaseChannel } from "../../../../shared/api-types.js";
import { v4 as uuidv4 } from "uuid";
import { safeReleaseDownloadUrl } from "../services/releaseUrlPolicy.js";

export function createVersionsRoutes(versionRepo: VersionRepository): Router {
  const router = Router();

  /**
   * GET /api/v1/versions/latest
   * Fetch the latest published release metadata
   */
  router.get("/latest", (req: Request, res: Response, next: NextFunction) => {
    try {
      const platform = (req.query.platform as string) || "win32";
      const architecture = (req.query.architecture as string) || "x64";
      const channel = ((req.query.channel as string) || "STABLE").toUpperCase() as ReleaseChannel;

      const latest = versionRepo.findLatest(platform, architecture, channel);
      if (!latest) {
        throw new AppError(404, "VERSION_NOT_FOUND", "No application version published for this platform.");
      }

      const response: ApiSuccessResponse<ApplicationVersionEntity> = {
        success: true,
        data: latest,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/v1/versions (Admin only)
   * List all published versions
   */
  router.get("/", authenticateToken, requireRole("ADMIN"), (req: Request, res: Response, next: NextFunction) => {
    try {
      const versions = versionRepo.listAll();
      const response: ApiSuccessResponse<ApplicationVersionEntity[]> = {
        success: true,
        data: versions,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /api/v1/versions (Admin only)
   * Publish a new application version manifest (upsert)
   */
  router.post("/", authenticateToken, requireRole("ADMIN"), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { version, platform, architecture, release_channel, download_url, release_notes, mandatory, signature, signing_key_id, signature_algorithm } = req.body;
      if (!version || !download_url) {
        throw new AppError(400, "MISSING_REQUIRED_FIELDS", "version and download_url are required.");
      }
      const safeDownloadUrl = safeReleaseDownloadUrl(String(download_url));
      if (!safeDownloadUrl) {
        throw new AppError(400, "INVALID_DOWNLOAD_URL", "Release download URL must use the configured HTTPS release origin.");
      }

      let package_hash = req.body.package_hash ? String(req.body.package_hash).trim().toLowerCase() : "";
      let package_size = req.body.package_size ? Number(req.body.package_size) : 0;

      if (!package_hash) {
        try {
          const fetchRes = await fetch(safeDownloadUrl);
          if (!fetchRes.ok) {
            throw new AppError(400, "REMOTE_FILE_UNAVAILABLE", `Failed to access file at download_url: HTTP ${fetchRes.status}`);
          }
          const buf = Buffer.from(await fetchRes.arrayBuffer());
          package_size = buf.length;
          package_hash = crypto.createHash("sha256").update(buf).digest("hex");
        } catch (fetchErr: any) {
          if (fetchErr instanceof AppError) throw fetchErr;
          throw new AppError(400, "FETCH_FILE_FAILED", `Could not verify remote file: ${fetchErr?.message || fetchErr}`);
        }
      }

      const entity = versionRepo.upsert({
        id: `ver_${uuidv4().replace(/-/g, "").slice(0, 16)}`,
        version: String(version).trim(),
        platform: platform || "win32",
        architecture: architecture || "x64",
        release_channel: (release_channel || "STABLE").toUpperCase() as ReleaseChannel,
        download_url: safeDownloadUrl,
        package_hash,
        package_size,
        release_notes: release_notes || "Release updates and improvements.",
        mandatory: Boolean(mandatory),
        signature: signature || undefined,
        signing_key_id: signing_key_id || undefined,
        signature_algorithm: signature_algorithm || undefined,
        published_at: req.body.published_at || Date.now(),
      });

      const response: ApiSuccessResponse<ApplicationVersionEntity> = {
        success: true,
        data: entity,
      };
      res.status(201).json(response);
    } catch (err) {
      next(err);
    }
  });

  /**
   * DELETE /api/v1/versions/:id (Admin only)
   * Delete an application version
   */
  router.delete("/:id", authenticateToken, requireRole("ADMIN"), (req: Request, res: Response, next: NextFunction) => {
    try {
      const deleted = versionRepo.delete(String(req.params.id));
      if (!deleted) throw new AppError(404, "VERSION_NOT_FOUND", "Version not found.");
      res.json({ success: true, message: "Release deleted successfully." });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
