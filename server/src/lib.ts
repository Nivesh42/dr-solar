import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { q, one, tx, json, getSetting, todayIST, nowTimeIST } from './db.js';
import { hashPassword } from './security.js';
import { dispatchChannel, type NotifyMeta } from './messaging.js';
import { pushToAdmins } from './webPush.js';
import { issueInvoices } from './invoices.js';

export const DEMO_MODE = process.env.DEMO_MODE !== 'false';
export const JWT_SECRET = process.env.JWT_SECRET || 'dr-solar-demo-secret';
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

export type AuthUser = { id: number; role: 'customer' | 'worker' | 'admin' };
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      rawBody?: Buffer;
    }
  }
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const bad = (msg: string) => new HttpError(400, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);
export const tooMany = (msg: string) => new HttpError(429, msg);

/**
 * Fails fast on server boot when DEMO_MODE=false and critical secrets/origins are missing or weak.
 * Accepts an optional config override for automated testing.
 */
export function validateProductionConfig(
  cfg: { demoMode?: boolean; jwtSecret?: string; adminPassword?: string; corsOrigins?: string } = {},
) {
  const demo = cfg.demoMode ?? DEMO_MODE;
  if (demo) return;

  const jwtSecret = cfg.jwtSecret ?? process.env.JWT_SECRET ?? '';
  const adminPassword = cfg.adminPassword ?? process.env.ADMIN_PASSWORD ?? '';
  const corsOrigins = cfg.corsOrigins ?? process.env.CORS_ORIGINS ?? '';

  const errors: string[] = [];
  if (!jwtSecret || jwtSecret === 'dr-solar-demo-secret' || jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be set to a random string of at least 32 characters when DEMO_MODE=false');
  }
  if (adminPassword && (adminPassword === 'admin123' || adminPassword.length < 12)) {
    errors.push('ADMIN_PASSWORD must be at least 12 characters and cannot be "admin123" when DEMO_MODE=false');
  }
  if (!corsOrigins.trim()) {
    errors.push('CORS_ORIGINS must be set (comma-separated allowed web origins) when DEMO_MODE=false');
  }
  const storageProvider = (process.env.STORAGE_PROVIDER || 'local').toLowerCase();
  if (storageProvider === 'supabase') {
    if (!(process.env.SUPABASE_URL || '').trim()) {
      errors.push('SUPABASE_URL is required when STORAGE_PROVIDER=supabase');
    }
    if (!(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()) {
      errors.push('SUPABASE_SERVICE_ROLE_KEY is required when STORAGE_PROVIDER=supabase');
    }
  }
  if (errors.length) {
    throw new Error(`Invalid production configuration:\n- ${errors.join('\n- ')}`);
  }
}

/**
 * Ensures at least one admin account exists with a salted scrypt password hash.
 * In demo mode, backfills password_hash from ADMIN_PASSWORD if missing.
 * In production mode, hashes ADMIN_PASSWORD only if no admin with a hash exists yet.
 */
export async function ensureDefaultAdmin() {
  const existingHashed = await one<any>(`SELECT id FROM users WHERE role='admin' AND password_hash IS NOT NULL LIMIT 1`);
  if (existingHashed) return;

  const rawPassword = process.env.ADMIN_PASSWORD || (DEMO_MODE ? ADMIN_PASSWORD : '');
  if (!rawPassword) return;

  const hashed = hashPassword(rawPassword);
  const existingAdmin = await one<any>(`SELECT id FROM users WHERE role='admin' ORDER BY id ASC LIMIT 1`);
  if (existingAdmin) {
    await q(`UPDATE users SET password_hash=$2 WHERE id=$1`, [existingAdmin.id, hashed]);
  } else {
    await q(
      `INSERT INTO users(role, name, email, password_hash, admin_role) VALUES ('admin', 'Admin', $1, $2, 'superadmin')`,
      [process.env.ADMIN_EMAIL || 'admin@drsolar.in', hashed],
    );
  }
}

/** Translates PostgreSQL constraint/syntax errors into clean HTTP 4xx errors. */
export function mapPgError(err: any): any {
  if (err instanceof HttpError) return err;
  const code = err?.code || err?.cause?.code;
  if (code === '23505') return conflict('A record with these unique details already exists');
  if (code === '23503') return bad('Referenced record does not exist');
  if (code === '23502') return bad('Missing required field');
  if (code === '22P02' || code === '23514') return bad('Invalid input value');
  return err;
}

/** Wrap async handlers so thrown errors reach the error middleware. */
export const h =
  (fn: (req: Request, res: Response) => Promise<any>): RequestHandler =>
  (req, res, next) =>
    fn(req, res)
      .then((data) => {
        if (!res.headersSent) res.json(data ?? { ok: true });
      })
      .catch((err) => next(mapPgError(err)));

export type PaginationParams = { limit: number; offset: number; paginated: boolean };

export function parsePagination(req: Request, defaultLimit = 50, maxLimit = 200): PaginationParams {
  const rawLimit = req.query.limit ?? req.query.pageSize;
  const rawOffset = req.query.offset;
  const rawPage = req.query.page;
  const parsedLimit = Number(rawLimit);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(maxLimit, Math.floor(parsedLimit)) : defaultLimit;

  let offset = 0;
  if (rawOffset !== undefined) {
    const o = Number(rawOffset);
    offset = Number.isFinite(o) && o >= 0 ? Math.floor(o) : 0;
  } else if (rawPage !== undefined) {
    const p = Number(rawPage);
    offset = Number.isFinite(p) && p >= 1 ? (Math.floor(p) - 1) * limit : 0;
  }

  const paginated = req.query.paginated === '1' || req.query.paginated === 'true';
  return { limit, offset, paginated };
}

export function sendPaginated<T>(res: Response, items: T[], total: number, pg: PaginationParams) {
  const hasMore = pg.offset + items.length < total;
  res.setHeader('X-Total-Count', String(total));
  res.setHeader('X-Limit', String(pg.limit));
  res.setHeader('X-Offset', String(pg.offset));
  res.setHeader('X-Has-More', String(hasMore));
  return pg.paginated ? { items, total, limit: pg.limit, offset: pg.offset, hasMore } : items;
}

export function signToken(u: AuthUser) {
  return jwt.sign(u, JWT_SECRET, { expiresIn: '60d' });
}

export function auth(...roles: AuthUser['role'][]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const hdr = req.headers.authorization || '';
    const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
    if (!token) return next(new HttpError(401, 'Please log in'));
    let u: AuthUser;
    try {
      u = jwt.verify(token, JWT_SECRET) as AuthUser;
    } catch {
      return next(new HttpError(401, 'Session expired, please log in again'));
    }
    if (roles.length && !roles.includes(u.role)) return next(new HttpError(403, 'Not allowed'));
    // Tokens live for 60 days, so a deleted account must be refused here, not only at login.
    one<{ deleted_at: string | null; role: string }>(`SELECT deleted_at, role FROM users WHERE id=$1`, [u.id])
      .then((row) => {
        // Also refuse a token whose role no longer matches the account (e.g. after data was reset).
        if (!row || row.deleted_at || row.role !== u.role) return next(new HttpError(401, 'This account no longer exists. Please log in again.'));
        req.user = { id: u.id, role: u.role };
        next();
      })
      .catch(next);
  };
}

