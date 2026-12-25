import type { Response } from 'express';
import { ZipArchive } from 'archiver';
import { q, one, tx, todayIST } from './db.js';
import { getStorage } from './storage.js';
import { toCsv } from './partner.js';

/**
 * Owner-only data tools: export everything, download/empty the photo bucket, and flush activity data.
 * "Flush" keeps the business setup (services, AMC plans, zones, technicians, admins, settings).
 */

/** Tables included in the data export, in a sensible reading order. */
const EXPORT_TABLES: { name: string; sql: string }[] = [
  { name: 'customers', sql: `SELECT id, phone, email, name, active, deleted_at, partner_share, partner_ref, created_at FROM users WHERE role='customer' ORDER BY id` },
  { name: 'technicians', sql: `SELECT id, phone, email, name, zone_ids, work_start, work_end, daily_capacity, leave_dates, active, created_at FROM users WHERE role='worker' ORDER BY id` },
  { name: 'admins', sql: `SELECT id, email, name, admin_role, active, created_at FROM users WHERE role='admin' ORDER BY id` },
  { name: 'sites', sql: `SELECT * FROM sites ORDER BY id` },
  { name: 'bookings', sql: `SELECT * FROM bookings ORDER BY id` },
  { name: 'booking_events', sql: `SELECT * FROM booking_events ORDER BY id` },
  { name: 'issues', sql: `SELECT * FROM issues ORDER BY id` },
  { name: 'payments', sql: `SELECT * FROM payments ORDER BY id` },
  { name: 'invoices', sql: `SELECT * FROM invoices ORDER BY id` },
  { name: 'payment_orders', sql: `SELECT * FROM payment_orders ORDER BY id` },
  { name: 'amc_subscriptions', sql: `SELECT * FROM subscriptions ORDER BY id` },
  { name: 'amc_plans', sql: `SELECT * FROM amc_plans ORDER BY id` },
  { name: 'service_types', sql: `SELECT * FROM service_types ORDER BY id` },
  { name: 'zones', sql: `SELECT * FROM zones ORDER BY id` },
  { name: 'messages', sql: `SELECT * FROM messages ORDER BY id` },
  { name: 'partner_consents', sql: `SELECT * FROM partner_consents ORDER BY id` },
  { name: 'settings', sql: `SELECT key, value FROM settings ORDER BY key` },
];

/** Activity tables emptied by "flush"; setup tables are not in this list. */
const FLUSH_TABLES = [
  'invoices', 'invoice_counters', 'idempotency_keys', 'booking_events', 'issues', 'payments', 'payment_orders', 'bookings', 'subscriptions', 'sites',
  'messages', 'partner_consents', 'otp_codes', 'webhook_events',
];

const flat = (v: unknown) => (v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);

export async function dataSummary() {
  const counts = await one<any>(
    `SELECT (SELECT count(*)::int FROM users WHERE role='customer' AND deleted_at IS NULL) AS customers,
            (SELECT count(*)::int FROM users WHERE role='worker') AS technicians,
            (SELECT count(*)::int FROM sites) AS sites,
            (SELECT count(*)::int FROM bookings) AS bookings,
            (SELECT count(*)::int FROM payments) AS payments,
            (SELECT count(*)::int FROM issues) AS issues,
            (SELECT count(*)::int FROM messages) AS messages`,
  );
  let photos = { count: 0, bytes: 0, error: null as string | null };
  try {
    const list = await getStorage().list();
    photos = { count: list.length, bytes: list.reduce((a, p) => a + p.size, 0), error: null };
  } catch (e: any) {
    photos.error = e?.message || 'Could not read photo storage';
  }
  return { ...counts, photos };
}

/** Streams a ZIP with one CSV per table. */
export async function streamDataExport(res: Response) {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="dr-solar-data-${todayIST()}.zip"`);
  res.setHeader('Cache-Control', 'no-store');
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.pipe(res);
  for (const t of EXPORT_TABLES) {
    const rows = (await q<any>(t.sql)).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, flat(v)])));
    const cols = rows.length ? Object.keys(rows[0]) : ['(empty)'];
    zip.append(toCsv(rows, cols), { name: `${t.name}.csv` });
  }
  zip.append(
    `Dr Solar data export\nCreated: ${new Date().toISOString()}\nOne CSV file per table. Photos are exported separately (Data page → Download photos).\n`,
    { name: 'README.txt' },
  );
  await zip.finalize();
}

/** Streams a ZIP of every stored photo, one at a time to keep memory low. */
export async function streamPhotosExport(res: Response) {
  const storage = getStorage();
  const list = await storage.list();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="dr-solar-photos-${todayIST()}.zip"`);
  res.setHeader('Cache-Control', 'no-store');
  const zip = new ZipArchive({ store: true }); // JPEGs are already compressed
  zip.pipe(res);
  for (const p of list) {
    try {
      zip.append(await storage.read(p.key), { name: `photos/${p.key}` });
    } catch {
      zip.append(`Could not download ${p.key}\n`, { name: `photos/_errors/${p.key.replace(/\//g, '_')}.txt` });
    }
  }
  if (!list.length) zip.append('No photos stored.\n', { name: 'README.txt' });
  await zip.finalize();
}

/** Deletes every stored photo and clears all photo references so no screen shows a broken image. */
export async function emptyPhotos() {
  const storage = getStorage();
  const list = await storage.list();
  await storage.deleteMany(list.map((p) => p.key));
  await tx(async () => {
    await q(`UPDATE sites SET photos='[]' WHERE photos <> '[]'`);
    await q(`UPDATE bookings SET before_photos='[]', after_photos='[]' WHERE before_photos <> '[]' OR after_photos <> '[]'`);
    await q(`UPDATE issues SET photos='[]' WHERE photos <> '[]'`);
  });
  return { photosDeleted: list.length, bytesFreed: list.reduce((a, p) => a + p.size, 0) };
}

/** Removes all customers and activity, plus all photos. Keeps services, plans, zones, technicians, admins, settings. */
export async function flushActivity() {
  const before = await dataSummary();
  const photos = await emptyPhotos();
  await tx(async () => {
    await q(`TRUNCATE ${FLUSH_TABLES.join(', ')}`);
    await q(`DELETE FROM device_tokens WHERE user_id IN (SELECT id FROM users WHERE role='customer')`);
    await q(`DELETE FROM users WHERE role='customer'`);
  });
  return { customersDeleted: before.customers, bookingsDeleted: before.bookings, ...photos };
}
