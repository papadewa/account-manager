import type { ReactNode } from "react";
import { useAuth } from "./AuthContext";
import { LoadingRoute, Redirect, useRouter } from "./router";
import { PortalLayout } from "../layouts/PortalLayout";
import { PublicLayout } from "../layouts/PublicLayout";
import { ErrorState } from "../components/States";
import { DevicesPage } from "../pages/portal/DevicesPage";
import { DownloadsPage } from "../pages/portal/DownloadsPage";
import { LicensePage } from "../pages/portal/LicensePage";
import { OverviewPage } from "../pages/portal/OverviewPage";
import { SuspendedPage } from "../pages/portal/SuspendedPage";
import { DownloadPage } from "../pages/public/DownloadPage";
import { FeaturesPage } from "../pages/public/FeaturesPage";
import { HomePage } from "../pages/public/HomePage";
import { LoginPage } from "../pages/public/LoginPage";
import { NotFoundPage } from "../pages/public/NotFoundPage";
import { PricingPage } from "../pages/public/PricingPage";

function Protected({ children }: { children: ReactNode }) {
  const { status, error, refresh } = useAuth();
  if (status === "BOOTSTRAPPING") return <LoadingRoute />;
  if (status === "ERROR") return <PublicLayout><section className="section page-hero narrow"><ErrorState message={error || "Status login tidak dapat diperiksa."} retry={refresh} /></section></PublicLayout>;
  if (status === "UNAUTHENTICATED") return <Redirect to="/login" />;
  if (status === "SUSPENDED") return <Redirect to="/account/suspended" />;
  return <PortalLayout>{children}</PortalLayout>;
}

function SuspendedRoute() {
  const { status } = useAuth();
  if (status === "BOOTSTRAPPING") return <LoadingRoute />;
  if (status === "SUSPENDED") return <SuspendedPage />;
  if (status === "AUTHENTICATED") return <Redirect to="/account" />;
  return <Redirect to="/login" />;
}

export function App() {
  const { path } = useRouter();
  if (path === "/account/suspended") return <SuspendedRoute />;
  const portalRoutes: Record<string, ReactNode> = {
    "/account": <OverviewPage />,
    "/account/license": <LicensePage />,
    "/account/devices": <DevicesPage />,
    "/account/downloads": <DownloadsPage />,
  };
  if (portalRoutes[path]) return <Protected>{portalRoutes[path]}</Protected>;
  const publicRoutes: Record<string, ReactNode> = {
    "/": <HomePage />,
    "/features": <FeaturesPage />,
    "/pricing": <PricingPage />,
    "/download": <DownloadPage />,
    "/login": <LoginPage />,
  };
  return <PublicLayout>{publicRoutes[path] || <NotFoundPage />}</PublicLayout>;
}
