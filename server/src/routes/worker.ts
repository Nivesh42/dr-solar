import { Router } from 'express';
import { q, one, tx, json, todayIST } from '../db.js';
import { h, bad, notFound, auth, notify, notifyAdmin, setStatus, addEvent, bookingDetail, BOOKING_LIST_SQL, HttpError } from '../lib.js';
import { rateLimit, safeEqual } from '../security.js';
import { isSafeUploadUrl } from '../storage.js';
import { amountDue, recordPayment, parseLocation } from './customer.js';

export const workerRouter = Router();
workerRouter.use(auth('worker'));

const MAX_START_OTP_ATTEMPTS = 5;
const EDITABLE_WORK_STATUSES = ['started', 'quote_pending', 'in_progress'];

const startOtpLimit = rateLimit({
  name: 'worker-start-otp',
  max: 10,
  windowMs: 15 * 60_000,
  keyFn: (req) => `${req.user?.id}:${req.params.id}`,
  message: 'Too many OTP attempts for this job. Please wait or contact admin.',
});

async function myJob(req: any) {
  const b = await bookingDetail(Number(req.params.id));
  if (b.worker_id !== req.user.id) throw notFound('Job not found');
  return b;
}

const withDue = async (b: any) => ({ ...b, start_otp: undefined, amount_due: await amountDue(b) });

workerRouter.get(
  '/jobs',
  h(async (req) => {
    const scope = String(req.query.scope || 'today');
    const today = todayIST();
    const where =
      scope === 'today'
        ? // Unfinished jobs from earlier days stay here; otherwise they would vanish from the app.
          `((b.date=$2 AND b.status NOT IN ('cancelled'))
            OR (b.date<$2 AND b.status IN ('assigned','on_the_way','started','quote_pending','in_progress')))`
        : scope === 'upcoming'
          ? `b.date>$2 AND b.status NOT IN ('cancelled','completed')`
          : `b.status IN ('work_submitted','completed','issue_raised') AND $2::text IS NOT NULL`;
    const order = scope === 'done' ? 'b.date DESC, b.slot DESC' : 'b.date, b.slot';
    return q(`${BOOKING_LIST_SQL} WHERE b.worker_id=$1 AND ${where} ORDER BY ${order} LIMIT 100`, [req.user!.id, today]);
  }),
);

workerRouter.get('/jobs/:id', h(async (req) => withDue(await myJob(req))));

workerRouter.post(
  '/jobs/:id/on-the-way',
  h(async (req) => {
    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND worker_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Job not found');
      if (cur.status !== 'assigned') throw bad('Job is not in assigned state');
      await setStatus(cur.id, 'on_the_way', 'worker');
      return cur;
    });

    const detail = await bookingDetail(b.id);
    await notify(detail.customer_id, ['push', 'whatsapp'], 'Technician on the way 🚐', `${detail.worker_name} is on the way for ${detail.code}. Share OTP ${detail.start_otp} when they arrive.`);
    return withDue(detail);
  }),
);

workerRouter.post(
  '/jobs/:id/start',
  startOtpLimit,
  h(async (req) => {
    const submittedOtp = String(req.body.otp || '').trim();
    const result = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND worker_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Job not found');
      if (!['assigned', 'on_the_way'].includes(cur.status)) throw bad('Job cannot be started now');
      if (Number(cur.start_otp_attempts || 0) >= MAX_START_OTP_ATTEMPTS) {
        throw new HttpError(423, 'Start OTP locked after too many wrong attempts. Contact admin for assistance.');
      }
      if (!submittedOtp || !safeEqual(submittedOtp, cur.start_otp)) {
        const nextAttempts = Number(cur.start_otp_attempts || 0) + 1;
        await q(`UPDATE bookings SET start_otp_attempts=$2 WHERE id=$1`, [cur.id, nextAttempts]);
        const err =
          nextAttempts >= MAX_START_OTP_ATTEMPTS
            ? new HttpError(423, 'Start OTP locked after too many wrong attempts. Contact admin for assistance.')
            : bad('Wrong OTP. Ask the customer for the 4-digit OTP shown in their app.');
        return { error: err, booking: null };
      }

      await q(`UPDATE bookings SET start_otp_attempts=0 WHERE id=$1`, [cur.id]);
      await setStatus(cur.id, 'started', 'worker', 'OTP verified on site');
      // AMC visits / redo visits are pre-approved; move straight to in progress
      if (cur.payment_mode === 'amc' || cur.is_redo) await setStatus(cur.id, 'in_progress', 'system');
      return { error: null, booking: cur };
    });
    if (result.error) throw result.error;
    const b = result.booking!;

    const detail = await bookingDetail(b.id);
    await notify(detail.customer_id, ['push'], 'Service started', `${detail.worker_name} has started work on ${detail.code}.`);
    return withDue(detail);
  }),
);

