// Shared constants & types used by the server, dashboard and both mobile apps.
// Keep this file dependency-free (no react / react-native imports).

export const BOOKING_STATUSES = [
  'unscheduled', // AMC visit not yet given a date
  'booked', // has date + slot, waiting for admin to assign a worker
  'assigned',
  'on_the_way',
  'started', // OTP verified on site
  'quote_pending', // worker proposed final price, customer must approve
  'in_progress',
  'work_submitted', // photos + checklist submitted; waiting for customer/admin/auto completion
  'completed',
  'issue_raised',
  'cancelled',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const STATUS_LABELS: Record<BookingStatus, string> = {
  unscheduled: 'Needs a date',
  booked: 'Booked',
  assigned: 'Technician assigned',
  on_the_way: 'On the way',
  started: 'Started',
  quote_pending: 'Quote awaiting approval',
  in_progress: 'In progress',
  work_submitted: 'Work done – please review',
  completed: 'Completed',
  issue_raised: 'Issue raised',
  cancelled: 'Cancelled',
};

/** Statuses that a service type's customer-facing stages can be mapped onto (in order). */
export const STAGE_STATUSES: BookingStatus[] = [
  'booked',
  'assigned',
  'on_the_way',
  'started',
  'quote_pending',
  'in_progress',
  'work_submitted',
  'completed',
];

export const STATUS_COLORS: Record<BookingStatus, string> = {
  unscheduled: '#94a3b8',
  booked: '#f59e0b',
  assigned: '#3b82f6',
  on_the_way: '#6366f1',
  started: '#8b5cf6',
  quote_pending: '#ec4899',
  in_progress: '#0ea5e9',
  work_submitted: '#14b8a6',
  completed: '#16a34a',
  issue_raised: '#dc2626',
  cancelled: '#64748b',
};

export type Stage = { status: BookingStatus; label: string };

/** Given a service type's stages and a booking status, returns index of the current stage (-1 if none). */
export function currentStageIndex(stages: Stage[], status: BookingStatus): number {
  const order = STAGE_STATUSES;
  const pos = order.indexOf(status);
  let idx = -1;
  stages.forEach((s, i) => {
    if (order.indexOf(s.status) <= pos) idx = i;
  });
  return idx;
}

export function formatINR(n: number | string | null | undefined): string {
  const v = Number(n ?? 0);
  return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, day);
  return dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

export const SLOT_LABEL = (slot: string | null | undefined) => {
  if (!slot) return '';
  const fmt = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    const ap = h >= 12 ? 'PM' : 'AM';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}${m ? ':' + String(m).padStart(2, '0') : ''} ${ap}`;
  };
  const [a, b] = slot.split('-');
  return `${fmt(a)} – ${fmt(b)}`;
};

/** True once a slot's end time (India time) is over. Same rule as the server. */
export function slotPassed(date: string | null | undefined, slot: string | null | undefined, now = Date.now()): boolean {
  if (!date || !slot) return false;
  const end = Date.parse(`${date}T${slot.split('-')[1]}:00+05:30`);
  return Number.isFinite(end) && end <= now;
}
/** Nobody was assigned before the slot ended: the booking must be rescheduled. */
export const isMissed = (b: { status: string; worker_id?: number | null; date?: string | null; slot?: string | null }) =>
  b.status === 'booked' && !b.worker_id && slotPassed(b.date, b.slot);
/** A technician was assigned but the slot ended before the job was started. */
export const isOverdue = (b: { status: string; date?: string | null; slot?: string | null }) =>
  ['assigned', 'on_the_way'].includes(b.status) && slotPassed(b.date, b.slot);

/** The server can take about a minute to wake up on the free plan, so give up only after that. */
const REQUEST_TIMEOUT_MS = 75_000;
const UPLOAD_TIMEOUT_MS = 180_000;

/** Minimal fetch-based API client shared by all frontends. */
/** status 0 = no connection or no answer in time. `temporary` = worth trying again later without changing anything. */
export class ApiError extends Error {
  temporary: boolean;
  constructor(message: string, public status: number) {
    super(message);
    this.temporary = status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
  }
}
export function createApi(getBase: () => string, getToken: () => string | null | undefined, onReachable?: (up: boolean) => void) {
  async function request<T = any>(method: string, path: string, body?: any, key?: string): Promise<T> {
    const headers: Record<string, string> = {};
    if (key) headers['Idempotency-Key'] = key;
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload: any = undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), body instanceof FormData ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
      res = await fetch(getBase() + path, { method, headers, body: payload, signal: ctl.signal });
      text = await res.text();
    } catch {
      onReachable?.(false);
      throw new ApiError(ctl.signal.aborted ? 'The server took too long to answer. Please try again.' : 'Could not reach Dr Solar. Check your internet and try again.', 0);
    } finally {
      clearTimeout(timer);
    }
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Not our server answering: the host's "starting up" page, or a Wi-Fi login page.
      onReachable?.(false);
      throw new ApiError('Dr Solar is starting up. Please try again in a minute.', 503);
    }
    onReachable?.(![502, 503, 504].includes(res.status));
    if (!res.ok) throw new ApiError((data && data.error) || `Request failed (${res.status})`, res.status);
    return data as T;
  }
  return {
    get: <T = any>(p: string) => request<T>('GET', p),
    post: <T = any>(p: string, b?: any) => request<T>('POST', p, b ?? {}),
    patch: <T = any>(p: string, b?: any) => request<T>('PATCH', p, b ?? {}),
    put: <T = any>(p: string, b?: any) => request<T>('PUT', p, b ?? {}),
    del: <T = any>(p: string) => request<T>('DELETE', p),
    upload: <T = any>(p: string, form: FormData, key?: string) => request<T>('POST', p, form, key),
    /** Repeatable write: the server carries out each key only once. */
    send: <T = any>(method: string, p: string, body: any, key: string) => request<T>(method, p, body ?? {}, key),
  };
}
export type Api = ReturnType<typeof createApi>;
