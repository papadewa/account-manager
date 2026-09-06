import type {
  ApiResponse,
  PortalDeviceReleaseDto,
  PortalDevicesDto,
  PortalLatestReleaseDto,
  PortalLicenseSummaryDto,
  PortalLicenseClaimDto,
  PortalOverviewDto,
  PortalReleasesDto,
  PublicPlanDto,
  PublicTestimonialDto,
} from "../../../../shared/api-types";
export type { PublicTestimonialDto };

export type WebSessionUser = {
  id: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  status: "ACTIVE" | "SUSPENDED" | "DISABLED";
};

export type WebSession = {
  authenticated: true;
  user: WebSessionUser;
  csrfToken: string;
  session: { expiresAt: number; idleTimeoutSeconds: number };
};

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(path, {
      ...init,
      credentials: "include",
      signal: controller.signal,
      headers: { Accept: "application/json", ...init.headers },
    });
    const body = await response.json().catch(() => null) as ApiResponse<T> | T | null;
    if (!response.ok) {
      const error = body && typeof body === "object" && "error" in body ? body.error : null;
      throw new ApiError(response.status, error?.code || "REQUEST_FAILED", error?.message || "Permintaan tidak dapat diproses.");
    }
    if (body && typeof body === "object" && "success" in body && "data" in body) {
      return (body as ApiResponse<T> & { success: true }).data;
    }
    return body as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") throw new ApiError(0, "NETWORK_TIMEOUT", "Server terlalu lama merespons.");
    throw new ApiError(0, "NETWORK_ERROR", "Tidak dapat terhubung ke server.");
  } finally {
    window.clearTimeout(timeout);
  }
}

export const api = {
  session: () => request<WebSession>("/api/v1/web-auth/session"),
  logout: (csrfToken: string) => request<{ success: true; loggedOut: true }>("/api/v1/web-auth/logout", {
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  }),
  overview: () => request<PortalOverviewDto>("/api/v1/portal/overview"),
  licenses: () => request<PortalLicenseSummaryDto>("/api/v1/portal/licenses"),
  claimLicense: (licenseKey: string, csrfToken: string) => request<PortalLicenseClaimDto>("/api/v1/portal/licenses/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ license_key: licenseKey }),
  }),
  devices: () => request<PortalDevicesDto>("/api/v1/portal/devices"),
  releaseDevice: (id: string, csrfToken: string) => request<PortalDeviceReleaseDto>(`/api/v1/portal/devices/${encodeURIComponent(id)}/release`, {
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  }),
  releases: () => request<PortalReleasesDto>("/api/v1/portal/releases"),
  plans: () => request<PublicPlanDto[]>("/api/v1/public/plans"),
  latestRelease: () => request<PortalLatestReleaseDto>("/api/v1/public/releases/latest"),
  testimonials: () => request<PublicTestimonialDto[]>("/api/v1/public/testimonials"),
};