// ---------------------------------------------------------------------------
// Notifications. Demo: everything lands in the `messages` table (dashboard outbox
// + in-app notification list). Sprint 2B: plug MSG91 / Interakt / Expo push / SMTP here.
// ---------------------------------------------------------------------------
export type Channel = 'sms' | 'whatsapp' | 'push' | 'email';
export async function notify(
  userId: number | null,
  channels: Channel[],
  title: string,
  body: string,
  to?: string,
  meta?: NotifyMeta,
) {
  title = plainTitle(title);
  if (channels.includes('push') && !meta?.data) {
    const bookingId = await bookingIdIn(body);
    if (bookingId) meta = { ...meta, data: { bookingId } };
  }
  let phoneDest = to || '';
  let emailDest = to && /^\S+@\S+\.\S+$/.test(to) ? to : '';
  if (userId) {
    const u = await one<any>(`SELECT phone, email FROM users WHERE id=$1`, [userId]);
    if (!phoneDest && u?.phone) phoneDest = u.phone;
    if (!emailDest && u?.email) emailDest = u.email;
  }

  for (const ch of channels) {
    const recipient = ch === 'email' ? emailDest : phoneDest || emailDest;
    const msg = await one<{ id: number }>(
      `INSERT INTO messages(channel, user_id, "to", title, body, status) VALUES ($1,$2,$3,$4,$5,'logged') RETURNING id`,
      [ch, userId, recipient, title, body],
    );
    const result = await dispatchChannel(ch, { userId, recipient, title, body, meta });
    if (msg && result.provider) {
      await q(
        `UPDATE messages SET status=$2, provider=$3, provider_msg_id=$4, error=$5, sent_at=CASE WHEN $2='sent' THEN now() ELSE sent_at END WHERE id=$1`,
        [msg.id, result.status, result.provider, result.providerMsgId ?? null, result.error ?? null],
      );
    }
  }
  if (process.env.NODE_ENV !== 'test') {
    console.log(`[notify → ${channels.join('/')}] ${phoneDest || emailDest} | ${title}: ${body}`);
  }
}

