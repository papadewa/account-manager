/**
 * Account Manager Online Platform - Shared API Types & Contracts
 * 
 * Strict Principle:
 * Local data (Groups, Accounts, Browser Profiles, Cookies, Web Sessions) remains 100% LOCAL.
 * Server manages User Identity, License, Plan, Device, Application Version, and Updates.
 */

export type UserRole = "USER" | "ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED" | "DISABLED";
export type AuthProvider = "google" | "system";

export interface UserEntity {
  id: string;
  provider: AuthProvider;
  provider_user_id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  role: UserRole;
  status: UserStatus;
  created_at: number;
  updated_at: number;
  last_login_at: number | null;
}

export type PlanCode = "FREE" | "PRO" | "LIFETIME" | string;
export type LicenseType = "FREE" | "SUBSCRIPTION" | "LIFETIME";
export type BillingCycle = "MONTHLY" | "YEARLY";
export type PlanStatus = "ACTIVE" | "INACTIVE";

export interface PlanEntity {
  id: string;
  name: string;
  code: PlanCode;
  description: string;
  max_devices: number;
  max_groups: number;
  max_accounts: number;
  max_presets?: number;
  status: PlanStatus;
  created_at: number;
  updated_at: number;
}

export type LicenseStatus = "UNUSED" | "ACTIVE" | "EXPIRED" | "SUSPENDED" | "REVOKED" | "INACTIVE";

export interface LicenseEntity {
  id: string;
  license_key_hash: string;
  key_prefix: string; // e.g. "AM-PRO-XXXX" (safe for display, never plaintext secret)
  license_key?: string | null; // Transitional legacy field; new raw keys are never persisted here
  license_key_ciphertext?: string | null;
  license_key_iv?: string | null;
  license_key_auth_tag?: string | null;
  license_key_encryption_version?: number | null;
  user_id: string | null; // Unbound admin-generated keys start with null
  plan_id: string;
  /**
   * plan: FREE | PRO
   * license_type: FREE | SUBSCRIPTION | LIFETIME
   * Structure:
   *   FREE plan         → license_type = FREE
   *   PRO Subscription  → license_type = SUBSCRIPTION (billing_cycle: MONTHLY | YEARLY)
   *   PRO Lifetime      → license_type = LIFETIME
   */
  license_type: LicenseType;
  billing_cycle?: BillingCycle | null;
  status: LicenseStatus;
  activation_limit: number;
  activated_devices: number;
  activated_at: number | null;  // set server-side on first activation
  starts_at: number | null;
  expires_at: number | null;    // NULL for LIFETIME
  created_at: number;
  updated_at: number;
}

export interface AdminLicenseDto extends Omit<LicenseEntity,
  "license_key_hash" | "license_key" | "license_key_ciphertext" | "license_key_iv" |
  "license_key_auth_tag" | "license_key_encryption_version"> {
  recoverable: boolean;
}

export interface AuditLogEntity {
  id: string;
  admin_user_id: string;
  admin_email?: string;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, any> | null;
  created_at: number;
}

export type OrderMode = "MANUAL" | "SCHEDULED";

export interface CommerceSettingsEntity {
  id: string;
  order_mode: OrderMode;
  is_ordering_open: boolean;
  scheduled_open_time: string | null;
  scheduled_close_time: string | null;
  timezone: string;
  closed_message: string | null;
  updated_at: number;
}

export type DiscountType = "PERCENTAGE" | "FIXED";
export type PromotionStatus = "ACTIVE" | "INACTIVE";

export interface PromotionEntity {
  id: string;
  code: string;
  description: string | null;
  discount_type: DiscountType;
  discount_value: number;
  applicable_plans: string; // "ALL" | "MONTHLY" | "YEARLY" | "LIFETIME"
  status: PromotionStatus;
  start_at: number | null;
  end_at: number | null;
  usage_limit: number | null;
  per_user_limit: number | null;
  created_at: number;
  updated_at: number;
}

export interface AdminNotificationSettingsEntity {
  id: string;
  recipient_emails: string;
  notify_on_payment_proof: boolean;
  notify_on_license_alert: boolean;
  notify_on_system_alert: boolean;
  is_enabled: boolean;
  updated_at: number;
}

