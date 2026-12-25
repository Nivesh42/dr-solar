import { Router } from 'express';
import { q, one, tx, lockZoneDate, json, todayIST, addDays, addMonths, diffDays, getSetting } from '../db.js';
import {
  h, bad, notFound, conflict, auth, notify, notifyAdmin, otp, addEvent, setStatus, estimateFor, planPrice, zoneForPincode,
  slotAvailability, assertSlotOpen, assertValidDate, bookingDetail, BOOKING_LIST_SQL, newBookingCode,
  completeBookingTx, notifyBookingCompleted, parsePagination, sendPaginated, HttpError, DEMO_MODE, sponsorConfig,
} from '../lib.js';

import { partnerConfig, setPartnerConsent } from '../partner.js';
import { getRazorpayConfig } from '../payments.js';
import { businessDetails } from '../business.js';
import { invoiceById, invoiceHtml, issueInvoices } from '../invoices.js';

export const customerRouter = Router();
const C = auth('customer');

/**
 * Pure scheduler that spreads all AMC visits inside [startDate, endDate].
 * Guarantees: visit 0 is on startDate, every visit is <= endDate, and consecutive visits
 * maintain maximum separation (up to 7 days, auto-tightening only for ultra-high-frequency plans).
 */
export function scheduleAmcVisits(
  startDate: string,
  endDate: string,
  entries: { service_type_id: number; count: number }[],
): { stId: number; due: string }[] {
  const termDays = Math.max(0, diffDays(startDate, endDate));
  const raw: { stId: number; offset: number }[] = [];
  const validEntries = (entries || []).filter((e) => Number(e.count) > 0);
  if (!validEntries.length) throw bad('AMC plan has no visits configured');

  validEntries.forEach((v, idx) => {
    const n = Number(v.count);
    const stagger = idx / validEntries.length;
    for (let k = 0; k < n; k++) {
      const offset = n === 1 && validEntries.length === 1
        ? 0
        : Math.min(termDays, Math.max(0, Math.floor(((k + stagger) * termDays) / n)));
      raw.push({ stId: Number(v.service_type_id), offset });
    }
  });

  raw.sort((a, b) => a.offset - b.offset || a.stId - b.stId);

  const count = raw.length;
  const offsets = raw.map((r) => r.offset);
  offsets[0] = 0;

  if (count > 1) {
    const minGap = Math.min(7, Math.floor(termDays / (count - 1)));
    // Forward pass: enforce minimum gap
    for (let i = 1; i < count; i++) {
      if (offsets[i] < offsets[i - 1] + minGap) {
        offsets[i] = offsets[i - 1] + minGap;
      }
    }
    // Backward pass: clamp strictly within [0, termDays] while preserving minGap
    if (offsets[count - 1] > termDays) {
      offsets[count - 1] = termDays;
      for (let i = count - 2; i >= 1; i--) {
        if (offsets[i] > offsets[i + 1] - minGap) {
          offsets[i] = Math.max(0, offsets[i + 1] - minGap);
        }
      }
    }
  }

  return raw.map((r, i) => ({
    stId: r.stId,
    due: addDays(startDate, offsets[i]),
  }));
}

/** What the customer still owes for a booking (+ the AMC fee if this visit's plan is unpaid). */
export async function amountDue(b: any) {
  const extras = (b.quote_items || []).reduce((a: number, i: any) => a + Number(i.amount || 0), 0);
  const base = b.payment_mode === 'amc' ? (b.quote_status === 'approved' ? extras : 0) : b.quote_status === 'approved' ? b.final_amount ?? 0 : 0;
  const paid = (await q<any>(`SELECT amount FROM payments WHERE booking_id=$1 AND status='success' AND subscription_id IS NULL`, [b.id])).reduce(
    (a, p) => a + p.amount,
    0,
  );
  let subscription = 0;
  if (b.subscription_id) {
    const s = await one<any>(`SELECT price, payment_status FROM subscriptions WHERE id=$1`, [b.subscription_id]);
    if (s && s.payment_status !== 'paid') subscription = s.price;
  }
  const booking = Math.max(0, base - paid);
  return { booking, subscription, total: booking + subscription };
}