/** Finds the booking a message is about (by its DSxxxx code), so tapping the notification opens it. */
async function bookingIdIn(text: string): Promise<number | null> {
  const code = /\bDS\d+\b/.exec(text)?.[0];
  return code ? (await one<{ id: number }>(`SELECT id FROM bookings WHERE code=$1`, [code]))?.id ?? null : null;
}
const plainTitle = (t: string) => t.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').trim();

export async function notifyAdmin(title: string, body: string) {
  title = plainTitle(title);
  await q(`INSERT INTO messages(channel, user_id, "to", title, body) VALUES ('push', NULL, 'admin', $1, $2)`, [title, body]);
  const id = await bookingIdIn(body);
  await pushToAdmins(title, body, id ? `/bookings/${id}` : '/');
}

/** Cryptographically secure numeric OTP generator. */
export function otp(len = 4) {
  return Array.from({ length: len }, () => String(crypto.randomInt(0, 10))).join('');
}

export async function addEvent(bookingId: number, status: string, actor: string, note?: string) {
  await q(`INSERT INTO booking_events(booking_id, status, actor, note) VALUES ($1,$2,$3,$4)`, [bookingId, status, actor, note ?? null]);
}

export async function setStatus(bookingId: number, status: string, actor: string, note?: string) {
  await q(`UPDATE bookings SET status=$2 WHERE id=$1`, [bookingId, status]);
  await addEvent(bookingId, status, actor, note);
}

// ---------------------------------------------------------------------------
// Pricing & Validation
// ---------------------------------------------------------------------------
const round50 = (n: number) => Math.round(n / 50) * 50;
export function estimateFor(st: any, panels: number) {
  return {
    min: round50(st.base_min + st.per_panel_min * panels),
    max: round50(st.base_max + st.per_panel_max * panels),
  };
}
export function planPrice(plan: any, panels: number) {
  return round50(plan.base_price + plan.price_per_panel * panels);
}

export async function zoneForPincode(pin: string) {
  return one<any>(`SELECT * FROM zones WHERE active AND pincodes ? $1 LIMIT 1`, [String(pin).trim()]);
}

export function assertValidDate(date: unknown, label = 'Date'): string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw bad(`${label} must be in YYYY-MM-DD format`);
  }
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.toISOString().slice(0, 10) !== date) throw bad(`${label} is not a valid calendar date`);
  return date;
}

// ---------------------------------------------------------------------------
// Slots: a slot is open for a zone when at least one worker covering that zone
// is working, not on leave, under daily capacity and free in that slot –
// minus bookings in the same slot that are still waiting for assignment.
// ---------------------------------------------------------------------------
const ACTIVE_STATUSES = `('booked','assigned','on_the_way','started','quote_pending','in_progress')`;

export async function freeWorkers(zoneId: number, date: string, slot: string, excludeBookingId?: number) {
  const [s, e] = slot.split('-');
  const workers = await q<any>(
    `SELECT id, name, phone, daily_capacity, work_start, work_end, leave_dates FROM users
     WHERE role='worker' AND active AND zone_ids @> $1::jsonb`,
    [json([zoneId])],
  );
  const result: any[] = [];
  for (const w of workers) {
    if ((w.leave_dates || []).includes(date)) continue;
    if (s < w.work_start || e > w.work_end) continue;
    const dayJobs = await q<any>(
      `SELECT id, slot FROM bookings WHERE worker_id=$1 AND date=$2 AND status IN ${ACTIVE_STATUSES} AND id <> $3`,
      [w.id, date, excludeBookingId ?? 0],
    );
    if (dayJobs.length >= w.daily_capacity) continue;
    if (dayJobs.some((j) => j.slot === slot)) continue;
    result.push({ ...w, jobs_that_day: dayJobs.length });
  }
  return result;
}

