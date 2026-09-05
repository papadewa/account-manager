import { Laptop, MonitorSmartphone } from "lucide-react";
import { useCallback, useState } from "react";
import type { PortalDeviceDto } from "../../../../../shared/api-types";
import { api, ApiError } from "../../api/client";
import { useAuth } from "../../app/AuthContext";
import { ReleaseDeviceDialog } from "../../components/ReleaseDeviceDialog";
import { EmptyState, ErrorState, LoadingState } from "../../components/States";
import { useApiData } from "../../hooks/useApiData";
import { usePageMeta } from "../../hooks/usePageMeta";
import { formatDateTime } from "../../utils/format";

function DeviceCard({ device, onRelease }: { device: PortalDeviceDto; onRelease?: (device: PortalDeviceDto, trigger: HTMLElement) => void }) {
  return <article className="device-card"><div className="device-icon"><MonitorSmartphone /></div><div className="device-info"><div><h3>{device.displayName}</h3><span className={`status status-${device.status.toLowerCase()}`}>{device.status === "RELEASED" ? "Released" : "Active"}</span></div><dl><div><dt>Platform</dt><dd>{device.platform === "win32" ? "Windows" : device.platform} · {device.architecture}</dd></div><div><dt>App Version</dt><dd>{device.appVersion}</dd></div><div><dt>First Seen</dt><dd>{formatDateTime(device.firstSeenAt)}</dd></div><div><dt>Last Seen</dt><dd>{formatDateTime(device.lastSeenAt)}</dd></div>{device.deactivatedAt && <div><dt>Released At</dt><dd>{formatDateTime(device.deactivatedAt)}</dd></div>}</dl>{onRelease && <button className="button button-danger button-small" onClick={event => onRelease(device, event.currentTarget)}>Release Device</button>}</div></article>;
}

export function DevicesPage() {
  usePageMeta("Devices", "Kelola alokasi perangkat Account Manager.", true);
  const { csrfToken, refresh, handleApiError } = useAuth();
  const loader = useCallback(() => api.devices(), []);
  const { data, setData, loading, error, retry } = useApiData(loader);
  const [selected, setSelected] = useState<PortalDeviceDto | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const [pending, setPending] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const close = useCallback(() => { if (!pending) { setSelected(null); setMutationError(null); } }, [pending]);
  const release = async () => {
    if (!selected || !csrfToken || !data) return;
    setPending(true); setMutationError(null);
    try {
      const result = await api.releaseDevice(selected.id, csrfToken);
      setData({ active: data.active.filter(item => item.id !== selected.id), released: [result.device, ...data.released.filter(item => item.id !== selected.id)] });
      setNotice(result.alreadyReleased ? "Perangkat ini sudah dirilis sebelumnya." : `${selected.displayName} berhasil dirilis.`);
      setSelected(null);
    } catch (caught) {
      if (handleApiError(caught)) return;
      if (caught instanceof ApiError && caught.code === "CSRF_VALIDATION_FAILED") {
        await refresh();
        setMutationError("Sesi keamanan diperbarui. Silakan konfirmasi sekali lagi.");
      } else if (caught instanceof ApiError && caught.code === "DEVICE_NOT_FOUND") setMutationError("Perangkat tidak ditemukan atau sudah tidak tersedia.");
      else setMutationError(caught instanceof ApiError ? caught.message : "Perangkat tidak dapat dirilis.");
    } finally { setPending(false); }
  };
  if (loading) return <LoadingState label="Memuat perangkat…" />;
  if (error || !data) return <ErrorState message={error || "Perangkat tidak tersedia."} retry={retry} />;
  return <div className="portal-page"><div className="portal-heading"><div><span className="eyebrow">Devices</span><h1>Perangkat Anda</h1><p>Kelola alokasi perangkat tanpa menghapus akun, lisensi, atau data workspace.</p></div><Laptop /></div>{notice && <div className="notice success" role="status">{notice}</div>}<h2 className="section-title">Active Devices <span>{data.active.length}</span></h2>{data.active.length ? <div className="device-list">{data.active.map(device => <DeviceCard key={device.id} device={device} onRelease={(item, trigger) => { setSelected(item); setReturnFocus(trigger); setNotice(null); }} />)}</div> : <EmptyState title="Tidak ada perangkat aktif" message="Perangkat akan muncul setelah aplikasi desktop terhubung ke akun Anda." />}<h2 className="section-title">Released Devices <span>{data.released.length}</span></h2>{data.released.length ? <div className="device-list">{data.released.map(device => <DeviceCard key={device.id} device={device} />)}</div> : <EmptyState title="No released devices" message="Perangkat yang Anda rilis akan tetap terlihat sebagai riwayat." />}{selected && <ReleaseDeviceDialog device={selected} pending={pending} error={mutationError} onCancel={close} onConfirm={release} returnFocus={returnFocus} />}</div>;
}
