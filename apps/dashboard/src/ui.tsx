import { useCallback, useEffect, useState, createContext, useContext, type ReactNode } from 'react';
import { STATUS_COLORS, STATUS_LABELS, SLOT_LABEL, formatDate, type BookingStatus } from '@shared';
import { api, setToken } from './api';

export function useLoad<T = any>(path: string | null, deps: any[] = [], intervalMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api.get<T>(path));
      setError(null);
    } catch (e: any) {
      if (/log in|Session expired/i.test(e.message)) {
        setToken(null);
        location.reload();
      }
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [path, ...deps]);
  useEffect(() => {
    reload();
    if (intervalMs) {
      const t = setInterval(reload, intervalMs);
      return () => clearInterval(t);
    }
  }, [reload, intervalMs]);
  return { data, error, loading, reload, setData };
}

export const StatusPill = ({ s }: { s: string }) => (
  <span className="pill" style={{ background: STATUS_COLORS[s as BookingStatus] || '#64748b' }}>
    {STATUS_LABELS[s as BookingStatus] || s}
  </span>
);

export const Stars = ({ n }: { n?: number | null }) =>
  n ? (
    <span style={{ color: n <= 2 ? 'var(--bad)' : '#f59e0b', fontWeight: 700 }}>
      {'★'.repeat(n)}
      <span style={{ color: '#cbd5e1' }}>{'★'.repeat(5 - n)}</span>
    </span>
  ) : (
    <span className="muted">—</span>
  );

export const When = ({ date, slot }: { date?: string | null; slot?: string | null }) =>
  date ? (
    <span>
      {formatDate(date)} <span className="muted small">{SLOT_LABEL(slot)}</span>
    </span>
  ) : (
    <span className="muted">Not scheduled</span>
  );

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="spread" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Photos({ urls }: { urls: string[] }) {
  const [big, setBig] = useState<string | null>(null);
  if (!urls?.length) return <span className="muted small">No photos</span>;
  return (
    <>
      <div className="photos">
        {urls.map((u) => (
          <img key={u} src={u} onClick={() => setBig(u)} />
        ))}
      </div>
      {big && (
        <div className="modal-bg" onClick={() => setBig(null)}>
          <img src={big} style={{ maxWidth: '90vw', maxHeight: '85vh', borderRadius: 12 }} />
        </div>
      )}
    </>
  );
}

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const show = useCallback((m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 2800);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast">{msg}</div>}
    </ToastCtx.Provider>
  );
}

/** Wraps an async action: shows toast on success, alert on error. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>, ok?: string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** Pick a date + slot from live availability for a zone. */
export function SlotPicker({ zoneId, value, onChange }: { zoneId: number; value: { date?: string; slot?: string }; onChange: (v: { date: string; slot: string }) => void }) {
  const { data } = useLoad<any[]>(`/admin/slots?zoneId=${zoneId}`, [zoneId]);
  if (!data) return <div className="muted">Loading slots…</div>;
  return (
    <div style={{ maxHeight: 300, overflowY: 'auto' }}>
      {data.map((d) => (
        <div key={d.date} className="row" style={{ marginBottom: 6 }}>
          <div style={{ width: 110 }} className="small">
            {formatDate(d.date)}
          </div>
          {d.slots.map((s: any) => {
            const on = value.date === d.date && value.slot === s.slot;
            return (
              <button
                key={s.slot}
                disabled={!s.available}
                className={on ? 'primary' : ''}
                style={{ fontSize: 12, padding: '4px 8px' }}
                onClick={() => onChange({ date: d.date, slot: s.slot })}
                title={`${s.free} technician(s) free`}
              >
                {SLOT_LABEL(s.slot)}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="muted" style={{ padding: 24, textAlign: 'center' }}>
    {children}
  </div>
);
