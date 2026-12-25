import { Router, type RequestHandler } from 'express';
import { q, one, tx, lockZoneDate, json, todayIST, getSetting } from '../db.js';
import {
  h, bad, notFound, conflict, auth, notify, setStatus, addEvent, bookingDetail, BOOKING_LIST_SQL,
  freeWorkers, assertWorkerCanTakeBooking, assertSlotOpen, assertValidDate,
  completeBookingTx, notifyBookingCompleted, parsePagination, sendPaginated, slotAvailability, HttpError, notifyAdmin, slotHasPassed,
} from '../lib.js';
import { amountDue, createBooking } from './customer.js';
import { hashPassword, verifyPassword } from '../security.js';
import { refundPayment } from '../payments.js';
import { deleteCustomerAccount } from '../accountDeletion.js';
import { invoiceById, invoiceHtml, issueInvoices } from '../invoices.js';
import { DEFAULT_CANCELLATION, DEFAULT_TERMS, isValidGstin } from '../business.js';
import { pushToAdmins, saveWebPush, webPushPublicKey } from '../webPush.js';
import { dataSummary, streamDataExport, streamPhotosExport, emptyPhotos, flushActivity } from '../dataTools.js';
import {
  partnerSummary, leadRows, plantRows, withdrawalRows, toCsv, LEAD_COLUMNS, PLANT_COLUMNS, WITHDRAWAL_COLUMNS,
} from '../partner.js';

export const adminRouter = Router();
adminRouter.use(auth('admin'));

// ---------------- overview ----------------
adminRouter.get(
  '/overview',
  h(async () => {
    const today = todayIST();
    const counts = await one<any>(
      `SELECT
        count(*) FILTER (WHERE date=$1 AND status<>'cancelled')::int AS today_jobs,
        count(*) FILTER (WHERE status='booked' AND worker_id IS NULL)::int AS unassigned,
        count(*) FILTER (WHERE status='quote_pending')::int AS quotes_pending,
        count(*) FILTER (WHERE status IN ('on_the_way','started','in_progress','quote_pending'))::int AS live_jobs,
        count(*) FILTER (WHERE status='work_submitted')::int AS awaiting_review,
        count(*) FILTER (WHERE status='completed')::int AS completed,
        round(avg(rating)::numeric,1) AS avg_rating
       FROM bookings`,
      [today],
    );
    const money = await one<any>(
      `SELECT COALESCE(sum(amount),0)::int AS total,
              COALESCE(sum(amount) FILTER (WHERE created_at > date_trunc('month', now())),0)::int AS this_month,
              COALESCE(sum(amount) FILTER (WHERE method IN ('cash','upi') AND NOT settled),0)::int AS cash_with_workers
       FROM payments WHERE status='success'`,
    );
    const openIssues = await one<any>(`SELECT count(*)::int AS c FROM issues WHERE status='open'`);
    const lowRatings = await q(
      `${BOOKING_LIST_SQL} WHERE b.rating IS NOT NULL AND b.rating <= $1 ORDER BY b.completed_at DESC LIMIT 5`,
      [await getSetting('low_rating_threshold')],
    );
    const todayList = await q(`${BOOKING_LIST_SQL} WHERE b.date=$1 AND b.status<>'cancelled' ORDER BY b.slot`, [today]);
    const unassignedList = await q(`${BOOKING_LIST_SQL} WHERE b.status='booked' AND b.worker_id IS NULL ORDER BY b.date, b.slot LIMIT 10`);
    const activeAmc = await one<any>(`SELECT count(*)::int AS c FROM subscriptions WHERE status='active'`);
    const customers = await one<any>(`SELECT count(*)::int AS c FROM users WHERE role='customer'`);
    const alerts = await q(`SELECT * FROM messages WHERE "to"='admin' ORDER BY id DESC LIMIT 8`);
    return { ...counts, ...money, open_issues: openIssues?.c, low_ratings: lowRatings, today: todayList, unassigned_list: unassignedList, active_amc: activeAmc?.c, customers: customers?.c, alerts };
  }),
);

