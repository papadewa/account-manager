import express, { Express, Request, Response, NextFunction } from "express";
import { createDownloadAnalyticsRoutes } from './routes/downloadAnalytics.routes.js';
import { DownloadAnalyticsRepository } from './repositories/downloadAnalyticsRepository.js';
import cors from "cors";
import path from "path";
import fs from "fs";
import { randomBytes } from "crypto";
import { fileURLToPath } from "url";
import Database from "better-sqlite3";
import { runMigrations } from "./database/migrations.js";
import { UserRepository } from "./repositories/userRepository.js";
import { PlanRepository } from "./repositories/planRepository.js";
import { LicenseRepository } from "./repositories/licenseRepository.js";
import { DeviceRepository } from "./repositories/deviceRepository.js";
import { VersionRepository } from "./repositories/versionRepository.js";
import { AuditRepository } from "./repositories/auditRepository.js";
import { CommerceRepository } from "./repositories/commerceRepository.js";
import { CommercePricingService } from "./services/commercePricingService.js";
import { NotificationRepository } from "./repositories/notificationRepository.js";
import { WebSessionRepository } from "./repositories/webSessionRepository.js";
import { WebOAuthStateRepository } from "./repositories/webOAuthStateRepository.js";
import { createHealthRoutes } from "./routes/health.routes.js";
import { createAuthRoutes } from "./routes/auth.routes.js";
import { createUsersRoutes } from "./routes/users.routes.js";
import { createPlansRoutes } from "./routes/plans.routes.js";
import { createLicensesRoutes } from "./routes/licenses.routes.js";
import { createDevicesRoutes } from "./routes/devices.routes.js";
import { createResourcesRoutes } from "./routes/resources.routes.js";
import { createVersionsRoutes } from "./routes/versions.routes.js";
import { createUpdatesRoutes } from "./routes/updates.routes.js";
import { createAdminRoutes } from "./routes/admin.routes.js";
import { createWebAuthRoutes } from "./routes/webAuth.routes.js";
import { createPortalRoutes } from "./routes/portal.routes.js";
import { createPublicRoutes } from "./routes/public.routes.js";
import { createFeedbackRoutes } from "./routes/feedback.routes.js";
import { FeedbackRepository } from "./repositories/feedbackRepository.js";
import { errorHandler, AppError } from "./middleware/errorHandler.js";
import { createRateLimiter } from "./middleware/rateLimiter.js";
import { GoogleWebAuthProvider } from "./services/googleWebAuthService.js";
import { DeviceService } from "./services/deviceService.js";
import { PortalService } from "./services/portalService.js";
import { LicenseClaimService } from "./services/licenseClaimService.js";
import { canonicalUrl, INDEXABLE_PUBLIC_PATHS, normalizePublicPath, PUBLIC_SEO } from "../../../shared/public-seo.js";
import { getPublicOrigin, getTrustProxySetting } from "./config/security.js";
import { PostgresDatabase, postgresConfig } from "./db/postgres.js";
import { PostgresUserRepository } from "./db/repositories/userRepository.js";
import { PostgresPlanRepository } from "./db/repositories/planRepository.js";
import { PostgresLicenseRepository } from "./db/repositories/licenseRepository.js";
import { PostgresDeviceRepository } from "./db/repositories/deviceRepository.js";
import { PostgresVersionRepository } from "./db/repositories/versionRepository.js";
import { PostgresAuditRepository } from "./db/repositories/auditRepository.js";
import { PostgresCommerceRepository } from "./db/repositories/commerceRepository.js";
import { PostgresNotificationRepository } from "./db/repositories/notificationRepository.js";
import { PostgresWebSessionRepository } from "./db/repositories/webSessionRepository.js";
import { PostgresWebOAuthStateRepository } from "./db/repositories/webOAuthStateRepository.js";
import {
  PostgresLicenseAllocationRepository,
  PostgresLicenseBatchRepository,
  PostgresSalesChannelRepository,
} from "./db/repositories/licenseInventoryRepository.js";
import { PostgresResourceRepository } from "./db/repositories/resourceRepository.js";
import { PostgresStudioUsageRepository } from "./db/repositories/studioUsageRepository.js";
import { PostgresDeviceCheckInService } from "./db/services/postgresDeviceCheckInService.js";
import { PostgresDeviceService } from "./db/services/postgresDeviceService.js";
import { PostgresLicenseStartService } from "./db/services/postgresLicenseStartService.js";
import { PostgresLicenseClaimService } from "./db/services/postgresLicenseClaimService.js";
import { PostgresCommercePricingService } from "./db/services/postgresCommercePricingService.js";
import { PostgresLicenseInventoryService } from "./db/services/postgresLicenseInventoryService.js";
import { PostgresPortalService } from "./db/services/postgresPortalService.js";
import { PostgresWebSessionService } from "./db/services/postgresWebSessionService.js";
import { createPostgresApiV1Routes } from "./db/routes/postgresRoutes.js";
import { resolvePublicLanguage, trustedCountryFromRequest } from "./localization/publicLanguage.js";
import { bugBodyParser, bugBodyError, createBugRoutes } from "./routes/bugs.routes.js";
import { BugReportRepository } from "./repositories/bugReportRepository.js";
import { BugReportService } from "./services/bugReportService.js";
import { StudioUsageRepository } from "./repositories/studioUsageRepository.js";
import { StudioQuotaService } from "./services/studioQuotaService.js";
import { createStudioQuotaRoutes } from "./routes/studioQuota.routes.js";
import { EntitlementService } from "./services/entitlementService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CreateAppOptions {
  db?: Database.Database;
  postgres?: PostgresDatabase;
  dbEngine?: "sqlite" | "postgres";
  corsOrigin?: string | string[];
  googleWebAuthProvider?: GoogleWebAuthProvider;
}