/** The same shape as GET /bookings/:id, so the app can show an action's result straight away. */
const withAmountDue = async (id: number) => {
  const b = await bookingDetail(id);
  return { ...b, amount_due: await amountDue(b) };
};

/** Human message describing the latest payment on a booking, e.g. "already paid ₹550 online by the customer at 12:35 pm". */
async function lastPaymentNote(bookingId: number) {
  const p = await one<any>(
    `SELECT p.amount, p.method, p.created_at, w.name AS collector FROM payments p LEFT JOIN users w ON w.id=p.collected_by
     WHERE p.booking_id=$1 AND p.status='success' ORDER BY p.id DESC LIMIT 1`,
    [bookingId],
  );
  if (!p) return 'Nothing to collect right now';
  const when = new Date(p.created_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  const who = p.collector ? `collected by ${p.collector} (${p.method.toUpperCase()})` : `paid online by the customer`;
  return `Already ${who}: ₹${p.amount} at ${when}. Nothing more to collect.`;
}

/**
 * Atomically records a payment for whatever is due on a booking — safe when the customer pays online
 * and the technician taps "received" at the same moment. Runs inside a DB transaction so payment_status
 * updates and payment row inserts either all commit or all roll back together.
 */
export async function recordPayment(b: any, method: 'online' | 'cash' | 'upi', collectedBy: number | null) {
  return tx(async () => {
    const fresh = await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [b.id]);
    if (!fresh) throw notFound('Booking not found');
    const due = await amountDue(fresh);
    const ref = method === 'online' ? 'pay_DEMO' + Date.now() : null;
    let recorded = 0;

    if (due.booking > 0) {
      const claimed = await one(`UPDATE bookings SET payment_status='paid' WHERE id=$1 AND payment_status<>'paid' RETURNING id`, [fresh.id]);
      if (claimed) {
        await q(`INSERT INTO payments(customer_id, booking_id, amount, method, ref, collected_by) VALUES ($1,$2,$3,$4,$5,$6)`, [
          fresh.customer_id, fresh.id, due.booking, method, ref, collectedBy,
        ]);
        recorded += due.booking;
      }
    }
    if (due.subscription > 0) {
      const claimed = await one(
        `UPDATE subscriptions SET payment_status='paid' WHERE id=$1 AND payment_status<>'paid' RETURNING id`,
        [fresh.subscription_id],
      );
      if (claimed) {
        await q(`INSERT INTO payments(customer_id, booking_id, subscription_id, amount, method, ref, collected_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
          fresh.customer_id, fresh.id, fresh.subscription_id, due.subscription, method, ref, collectedBy,
        ]);
        recorded += due.subscription;
      }
    }
    if (recorded === 0) throw new HttpError(409, await lastPaymentNote(fresh.id));
    return { amount: recorded, ref };
  });
}

// ---------------- catalogue & lookups ----------------
customerRouter.get(
  '/catalog',
  h(async () => {
    const biz = await businessDetails();
    return {
    serviceTypes: await q(`SELECT * FROM service_types WHERE active ORDER BY sort, id`),
    plans: await q(`SELECT * FROM amc_plans WHERE active ORDER BY base_price`),
    zones: await q(`SELECT id, name FROM zones WHERE active ORDER BY name`),
    settings: {
      slot_times: await getSetting('slot_times'),
      business_name: await getSetting('business_name'),
      demo_mode: DEMO_MODE,
      support_phone: biz.phone,
      support_email: biz.email,
      auto_complete_hours: await getSetting('auto_complete_hours'),
      // Apps hide "Pay online" until Razorpay keys are set (demo mode uses the simulated checkout).
      online_payments: getRazorpayConfig().enabled || DEMO_MODE,
    },
    partner: await partnerConfig(),
    sponsor: await sponsorConfig(),
    };
  }),
);

// Opt-in sharing with the partner business (see partner.ts). Unticked by default; withdrawable any time.
customerRouter.post(
  '/partner-consent',
  C,
  h(async (req) => {
    const source = ['site_form', 'after_service', 'account'].includes(req.body?.source) ? req.body.source : 'account';
    return tx(() => setPartnerConsent(req.user!.id, req.body?.granted === true, source));
  }),
);

// The customer's own invoices. `html` is turned into a PDF on the phone.
customerRouter.get(
  '/invoices/:id',
  C,
  h(async (req) => {
    const inv = await invoiceById(Number(req.params.id), req.user!.id);
    if (!inv) throw notFound('Invoice not found');
    return { id: inv.id, number: inv.number, html: invoiceHtml(inv) };
  }),
);

customerRouter.get(
  '/pincode/:pin',
  h(async (req) => {
    const z = await zoneForPincode(String(req.params.pin));
    return { serviceable: !!z, zone: z ? { id: z.id, name: z.name } : null };
  }),
);

// ---------------- sites (solar installations) ----------------
customerRouter.get('/sites', C, h(async (req) => q(`SELECT * FROM sites WHERE customer_id=$1 ORDER BY id`, [req.user!.id])));

const SYSTEM_TYPES = ['on_grid', 'off_grid', 'hybrid'];
/** Reads a map pin. Returns null when none was given; refuses points outside India (bad GPS, swapped numbers). */
export function parseLocation(b: any): { lat: number; lng: number } | null {
  if (b?.lat == null || b?.lng == null || b.lat === '' || b.lng === '') return null;
  const lat = Number(b.lat);
  const lng = Number(b.lng);
  if (!(lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98)) throw bad('That map location is outside India. Please set it again.');
  return { lat, lng };
}

const siteFields = (b: any) => [
  b.label || 'Home',
  b.address,
  String(b.pincode || '').trim(),
  Number(b.system_kw || 0),
  Number(b.panel_count || 0),
  b.panel_brand || null,
  b.inverter_brand || null,
  b.roof_type || null,
  b.roof_height || null,
  b.water_available !== false,
  b.install_year ? Number(b.install_year) : null,
  json(b.photos || []),
  b.notes || null,
  SYSTEM_TYPES.includes(b.system_type) ? b.system_type : null,
  typeof b.has_battery === 'boolean' ? b.has_battery : null,
  Number(b.monthly_bill) > 0 ? Math.min(Math.round(Number(b.monthly_bill)), 1_000_000) : null,
];

customerRouter.post(
  '/sites',
  C,
  h(async (req) => {
    const b = req.body;
    if (!b.address) throw bad('Address is required');
    if (!b.panel_count || Number(b.panel_count) < 1) throw bad('Number of panels is required');
    const z = await zoneForPincode(b.pincode);
    if (!z) throw bad(`Sorry, we don't serve pincode ${b.pincode} yet. We currently cover Udaipur and nearby areas.`);
    const loc = parseLocation(b);
    return one(
      `INSERT INTO sites(customer_id,label,address,pincode,system_kw,panel_count,panel_brand,inverter_brand,roof_type,roof_height,water_available,install_year,photos,notes,system_type,has_battery,monthly_bill,zone_id,lat,lng,location_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
      [req.user!.id, ...siteFields(b), z.id, loc?.lat ?? null, loc?.lng ?? null, loc ? 'customer' : null],
    );
  }),
);

customerRouter.patch(
  '/sites/:id',
  C,
  h(async (req) => {
    const site = await one<any>(`SELECT * FROM sites WHERE id=$1 AND customer_id=$2`, [req.params.id, req.user!.id]);
    if (!site) throw notFound();
    const b = { ...site, ...req.body };
    const z = await zoneForPincode(b.pincode);
    if (!z) throw bad(`Sorry, we don't serve pincode ${b.pincode} yet.`);
    const loc = parseLocation(b);
    const moved = loc?.lat !== (site.lat ?? undefined) || loc?.lng !== (site.lng ?? undefined);
    return one(
      `UPDATE sites SET label=$2,address=$3,pincode=$4,system_kw=$5,panel_count=$6,panel_brand=$7,inverter_brand=$8,roof_type=$9,roof_height=$10,
         water_available=$11,install_year=$12,photos=$13,notes=$14,system_type=$15,has_battery=$16,monthly_bill=$17,zone_id=$18,lat=$19,lng=$20,location_source=$21 WHERE id=$1 RETURNING *`,
      [site.id, ...siteFields(b), z.id, loc?.lat ?? null, loc?.lng ?? null, loc ? (moved ? 'customer' : site.location_source) : null],
    );
  }),
);

// ---------------- estimates & slots ----------------
customerRouter.get(
  '/estimate',
  C,
  h(async (req) => {
    const site = await one<any>(`SELECT * FROM sites WHERE id=$1 AND customer_id=$2`, [req.query.siteId, req.user!.id]);
    if (!site) throw notFound('Site not found');
    const types = await q<any>(`SELECT * FROM service_types WHERE active ORDER BY sort, id`);
    const plans = await q<any>(`SELECT * FROM amc_plans WHERE active ORDER BY base_price`);
    return {
      services: types.map((t) => ({ id: t.id, ...estimateFor(t, site.panel_count) })),
      plans: plans.map((p) => ({ id: p.id, price: planPrice(p, site.panel_count) })),
    };
  }),
);

customerRouter.get(
  '/slots',
  C,
  h(async (req) => {
    const site = await one<any>(`SELECT * FROM sites WHERE id=$1 AND customer_id=$2`, [req.query.siteId, req.user!.id]);
    if (!site) throw notFound('Site not found');
    return slotAvailability(site.zone_id);
  }),
);

// ---------------- bookings ----------------
async function createBooking(opts: {
  customerId: number; site: any; serviceTypeId: number; date: string | null; slot: string | null; paymentMode: string;
  subscriptionId?: number; visitNo?: number; dueDate?: string; notes?: string; isRedo?: boolean; parentId?: number; actor?: string;
}) {
  const st = await one<any>(`SELECT * FROM service_types WHERE id=$1`, [opts.serviceTypeId]);
  if (!st) throw bad('Unknown service');
  const est = estimateFor(st, opts.site.panel_count);
  const status = opts.date ? 'booked' : 'unscheduled';
  const code = await newBookingCode();
  const b = await one<any>(
    `INSERT INTO bookings(code, customer_id, site_id, service_type_id, subscription_id, visit_no, due_date, date, slot, zone_id, status, start_otp,
                          estimate_min, estimate_max, payment_mode, customer_notes, is_redo, parent_booking_id, final_amount, quote_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
    [
      code, opts.customerId, opts.site.id, st.id, opts.subscriptionId ?? null, opts.visitNo ?? null, opts.dueDate ?? opts.date, opts.date, opts.slot,
      opts.site.zone_id, status, otp(4),
      opts.isRedo || opts.paymentMode === 'amc' ? 0 : est.min, opts.isRedo || opts.paymentMode === 'amc' ? 0 : est.max,
      opts.paymentMode, opts.notes ?? null, !!opts.isRedo, opts.parentId ?? null,
      opts.isRedo ? 0 : null, opts.isRedo ? 'approved' : 'none',
    ],
  );
  await addEvent(b.id, status, opts.actor ?? 'customer', opts.isRedo ? 'Free redo visit' : undefined);
  return b;
}
export { createBooking };

customerRouter.post(
  '/bookings',
  C,
  h(async (req) => {
    const { siteId, serviceTypeId, date, slot, paymentMode, notes } = req.body;
    const site = await one<any>(`SELECT * FROM sites WHERE id=$1 AND customer_id=$2`, [siteId, req.user!.id]);
    if (!site) throw notFound('Site not found');
    if (!date || !slot) throw bad('Pick a date and time slot');
    assertValidDate(date);
    if (date < todayIST()) throw bad('Date is in the past');

    const b = await tx(async () => {
      await lockZoneDate(site.zone_id, date);
      await assertSlotOpen(site.zone_id, date, slot);
      return createBooking({
        customerId: req.user!.id,
        site,
        serviceTypeId,
        date,
        slot,
        paymentMode: paymentMode === 'online' ? 'online' : 'later',
        notes,
      });
    });

    await notify(req.user!.id, ['push', 'whatsapp', 'sms'], 'Booking confirmed 🎉', `Your booking ${b.code} is confirmed for ${date} (${slot}). We'll assign a technician soon.`);
    await notifyAdmin('New booking', `${b.code} on ${date} ${slot} – needs a technician`);
    return withAmountDue(b.id);
  }),
);

customerRouter.get(
  '/bookings',
  C,
  h(async (req, res) => {
    const pg = parsePagination(req, 100, 200);
    const totalRow = await one<{ c: number }>(`SELECT count(*)::int AS c FROM bookings WHERE customer_id=$1`, [req.user!.id]);
    const items = await q(
      `${BOOKING_LIST_SQL} WHERE b.customer_id=$1 ORDER BY COALESCE(b.date, b.due_date) DESC, b.id DESC LIMIT $2 OFFSET $3`,
      [req.user!.id, pg.limit, pg.offset],
    );
    return sendPaginated(res, items, totalRow?.c ?? 0, pg);
  }),
);

async function mine(req: any) {
  const b = await bookingDetail(Number(req.params.id));
  if (b.customer_id !== req.user.id) throw notFound();
  return b;
}

customerRouter.get(
  '/bookings/:id',
  C,
  h(async (req) => {
    const b = await mine(req);
    return { ...b, amount_due: await amountDue(b) };
  }),
);

customerRouter.post(
  '/bookings/:id/schedule',
  C,
  h(async (req) => {
    const { date, slot } = req.body;
    if (!date || !slot) throw bad('Pick a date and time slot');
    assertValidDate(date);

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Booking not found');
      if (!['unscheduled', 'booked'].includes(cur.status)) {
        throw bad('This visit can no longer be rescheduled in the app. Please call support.');
      }
      await lockZoneDate(cur.zone_id, date);
      await assertSlotOpen(cur.zone_id, date, slot, { excludeBookingId: cur.id });
      await q(`UPDATE bookings SET date=$2, slot=$3, worker_id=NULL WHERE id=$1`, [cur.id, date, slot]);
      await setStatus(cur.id, 'booked', 'customer', `Scheduled for ${date} ${slot}`);
      return cur;
    });

    await notifyAdmin('Visit scheduled', `${b.code} scheduled for ${date} ${slot} – needs a technician`);
    return withAmountDue(b.id);
  }),
);

customerRouter.post(
  '/bookings/:id/cancel',
  C,
  h(async (req) => {
    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Booking not found');
      if (!['booked', 'assigned', 'unscheduled'].includes(cur.status)) {
        throw bad('This booking can no longer be cancelled');
      }
      await setStatus(cur.id, 'cancelled', 'customer', req.body.reason);
      return cur;
    });

    if (b.worker_id) await notify(b.worker_id, ['push'], 'Job cancelled', `${b.code} was cancelled by the customer.`);
    await notifyAdmin('Booking cancelled', `${b.code} cancelled by customer`);
    return withAmountDue(b.id);
  }),
);