/** Validates that a specific worker is eligible and free to take a booking. */
/** True once a slot's end time (India time) is over. */
export function slotHasPassed(date: string | null | undefined, slot: string | null | undefined, now = new Date()): boolean {
  if (!date || !slot) return false;
  const end = Date.parse(`${date}T${String(slot).split('-')[1]}:00+05:30`);
  return Number.isFinite(end) && end <= now.getTime();
}

export async function assertWorkerCanTakeBooking(worker: any, booking: any) {
  if (!worker || worker.role !== 'worker') throw bad('Pick a valid technician');
  if (!worker.active) throw bad(`${worker.name} is inactive and cannot be assigned`);
  if (!booking.date || !booking.slot) throw bad('Booking must have a date and slot before assigning a technician');
  if (!booking.zone_id) throw bad('Booking has no serviceable zone');
  if (slotHasPassed(booking.date, booking.slot)) {
    throw bad(`This slot (${booking.date}, ${booking.slot}) is already over. Reschedule the booking first, then assign a technician.`);
  }

  const zones: number[] = Array.isArray(worker.zone_ids) ? worker.zone_ids.map(Number) : [];
  if (!zones.includes(Number(booking.zone_id))) {
    throw bad(`${worker.name} does not cover this booking's zone`);
  }
  if ((worker.leave_dates || []).includes(booking.date)) {
    throw bad(`${worker.name} is on leave on ${booking.date}`);
  }
  const [s, e] = String(booking.slot).split('-');
  if (!s || !e || s < worker.work_start || e > worker.work_end) {
    throw bad(`${worker.name}'s shift (${worker.work_start}-${worker.work_end}) does not cover slot ${booking.slot}`);
  }
  const dayJobs = await q<any>(
    `SELECT id, slot FROM bookings WHERE worker_id=$1 AND date=$2 AND status IN ${ACTIVE_STATUSES} AND id <> $3`,
    [worker.id, booking.date, booking.id],
  );
  if (dayJobs.some((j) => j.slot === booking.slot)) {
    throw conflict(`${worker.name} is already booked in slot ${booking.slot} on ${booking.date}`);
  }
  if (dayJobs.length >= Number(worker.daily_capacity || 4)) {
    throw conflict(`${worker.name} has reached daily capacity (${worker.daily_capacity}) on ${booking.date}`);
  }
}

export async function slotAvailability(zoneId: number, days?: number) {
  const slotTimes = await getSetting<string[]>('slot_times');
  const ahead = days ?? (await getSetting<number>('booking_days_ahead'));
  const today = todayIST();
  const now = nowTimeIST();
  const out: { date: string; slots: { slot: string; available: boolean; free: number }[] }[] = [];
  for (let i = 0; i <= ahead; i++) {
    const [y, m, d] = today.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    const slots: { slot: string; available: boolean; free: number }[] = [];
    for (const slot of slotTimes) {
      if (i === 0) {
        const [sh, sm] = slot.split('-')[0].split(':').map(Number);
        const [nh, nm] = now.split(':').map(Number);
        if (sh * 60 + sm - (nh * 60 + nm) < 120) {
          slots.push({ slot, available: false, free: 0 });
          continue;
        }
      }
      const free = await freeWorkers(zoneId, date, slot);
      const pending = await one<any>(
        `SELECT count(*)::int AS c FROM bookings WHERE zone_id=$1 AND date=$2 AND slot=$3 AND worker_id IS NULL AND status='booked'`,
        [zoneId, date, slot],
      );
      const n = free.length - (pending?.c ?? 0);
      slots.push({ slot, available: n > 0, free: Math.max(0, n) });
    }
    out.push({ date, slots });
  }
  return out;
}