const serverPort = process.env.PORT || "4000";

const developmentOrigins = [
  "http://127.0.0.1:4000",
  "http://localhost:4000",
  `http://127.0.0.1:${serverPort}`,
  `http://localhost:${serverPort}`,
  "http://127.0.0.1:4173",
  "http://localhost:4173",
  "http://localhost:5173",
  "http://localhost:5174",
  "app://app",
];

function listAllowedOrigins(configured?: string | string[]): string[] {
  const values = Array.isArray(configured)
    ? configured
    : configured?.split(",") || process.env.CORS_ORIGIN?.split(",") || [];
  const publicOrigin = process.env.PUBLIC_ORIGIN?.trim();
  const origins = [...values, ...(publicOrigin ? [publicOrigin] : []), ...(process.env.NODE_ENV === "production" ? [] : developmentOrigins)]
    .map(origin => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
  if (origins.includes("*")) {
    throw new Error("CORS wildcard is not allowed when credentials are enabled.");
  }
  return [...new Set(origins)];
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function requestPublicOrigin(req: Request): string {
  return getPublicOrigin() || `${req.protocol}://${req.get("host")}`;
}

function renderPublicIndex(template: string, pathname: string, origin: string): string {
  const route = normalizePublicPath(pathname);
  const metadata = PUBLIC_SEO[route] || {
    title: "Page Not Found — Account Manager",
    description: "Halaman yang Anda cari tidak ditemukan.",
    indexable: false,
  };
  const canonical = canonicalUrl(origin, route);
  const socialImage = `${origin}/og.png`;
  const robots = metadata.indexable ? "index, follow" : "noindex, follow";
  const structuredData = route === "/" ? `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Account Manager",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Windows x64",
    description: metadata.description,
    url: canonical,
  }).replace(/</g, "\\u003c")}</script>` : "";
  const injected = [
    `<meta name="robots" content="${robots}" />`,
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:title" content="${escapeHtml(metadata.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(metadata.description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(socialImage)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(metadata.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(metadata.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(socialImage)}" />`,
    structuredData,
  ].filter(Boolean).join("\n    ");
  return template
    .replace(/<title>.*?<\/title>/s, `<title>${escapeHtml(metadata.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${escapeHtml(metadata.description)}" />`)
    .replace("</head>", `    ${injected}\n  </head>`);
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  app.set("trust proxy", getTrustProxySetting());

  const isPostgres = Boolean(
    options.postgres ||
    options.dbEngine === "postgres" ||
    (!options.db && process.env.DB_ENGINE?.toLowerCase() === "postgres")
  );

  let pgUserRepo: PostgresUserRepository | undefined;
  let sqliteUserRepo: UserRepository | undefined;

  if (isPostgres) {
    const pg = options.postgres ?? new PostgresDatabase(postgresConfig(process.env));
    pgUserRepo = new PostgresUserRepository(pg);
    const pgPlanRepo = new PostgresPlanRepository(pg);
    const pgLicenseRepo = new PostgresLicenseRepository(pg);
    const pgDeviceRepo = new PostgresDeviceRepository(pg);
    const pgVersionRepo = new PostgresVersionRepository(pg);
    const pgAuditRepo = new PostgresAuditRepository(pg);
    const pgCommerceRepo = new PostgresCommerceRepository(pg);
    const pgNotificationRepo = new PostgresNotificationRepository(pg);
    const pgWebSessionRepo = new PostgresWebSessionRepository(pg);
    const pgWebOAuthStateRepo = new PostgresWebOAuthStateRepository(pg);
    const pgAllocationsRepo = new PostgresLicenseAllocationRepository(pg);
    const pgBatchesRepo = new PostgresLicenseBatchRepository(pg);
    const pgChannelsRepo = new PostgresSalesChannelRepository(pg);
    const pgResourceRepo = new PostgresResourceRepository(pg);
    const pgStudioUsageRepo = new PostgresStudioUsageRepository(pg);
    const pgStudioQuotaService = new StudioQuotaService(pgStudioUsageRepo);

    const pgDeviceCheckIn = new PostgresDeviceCheckInService(pg, pgDeviceRepo, pgLicenseRepo, pgPlanRepo, pgUserRepo);
    const pgDeviceService = new PostgresDeviceService(pg, pgDeviceRepo, pgLicenseRepo);
    const pgLicenseStart = new PostgresLicenseStartService(pg, pgLicenseRepo, pgPlanRepo, pgDeviceRepo, pgUserRepo, pgAuditRepo);
    const pgLicenseClaim = new PostgresLicenseClaimService(pg, pgLicenseRepo, pgPlanRepo, pgUserRepo, pgAllocationsRepo, pgAuditRepo);
    const pgPricingService = new PostgresCommercePricingService(pg, pgCommerceRepo, pgAuditRepo);
    const pgInventoryService = new PostgresLicenseInventoryService(pg, pgLicenseRepo, pgPlanRepo, pgAuditRepo);
    const pgPortalService = new PostgresPortalService(pgLicenseRepo, pgPlanRepo, pgDeviceRepo, pgVersionRepo);
    const pgSessionService = new PostgresWebSessionService(pgWebSessionRepo, pgUserRepo);

    app.locals.userRepo = pgUserRepo;
    app.locals.postgres = pg;
    app.locals.dbEngine = "postgres";

    app.locals._pgServices = {
      postgres: pg,
      userRepo: pgUserRepo,
      planRepo: pgPlanRepo,
      licenseRepo: pgLicenseRepo,
      deviceRepo: pgDeviceRepo,
      versionRepo: pgVersionRepo,
      auditRepo: pgAuditRepo,
      commerceRepo: pgCommerceRepo,
      notificationRepo: pgNotificationRepo,
      webSessionRepo: pgWebSessionRepo,
      webOAuthStateRepo: pgWebOAuthStateRepo,
      allocationsRepo: pgAllocationsRepo,
      batchesRepo: pgBatchesRepo,
      channelsRepo: pgChannelsRepo,
      resourceRepo: pgResourceRepo,
      studioQuotaService: pgStudioQuotaService,
      deviceCheckIn: pgDeviceCheckIn,
      deviceService: pgDeviceService,
      licenseStart: pgLicenseStart,
      licenseClaim: pgLicenseClaim,
      pricingService: pgPricingService,
      inventoryService: pgInventoryService,
      portalService: pgPortalService,
      sessionService: pgSessionService,
      googleWebAuthProvider: options.googleWebAuthProvider,
    };
  } else {
    const db = options.db!;
    runMigrations(db);

    sqliteUserRepo = new UserRepository(db);
    const planRepo = new PlanRepository(db);
    const licenseRepo = new LicenseRepository(db);
    const deviceRepo = new DeviceRepository(db);
    const versionRepo = new VersionRepository(db);
    const auditRepo = new AuditRepository(db);
    const commerceRepo = new CommerceRepository(db);
    const notificationRepo = new NotificationRepository(db);
    const webSessionRepo = new WebSessionRepository(db);
    const webOAuthStateRepo = new WebOAuthStateRepository(db);
    const deviceService = new DeviceService(db, deviceRepo, licenseRepo);
    const portalService = new PortalService(licenseRepo, planRepo, deviceRepo, versionRepo);
    const licenseClaimService = new LicenseClaimService(db, licenseRepo, planRepo, auditRepo);
    const studioUsageRepo = new StudioUsageRepository(db);
    const studioQuotaService = new StudioQuotaService(studioUsageRepo);
    const entitlementService = new EntitlementService(planRepo);

    app.locals.userRepo = sqliteUserRepo;
    app.locals.db = db;
    app.locals.dbEngine = "sqlite";

    app.locals._sqliteServices = {
      db,
      userRepo: sqliteUserRepo,
      planRepo,
      licenseRepo,
      deviceRepo,
      versionRepo,
      auditRepo,
      commerceRepo,
      notificationRepo,
      webSessionRepo,
      webOAuthStateRepo,
      deviceService,
      portalService,
      licenseClaimService,
      feedbackRepo: new FeedbackRepository(db),
      studioQuotaService,
      entitlementService,
    };
  }

  // Middlewares
  const allowedOrigins = listAllowedOrigins(options.corsOrigin);
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }
    if (/^\/(?:account(?:\/|$)|atur(?:\/|$)|api(?:\/|$))/.test(req.path)) {
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
    } else if (req.path === "/login") {
      res.setHeader("X-Robots-Tag", "noindex, follow");
    }
    if (/^\/atur(?:\/|$)/.test(req.path)) {
      const nonce = randomBytes(18).toString("base64url");
      res.locals.adminCspNonce = nonce;
      res.setHeader("Content-Security-Policy", [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        "script-src-attr 'none'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: https:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "));
      res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      res.setHeader("Cache-Control", "no-store");
    } else if (!/^\/api(?:\/|$)/.test(req.path)) {
      res.setHeader("Content-Security-Policy", [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: https:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "));
      res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    }
    if (/^\/api\/v1\/(?:web-auth|portal|admin|auth|licenses|devices|users)(?:\/|$)/.test(req.path)) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ""))) return callback(null, true);
      return callback(new AppError(403, "CORS_ORIGIN_DENIED", "Request origin is not allowed."));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Device-Id", "X-App-Version", "X-CSRF-Token"],
  }));

  app.use(["/api/v1/bugs", "/api/v1/admin/bugs"], bugBodyParser, bugBodyError);
  app.use(express.json({ limit: "1mb" }));

  // General rate limiter
  const limiter = createRateLimiter({
    windowMs: positiveInteger(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    maxRequests: positiveInteger(process.env.RATE_LIMIT_MAX_REQUESTS, 300),
    message: "Too many requests to Account Manager platform API. Please try again later.",
  });
  app.use(limiter);

  // Presentation-only locale bootstrap. The response is deliberately private
  // and uncached so country-derived language never leaks through a shared cache.
  app.get("/api/v1/public/language", (req: Request, res: Response) => {
    const country = trustedCountryFromRequest(req);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: { language: resolvePublicLanguage(null, country) } });
  });

  app.get("/robots.txt", (req: Request, res: Response) => {
    const origin = requestPublicOrigin(req);
    res.type("text/plain").setHeader("Cache-Control", "public, max-age=3600");
    res.send(["User-agent: *", "Allow: /", "Disallow: /account/", "Disallow: /atur/", "Disallow: /api/", `Sitemap: ${origin}/sitemap.xml`, ""].join("\n"));
  });

  app.get("/sitemap.xml", (req: Request, res: Response) => {
    const origin = requestPublicOrigin(req);
    const urls = INDEXABLE_PUBLIC_PATHS.map(route => `<url><loc>${escapeHtml(canonicalUrl(origin, route))}</loc></url>`).join("");
    res.type("application/xml").setHeader("Cache-Control", "public, max-age=3600");
    res.send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
  });

  // Browser-based Web Admin Dashboard Static Hosting (/atur).
  // The legacy public path /admin is retired and returns 404 (no redirect,
  // so the replacement route is never disclosed through the old path).
  const adminCandidates = [
    path.resolve(__dirname, "../../admin"),
    path.resolve(process.cwd(), "web/admin"),
    path.join(__dirname, "public", "admin"),
  ];
  const adminStaticDir = adminCandidates.find(d => fs.existsSync(d)) || path.resolve(process.cwd(), "web/admin");
  const adminIndexPath = path.join(adminStaticDir, "index.html");
  const adminIndexTemplate = fs.existsSync(adminIndexPath) ? fs.readFileSync(adminIndexPath, "utf8") : null;
  app.get("/atur/index.html", (_req: Request, res: Response) => res.redirect(308, "/atur/"));
  app.use("/atur", express.static(adminStaticDir, { index: false }));
  app.get(/^\/atur(?:\/.*)?$/, (req: Request, res: Response, next: NextFunction) => {
    if (adminIndexTemplate) {
      const nonce = String(res.locals.adminCspNonce || "");
      res.type("html").setHeader("Cache-Control", "no-store");
      res.send(adminIndexTemplate.replace("<script>", `<script nonce="${nonce}">`));
    } else {
      next();
    }
  });
  // Retired public admin path: 404 without revealing the replacement route.
  app.get(/^\/admin(?:\/.*)?$/, (req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(404, "ROUTE_NOT_FOUND", `Endpoint ${req.method} ${req.originalUrl} not found.`));
  });

  // API v1 Routes
  const downloadServices = isPostgres ? app.locals._pgServices : app.locals._sqliteServices;
  app.use('/api/v1', createDownloadAnalyticsRoutes(
    isPostgres ? DownloadAnalyticsRepository.postgres(downloadServices.postgres) : DownloadAnalyticsRepository.sqlite(downloadServices.db),
    downloadServices.versionRepo,
  ));
  if (isPostgres) {
    const apiV1 = createPostgresApiV1Routes(app.locals._pgServices);
    app.use("/api/v1", apiV1);
  } else {
    const { db, userRepo, planRepo, licenseRepo, deviceRepo, versionRepo, auditRepo, commerceRepo, notificationRepo, webSessionRepo, webOAuthStateRepo, deviceService, portalService, licenseClaimService, feedbackRepo, studioQuotaService, entitlementService } = app.locals._sqliteServices;
    const apiV1 = express.Router();
    apiV1.use("/bugs", createBugRoutes(new BugReportService(new BugReportRepository(db), deviceRepo)));
    apiV1.use("/health", createHealthRoutes());
    apiV1.use("/auth", createAuthRoutes(userRepo));
    apiV1.use("/web-auth", createWebAuthRoutes(db, userRepo, webSessionRepo, webOAuthStateRepo, options.googleWebAuthProvider, auditRepo));
    apiV1.use("/portal", createPortalRoutes(userRepo, webSessionRepo, portalService, deviceService, licenseClaimService));
    apiV1.use("/public", createPublicRoutes(portalService, new CommercePricingService(db), feedbackRepo));
    apiV1.use("/feedback", createFeedbackRoutes(feedbackRepo));
    apiV1.use("/studio", createStudioQuotaRoutes({ service: studioQuotaService, userRepo, licenseRepo, planRepo, entitlementService }));
    apiV1.use("/users", createUsersRoutes(userRepo));
    apiV1.use("/plans", createPlansRoutes(planRepo));
    apiV1.use("/licenses", createLicensesRoutes(licenseRepo, planRepo, deviceRepo, userRepo, db));
    apiV1.use("/devices", createDevicesRoutes(deviceRepo, licenseRepo, planRepo, userRepo, db));
    apiV1.use("/resources", createResourcesRoutes(db, licenseRepo, planRepo, userRepo, deviceRepo));
    apiV1.use("/versions", createVersionsRoutes(versionRepo));
    apiV1.use("/updates", createUpdatesRoutes(versionRepo));
    apiV1.use("/admin", createAdminRoutes(db, userRepo, licenseRepo, planRepo, deviceRepo, auditRepo, commerceRepo, notificationRepo, webSessionRepo, deviceService));
    app.use("/api/v1", apiV1);
  }

  // Phase 12.5 public website. The API and admin namespaces always keep their
  // own routing semantics, while other browser routes fall back to the SPA.
  const publicCandidates = [
    path.resolve(__dirname, "../../public/dist"),
    path.resolve(process.cwd(), "web/public/dist"),
  ];
  const publicStaticDir = publicCandidates.find(directory =>
    fs.existsSync(path.join(directory, "index.html")),
  );
  if (publicStaticDir) {
    const indexTemplate = fs.readFileSync(path.join(publicStaticDir, "index.html"), "utf8");
    app.use(express.static(publicStaticDir, {
      index: false,
      setHeaders(res, filePath) {
        const relative = path.relative(publicStaticDir, filePath).replace(/\\/g, "/");
        if (/^assets\/.+-[A-Za-z0-9_-]{8,}\.(?:js|css)$/.test(relative)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "public, max-age=86400");
        }
      },
    }));
    app.get(/^\/(?!api(?:\/|$)|atur(?:\/|$)).*/, (req: Request, res: Response) => {
      const normalized = normalizePublicPath(req.path);
      if (req.path !== normalized && PUBLIC_SEO[normalized]) {
        const queryIndex = req.originalUrl.indexOf("?");
        return res.redirect(308, `${normalized}${queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : ""}`);
      }
      const sensitive = normalized === "/login" || normalized === "/account" || normalized.startsWith("/account/");
      res.type("html").setHeader("Cache-Control", sensitive ? "no-store" : "no-cache, max-age=0");
      res.send(renderPublicIndex(indexTemplate, normalized, requestPublicOrigin(req)));
    });
  }

  // 404 Route Handler
  app.use((req: Request, res: Response, next: NextFunction) => {
    next(new AppError(404, "ROUTE_NOT_FOUND", `Endpoint ${req.method} ${req.originalUrl} not found.`));
  });

  // Global Error Handler
  app.use(errorHandler);

  return app;
}