export interface AdminOverviewStats {
  total_users: number;
  free_users: number;
  pro_monthly: number;
  pro_yearly: number;
  pro_lifetime: number;
  active_licenses: number;
  inactive_licenses: number;
  expired_licenses: number;
  revoked_licenses: number;
  registered_devices: number;
}

export type DeviceStatus = "ACTIVE" | "DEACTIVATED" | "BLOCKED";

export interface DeviceEntity {
  id: string;
  user_id: string;
  license_id: string | null;
  device_identifier: string; // Non-invasive persistent app UUID
  device_name: string;
  platform: string;
  architecture: string;
  application_version: string;
  first_seen_at: number;
  last_seen_at: number;
  status: DeviceStatus;
  deactivated_at?: number | null;
}

export type ReleaseChannel = "STABLE" | "BETA" | "NIGHTLY";

export interface ApplicationVersionEntity {
  id: string;
  version: string;
  platform: string;
  architecture: string;
  release_channel: ReleaseChannel;
  download_url: string;
  package_hash: string;
  package_size: number;
  release_notes: string;
  mandatory: boolean;
  signature?: string;
  signing_key_id?: string;
  signature_algorithm?: string;
  published_at: number;
  created_at: number;
}

// Phase 12.5C portal/public contracts. These are deliberately presentation-safe
// and must never be replaced with raw database entities in API responses.
export type PortalPlanCode = "FREE" | "PRO";
export type PortalDeviceStatus = "ACTIVE" | "RELEASED" | "BLOCKED";
export type PublicPurchaseAvailability = "AVAILABLE" | "COMING_SOON";