// ---------------- bookings ----------------
adminRouter.get(
  '/bookings',
  h(async (req, res) => {
    const pg = parsePagination(req, 100, 300);
    const cond: string[] = [];
    const params: any[] = [];
    const add = (sql: string, v: any) => {
      params.push(v);
      cond.push(sql.replace('?', '$' + params.length));
    };
    if (req.query.status) {
      const s = String(req.query.status);
      if (s === 'unassigned') cond.push(`b.status='booked' AND b.worker_id IS NULL`);
      else if (s === 'live') cond.push(`b.status IN ('assigned','on_the_way','started','quote_pending','in_progress')`);
      else add('b.status=?', s);
    }
    if (req.query.date) add('b.date=?', req.query.date);
    if (req.query.from) add('b.date>=?', req.query.from);
    if (req.query.to) add('b.date<=?', req.query.to);
    if (req.query.workerId) add('b.worker_id=?', Number(req.query.workerId));
    if (req.query.q) {
      const idx = params.length + 1;
      params.push(`%${req.query.q}%`);
      cond.push(`(b.code ILIKE $${idx} OR c.name ILIKE $${idx} OR c.phone ILIKE $${idx} OR s.address ILIKE $${idx})`);
    }
    const where = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
    const totalRow = await one<{ c: number }>(
      `SELECT count(*)::int AS c FROM bookings b JOIN users c ON c.id=b.customer_id JOIN sites s ON s.id=b.site_id ${where}`,
      params,
    );
    const items = await q(
      `${BOOKING_LIST_SQL} ${where} ORDER BY b.date DESC NULLS LAST, b.slot, b.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pg.limit, pg.offset],
    );
    return sendPaginated(res, items, totalRow?.c ?? 0, pg);
  }),
);

adminRouter.get(
  '/bookings/:id',
  h(async (req) => {
    const b = await bookingDetail(Number(req.params.id));
    return { ...b, amount_due: await amountDue(b) };
  }),
);

adminRouter.get(
  '/bookings/:id/available-workers',
  h(async (req) => {
    const b = await one<any>(`SELECT * FROM bookings WHERE id=$1`, [req.params.id]);
    if (!b) throw notFound();
    if (!b.date || !b.slot) return { free: [], all: [] };
    if (slotHasPassed(b.date, b.slot)) return { free: [], all: [], slot_passed: true };
    const free = await freeWorkers(b.zone_id, b.date, b.slot, b.id);
    const all = await q(`SELECT id, name, phone, zone_ids FROM users WHERE role='worker' AND active ORDER BY name`);
    return { free, all };
  }),
);

adminRouter.post(
  '/bookings/:id/assign',
  h(async (req) => {
    const workerId = Number(req.body.workerId);
    if (!Number.isInteger(workerId) || workerId <= 0) throw bad('Pick a technician');

    const { b, w } = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!cur) throw notFound('Booking not found');
      if (!['booked', 'assigned', 'on_the_way'].includes(cur.status)) throw bad('Cannot assign at this stage');
      if (!cur.date || !cur.slot) throw bad('Booking has no scheduled date/slot');

      await lockZoneDate(cur.zone_id, cur.date);
      const worker = await one<any>(`SELECT * FROM users WHERE id=$1 AND role='worker' AND deleted_at IS NULL`, [workerId]);
      if (!worker) throw bad('Pick a technician');
      await assertWorkerCanTakeBooking(worker, cur);

      await q(`UPDATE bookings SET worker_id=$2 WHERE id=$1`, [cur.id, worker.id]);
      await setStatus(cur.id, 'assigned', 'admin', `Assigned to ${worker.name}`);
      return { b: cur, w: worker };
    });

    const detail = await bookingDetail(b.id);
    await notify(w.id, ['push', 'whatsapp'], 'New job assigned 🔧', `${detail.code} – ${detail.service_name} on ${detail.date} ${detail.slot} at ${detail.address}`);
    await notify(detail.customer_id, ['push', 'whatsapp'], 'Technician assigned', `${w.name} (${w.phone}) will handle ${detail.code} on ${detail.date} ${detail.slot}.`);
    return detail;
  }),
);

// Final price and extras are set by the office (technicians cannot quote). The customer approves them in the app.
adminRouter.post(
  '/bookings/:id/price',
  h(async (req) => {
    const items = (Array.isArray(req.body?.items) ? req.body.items : [])
      .map((i: any) => ({ label: String(i?.label || '').trim().slice(0, 120), amount: Math.round(Number(i?.amount) || 0) }))
      .filter((i: any) => i.label && i.amount > 0);
    if (!items.length) throw bad('Add at least one line with a name and an amount');
    if (items.length > 30) throw bad('Too many lines');
    const total = items.reduce((a: number, i: any) => a + i.amount, 0);
    if (total > 10_000_000) throw bad('Total is too large');

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!cur) throw notFound('Booking not found');
      if (cur.status === 'cancelled') throw bad('This booking is cancelled');
      if (cur.payment_status === 'paid' && cur.quote_status === 'approved') throw bad('This booking is already paid in full');
      await q(`UPDATE bookings SET quote_items=$2, final_amount=$3, quote_status='pending' WHERE id=$1`, [cur.id, json(items), total]);
      await addEvent(cur.id, cur.status, 'admin', `Final price set: ₹${total} – waiting for customer approval`);
      return cur;
    });

    const isAmc = b.payment_mode === 'amc';
    await notify(
      b.customer_id,
      ['push', 'whatsapp'],
      isAmc ? 'Please approve extra charges' : 'Please approve the final price',
      `${b.code}: ${isAmc ? 'extra charges' : 'final price'} ₹${total}. Open the app to approve.`,
    );
    return bookingDetail(b.id);
  }),
);

adminRouter.post(
  '/bookings/:id/reschedule',
  h(async (req) => {
    const { date, slot } = req.body;
    if (!date || !slot) throw bad('Date and slot required');
    assertValidDate(date);

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!cur) throw notFound('Booking not found');
      if (['completed', 'cancelled'].includes(cur.status)) throw bad('Cannot reschedule a completed or cancelled booking');
      // Once the work is done, moving the date would turn this job into a second work order.
      if (['work_submitted', 'issue_raised'].includes(cur.status)) {
        throw bad('The work on this job is already done. For a complaint, use "Book free redo" instead of rescheduling.');
      }
      if (['started', 'quote_pending', 'in_progress'].includes(cur.status)) {
        throw bad('The technician has already started this job, so it cannot be rescheduled.');
      }

      await lockZoneDate(cur.zone_id, date);
      await assertSlotOpen(cur.zone_id, date, slot, { excludeBookingId: cur.id, allowShortNotice: true });
      await q(`UPDATE bookings SET date=$2, slot=$3, worker_id=NULL WHERE id=$1`, [cur.id, date, slot]);
      await setStatus(cur.id, 'booked', 'admin', `Rescheduled to ${date} ${slot}`);
      return cur;
    });

    await notify(b.customer_id, ['push', 'whatsapp', 'sms'], 'Booking rescheduled', `${b.code} moved to ${date} (${slot}).`);
    if (b.worker_id) await notify(b.worker_id, ['push'], 'Job removed', `${b.code} was rescheduled and unassigned from you.`);
    return bookingDetail(b.id);
  }),
);

adminRouter.post(
  '/bookings/:id/cancel',
  h(async (req) => {
    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!cur) throw notFound('Booking not found');
      if (cur.status === 'completed') throw bad('Cannot cancel a completed booking');
      if (cur.status === 'cancelled') throw bad('Booking is already cancelled');
      await setStatus(cur.id, 'cancelled', 'admin', req.body.reason);
      return cur;
    });

    await notify(b.customer_id, ['push', 'sms'], 'Booking cancelled', `${b.code} was cancelled. ${req.body.reason || ''}`);
    if (b.worker_id) await notify(b.worker_id, ['push'], 'Job cancelled', `${b.code} was cancelled.`);
    return bookingDetail(b.id);
  }),
);

adminRouter.post(
  '/bookings/:id/complete',
  h(async (req) => {
    const completedRow = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!cur) throw notFound('Booking not found');
      if (cur.status === 'completed') throw bad('Already completed');
      if (cur.status === 'cancelled') throw bad('Booking is cancelled');
      const submitted = ['work_submitted', 'issue_raised'].includes(cur.status);
      if (!submitted && !req.body?.force) {
        throw bad('The technician has not submitted this job yet (no after photos / checklist). Confirm to complete it anyway.');
      }
      const note = !submitted ? 'Completed by admin before the technician submitted the work' : undefined;
      return completeBookingTx(cur.id, 'admin', note);
    });

    await notifyBookingCompleted(completedRow, 'admin');
    return bookingDetail(Number(req.params.id));
  }),
);

adminRouter.get('/slots', h(async (req) => slotAvailability(Number(req.query.zoneId))));

// ---------------- workers ----------------
adminRouter.get(
  '/workers',
  h(async () =>
    q(`SELECT u.*, (SELECT round(avg(rating)::numeric,1) FROM bookings WHERE worker_id=u.id) AS avg_rating,
              (SELECT count(*)::int FROM bookings WHERE worker_id=u.id AND status='completed') AS jobs_done,
              (SELECT COALESCE(sum(amount),0)::int FROM payments WHERE collected_by=u.id AND NOT settled) AS cash_to_settle
       FROM users u WHERE role='worker' AND deleted_at IS NULL ORDER BY active DESC, name`),
  ),
);

function parseWorkerPayload(b: any) {
  const name = String(b.name || '').trim();
  const phone = String(b.phone || '').replace(/\D/g, '').slice(-10);
  if (!name) throw bad('Technician name is required');
  if (!/^\d{10}$/.test(phone)) throw bad('Valid 10-digit phone number is required');
  const dailyCapacity = Number(b.daily_capacity ?? 4);
  if (!Number.isInteger(dailyCapacity) || dailyCapacity < 1 || dailyCapacity > 20) {
    throw bad('Daily capacity must be an integer between 1 and 20');
  }
  const zoneIds = Array.isArray(b.zone_ids) ? b.zone_ids.map(Number).filter(Number.isInteger) : [];
  const leaveDates = Array.isArray(b.leave_dates) ? b.leave_dates.map(String) : [];
  return [
    name,
    phone,
    json(zoneIds),
    b.work_start || '09:00',
    b.work_end || '18:00',
    dailyCapacity,
    json(leaveDates),
    b.active !== false,
  ];
}

adminRouter.post(
  '/workers',
  h(async (req) =>
    one(
      `INSERT INTO users(role,name,phone,zone_ids,work_start,work_end,daily_capacity,leave_dates,active) VALUES ('worker',$1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      parseWorkerPayload(req.body),
    ),
  ),
);

adminRouter.patch(
  '/workers/:id',
  h(async (req) => {
    const w = await one<any>(`SELECT * FROM users WHERE id=$1 AND role='worker' AND deleted_at IS NULL`, [req.params.id]);
    if (!w) throw notFound();
    return one(
      `UPDATE users SET name=$2,phone=$3,zone_ids=$4,work_start=$5,work_end=$6,daily_capacity=$7,leave_dates=$8,active=$9 WHERE id=$1 RETURNING *`,
      [w.id, ...parseWorkerPayload({ ...w, ...req.body })],
    );
  }),
);

// ---------------- validated catalogue CRUD ----------------
function validateServiceType(b: any) {
  const code = String(b.code || '').trim();
  const name = String(b.name || '').trim();
  if (!code || !/^[a-z0-9_-]{2,40}$/i.test(code)) throw bad('Service code must be 2–40 alphanumeric/underscore/hyphen characters');
  if (!name) throw bad('Service name is required');
  const nums = ['base_min', 'base_max', 'per_panel_min', 'per_panel_max'] as const;
  for (const k of nums) {
    const v = Number(b[k] ?? 0);
    if (!Number.isFinite(v) || v < 0) throw bad(`${k} must be a non-negative number`);
  }
  if (Number(b.base_max ?? 0) < Number(b.base_min ?? 0)) throw bad('base_max cannot be less than base_min');
  if (Number(b.per_panel_max ?? 0) < Number(b.per_panel_min ?? 0)) throw bad('per_panel_max cannot be less than per_panel_min');
  if (b.stages !== undefined && !Array.isArray(b.stages)) throw bad('stages must be an array');
  if (b.checklist !== undefined && !Array.isArray(b.checklist)) throw bad('checklist must be an array');
  return {
    ...b,
    code,
    name,
    base_min: Number(b.base_min ?? 300),
    base_max: Number(b.base_max ?? 500),
    per_panel_min: Number(b.per_panel_min ?? 40),
    per_panel_max: Number(b.per_panel_max ?? 60),
    sort: Number(b.sort ?? 0),
    active: b.active !== false,
  };
}

function validatePlan(b: any) {
  const name = String(b.name || '').trim();
  if (!name) throw bad('Plan name is required');
  const duration = Number(b.duration_months ?? 12);
  if (!Number.isInteger(duration) || duration < 1 || duration > 60) throw bad('duration_months must be an integer between 1 and 60');
  if (!Array.isArray(b.visits) || b.visits.length === 0) throw bad('Plan must include at least one visit entry');
  for (const v of b.visits) {
    if (!Number.isInteger(Number(v?.service_type_id)) || Number(v?.count) < 1) {
      throw bad('Each plan visit must specify a valid service_type_id and count >= 1');
    }
  }
  const basePrice = Number(b.base_price ?? 0);
  const perPanel = Number(b.price_per_panel ?? 0);
  if (!Number.isFinite(basePrice) || basePrice < 0 || !Number.isFinite(perPanel) || perPanel < 0) {
    throw bad('Plan prices must be non-negative numbers');
  }
  return {
    ...b,
    name,
    duration_months: duration,
    base_price: basePrice,
    price_per_panel: perPanel,
    active: b.active !== false,
  };
}

function validateZone(b: any) {
  const name = String(b.name || '').trim();
  if (!name) throw bad('Zone name is required');
  if (b.pincodes !== undefined && !Array.isArray(b.pincodes)) throw bad('pincodes must be an array');
  const pincodes = (b.pincodes || []).map((p: any) => String(p).trim()).filter(Boolean);
  return { ...b, name, pincodes, active: b.active !== false };
}

function crud(
  path: string,
  table: string,
  cols: string[],
  order = 'id',
  jsonCols: string[] = [],
  validate?: (b: any) => any,
) {
  adminRouter.get(`/${path}`, h(async () => q(`SELECT * FROM ${table} WHERE archived_at IS NULL ORDER BY ${order}`)));
  const vals = (b: any) => cols.map((c) => (jsonCols.includes(c) ? json(b[c] ?? []) : b[c] ?? null));
  adminRouter.post(
    `/${path}`,
    h(async (req) => {
      const clean = validate ? validate(req.body || {}) : req.body || {};
      return one(
        `INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
        vals(clean),
      );
    }),
  );
  adminRouter.patch(
    `/${path}/:id`,
    h(async (req) => {
      const cur = await one<any>(`SELECT * FROM ${table} WHERE id=$1`, [req.params.id]);
      if (!cur) throw notFound();
      const merged = { ...cur, ...req.body };
      const clean = validate ? validate(merged) : merged;
      return one(
        `UPDATE ${table} SET ${cols.map((c, i) => `${c}=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`,
        [cur.id, ...vals(clean)],
      );
    }),
  );
}

crud(
  'service-types',
  'service_types',
  ['code', 'name', 'description', 'icon', 'base_min', 'base_max', 'per_panel_min', 'per_panel_max', 'stages', 'checklist', 'sort', 'active'],
  'sort, id',
  ['stages', 'checklist'],
  validateServiceType,
);
crud(
  'plans',
  'amc_plans',
  ['name', 'description', 'duration_months', 'visits', 'price_per_panel', 'base_price', 'active'],
  'id',
  ['visits'],
  validatePlan,
);
crud('zones', 'zones', ['name', 'pincodes', 'active'], 'name', ['pincodes'], validateZone);

// Deletes a customer who asked the office for it (same erasure as "Delete account" in the app). Owner only.
adminRouter.delete(
  '/customers/:id',
  h(async (req) => {
    const me = await one<any>(`SELECT admin_role FROM users WHERE id=$1`, [req.user!.id]);
    if (me?.admin_role !== 'superadmin') throw new HttpError(403, 'Only the owner (superadmin) can delete customers');
    await deleteCustomerAccount(Number(req.params.id), 'web');
    return { result: 'removed', message: 'Customer deleted. Payment records are kept without personal details.' };
  }),
);

// ---------------- delete setup items ----------------
// Items never used are removed. Items that past bookings/payments point to are archived: hidden everywhere
// and switched off, while old records keep their names. Items still in use are refused with a reason.
const OPEN_STATUSES = ['unscheduled', 'booked', 'assigned', 'on_the_way', 'started', 'quote_pending', 'in_progress'];
type DeleteResult = { result: 'removed' | 'archived'; message: string };
const codesOf = (rows: any[]) => rows.map((r) => r.code).filter(Boolean).slice(0, 5).join(', ');

adminRouter.delete(
  '/workers/:id',
  h(async (req): Promise<DeleteResult> =>
    tx(async () => {
      const w = await one<any>(`SELECT * FROM users WHERE id=$1 AND role='worker' AND deleted_at IS NULL FOR UPDATE`, [req.params.id]);
      if (!w) throw notFound('Technician not found');
      const open = await q<any>(`SELECT code FROM bookings WHERE worker_id=$1 AND status = ANY($2::text[]) ORDER BY date`, [w.id, OPEN_STATUSES]);
      if (open.length) throw conflict(`${w.name} still has ${open.length} open job(s) (${codesOf(open)}). Reassign or cancel them first.`);
      const cash = await one<any>(`SELECT COALESCE(sum(amount),0)::int AS due FROM payments WHERE collected_by=$1 AND NOT settled`, [w.id]);
      if (cash.due > 0) throw conflict(`${w.name} still holds ₹${cash.due} collected from customers. Mark it received (settle) first.`);
      const used = await one<any>(
        `SELECT (SELECT count(*)::int FROM bookings WHERE worker_id=$1) + (SELECT count(*)::int FROM payments WHERE collected_by=$1) AS n`,
        [w.id],
      );
      await q(`DELETE FROM device_tokens WHERE user_id=$1`, [w.id]);
      if (used.n > 0) {
        // Keep the name for past jobs; free the phone number so it can be used for a new technician.
        await q(`UPDATE users SET active=false, deleted_at=now(), phone=NULL, zone_ids='[]' WHERE id=$1`, [w.id]);
        return { result: 'archived', message: `${w.name} removed. Past jobs still show their name.` };
      }
      await q(`DELETE FROM users WHERE id=$1`, [w.id]);
      return { result: 'removed', message: `${w.name} deleted.` };
    }),
  ),
);

adminRouter.delete(
  '/service-types/:id',
  h(async (req): Promise<DeleteResult> =>
    tx(async () => {
      const s = await one<any>(`SELECT * FROM service_types WHERE id=$1 AND archived_at IS NULL FOR UPDATE`, [req.params.id]);
      if (!s) throw notFound('Service not found');
      const plans = await q<any>(
        `SELECT name FROM amc_plans WHERE archived_at IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(visits) v WHERE (v->>'service_type_id')::int = $1)`,
        [s.id],
      );
      if (plans.length) throw conflict(`"${s.name}" is part of AMC plan(s): ${plans.map((p) => p.name).join(', ')}. Remove it from those plans first.`);
      const used = await one<any>(`SELECT count(*)::int AS n FROM bookings WHERE service_type_id=$1`, [s.id]);
      if (used.n > 0) {
        await q(`UPDATE service_types SET active=false, archived_at=now() WHERE id=$1`, [s.id]);
        return { result: 'archived', message: `"${s.name}" removed. Customers can't book it; past bookings keep it.` };
      }
      await q(`DELETE FROM service_types WHERE id=$1`, [s.id]);
      return { result: 'removed', message: `"${s.name}" deleted.` };
    }),
  ),
);

adminRouter.delete(
  '/plans/:id',
  h(async (req): Promise<DeleteResult> =>
    tx(async () => {
      const p = await one<any>(`SELECT * FROM amc_plans WHERE id=$1 AND archived_at IS NULL FOR UPDATE`, [req.params.id]);
      if (!p) throw notFound('Plan not found');
      const subs = await one<any>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE status='active')::int AS active FROM subscriptions WHERE plan_id=$1`,
        [p.id],
      );
      if (subs.n > 0) {
        await q(`UPDATE amc_plans SET active=false, archived_at=now() WHERE id=$1`, [p.id]);
        return {
          result: 'archived',
          message: `"${p.name}" removed. New customers can't buy it${subs.active ? `; ${subs.active} existing subscription(s) continue as normal` : ''}.`,
        };
      }
      await q(`DELETE FROM amc_plans WHERE id=$1`, [p.id]);
      return { result: 'removed', message: `"${p.name}" deleted.` };
    }),
  ),
);

adminRouter.delete(
  '/zones/:id',
  h(async (req): Promise<DeleteResult> =>
    tx(async () => {
      const z = await one<any>(`SELECT * FROM zones WHERE id=$1 AND archived_at IS NULL FOR UPDATE`, [req.params.id]);
      if (!z) throw notFound('Zone not found');
      const open = await q<any>(`SELECT code FROM bookings WHERE zone_id=$1 AND status = ANY($2::text[]) ORDER BY date`, [z.id, OPEN_STATUSES]);
      if (open.length) throw conflict(`"${z.name}" has ${open.length} upcoming booking(s) (${codesOf(open)}). Finish or cancel them first.`);
      // Technicians no longer cover this zone.
      await q(
        `UPDATE users SET zone_ids = COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(zone_ids) e WHERE e <> to_jsonb($1::int)), '[]'::jsonb)
          WHERE role='worker' AND zone_ids @> to_jsonb(ARRAY[$1::int])`,
        [z.id],
      );
      const used = await one<any>(
        `SELECT (SELECT count(*)::int FROM bookings WHERE zone_id=$1) + (SELECT count(*)::int FROM sites WHERE zone_id=$1) AS n`,
        [z.id],
      );
      if (used.n > 0) {
        await q(`UPDATE zones SET active=false, archived_at=now() WHERE id=$1`, [z.id]);
        return { result: 'archived', message: `"${z.name}" removed. Customers in these pincodes can no longer book.` };
      }
      await q(`DELETE FROM zones WHERE id=$1`, [z.id]);
      return { result: 'removed', message: `"${z.name}" deleted.` };
    }),
  ),
);

// ---------------- customers ----------------
adminRouter.get(
  '/customers',
  h(async (req, res) => {
    const pg = parsePagination(req, 100, 300);
    const s = req.query.q ? `%${req.query.q}%` : '%';
    const totalRow = await one<{ c: number }>(
      `SELECT count(*)::int AS c FROM users u
       WHERE role='customer' AND u.deleted_at IS NULL AND (COALESCE(u.name,'') ILIKE $1 OR COALESCE(u.phone,'') ILIKE $1 OR COALESCE(u.email,'') ILIKE $1)`,
      [s],
    );
    const items = await q(
      `SELECT u.id, u.name, u.phone, u.email, u.created_at,
              (SELECT count(*)::int FROM sites WHERE customer_id=u.id) AS sites,
              (SELECT count(*)::int FROM bookings WHERE customer_id=u.id AND status<>'cancelled') AS bookings,
              (SELECT count(*)::int FROM subscriptions WHERE customer_id=u.id AND status='active') AS amc,
              (SELECT COALESCE(sum(amount),0)::int FROM payments WHERE customer_id=u.id) AS spent
       FROM users u WHERE role='customer' AND u.deleted_at IS NULL AND (COALESCE(u.name,'') ILIKE $1 OR COALESCE(u.phone,'') ILIKE $1 OR COALESCE(u.email,'') ILIKE $1)
       ORDER BY u.id DESC LIMIT $2 OFFSET $3`,
      [s, pg.limit, pg.offset],
    );
    return sendPaginated(res, items, totalRow?.c ?? 0, pg);
  }),
);
adminRouter.get(
  '/customers/:id',
  h(async (req) => {
    const u = await one<any>(`SELECT id, name, phone, email, created_at FROM users WHERE id=$1 AND role='customer'`, [req.params.id]);
    if (!u) throw notFound();
    u.sites = await q(`SELECT s.*, z.name AS zone_name FROM sites s LEFT JOIN zones z ON z.id=s.zone_id WHERE customer_id=$1`, [u.id]);
    u.bookings = await q(`${BOOKING_LIST_SQL} WHERE b.customer_id=$1 ORDER BY b.date DESC NULLS LAST`, [u.id]);
    u.subscriptions = await q(`SELECT sub.*, p.name AS plan_name FROM subscriptions sub JOIN amc_plans p ON p.id=sub.plan_id WHERE customer_id=$1`, [u.id]);
    u.payments = await q(`SELECT * FROM payments WHERE customer_id=$1 ORDER BY id DESC`, [u.id]);
    return u;
  }),
);

adminRouter.get(
  '/subscriptions',
  h(async () =>
    q(`SELECT sub.*, p.name AS plan_name, c.name AS customer_name, c.phone AS customer_phone, s.address,
              (SELECT count(*)::int FROM bookings WHERE subscription_id=sub.id AND status='completed') AS visits_done,
              (SELECT count(*)::int FROM bookings WHERE subscription_id=sub.id AND status<>'cancelled') AS visits_total
       FROM subscriptions sub JOIN amc_plans p ON p.id=sub.plan_id JOIN users c ON c.id=sub.customer_id JOIN sites s ON s.id=sub.site_id
       ORDER BY sub.id DESC`),
  ),
);

// ---------------- payments ----------------
adminRouter.get(
  '/payments',
  h(async (req, res) => {
    const pg = parsePagination(req, 100, 500);
    const totalRow = await one<{ c: number }>(`SELECT count(*)::int AS c FROM payments`);
    const items = await q(
      `SELECT p.*, b.code, c.name AS customer_name, w.name AS collected_by_name, pl.name AS plan_name
       FROM payments p LEFT JOIN bookings b ON b.id=p.booking_id JOIN users c ON c.id=p.customer_id
       LEFT JOIN users w ON w.id=p.collected_by LEFT JOIN subscriptions s ON s.id=p.subscription_id LEFT JOIN amc_plans pl ON pl.id=s.plan_id
       ORDER BY p.id DESC LIMIT $1 OFFSET $2`,
      [pg.limit, pg.offset],
    );
    return sendPaginated(res, items, totalRow?.c ?? 0, pg);
  }),
);
adminRouter.post(
  '/workers/:id/settle',
  h(async (req) => {
    const r = await one<any>(
      `WITH u AS (UPDATE payments SET settled=true WHERE collected_by=$1 AND NOT settled RETURNING amount) SELECT COALESCE(sum(amount),0)::int AS amount FROM u`,
      [req.params.id],
    );
    await notify(Number(req.params.id), ['push'], 'Cash settled', `Admin received ₹${r?.amount ?? 0} from you. Thanks!`);
    return r;
  }),
);

adminRouter.post(
  '/payments/:id/refund',
  h(async (req) => refundPayment(Number(req.params.id), req.body?.reason ? String(req.body.reason) : undefined)),
);

// ---------------- issues ----------------
adminRouter.get(
  '/issues',
  h(async () =>
    q(`SELECT i.*, b.code, b.date, b.slot, b.zone_id, st.name AS service_name, c.name AS customer_name, c.phone AS customer_phone, w.name AS worker_name, b.rating
       FROM issues i JOIN bookings b ON b.id=i.booking_id JOIN service_types st ON st.id=b.service_type_id
       JOIN users c ON c.id=i.customer_id LEFT JOIN users w ON w.id=b.worker_id
       ORDER BY (i.status='open') DESC, i.id DESC`),
  ),
);

adminRouter.post(
  '/issues/:id/resolve',
  h(async (req) => {
    const { i, b, completedRow } = await tx(async () => {
      const issue = await one<any>(`SELECT * FROM issues WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!issue) throw notFound();
      if (issue.status !== 'open') throw conflict('This issue is already closed');
      await q(`UPDATE issues SET status='resolved', admin_note=$2 WHERE id=$1`, [issue.id, req.body.note || null]);
      const booking = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [issue.booking_id]);
      let completed: { customer_id: number; worker_id: number | null; code: string } | null = null;
      if (booking.status === 'issue_raised') {
        completed = await completeBookingTx(booking.id, 'admin');
      }
      return { i: issue, b: booking, completedRow: completed };
    });

    if (completedRow) await notifyBookingCompleted(completedRow, 'admin');
    await notify(i.customer_id, ['push', 'whatsapp'], 'Issue resolved', `Your complaint on ${b.code} is resolved. ${req.body.note || ''}`);
    return { ok: true };
  }),
);

adminRouter.post(
  '/issues/:id/redo',
  h(async (req) => {
    const { date, slot } = req.body;
    if (!date || !slot) throw bad('Pick date and slot for the redo visit');
    assertValidDate(date);

    const { orig, redo, completedRow } = await tx(async () => {
      const issue = await one<any>(`SELECT * FROM issues WHERE id=$1 FOR UPDATE`, [req.params.id]);
      if (!issue) throw notFound();
      if (issue.status === 'redo_scheduled') throw conflict('A redo visit is already scheduled for this issue');
      const original = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [issue.booking_id]);
      // One work order per complaint: never a second redo for the same job.
      const existingRedo = await one<any>(
        `SELECT code FROM bookings WHERE parent_booking_id=$1 AND is_redo AND status<>'cancelled' LIMIT 1`,
        [original.id],
      );
      if (existingRedo) throw conflict(`A free redo (${existingRedo.code}) already exists for this job`);
      const site = await one<any>(`SELECT * FROM sites WHERE id=$1`, [original.site_id]);

      await lockZoneDate(site.zone_id, date);
      await assertSlotOpen(site.zone_id, date, slot, { allowShortNotice: true });

      const createdRedo = await createBooking({
        customerId: original.customer_id,
        site,
        serviceTypeId: original.service_type_id,
        date,
        slot,
        paymentMode: 'later',
        isRedo: true,
        parentId: original.id,
        actor: 'admin',
      });
      await q(`UPDATE issues SET status='redo_scheduled', redo_booking_id=$2, admin_note=$3 WHERE id=$1`, [
        issue.id, createdRedo.id, req.body.note || null,
      ]);
      let completed: { customer_id: number; worker_id: number | null; code: string } | null = null;
      if (original.status === 'issue_raised') {
        completed = await completeBookingTx(original.id, 'admin');
      }
      return { orig: original, redo: createdRedo, completedRow: completed };
    });

    if (completedRow) await notifyBookingCompleted(completedRow, 'admin');
    await notify(orig.customer_id, ['push', 'whatsapp', 'sms'], 'Free redo visit booked', `We'll redo ${orig.code} on ${date} (${slot}) at no cost. New booking ${redo.code}.`);
    return bookingDetail(redo.id);
  }),
);

// ---------------- admin accounts ----------------
adminRouter.get(
  '/admins',
  h(async () => q(`SELECT id, name, email, admin_role, active, created_at FROM users WHERE role='admin' ORDER BY id`)),
);

adminRouter.post(
  '/admins',
  h(async (req) => {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const adminRole = req.body.admin_role === 'ops' ? 'ops' : 'superadmin';
    if (!name) throw bad('Admin name is required');
    if (!/^\S+@\S+\.\S+$/.test(email)) throw bad('Valid email is required');
    if (password.length < 10) throw bad('Password must be at least 10 characters');
    const hashed = hashPassword(password);
    return one(
      `INSERT INTO users(role, name, email, password_hash, admin_role, active)
       VALUES ('admin', $1, $2, $3, $4, true)
       RETURNING id, name, email, admin_role, active, created_at`,
      [name, email, hashed, adminRole],
    );
  }),
);

adminRouter.post(
  '/me/password',
  h(async (req) => {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (newPassword.length < 10) throw bad('New password must be at least 10 characters');
    const me = await one<any>(`SELECT id, password_hash FROM users WHERE id=$1 AND role='admin'`, [req.user!.id]);
    if (!me || !verifyPassword(currentPassword, me.password_hash)) {
      throw bad('Current password is incorrect');
    }
    await q(`UPDATE users SET password_hash=$2 WHERE id=$1`, [me.id, hashPassword(newPassword)]);
    return { ok: true };
  }),
);

// ---------------- partner data (superadmin only) ----------------
// Customer contact data leaves the system here, so only superadmins can see or download it.
const superadminOnly: RequestHandler = (req, _res, next) => {
  one<any>(`SELECT admin_role FROM users WHERE id=$1 AND role='admin' AND active`, [req.user!.id])
    .then((a) => next(a?.admin_role === 'superadmin' ? undefined : new HttpError(403, 'Only the owner (superadmin) can open this page')))
    .catch(next);
};

adminRouter.get(
  '/partner/summary',
  superadminOnly,
  h(async () => partnerSummary()),
);

const EXPORTS = {
  leads: { rows: leadRows, columns: LEAD_COLUMNS, file: 'leads-opted-in' },
  plants: { rows: plantRows, columns: PLANT_COLUMNS, file: 'plants-anonymous' },
  withdrawals: { rows: withdrawalRows, columns: WITHDRAWAL_COLUMNS, file: 'remove-these' },
} as const;

adminRouter.get(
  '/partner/export/:kind',
  superadminOnly,
  h(async (req, res) => {
    const kind = String(req.params.kind) as keyof typeof EXPORTS;
    const ex = EXPORTS[kind];
    if (!ex) throw notFound('Unknown export');
    const rows = await ex.rows();
    await notifyAdmin('Partner data exported', `${ex.file}: ${rows.length} rows (admin #${req.user!.id})`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="dr-solar-${ex.file}-${todayIST()}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv(rows, [...ex.columns]));
  }),
);

adminRouter.get('/policy-defaults', h(async () => ({ terms: DEFAULT_TERMS, cancellation: DEFAULT_CANCELLATION })));

// ---------------- invoices ----------------
adminRouter.get(
  '/invoices',
  h(async (req, res) => {
    await issueInvoices();
    const pg = parsePagination(req, 100, 300);
    const s = req.query.q ? `%${req.query.q}%` : '%';
    const where = `(i.number ILIKE $1 OR i.snapshot->'buyer'->>'name' ILIKE $1 OR i.snapshot->'buyer'->>'phone' ILIKE $1 OR i.snapshot->>'ref' ILIKE $1)`;
    const total = await one<any>(`SELECT count(*)::int AS c FROM invoices i WHERE ${where}`, [s]);
    const items = await q(
      `SELECT i.id, i.number, i.amount, i.issued_at, i.booking_id, i.snapshot->'buyer' AS buyer, i.snapshot->>'ref' AS ref, i.snapshot->'tax' AS tax, p.method, p.status AS payment_status
         FROM invoices i JOIN payments p ON p.id=i.payment_id WHERE ${where} ORDER BY i.id DESC LIMIT $2 OFFSET $3`,
      [s, pg.limit, pg.offset],
    );
    return sendPaginated(res, items, total?.c ?? 0, pg);
  }),
);
adminRouter.get(
  '/invoices/:id',
  h(async (req) => {
    const inv = await invoiceById(Number(req.params.id));
    if (!inv) throw notFound('Invoice not found');
    return { id: inv.id, number: inv.number, buyer: inv.snapshot.buyer, html: invoiceHtml(inv) };
  }),
);
// Only the "Bill to" block can be corrected (e.g. a company name and GST number); amounts and number are fixed.
adminRouter.patch(
  '/invoices/:id/buyer',
  h(async (req) => {
    const inv = await invoiceById(Number(req.params.id));
    if (!inv) throw notFound('Invoice not found');
    const f = (k: string, max: number) => String(req.body?.[k] ?? inv.snapshot.buyer[k] ?? '').trim().slice(0, max);
    const buyer = { name: f('name', 150), phone: f('phone', 20), address: f('address', 400), gstin: f('gstin', 15).toUpperCase() };
    if (!buyer.name) throw bad('Name is required');
    if (buyer.gstin && !isValidGstin(buyer.gstin)) throw bad('That GST number is not valid. Check it with the customer.');
    await q(`UPDATE invoices SET snapshot = jsonb_set(snapshot, '{buyer}', $2::jsonb) WHERE id=$1`, [inv.id, json(buyer)]);
    return { ok: true };
  }),
);

// ---------------- dashboard browser alerts ----------------
adminRouter.get('/push/key', h(async () => ({ key: await webPushPublicKey() })));
adminRouter.post(
  '/push/subscribe',
  h(async (req) => {
    const s = req.body;
    if (!/^https:\/\//.test(String(s?.endpoint)) || !s?.keys?.p256dh || !s?.keys?.auth) throw bad('Invalid browser subscription');
    await saveWebPush(req.user!.id, s);
    await pushToAdmins('Alerts are on', 'New bookings, missed slots and problems will appear here.');
    return { ok: true };
  }),
);
adminRouter.post(
  '/push/unsubscribe',
  h(async (req) => {
    await q(`DELETE FROM web_push_subscriptions WHERE endpoint=$1 AND user_id=$2`, [String(req.body?.endpoint || ''), req.user!.id]);
    return { ok: true };
  }),
);

// ---------------- data tools (superadmin only) ----------------
adminRouter.get('/data/summary', superadminOnly, h(async () => dataSummary()));
adminRouter.get(
  '/data/export',
  superadminOnly,
  h(async (_req, res) => {
    await streamDataExport(res);
  }),
);
adminRouter.get(
  '/data/photos',
  superadminOnly,
  h(async (_req, res) => {
    await streamPhotosExport(res);
  }),
);
adminRouter.post(
  '/data/empty-photos',
  superadminOnly,
  h(async (req) => {
    if (req.body?.confirm !== 'DELETE PHOTOS') throw bad('Type DELETE PHOTOS to confirm');
    const r = await emptyPhotos();
    await notifyAdmin('Photos deleted', `${r.photosDeleted} photos deleted by admin #${req.user!.id}`);
    return r;
  }),
);
adminRouter.post(
  '/data/flush',
  superadminOnly,
  h(async (req) => {
    if (req.body?.confirm !== 'DELETE ALL DATA') throw bad('Type DELETE ALL DATA to confirm');
    const r = await flushActivity();
    await notifyAdmin('All activity data deleted', `Flush by admin #${req.user!.id}: ${r.customersDeleted} customers, ${r.bookingsDeleted} bookings, ${r.photosDeleted} photos`);
    return r;
  }),
);

// ---------------- settings & outbox ----------------
adminRouter.get('/settings', h(async () => Object.fromEntries((await q<any>(`SELECT key, value FROM settings`)).map((r) => [r.key, r.value]))));
adminRouter.put(
  '/settings',
  h(async (req) => {
    // The partner and promotional-space settings are the owner's agreements: only a superadmin may change them.
    // So are the legal identity, tax numbers and policies.
    const b = req.body || {};
    const owned = Object.entries(b).filter(([k]) => /^(partner|sponsor|legal|invoice|terms|cancellation|grievance|support_email)/.test(k));
    if (b.invoice_gstin) {
      b.invoice_gstin = String(b.invoice_gstin).trim().toUpperCase();
      if (!isValidGstin(b.invoice_gstin)) throw bad('That GST number is not valid. Check it against the GST certificate.');
    }
    if (b.invoice_gst_rate !== undefined && !(Number(b.invoice_gst_rate) >= 0 && Number(b.invoice_gst_rate) <= 40)) throw bad('GST rate must be between 0 and 40');
    if (b.invoice_prefix !== undefined && !/^[A-Za-z0-9-]{1,4}$/.test(String(b.invoice_prefix))) throw bad('Invoice prefix must be 1 to 4 letters or numbers');
    if (b.support_email && !/^\S+@\S+\.\S+$/.test(String(b.support_email))) throw bad('Enter a valid support email');
    for (const k of ['terms_text', 'cancellation_text']) if (String(b[k] ?? '').length > 30_000) throw bad('That policy text is too long');
    if (owned.length) {
      const me = await one<any>(`SELECT admin_role FROM users WHERE id=$1`, [req.user!.id]);
      if (me?.admin_role !== 'superadmin') {
        for (const [k, v] of owned) {
          if (json(await getSetting(k)) !== json(v)) throw new HttpError(403, 'Only the owner (superadmin) can change business, invoice, policy, partner and promotion settings');
        }
      }
    }
    await tx(async () => {
      for (const [k, v] of Object.entries(req.body || {})) {
        await q(`INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, json(v)]);
      }
    });
    return { ok: true };
  }),
);
adminRouter.get(
  '/outbox',
  h(async (req, res) => {
    const pg = parsePagination(req, 100, 300);
    const ch = req.query.channel ? String(req.query.channel) : null;
    const totalRow = await one<{ c: number }>(
      `SELECT count(*)::int AS c FROM messages m WHERE ($1::text IS NULL OR m.channel=$1)`,
      [ch],
    );
    const items = await q(
      `SELECT m.*, u.name AS user_name, u.role AS user_role FROM messages m LEFT JOIN users u ON u.id=m.user_id
       WHERE ($1::text IS NULL OR m.channel=$1) ORDER BY m.id DESC LIMIT $2 OFFSET $3`,
      [ch, pg.limit, pg.offset],
    );
    return sendPaginated(res, items, totalRow?.c ?? 0, pg);
  }),
);
