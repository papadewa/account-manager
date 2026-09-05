import { createContext, type MouseEvent, type ReactNode, useContext, useEffect, useMemo, useState } from "react";

type RouterValue = {
  path: string;
  search: URLSearchParams;
  navigate: (to: string, options?: { replace?: boolean }) => void;
};

const RouterContext = createContext<RouterValue | null>(null);

function currentLocation() {
  return { path: window.location.pathname || "/", query: window.location.search };
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState(currentLocation);

  useEffect(() => {
    const onPopState = () => setLocation(currentLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const value = useMemo<RouterValue>(() => ({
    path: location.path,
    search: new URLSearchParams(location.query),
    navigate(to, options) {
      const url = new URL(to, window.location.origin);
      window.history[options?.replace ? "replaceState" : "pushState"]({}, "", `${url.pathname}${url.search}${url.hash}`);
      setLocation(currentLocation());
      window.scrollTo({ top: 0, behavior: "instant" });
    },
  }), [location]);

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter() {
  const value = useContext(RouterContext);
  if (!value) throw new Error("useRouter must be used inside RouterProvider");
  return value;
}

export function Link({ to, children, className, ariaCurrent, onClick }: {
  to: string;
  children: ReactNode;
  className?: string;
  ariaCurrent?: "page";
  onClick?: () => void;
}) {
  const { navigate } = useRouter();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || to.startsWith("http")) return;
    event.preventDefault();
    navigate(to);
    onClick?.();
  };
  return <a href={to} className={className} aria-current={ariaCurrent} onClick={handleClick}>{children}</a>;
}

export function Redirect({ to }: { to: string }) {
  const { navigate } = useRouter();
  useEffect(() => navigate(to, { replace: true }), [navigate, to]);
  return <LoadingRoute />;
}

export function LoadingRoute() {
  return <div className="route-loading" role="status"><span className="spinner" /> Memuat…</div>;
}