customerRouter.post(
  '/bookings/:id/quote/:decision',
  C,
  h(async (req) => {
    const decision = String(req.params.decision);
    if (decision !== 'approve' && decision !== 'reject') throw bad('Invalid quote decision');
    const approve = decision === 'approve';

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Booking not found');
      if (cur.quote_status !== 'pending') throw bad('No price waiting for approval');
      // The answer may arrive late from a phone: it must be about the price the customer actually saw.
      if (req.body?.amount !== undefined && Number(req.body.amount) !== cur.final_amount) {
        throw new HttpError(409, `The price has changed to ₹${cur.final_amount}. Please check it and answer again.`);
      }
      await q(`UPDATE bookings SET quote_status=$2 WHERE id=$1`, [cur.id, approve ? 'approved' : 'rejected']);
      // Old bookings may still sit in quote_pending from the technician-quote flow; move them on.
      if (cur.status === 'quote_pending') await setStatus(cur.id, 'in_progress', 'customer', approve ? 'Price approved' : 'Price rejected');
      else await addEvent(cur.id, cur.status, 'customer', approve ? `Price approved (₹${cur.final_amount})` : 'Price rejected');
      return cur;
    });

    if (approve && b.worker_id && !['completed', 'cancelled'].includes(b.status)) {
      await notify(b.worker_id, ['push'], 'Final price approved', `${b.code}: customer approved ₹${b.final_amount}.`);
    }
    await notifyAdmin(approve ? 'Price approved' : 'Price rejected', `${b.code}: customer ${approve ? 'approved' : 'rejected'} ₹${b.final_amount}`);
    return withAmountDue(b.id);
  }),
);

