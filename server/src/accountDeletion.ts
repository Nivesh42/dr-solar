import { q, one, tx } from './db.js';
import { HttpError, notFound, notify, notifyAdmin, setStatus } from './lib.js';
import { getStorage } from './storage.js';
import { setPartnerConsent } from './partner.js';

/** Bookings in these states have a technician on the way or on site: deletion waits until they finish. */
const IN_PROGRESS = ['on_the_way', 'started', 'quote_pending', 'in_progress'];
/** Bookings in these states are cancelled when the customer deletes their account. */
const CANCELLABLE = ['unscheduled', 'booked', 'assigned'];

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Turns a stored photo URL back into its storage key (local `/files/<key>` or Supabase public URL). */
export function storageKeyFromUrl(url: string): string | null {
  if (url.startsWith('/files/')) return url.slice('/files/'.length) || null;
  const m = url.match(/\/storage\/v1\/object\/public\/[^/]+\/(.+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * Deletes a customer account (Apple 5.1.1(v), Google Play User Data policy).
 *
 * Personal data is erased: name, phone, email, Google link, site addresses and notes, photos,
 * reviews, issue text, notifications, push tokens and OTPs. Booking and payment rows stay
 * (with no personal data left in them) because invoices and payments must be kept for tax law.
 * Upcoming visits are cancelled; a visit that is under way blocks deletion until it finishes.
 */
export async function deleteCustomerAccount(userId: number, actor: 'customer' | 'web' = 'customer') {
  const result = await tx(async () => {
    const u = await one<any>(`SELECT id, role, phone, deleted_at FROM users WHERE id=$1 FOR UPDATE`, [userId]);
    if (!u || u.role !== 'customer' || u.deleted_at) throw notFound('Account not found');

    const busy = await one<any>(`SELECT code FROM bookings WHERE customer_id=$1 AND status = ANY($2::text[]) LIMIT 1`, [userId, IN_PROGRESS]);
    if (busy) {
      throw new HttpError(
        409,
        `A technician visit (${busy.code}) is under way. You can delete your account once it is finished, or call support for help.`,
      );
    }

    // Cancel upcoming visits and active AMC plans.
    const upcoming = await q<any>(`SELECT id, code, worker_id FROM bookings WHERE customer_id=$1 AND status = ANY($2::text[])`, [userId, CANCELLABLE]);
    for (const b of upcoming) await setStatus(b.id, 'cancelled', actor, 'Customer deleted their account');
    await q(`UPDATE subscriptions SET status='cancelled' WHERE customer_id=$1 AND status='active'`, [userId]);

    // Collect photo URLs before the references are cleared, so the files can be removed after commit.
    const photoRows = await q<any>(
      `SELECT photos AS p FROM sites WHERE customer_id=$1
       UNION ALL SELECT before_photos FROM bookings WHERE customer_id=$1
       UNION ALL SELECT after_photos FROM bookings WHERE customer_id=$1
       UNION ALL SELECT photos FROM issues WHERE customer_id=$1`,
      [userId],
    );
    const photos = photoRows.flatMap((r) => asList(r.p));

    await q(
      `UPDATE sites SET label='Deleted', address='Deleted', panel_brand=NULL, inverter_brand=NULL, photos='[]', notes=NULL, monthly_bill=NULL, lat=NULL, lng=NULL, location_source=NULL
       WHERE customer_id=$1`,
      [userId],
    );
    await q(
      `UPDATE bookings SET customer_notes=NULL, review=NULL, before_photos='[]', after_photos='[]' WHERE customer_id=$1`,
      [userId],
    );
    await q(`UPDATE issues SET description='Deleted', photos='[]' WHERE customer_id=$1`, [userId]);
    await q(`DELETE FROM messages WHERE user_id=$1`, [userId]);
    await q(`DELETE FROM device_tokens WHERE user_id=$1`, [userId]);
    await q(`DELETE FROM idempotency_keys WHERE user_id=$1`, [userId]);
    await q(
      `UPDATE invoices SET snapshot = jsonb_set(snapshot, '{buyer}', '{"name":"Customer (details removed)","phone":"","address":"","gstin":""}'::jsonb) WHERE customer_id=$1`,
      [userId],
    );
    if (u.phone) await q(`DELETE FROM otp_codes WHERE phone=$1 AND role IN ('customer','phone_verify','account_delete')`, [u.phone]);
    // If they shared with the partner, this puts them on the partner's removal list.
    await setPartnerConsent(userId, false, 'account_deleted');
    await q(
      `UPDATE users SET name='Deleted customer', phone=NULL, email=NULL, google_id=NULL, active=false, deleted_at=now() WHERE id=$1`,
      [userId],
    );

    return { upcoming, photos };
  });

  // Best effort: the account is already deleted even if a file or a notification fails.
  const storage = getStorage();
  for (const url of new Set(result.photos)) {
    const key = storageKeyFromUrl(url);
    if (key) await storage.delete(key).catch((e) => console.warn('Photo delete failed:', key, e?.message));
  }
  for (const b of result.upcoming) {
    if (b.worker_id) await notify(b.worker_id, ['push'], 'Job cancelled', `${b.code} was cancelled (customer closed their account).`).catch(() => {});
  }
  await notifyAdmin(
    'Customer account deleted',
    `Customer #${userId} deleted their account${result.upcoming.length ? `; ${result.upcoming.length} upcoming visit(s) cancelled` : ''}.`,
  ).catch(() => {});

  return { ok: true, cancelledBookings: result.upcoming.length };
}
