import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, ApiError, type WebSessionUser } from "../api/client";

export type AuthStatus = "BOOTSTRAPPING" | "AUTHENTICATED" | "UNAUTHENTICATED" | "SUSPENDED" | "ERROR";

type AuthValue = {
  status: AuthStatus;
  user: WebSessionUser | null;
  csrfToken: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  handleApiError: (error: unknown) => boolean;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("BOOTSTRAPPING");
  const [user, setUser] = useState<WebSessionUser | null>(null);
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clear = useCallback((nextStatus: AuthStatus) => {
    setUser(null);
    setCsrfToken(null);
    setStatus(nextStatus);
  }, []);

  const refresh = useCallback(async () => {
    setStatus(current => current === "AUTHENTICATED" ? current : "BOOTSTRAPPING");
    setError(null);
    try {
      const session = await api.session();
      if (session.user.status === "SUSPENDED") return clear("SUSPENDED");
      if (session.user.status !== "ACTIVE") return clear("UNAUTHENTICATED");
      setUser(session.user);
      setCsrfToken(session.csrfToken);
      setStatus("AUTHENTICATED");
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) return clear("UNAUTHENTICATED");
      if (caught instanceof ApiError && caught.code === "USER_SUSPENDED") return clear("SUSPENDED");
      setError(caught instanceof ApiError ? caught.message : "Status akun tidak dapat diperiksa.");
      clear("ERROR");
    }
  }, [clear]);

  useEffect(() => { void refresh(); }, [refresh]);

  const handleApiError = useCallback((caught: unknown) => {
    if (!(caught instanceof ApiError)) return false;
    if (caught.status === 401) { clear("UNAUTHENTICATED"); return true; }
    if (caught.status === 403 && caught.code === "USER_SUSPENDED") { clear("SUSPENDED"); return true; }
    return false;
  }, [clear]);

  const logout = useCallback(async () => {
    if (!csrfToken) return clear("UNAUTHENTICATED");
    setError(null);
    try {
      await api.logout(csrfToken);
      clear("UNAUTHENTICATED");
    } catch (caught) {
      if (handleApiError(caught)) return;
      setError(caught instanceof ApiError ? caught.message : "Logout gagal. Silakan coba lagi.");
      throw caught;
    }
  }, [clear, csrfToken, handleApiError]);

  const value = useMemo(() => ({ status, user, csrfToken, error, refresh, logout, handleApiError }), [status, user, csrfToken, error, refresh, logout, handleApiError]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