export async function assertSlotOpen(
  zoneId: number,
  date: string,
  slot: string,
  opts: { excludeBookingId?: number; allowShortNotice?: boolean } = {},
) {
  assertValidDate(date);
  const today = todayIST();
  if (date < today) throw bad('Date is in the past');

  const slotTimes = await getSetting<string[]>('slot_times');
  if (!slotTimes.includes(slot)) throw bad('Invalid time slot');
  if (slotHasPassed(date, slot)) throw bad('That time slot is already over. Pick a later one.');

  if (date === today && !opts.allowShortNotice) {
    const now = nowTimeIST();
    const [sh, sm] = slot.split('-')[0].split(':').map(Number);
    const [nh, nm] = now.split(':').map(Number);
    if (sh * 60 + sm - (nh * 60 + nm) < 120) {
      throw bad('Same-day bookings require at least 2 hours notice');
    }
  }

  const free = await freeWorkers(zoneId, date, slot, opts.excludeBookingId);
  const pending = await one<any>(
    `SELECT count(*)::int AS c FROM bookings
     WHERE zone_id=$1 AND date=$2 AND slot=$3 AND worker_id IS NULL AND status='booked' AND id <> $4`,
    [zoneId, date, slot, opts.excludeBookingId ?? 0],
  );
  if (free.length - (pending?.c ?? 0) <= 0) throw conflict('Sorry, that slot was just taken. Please pick another.');
}

// ---------------------------------------------------------------------------
// Booking detail with joins – used by all three frontends.
// ---------------------------------------------------------------------------
export async function bookingDetail(id: number) {
  const b = await one<any>(
    `SELECT b.*, st.name AS service_name, st.icon AS service_icon, st.stages, st.checklist, st.code AS service_code,
            s.label AS site_label, s.address, s.pincode, s.system_kw, s.panel_count, s.panel_brand, s.inverter_brand,
            s.roof_type, s.roof_height, s.water_available, s.photos AS site_photos, s.lat, s.lng, s.location_source,
            c.name AS customer_name, c.phone AS customer_phone,
            w.name AS worker_name, w.phone AS worker_phone,
            z.name AS zone_name, p.name AS plan_name
     FROM bookings b
     JOIN service_types st ON st.id=b.service_type_id
     JOIN sites s ON s.id=b.site_id
     JOIN users c ON c.id=b.customer_id
     LEFT JOIN users w ON w.id=b.worker_id
     LEFT JOIN zones z ON z.id=b.zone_id
     LEFT JOIN subscriptions sub ON sub.id=b.subscription_id
     LEFT JOIN amc_plans p ON p.id=sub.plan_id
     WHERE b.id=$1`,
    [id],
  );
  if (!b) throw notFound('Booking not found');
  b.events = await q(`SELECT * FROM booking_events WHERE booking_id=$1 ORDER BY at`, [id]);
  b.issues = await q(`SELECT * FROM issues WHERE booking_id=$1 ORDER BY created_at`, [id]);
  b.payments = await q(`SELECT * FROM payments WHERE booking_id=$1 ORDER BY created_at`, [id]);
  if (b.payments.length) await issueInvoices().catch((e) => console.error('[invoice]', e?.message));
  b.invoices = await q(`SELECT id, number, amount, issued_at FROM invoices WHERE booking_id=$1 ORDER BY id`, [id]);
  b.paid_amount = b.payments.filter((p: any) => p.status === 'success').reduce((a: number, p: any) => a + p.amount, 0);
  return b;
}

export const BOOKING_LIST_SQL = `
  SELECT b.id, b.code, b.date, b.slot, b.status, b.due_date, b.visit_no, b.final_amount, b.estimate_min, b.estimate_max,
         b.payment_mode, b.payment_status, b.rating, b.worker_id, b.customer_id, b.zone_id, b.is_redo, b.subscription_id,
         b.created_at, b.submitted_at, b.completed_at,
         st.name AS service_name, st.icon AS service_icon, st.code AS service_code, s.address, s.pincode, s.panel_count, s.system_kw, s.label AS site_label,
         c.name AS customer_name, c.phone AS customer_phone, w.name AS worker_name, z.name AS zone_name
  FROM bookings b
  JOIN service_types st ON st.id=b.service_type_id
  JOIN sites s ON s.id=b.site_id
  JOIN users c ON c.id=b.customer_id
  LEFT JOIN users w ON w.id=b.worker_id
  LEFT JOIN zones z ON z.id=b.zone_id`;

