import { useCallback, useEffect, useState, createContext, useContext, type ReactNode } from 'react';
import { isMissed, isOverdue, STATUS_LABELS, SLOT_LABEL, formatDate, type BookingStatus } from '@shared';
import { api, setToken } from './api';
import { Droplets, Search, ShieldCheck, Star, Sun, Trash2, Wrench, type LucideIcon } from 'lucide-react';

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

/** Neutral pill with a status dot: green = done, red = problem, grey = cancelled, black = in progress. */
const dotColor = (s: string) =>
  s === 'completed' ? 'var(--ok)' : s === 'issue_raised' ? 'var(--bad)' : s === 'cancelled' ? 'var(--faint)' : s === 'unscheduled' ? 'var(--muted)' : 'var(--ink)';
export const StatusPill = ({ s }: { s: string }) => (
  <span className="pill">
    <span className="dot" style={{ background: dotColor(s) }} />
    {STATUS_LABELS[s as BookingStatus] || s}
  </span>
);

/** Red warning when a booking's slot ended without a technician, or without the job being started. */
export const SlotFlag = ({ b }: { b: any }) =>
  isMissed(b) || isOverdue(b) ? <div className="small bad" style={{ fontWeight: 600 }}>{isMissed(b) ? 'Slot missed' : 'Not started in time'}</div> : null;

/** Read-only star rating; low ratings (2 or less) in red. */
export const Stars = ({ n }: { n?: number | null }) =>
  n ? (
    <span style={{ display: 'inline-flex', gap: 1, verticalAlign: -2 }} title={`${n} out of 5`}>
      {[1, 2, 3, 4, 5].map((k) => (
        <Star key={k} size={13} strokeWidth={1.5} color={k <= n ? (n <= 2 ? 'var(--bad)' : 'var(--ink)') : 'var(--line)'} fill={k <= n ? (n <= 2 ? 'var(--bad)' : 'var(--ink)') : 'none'} />
      ))}
    </span>
  ) : (
    <span className="muted">—</span>
  );

/** Icon for a service type, by its code. Admin-made services fall back to a sun. */
const SERVICE_ICONS: Record<string, LucideIcon> = { cleaning: Droplets, maintenance: ShieldCheck, repair: Wrench, inspection: Search };
export const ServiceIcon = ({ code }: { code?: string | null }) => {
  const I = (code && SERVICE_ICONS[code]) || Sun;
  return <I className="i" />;
};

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
          <img key={u} loading="lazy" src={u} onClick={() => setBig(u)} />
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

/**
 * Delete for setup items (technicians, services, AMC plans, zones). The server removes unused items,
 * archives ones that past bookings still use, and refuses with a reason when something is still in use.
 */
export function DeleteButton({ path, label, onDone }: { path: string; label: string; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="danger"
      disabled={busy}
      style={{ marginRight: 'auto' }}
      onClick={async () => {
        if (!confirm(`Delete ${label}?\n\nIf past bookings use it, it is hidden instead, so old records stay correct.`)) return;
        setBusy(true);
        try {
          const r = await api.del<{ message: string }>(path);
          toast(r.message);
          onDone();
        } catch (e: any) {
          alert(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Trash2 className="i" /> Delete
    </button>
  );
}
