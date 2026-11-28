import {
  ApplicationVersionEntity,
  DeviceEntity,
  LicenseEntity,
  PortalDeviceDto,
  PortalDevicesDto,
  PortalLatestReleaseDto,
  PortalLicenseDto,
  PortalLicenseSummaryDto,
  PortalOverviewDto,
  PortalPlanCode,
  PortalReleaseDto,
  PortalReleasesDto,
  UserEntity,
} from "../../../../../shared/api-types.js";
import { PostgresDeviceRepository } from "../repositories/deviceRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";
import { PostgresPlanRepository } from "../repositories/planRepository.js";
import { PostgresVersionRepository } from "../repositories/versionRepository.js";
import { EntitlementService } from "../../services/entitlementService.js";
import { safeReleaseDownloadUrl } from "../../services/releaseUrlPolicy.js";

function iso(timestamp: number | null | undefined): string | null {
  return timestamp === null || timestamp === undefined ? null : new Date(timestamp).toISOString();
}

export class PostgresPortalService {
  private entitlement: EntitlementService;

  constructor(
    private licenses: PostgresLicenseRepository,
    private plans: PostgresPlanRepository,
    private devices: PostgresDeviceRepository,
    private versions: PostgresVersionRepository
  ) {
    this.entitlement = new EntitlementService(plans.toSyncLookup());
  }

  private effectiveStatus(license: LicenseEntity): LicenseEntity["status"] {
    return this.entitlement.isLicenseEffectivelyExpired(license) ? "EXPIRED" : license.status;
  }

  private licenseDto(license: LicenseEntity, plan: PortalPlanCode): PortalLicenseDto {
    const effectiveStatus = this.effectiveStatus(license);
    return {
      plan,
      licenseType: license.license_type,
      billingCycle: license.license_type === "SUBSCRIPTION" ? license.billing_cycle ?? null : null,
      status: effectiveStatus,
      activatedAt: iso(license.activated_at),
      expiresAt: license.license_type === "LIFETIME" ? null : iso(license.expires_at),
      maskedKey: license.key_prefix || null,
      portalState: effectiveStatus === "INACTIVE" && license.user_id !== null && license.activated_at === null
        ? "CLAIMED_NOT_STARTED"
        : effectiveStatus === "UNUSED" ? "INACTIVE" : effectiveStatus,
    };
  }

  async getLicenses(user: UserEntity): Promise<PortalLicenseSummaryDto> {
    const records = await this.licenses.findByUserId(user.id);
    const current = this.entitlement.selectCurrentLicense(records);
    const claimedRecords = records.filter(record =>
      record.status === "INACTIVE" && record.activated_at === null && record.license_type !== "FREE"
    );
    const claimConflict = claimedRecords.length > 1;
    const claimedLicense = claimedRecords.length === 1
      ? this.licenseDto(claimedRecords[0], "PRO")
      : null;
    if (current?.plan_id) {
      await this.plans.findById(current.plan_id);
    }
    const currentEntitlement = this.entitlement.resolveEntitlement({
      user,
      license: current,
      deviceId: "portal",
    });
    const plan: PortalPlanCode = currentEntitlement.license.plan === "FREE" ? "FREE" : "PRO";
    const currentLicense: PortalLicenseDto = current
      ? this.licenseDto(current, plan)
      : {
          plan: "FREE",
          licenseType: "FREE",
          billingCycle: null,
          status: "ACTIVE",
          activatedAt: null,
          expiresAt: null,
          maskedKey: null,
          portalState: "FREE",
        };
    return {
      currentLicense,
      claimedLicense,
      claimConflict,
      history: records.map(record => this.licenseDto(record, record.license_type === "FREE" ? "FREE" : "PRO")),
    };
  }

  private deviceDto(device: DeviceEntity): PortalDeviceDto {
    return {
      id: device.id,
      displayName: device.device_name,
      platform: device.platform,
      architecture: device.architecture,
      appVersion: device.application_version,
      status: device.status === "DEACTIVATED" ? "RELEASED" : device.status,
      firstSeenAt: new Date(device.first_seen_at).toISOString(),
      lastSeenAt: new Date(device.last_seen_at).toISOString(),
      deactivatedAt: iso(device.deactivated_at),
    };
  }

  async getDevices(userId: string): Promise<PortalDevicesDto> {
    const records = await this.devices.findByUserId(userId);
    return {
      active: records.filter(device => device.status === "ACTIVE").map(device => this.deviceDto(device)),
      released: records.filter(device => device.status === "DEACTIVATED").map(device => this.deviceDto(device)),
    };
  }

  mapDevice(device: DeviceEntity): PortalDeviceDto {
    return this.deviceDto(device);
  }

  private releaseDto(record: ApplicationVersionEntity): PortalReleaseDto {
    const downloadUrl = safeReleaseDownloadUrl(record.download_url);
    return {
      id: record.id,
      version: record.version,
      channel: "STABLE",
      platform: record.platform,
      architecture: record.architecture,
      releaseDate: new Date(record.published_at).toISOString(),
      releaseNotes: record.release_notes.split("\n").map(line => line.trim()).filter(Boolean),
      downloadUrl,
      downloadAvailable: downloadUrl !== null,
      size: record.package_size,
      sha256: record.package_hash,
      signature: record.signature ?? null,
      signingKeyId: record.signing_key_id ?? null,
      signatureAlgorithm: record.signature_algorithm ?? null,
      mandatory: record.mandatory,
    };
  }

  async getLatestRelease(platform = "win32", architecture = "x64"): Promise<PortalLatestReleaseDto> {
    const latest = await this.versions.findLatest(platform, architecture, "STABLE");
    return latest
      ? { downloadAvailable: safeReleaseDownloadUrl(latest.download_url) !== null, release: this.releaseDto(latest) }
      : { downloadAvailable: false, release: null };
  }

  async getReleases(platform = "win32", architecture = "x64"): Promise<PortalReleasesDto> {
    const latest = await this.getLatestRelease(platform, architecture);
    const history = (await this.versions.listByPlatform(platform, architecture, "STABLE")).map(record => this.releaseDto(record));
    return {
      latest,
      history,
    };
  }

  async getOverview(user: UserEntity, platform = "win32", architecture = "x64"): Promise<PortalOverviewDto> {
    const licenses = await this.getLicenses(user);
    const devices = await this.getDevices(user.id);
    const latestRelease = await this.getLatestRelease(platform, architecture);
    return {
      user: {
        id: user.id,
        displayName: user.display_name,
        email: user.email,
        avatarUrl: user.avatar_url,
        status: user.status,
        createdAt: new Date(user.created_at).toISOString(),
        lastLoginAt: iso(user.last_login_at),
      },
      plan: { code: licenses.currentLicense.plan },
      license: licenses.currentLicense,
      claimedLicense: licenses.claimedLicense,
      claimConflict: licenses.claimConflict,
      devices: { activeCount: devices.active.length, releasedCount: devices.released.length },
      latestRelease,
    };
  }
}
