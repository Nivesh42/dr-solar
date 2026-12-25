import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { api } from './api';

type State = 'loading' | 'on' | 'off' | 'blocked' | 'unsupported';
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const keyBytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const current = async () => (await navigator.serviceWorker.getRegistration('/sw.js'))?.pushManager.getSubscription() ?? null;

async function turnOn(): Promise<State> {
  const p = await Notification.requestPermission();
  if (p !== 'granted') return p === 'denied' ? 'blocked' : 'off';
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api.get<{ key: string }>('/admin/push/key');
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  await api.post('/admin/push/subscribe', sub.toJSON());
  return 'on';
}
/** Also used at log-out, so a shared computer stops showing customer details. */
export async function turnAlertsOff() {
  if (!supported()) return;
  const sub = await current();
  if (!sub) return;
  await api.post('/admin/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

/** `prompt`: only show something while alerts are off (Overview page). */
export function AlertsCard({ prompt = false }: { prompt?: boolean }) {
  const [state, setState] = useState<State>('loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!supported()) return setState('unsupported');
    if (Notification.permission === 'denied') return setState('blocked');
    current().then((s) => setState(s ? 'on' : 'off')).catch(() => setState('off'));
  }, []);
  const go = async (fn: () => Promise<State>) => {
    setBusy(true);
    setError('');
    try {
      setState(await fn());
    } catch (e: any) {
      setError(e?.message || 'Could not change alerts in this browser.');
    } finally {
      setBusy(false);
    }
  };
  if (state === 'loading' || (prompt && state !== 'off')) return null;
  const text = {
    on: 'This browser shows an alert for new bookings, missed slots, problems and payments, even when this page is closed.',
    off: 'Get an alert on this computer or phone for new bookings, missed slots, problems and payments, even when this page is closed.',
    blocked: 'Alerts are blocked in this browser. Click the icon left of the address bar, allow notifications, then reload.',
    unsupported: 'This browser cannot show alerts. On an iPhone, first use Share, then "Add to Home Screen", and open the dashboard from there.',
  }[state];
  return (
    <div className="card row" style={{ marginBottom: 16, justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 260px' }}>
        <b className="row" style={{ gap: 6 }}>{state === 'on' ? <Bell size={16} /> : <BellOff size={16} />} {state === 'on' ? 'Alerts are on' : 'Alerts are off'}</b>
        <div className="small muted" style={{ marginTop: 4 }}>{text}</div>
        {error && <div className="err" style={{ marginTop: 8 }}>{error}</div>}
      </div>
      {state === 'off' && <button className="primary" disabled={busy} onClick={() => go(turnOn)}>{busy ? 'Turning on…' : 'Turn on alerts'}</button>}
      {state === 'on' && <button disabled={busy} onClick={() => go(async () => (await turnAlertsOff(), 'off'))}>Turn off</button>}
    </div>
  );
}