// Technicians no longer set prices: the office sets the final price and any extras from the dashboard,
// and the customer approves them in the app. The technician can ask the office to add a service.
workerRouter.post(
  '/jobs/:id/quote',
  h(async () => {
    throw new HttpError(410, 'Prices are set by the office now. Use "Ask office to add a service" instead.');
  }),
);

// Technician standing at the site can save (or correct) the exact map pin for next time.
workerRouter.post(
  '/jobs/:id/location',
  h(async (req) => {
    const b = await myJob(req);
    if (![...EDITABLE_WORK_STATUSES, 'work_submitted'].includes(b.status)) throw bad('Start the job first: the location is saved while you are at the site');
    const loc = parseLocation(req.body);
    if (!loc) throw bad('Location is missing');
    if (Number(req.body?.accuracy) > 100) throw bad('GPS is not accurate enough yet. Step outside, wait a few seconds and try again.');
    await q(`UPDATE sites SET lat=$2, lng=$3, location_source='technician' WHERE id=$1`, [b.site_id, loc.lat, loc.lng]);
    await addEvent(b.id, b.status, 'worker', 'Exact site location saved');
    return withDue(await bookingDetail(b.id));
  }),
);

workerRouter.post(
  '/jobs/:id/request-extra',
  h(async (req) => {
    const note = String(req.body?.note || '').trim();
    if (note.length < 3) throw bad('Describe the extra work needed');
    if (note.length > 500) throw bad('Keep it under 500 characters');
    const b = await myJob(req);
    if (['completed', 'cancelled'].includes(b.status)) throw bad('This job is already closed');
    await addEvent(b.id, b.status, 'worker', `Extra work requested: ${note}`);
    await notifyAdmin('Extra work requested', `${b.code} (${b.worker_name || 'technician'}): ${note}`);
    return { ok: true };
  }),
);

workerRouter.post(
  '/jobs/:id/photos',
  h(async (req) => {
    const kind = req.body.kind === 'after' ? 'after_photos' : 'before_photos';
    // `add`/`remove` change the saved list, so photos sent late from a phone never wipe others. `urls` replaces it all (older apps).
    const add: string[] = Array.isArray(req.body.add) ? req.body.add : [];
    const remove: string[] = Array.isArray(req.body.remove) ? req.body.remove : [];
    const replaceAll = Array.isArray(req.body.urls);
    if (!replaceAll && !add.length && !remove.length) throw bad('urls must be an array');
    for (const u of replaceAll ? req.body.urls : add) {
      if (!isSafeUploadUrl(u)) throw bad('Invalid photo URL');
    }

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND worker_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Job not found');
      if (!EDITABLE_WORK_STATUSES.includes(cur.status)) {
        throw bad('Photos can only be updated while the job is in progress');
      }
      const list: string[] = replaceAll ? req.body.urls : [...new Set<string>([...(cur[kind] || []), ...add])].filter((u) => !remove.includes(u));
      if (list.length > 20) throw bad('Maximum 20 photos allowed per section');
      await q(`UPDATE bookings SET ${kind}=$2 WHERE id=$1`, [cur.id, json(list)]);
      return cur;
    });

    return withDue(await bookingDetail(b.id));
  }),
);

