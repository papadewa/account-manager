import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { useAuth } from "../app/AuthContext";

export function useApiData<T>(loader: () => Promise<T>) {
  const { handleApiError } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setData(await loader()); }
    catch (caught) {
      if (!handleApiError(caught)) setError(caught instanceof ApiError ? caught.message : "Data tidak dapat dimuat.");
    } finally { setLoading(false); }
  }, [handleApiError, loader]);

  useEffect(() => { void load(); }, [load]);
  return { data, setData, loading, error, retry: load };
}