// Demo payment: simulates a successful Razorpay checkout. Sprint 2A: create Razorpay order + verify signature.
customerRouter.post(
  '/bookings/:id/pay',
  C,
  h(async (req) => {
    if (!DEMO_MODE) throw new HttpError(410, 'Direct /pay is disabled in production. Use /api/payments/orders and /api/payments/verify.');
    const b = await mine(req);
    const { amount, ref } = await recordPayment(b, 'online', null);
    await notify(b.customer_id, ['push', 'email'], 'Payment received', `₹${amount} received for ${b.code}. Ref ${ref}.`);
    if (b.worker_id) await notify(b.worker_id, ['push'], 'Customer paid online 💳', `${b.code}: ₹${amount} paid online. Don't collect cash/UPI.`);
    await notifyAdmin('Online payment', `${b.code}: ₹${amount} paid online`);
    return { ok: true, ref, amount };
  }),
);

customerRouter.post(
  '/bookings/:id/complete',
  C,
  h(async (req) => {
    const rating = Number(req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw bad('Please give a whole-number rating from 1 to 5 stars');
    }

    const { b, completedRow } = await tx(async () => {
      const cur = await one<any>(
        `SELECT b.*, c.name AS customer_name FROM bookings b JOIN users c ON c.id=b.customer_id
         WHERE b.id=$1 AND b.customer_id=$2 FOR UPDATE`,
        [req.params.id, req.user!.id],
      );
      if (!cur) throw notFound('Booking not found');
      if (cur.rating !== null && cur.rating !== undefined) {
        throw conflict('You have already rated this booking');
      }
      let completed: { customer_id: number; worker_id: number | null; code: string } | null = null;
      if (cur.status === 'work_submitted') {
        completed = await completeBookingTx(cur.id, 'customer');
      } else if (cur.status !== 'completed') {
        throw bad('This job is not finished yet');
      }
      await q(`UPDATE bookings SET rating=$2, review=$3 WHERE id=$1`, [cur.id, rating, req.body.review || null]);
      return { b: cur, completedRow: completed };
    });

    if (completedRow) await notifyBookingCompleted(completedRow, 'customer');
    const threshold = await getSetting<number>('low_rating_threshold');
    if (rating <= threshold) await notifyAdmin('⚠️ Low rating', `${b.code} rated ${rating}★ by ${b.customer_name || 'customer'}: ${req.body.review || ''}`);
    if (b.worker_id) await notify(b.worker_id, ['push'], 'New rating', `${b.code}: ${rating}★`);
    return withAmountDue(b.id);
  }),
);