/** Atomically generates the next unique DSxxxx booking code from a PostgreSQL sequence. */
export async function newBookingCode() {
  const r = await one<{ n: string | number }>(`SELECT nextval('booking_code_seq') AS n`);
  return 'DS' + String(r!.n);
}

/** DB-only booking completion helper safe to call inside `tx()`. */
export async function completeBookingTx(id: number, by: 'customer' | 'admin' | 'auto', note?: string) {
  await q(`UPDATE bookings SET status='completed', completed_at=now(), completed_by=$2 WHERE id=$1`, [id, by]);
  await addEvent(id, 'completed', by, note ?? (by === 'auto' ? 'Auto-completed (no response from customer)' : undefined));
  return one<{ customer_id: number; worker_id: number | null; code: string }>(
    `SELECT customer_id, worker_id, code FROM bookings WHERE id=$1`,
    [id],
  );
}

export async function notifyBookingCompleted(
  b: { customer_id: number; worker_id: number | null; code: string } | null,
  by: 'customer' | 'admin' | 'auto',
) {
  if (!b) return;
  await notify(b.customer_id, ['push', 'whatsapp'], 'Service completed ✅', `Booking ${b.code} is complete. Thank you for choosing Dr Solar!`);
  if (b.worker_id) await notify(b.worker_id, ['push'], 'Job closed', `${b.code} marked completed (${by}).`);
}

/** Marks a booking completed (customer / admin / auto) atomically, then notifies. */
export async function completeBooking(id: number, by: 'customer' | 'admin' | 'auto') {
  const b = await tx(() => completeBookingTx(id, by));
  await notifyBookingCompleted(b, by);
}

/**
 * Watches bookings nobody has been assigned to (runs every minute):
 * - 3 hours before the slot starts: alerts the office once.
 * - after the slot is over: tells the customer to pick a new time and alerts the office, once per slot.
 */
export async function runSlotWatch(now = new Date()) {
  const rows = await q<any>(
    `SELECT id, code, date, slot, customer_id, missed_alert_for, soon_alert_for FROM bookings
      WHERE status='booked' AND worker_id IS NULL AND date IS NOT NULL AND slot IS NOT NULL AND date <= $1`,
    [todayIST()],
  );
  let missed = 0;
  for (const b of rows) {
    const key = `${b.date} ${b.slot}`;
    if (slotHasPassed(b.date, b.slot, now)) {
      if (b.missed_alert_for === key) continue;
      await q(`UPDATE bookings SET missed_alert_for=$2 WHERE id=$1`, [b.id, key]);
      await notify(b.customer_id, ['push', 'whatsapp'], 'Sorry, we missed your slot', `We could not send a technician for ${b.code} on ${b.date} (${b.slot}). Please pick a new time in the app.`);
      await notifyAdmin('Slot missed – reschedule', `${b.code} (${b.date} ${b.slot}) had no technician. Reschedule it before assigning.`);
      missed++;
    } else if (b.soon_alert_for !== key) {
      const start = Date.parse(`${b.date}T${String(b.slot).split('-')[0]}:00+05:30`);
      if (start - now.getTime() > 3 * 3600_000) continue;
      await q(`UPDATE bookings SET soon_alert_for=$2 WHERE id=$1`, [b.id, key]);
      await notifyAdmin('Technician needed soon', `${b.code} is due today ${b.slot} and nobody is assigned yet.`);
    }
  }
  return missed;
}

/** The promotional space shown to customers after payment and before the rating. Null when switched off. */
export async function sponsorConfig() {
  const s = async (k: string) => String((await getSetting<string>(k)) ?? '').trim();
  const name = await s('sponsor_name');
  if (!name) return null;
  const phone = (await s('sponsor_phone')).replace(/[^\d+]/g, '');
  const url = await s('sponsor_url');
  return { name, text: await s('sponsor_text'), phone: phone || null, url: /^https?:\/\//i.test(url) ? url : null };
}

export async function runAutoComplete() {
  const hours = await getSetting<number>('auto_complete_hours');
  const due = await q<any>(
    `SELECT id FROM bookings WHERE status='work_submitted' AND submitted_at < now() - ($1 || ' hours')::interval`,
    [String(hours)],
  );
  for (const b of due) await completeBooking(b.id, 'auto');
  if (due.length) console.log(`[auto-complete] closed ${due.length} booking(s)`);
}