workerRouter.patch(
  '/jobs/:id/checklist',
  h(async (req) => {
    const results = req.body.results ?? {};
    if (typeof results !== 'object' || results === null || Array.isArray(results)) {
      throw bad('results must be an object');
    }

    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND worker_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Job not found');
      if (!EDITABLE_WORK_STATUSES.includes(cur.status)) {
        throw bad('Checklist can only be updated while the job is in progress');
      }
      await q(`UPDATE bookings SET checklist_results=$2, worker_notes=COALESCE($3, worker_notes) WHERE id=$1`, [
        cur.id,
        json(results),
        req.body.notes ?? null,
      ]);
      return cur;
    });

    return withDue(await bookingDetail(b.id));
  }),
);

workerRouter.post(
  '/jobs/:id/submit',
  h(async (req) => {
    const b = await tx(async () => {
      const cur = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND worker_id=$2 FOR UPDATE`, [req.params.id, req.user!.id]);
      if (!cur) throw notFound('Job not found');
      if (!['in_progress', 'started', 'quote_pending'].includes(cur.status)) throw bad('Job is not in progress');
      if (!cur.before_photos?.length || !cur.after_photos?.length) {
        throw bad('Add at least one BEFORE and one AFTER photo');
      }
      if (req.body.notes) await q(`UPDATE bookings SET worker_notes=$2 WHERE id=$1`, [cur.id, req.body.notes]);
      await q(`UPDATE bookings SET submitted_at=now() WHERE id=$1`, [cur.id]);
      await setStatus(cur.id, 'work_submitted', 'worker');
      return cur;
    });

    await notify(b.customer_id, ['push', 'whatsapp'], 'Work completed – please review ⭐', `${b.code} is done. See before/after photos, rate the job and mark it complete.`);
    return withDue(await bookingDetail(b.id));
  }),
);

workerRouter.post(
  '/jobs/:id/collect',
  h(async (req) => {
    const b = await myJob(req);
    const method = req.body.method === 'upi' ? 'upi' : 'cash';
    // The phone may send this later: only record what the technician actually confirmed receiving.
    if (req.body.amount !== undefined) {
      const due = (await amountDue(b)).total;
      if (due > 0 && Number(req.body.amount) !== due) throw new HttpError(409, `The amount to collect is now ₹${due}, not ₹${Number(req.body.amount)}. Check with the office, then confirm again.`);
    }
    const { amount } = await recordPayment(b, method, req.user!.id);
    await notify(b.customer_id, ['push', 'email'], 'Payment received', `₹${amount} received by ${method.toUpperCase()} for ${b.code}.`);
    await notifyAdmin('Payment collected', `${b.worker_name} collected ₹${amount} (${method}) for ${b.code}`);
    return withDue(await bookingDetail(b.id));
  }),
);

workerRouter.get(
  '/earnings',
  h(async (req) => {
    const id = req.user!.id;
    const stats = await one<any>(
      `SELECT count(*) FILTER (WHERE status IN ('completed','work_submitted'))::int AS jobs_done,
              count(*) FILTER (WHERE status='completed' AND completed_at > date_trunc('month', now()))::int AS jobs_this_month,
              round(avg(rating)::numeric, 1) AS avg_rating, count(rating)::int AS ratings
       FROM bookings WHERE worker_id=$1`,
      [id],
    );
    const cash = await one<any>(
      `SELECT COALESCE(sum(amount) FILTER (WHERE NOT settled),0)::int AS to_handover, COALESCE(sum(amount),0)::int AS total_collected
       FROM payments WHERE collected_by=$1`,
      [id],
    );
    const recent = await q(
      `SELECT p.*, b.code FROM payments p LEFT JOIN bookings b ON b.id=p.booking_id WHERE p.collected_by=$1 ORDER BY p.id DESC LIMIT 20`,
      [id],
    );
    const rating_list = await q(`SELECT code, rating, review, completed_at FROM bookings WHERE worker_id=$1 AND rating IS NOT NULL ORDER BY completed_at DESC LIMIT 10`, [id]);
    return { ...stats, ...cash, recent, rating_list };
  }),
);