export interface PortalUserDto {
  id: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  status: UserStatus;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PortalLicenseDto {
  plan: PortalPlanCode;
  licenseType: LicenseType;
  billingCycle: BillingCycle | null;
  status: LicenseStatus;
  activatedAt: string | null;
  expiresAt: string | null;
  maskedKey: string | null;
  portalState: "FREE" | "CLAIMED_NOT_STARTED" | "ACTIVE" | "EXPIRED" | "REVOKED" | "SUSPENDED" | "INACTIVE";
}

export interface PortalLicenseSummaryDto {
  currentLicense: PortalLicenseDto;
  claimedLicense: PortalLicenseDto | null;
  claimConflict: boolean;
  history: PortalLicenseDto[];
}

export interface PortalLicenseClaimDto {
  claimed: true;
  alreadyOwned: boolean;
  maskedKey: string;
  plan: "PRO";
  licenseType: "SUBSCRIPTION" | "LIFETIME";
  billingCycle: BillingCycle | null;
  status: "CLAIMED_NOT_STARTED";
}

export interface PortalDeviceDto {
  id: string;
  displayName: string;
  platform: string;
  architecture: string;
  appVersion: string;
  status: PortalDeviceStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  deactivatedAt: string | null;
}

export interface PortalDevicesDto {
  active: PortalDeviceDto[];
  released: PortalDeviceDto[];
}

export interface PortalDeviceReleaseDto {
  released: true;
  alreadyReleased: boolean;
  device: PortalDeviceDto;
}

export interface PortalReleaseDto {
  /** Stable release identity used by the manual-download redirect endpoint. */
  id?: string;
  version: string;
  channel: "STABLE";
  platform: string;
  architecture: string;
  releaseDate: string;
  releaseNotes: string[];
  downloadUrl: string | null;
  downloadAvailable: boolean;
  size: number;
  sha256: string;
  signature: string | null;
  signingKeyId: string | null;
  signatureAlgorithm: string | null;
  mandatory: boolean;
}

export interface PortalLatestReleaseDto {
  downloadAvailable: boolean;
  release: PortalReleaseDto | null;
}

export interface PortalReleasesDto {
  latest: PortalLatestReleaseDto;
  history: PortalReleaseDto[];
}

export interface PortalOverviewDto {
  user: PortalUserDto;
  plan: { code: PortalPlanCode };
  license: PortalLicenseDto;
  claimedLicense: PortalLicenseDto | null;
  claimConflict: boolean;
  devices: { activeCount: number; releasedCount: number };
  latestRelease: PortalLatestReleaseDto;
}

export interface PublicPlanDto {
  product_code: "FREE" | CommerceProductCode;
  current_price: number;
  standard_price: number;
  founder_price: number | null;
  pricing_mode: "FOUNDER" | "STANDARD";
  currency: "IDR";
  activation_limit: number;
  license_type: LicenseType;
  billing_cycle: BillingCycle | null;
  external_purchase_url: string | null;
  savings_percent: number | null;
  code: PortalPlanCode;
  name: string;
  description: string;
  limits: {
    groups: number | null;
    accounts: number | null;
    presets: number | null;
    tabsPerAccount: number | null;
    devices: number | null;
  };
  features: string[];
  purchaseAvailability: PublicPurchaseAvailability;
  purchaseVariants: Array<"MONTHLY" | "YEARLY" | "LIFETIME">;
}

export type CommerceProductCode = "PRO_MONTHLY" | "PRO_YEARLY" | "PRO_LIFETIME";

export interface FounderSettingsDto {
  founder_enabled: boolean;
  founder_purchase_limit: number;
  founder_purchase_count: number;
  founder_started_at: number | null;
  founder_closed_at: number | null;
  last_reconciled_at: number | null;
  revision: number;
  count_source: "MANUAL_RECONCILIATION";
  status: "OPEN" | "CLOSED";
}

export interface UpdateManifest {
  update_available: boolean;
  current_version: string;
  latest_version: string;
  mandatory: boolean;
  download_url: string;
  package_hash: string;
  release_notes: string[];
  published_at: number;
  signature?: string;
  signing_key_id?: string;
  signature_algorithm?: string;
  platform?: string;
  architecture?: string;
  channel?: string;
}

export interface EntitlementLimits {
  accounts: number | null; // null = UNLIMITED
  groups: number | null;   // null = UNLIMITED
  presets: number | null;  // null = UNLIMITED
  devices: number | null;  // null = UNLIMITED
}

export interface EntitlementPayload {
  user: {
    id: string;
    email: string;
    display_name: string;
    role: UserRole;
  };
  license: {
    plan: PlanCode;           // FREE | PRO
    licenseType: LicenseType; // FREE | SUBSCRIPTION | LIFETIME
    status: LicenseStatus;
    activatedAt: number | null;
    expiresAt: number | null; // null for LIFETIME
  };
  device: {
    device_id: string;
    status: DeviceStatus;
    registered: boolean;
  };
  limits: EntitlementLimits;
  features: {
    unlimited_groups: boolean;
    unlimited_accounts: boolean;
    unlimited_presets?: boolean;
    unlimited_devices?: boolean;
    extension_management?: boolean;
    max_groups: number | null;
    max_accounts: number | null;
    max_presets?: number | null;
    max_devices: number | null;
  };
  verified_at: number;
  signature?: string;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface ResourceEntitlementState {
  activeGroupIds: Set<string>;
  lockedGroupIds: Set<string>;
  activeAccountIds: Set<string>;
  lockedAccountIds: Set<string>;
  activePresetIds: Set<string>;
  lockedPresetIds: Set<string>;
}

/**
 * Deterministically evaluates active vs locked status for groups, accounts, and presets
 * based on current entitlement limits (PRO vs FREE).
 *
 * Rules:
 * 1. PRO (limits are null): all resources are ACTIVE.
 * 2. FREE:
 *    - Groups: Deterministic FIFO (createdAt asc, id asc). First 5 active, rest locked.
 *    - Group Cascade Lock: Accounts in locked groups are automatically locked.
 *    - Accounts: Deterministic global FIFO (createdAt asc, id asc) among accounts in active groups.
 *      First 10 active, rest locked. (Proves 10 accounts global, not 2 per group).
 *    - Presets: Deterministic FIFO (createdAt asc, id asc). First 1 active, rest locked.
 */
export function evaluateResourceEntitlement(
  groups: { id: string; createdAt?: number }[],
  accounts: { id: string; groupId: string; createdAt?: number }[],
  presets: { id: string; createdAt?: number }[],
  limits?: EntitlementLimits | null
): ResourceEntitlementState {
  const isPro = Boolean(
    limits &&
    limits.groups === null &&
    limits.accounts === null &&
    limits.presets === null
  );

  if (isPro) {
    return {
      activeGroupIds: new Set(groups.map(g => g.id)),
      lockedGroupIds: new Set(),
      activeAccountIds: new Set(accounts.map(a => a.id)),
      lockedAccountIds: new Set(),
      activePresetIds: new Set(presets.map(p => p.id)),
      lockedPresetIds: new Set(),
    };
  }

  const maxGroups = limits?.groups ?? 5;
  const maxAccounts = limits?.accounts ?? 10;
  const maxPresets = limits?.presets ?? 1;

  // 1. Group Selection (deterministic: createdAt asc, id asc)
  const sortedGroups = [...groups].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const activeGroupList = sortedGroups.slice(0, maxGroups);
  const lockedGroupList = sortedGroups.slice(maxGroups);

  const activeGroupIds = new Set(activeGroupList.map(g => g.id));
  const lockedGroupIds = new Set(lockedGroupList.map(g => g.id));

  // 2. Account Selection (Group Cascade Lock + Global Capacity)
  const eligibleAccounts = accounts.filter(a => activeGroupIds.has(a.groupId));
  const ineligibleAccounts = accounts.filter(a => !activeGroupIds.has(a.groupId));

  const sortedEligibleAccounts = [...eligibleAccounts].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const activeAccountList = sortedEligibleAccounts.slice(0, maxAccounts);
  const excessAccountList = sortedEligibleAccounts.slice(maxAccounts);

  const activeAccountIds = new Set(activeAccountList.map(a => a.id));
  const lockedAccountIds = new Set([
    ...ineligibleAccounts.map(a => a.id),
    ...excessAccountList.map(a => a.id),
  ]);

  // 3. Preset Selection (deterministic: createdAt asc, id asc)
  const sortedPresets = [...presets].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const activePresetList = sortedPresets.slice(0, maxPresets);
  const lockedPresetList = sortedPresets.slice(maxPresets);

  const activePresetIds = new Set(activePresetList.map(p => p.id));
  const lockedPresetIds = new Set(lockedPresetList.map(p => p.id));

  return {
    activeGroupIds,
    lockedGroupIds,
    activeAccountIds,
    lockedAccountIds,
    activePresetIds,
    lockedPresetIds,
  };
}

// Feedback & Testimonials (Phase 15 / In-App Rating)
export interface FeedbackSubmitDto {
  rating: number; // 1 to 5
  comment?: string;
  display_name?: string;
}

export interface PublicTestimonialDto {
  id: string;
  rating: number;
  comment: string;
  display_name: string;
  created_at: number;
}

export interface AdminFeedbackDto {
  id: string;
  user_id: string | null;
  device_id?: string | null;
  rating: number;
  comment: string | null;
  display_name: string | null;
  app_version: string | null;
  platform: string | null;
  is_featured: boolean;
  status: "NEW" | "APPROVED" | "REJECTED" | "ARCHIVED";
  admin_notes: string | null;
  created_at: number;
  updated_at: number;
}

// Creative Studio daily session quota
export interface StudioStreakState {
  current: number;
  longest: number;
  lastWinDay: string | null;
}

export interface StudioQuotaStatus {
  planCode: PlanCode;
  isUnlimited: boolean;
  dayBucket: string;
  limit: number | null;
  used: number;
  remaining: number | null;
  resetAt: number;
  activeSessionExpiresAt: number | null;
  streak: StudioStreakState;
  /** Days of consecutive use required for the winstreak bonus and skin. */
  streakTargetDays: number;
  /** Extra quota hours granted every time the streak hits the target. */
  streakBonusUnits: number;
  bonusUnits: number;
  skinUnlocked: boolean;
}

export interface StudioSessionStartResponse {
  allowed: boolean;
  sessionExpiresAt: number | null;
  status: StudioQuotaStatus;
}