customerRouter.post(
  '/bookings/:id/issue',
  C,
  h(async (req) => {
    if (!req.body.description) throw bad('Please describe the issue');

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Booking not found');
      if (!['work_submitted', 'completed'].includes(cur.status)) throw bad('You can raise an issue once the work is submitted');
      await q(`INSERT INTO issues(booking_id, customer_id, description, photos, wants_redo) VALUES ($1,$2,$3,$4,$5)`, [
        cur.id, cur.customer_id, req.body.description, json(req.body.photos || []), !!req.body.wantsRedo,
      ]);
      await setStatus(cur.id, 'issue_raised', 'customer', req.body.description);
      return cur;
    });

    await notifyAdmin('🚩 Issue raised', `${b.code}: ${req.body.description}${req.body.wantsRedo ? ' (requests redo visit)' : ''}`);
    await notify(b.customer_id, ['push', 'whatsapp'], 'We got your complaint', `Sorry about ${b.code}. Our team will contact you shortly.`);
    return withAmountDue(b.id);
  }),
);

// ---------------- AMC subscriptions ----------------
customerRouter.post(
  '/subscriptions',
  C,
  h(async (req) => {
    const { siteId, planId, date, slot } = req.body;
    const site = await one<any>(`SELECT * FROM sites WHERE id=$1 AND customer_id=$2`, [siteId, req.user!.id]);
    if (!site) throw notFound('Site not found');
    const plan = await one<any>(`SELECT * FROM amc_plans WHERE id=$1 AND active`, [planId]);
    if (!plan) throw notFound('Plan not found');
    if (!date || !slot) throw bad('Pick the date & slot for your first visit');
    assertValidDate(date);

    const price = planPrice(plan, site.panel_count);
    const end = addDays(addMonths(date, plan.duration_months), -1);
    const visits = scheduleAmcVisits(date, end, plan.visits as any[]);

    const { sub, first } = await tx(async () => {
      await lockZoneDate(site.zone_id, date);
      await assertSlotOpen(site.zone_id, date, slot);

      const createdSub = await one<any>(
        `INSERT INTO subscriptions(customer_id, site_id, plan_id, start_date, end_date, price) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.user!.id, site.id, plan.id, date, end, price],
      );

      let firstBooking: any = null;
      for (let i = 0; i < visits.length; i++) {
        const isFirst = i === 0;
        const bk = await createBooking({
          customerId: req.user!.id,
          site,
          serviceTypeId: visits[i].stId,
          date: isFirst ? date : null,
          slot: isFirst ? slot : null,
          paymentMode: 'amc',
          subscriptionId: createdSub.id,
          visitNo: i + 1,
          dueDate: visits[i].due,
        });
        if (isFirst) firstBooking = bk;
      }

      return { sub: createdSub, first: firstBooking };
    });

    await notify(req.user!.id, ['push', 'whatsapp', 'email'], 'AMC activated ☀️', `${plan.name} is active till ${end}. First visit: ${date} (${slot}).`);
    await notifyAdmin('New AMC', `${plan.name} for ₹${price} – first visit ${first.code} on ${date} ${slot}`);
    return { subscription: sub, firstBookingId: first.id };
  }),
);

customerRouter.get(
  '/subscriptions',
  C,
  h(async (req) => {
    const subs = await q<any>(
      `SELECT sub.*, p.name AS plan_name, p.description AS plan_description, s.label AS site_label, s.address
       FROM subscriptions sub JOIN amc_plans p ON p.id=sub.plan_id JOIN sites s ON s.id=sub.site_id
       WHERE sub.customer_id=$1 ORDER BY sub.id DESC`,
      [req.user!.id],
    );
    await issueInvoices().catch((e) => console.error('[invoice]', e?.message));
    for (const s of subs) s.invoices = await q(`SELECT id, number FROM invoices WHERE subscription_id=$1 ORDER BY id`, [s.id]);
    for (const s of subs) s.visits = await q(`${BOOKING_LIST_SQL} WHERE b.subscription_id=$1 ORDER BY b.visit_no`, [s.id]);
    return subs;
  }),
);

customerRouter.post(
  '/subscriptions/:id/pay',
  C,
  h(async (req) => {
    if (!DEMO_MODE) throw new HttpError(410, 'Direct /pay is disabled in production. Use /api/payments/orders and /api/payments/verify.');
    const { s, ref } = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM subscriptions WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound();
      const paymentRef = 'pay_DEMO' + Date.now();
      const claimed = await one(
        `UPDATE subscriptions SET payment_status='paid' WHERE id=$1 AND payment_status<>'paid' RETURNING id`,
        [cur.id],
      );
      if (!claimed) throw new HttpError(409, 'This AMC plan is already paid');
      await q(`INSERT INTO payments(customer_id, subscription_id, amount, method, ref) VALUES ($1,$2,$3,'online',$4)`, [
        cur.customer_id, cur.id, cur.price, paymentRef,
      ]);
      return { s: cur, ref: paymentRef };
    });

    await notify(s.customer_id, ['push', 'email'], 'Payment received', `₹${s.price} received for your AMC. Ref ${ref}.`);
    return { ok: true, ref };
  }),
);

// ---------------- notifications ----------------
customerRouter.get(
  '/notifications',
  auth('customer', 'worker'),
  h(async (req) => q(`SELECT * FROM messages WHERE user_id=$1 AND channel='push' ORDER BY id DESC LIMIT 50`, [req.user!.id])),
);
