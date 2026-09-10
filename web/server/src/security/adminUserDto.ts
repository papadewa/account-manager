import type { UserEntity } from "../../../../shared/api-types.js";

/**
 * Phase D (R3): outward User Management LIST DTO.
 *
 * The admin console renders id, email, display_name, role, status and
 * timestamps only. `provider` / `provider_user_id` (stable cross-service
 * identifiers used by OAuth lookup) are stripped from list responses.
 * Internal persistence, OAuth lookup and the detail endpoint are untouched.
 */
export interface AdminUserListDto {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  role: UserEntity["role"];
  status: UserEntity["status"];
  created_at: number;
  updated_at: number;
  last_login_at: number | null;
}

export function safeAdminUserListDto(user: UserEntity): AdminUserListDto {
  return {
    id: user.id,
    email: user.email,
    display_name: user.display_name,
    avatar_url: user.avatar_url,
    role: user.role,
    status: user.status,
    created_at: user.created_at,
    updated_at: user.updated_at,
    last_login_at: user.last_login_at,
  };
}
