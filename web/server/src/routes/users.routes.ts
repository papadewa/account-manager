import { Router, Request, Response, NextFunction } from "express";
import { UserRepository } from "../repositories/userRepository.js";
import { authenticateToken, requireRole } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { ApiSuccessResponse, UserEntity } from "../../../../shared/api-types.js";

export function createUsersRoutes(userRepo: UserRepository): Router {
  const router = Router();

  /**
   * GET /api/v1/users/:id
   * Users can only fetch their own profile; Admins can fetch any user profile
   */
  router.get("/:id", authenticateToken, (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetId = String(req.params.id);
      if (req.user!.role !== "ADMIN" && req.user!.id !== targetId) {
        throw new AppError(403, "FORBIDDEN", "Cannot view other users' profile data.");
      }

      const user = userRepo.findById(targetId);
      if (!user) {
        throw new AppError(404, "USER_NOT_FOUND", "User not found.");
      }

      const response: ApiSuccessResponse<UserEntity> = {
        success: true,
        data: user,
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
