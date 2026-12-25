import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-dec22-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;

const { initDb, closeDb, q, one, UPLOAD_DIR, todayIST, addDays } = await import('../db.js');
const { signToken } = await import('../lib.js');
const { createApp } = await import('../app.js');
const { ensureBaseServiceTypes } = await import('../catalogDefaults.js');
const { optimizeImage, detectImageType } = await import('../storage.js');

let server: Server;
let base: string;
let owner: string;
let ops: string;
let cust: string;
let customerId: number;
let siteId: number;
let zoneId: number;
let stId: number;

async function call(method: string, p: string, token?: string, body?: any) {
  const res = await fetch(base + '/api' + p, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}

/** A booking for our customer, in the given status. */
async function booking(status: string, extra: Record<string, any> = {}) {
  const b = await one<any>(
    `INSERT INTO bookings(code, customer_id, site_id, service_type_id, status, start_otp, date, slot, zone_id, estimate_min, estimate_max)
     VALUES ($1,$2,$3,$4,$5,'1234',$6,'09:00-11:00',$7,500,700) RETURNING *`,
    [`T${Math.random().toString(36).slice(2, 8)}`, customerId, siteId, stId, status, addDays(todayIST(), 3), zoneId],
  );
  for (const [k, v] of Object.entries(extra)) await q(`UPDATE bookings SET ${k}=$2 WHERE id=$1`, [b.id, v]);
  return b;
}

describe('Dec 22 changes: one redo per complaint, office pricing, photo compression, data tools', () => {
  before(async () => {
    await initDb();
    await ensureBaseServiceTypes();
    stId = (await one<any>(`SELECT id FROM service_types WHERE code='cleaning'`)).id;
    zoneId = (await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Z','["313001"]') RETURNING id`)).id;
    owner = signToken({ id: (await one<any>(`INSERT INTO users(role,name,email,admin_role) VALUES ('admin','O','o@x.in','superadmin') RETURNING id`)).id, role: 'admin' });
    ops = signToken({ id: (await one<any>(`INSERT INTO users(role,name,email,admin_role) VALUES ('admin','P','p@x.in','ops') RETURNING id`)).id, role: 'admin' });
    await q(`INSERT INTO users(role,name,phone,zone_ids) VALUES ('worker','Tech','9876522222',$1)`, [JSON.stringify([zoneId])]);
    customerId = (await one<any>(`INSERT INTO users(role,name,phone) VALUES ('customer','C','9811133333') RETURNING id`)).id;
    cust = signToken({ id: customerId, role: 'customer' });
    siteId = (await one<any>(`INSERT INTO sites(customer_id,address,pincode,zone_id,panel_count) VALUES ($1,'a','313001',$2,10) RETURNING id`, [customerId, zoneId])).id;
    const app = createApp();
    await new Promise<void>((r) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as any).port}`;
        r();
      });
    });
  });

  after(async () => {
    await new Promise<void>((r) => server?.close(() => r()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. A job with a complaint cannot be rescheduled, and gets exactly one free redo', async () => {
    const b = await booking('issue_raised');
    const issue = await one<any>(`INSERT INTO issues(booking_id, customer_id, description, wants_redo) VALUES ($1,$2,'dusty',true) RETURNING id`, [b.id, customerId]);
    const slot = { date: addDays(todayIST(), 4), slot: '11:00-13:00' };

    const r1 = await call('POST', `/admin/bookings/${b.id}/reschedule`, owner, slot);
    assert.equal(r1.status, 400);
    assert.match(r1.data.error, /free redo/);

    const redo = await call('POST', `/admin/issues/${issue.id}/redo`, owner, slot);
    assert.equal(redo.status, 200, JSON.stringify(redo.data));
    assert.equal(redo.data.is_redo, true);

    // A second complaint on the same job must not create a second work order.
    const issue2 = await one<any>(`INSERT INTO issues(booking_id, customer_id, description) VALUES ($1,$2,'again') RETURNING id`, [b.id, customerId]);
    const dup = await call('POST', `/admin/issues/${issue2.id}/redo`, owner, { date: addDays(todayIST(), 5), slot: '09:00-11:00' });
    assert.equal(dup.status, 409);
    const redos = await one<any>(`SELECT count(*)::int AS n FROM bookings WHERE parent_booking_id=$1`, [b.id]);
    assert.equal(redos.n, 1);
  });

  it('2. Reschedule still works before the technician starts, and is blocked once started', async () => {
    const ok = await call('POST', `/admin/bookings/${(await booking('booked')).id}/reschedule`, owner, { date: addDays(todayIST(), 6), slot: '14:00-16:00' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const started = await call('POST', `/admin/bookings/${(await booking('started')).id}/reschedule`, owner, { date: addDays(todayIST(), 6), slot: '16:00-18:00' });
    assert.equal(started.status, 400);
  });

  it('3. Office price: validated, needs customer approval, AMC extras, rejection', async () => {
    const b = await booking('work_submitted');
    assert.equal((await call('POST', `/admin/bookings/${b.id}/price`, owner, { items: [] })).status, 400);
    assert.equal((await call('POST', `/admin/bookings/${b.id}/price`, owner, { items: [{ label: '', amount: 100 }] })).status, 400);
    const set = await call('POST', `/admin/bookings/${b.id}/price`, owner, { items: [{ label: 'Cleaning', amount: 600 }] });
    assert.equal(set.data.quote_status, 'pending');
    assert.equal(set.data.status, 'work_submitted');
    assert.equal((await call('GET', `/bookings/${b.id}`, cust)).data.amount_due.total, 0, 'not payable before approval');

    const rej = await call('POST', `/bookings/${b.id}/quote/reject`, cust);
    assert.equal(rej.data.quote_status, 'rejected');
    await call('POST', `/admin/bookings/${b.id}/price`, owner, { items: [{ label: 'Cleaning', amount: 550 }] });
    const ok = await call('POST', `/bookings/${b.id}/quote/approve`, cust);
    assert.equal(ok.data.quote_status, 'approved');
    assert.equal((await call('GET', `/bookings/${b.id}`, cust)).data.amount_due.total, 550);

    const amc = await booking('in_progress', { payment_mode: 'amc' });
    const extra = await call('POST', `/admin/bookings/${amc.id}/price`, owner, { items: [{ label: 'Site inspection', amount: 300 }] });
    assert.equal(extra.data.final_amount, 300);
    const msg = await one<any>(`SELECT title FROM messages WHERE user_id=$1 ORDER BY id DESC LIMIT 1`, [customerId]);
    assert.match(msg.title, /extra charges/);
  });

  it('4. Photos are shrunk to 1600px WebP and lose their metadata (GPS)', async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: { r: 90, g: 120, b: 160 } } })
      .jpeg({ quality: 98 })
      .withExif({ IFD0: { Copyright: 'secret-location-test' } })
      .toBuffer();
    const { buf, detected } = await optimizeImage(big, detectImageType(big)!);
    const meta = await sharp(buf).metadata();
    assert.equal(detected.ext, '.webp');
    assert.equal(Math.max(meta.width!, meta.height!), 1600);
    assert.equal(meta.exif, undefined, 'metadata removed');
    assert.ok(buf.length < big.length, `smaller: ${buf.length} < ${big.length}`);

    const tiny = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#888' } }).png().toBuffer();
    const t = await optimizeImage(tiny, detectImageType(tiny)!);
    assert.equal((await sharp(t.buf).metadata()).width, 200, 'small images are not enlarged');
  });

  it('5. Data tools are owner-only; export is a ZIP; empty photos clears files and references', async () => {
    assert.equal((await call('GET', '/admin/data/summary', ops)).status, 403);
    assert.equal((await call('POST', '/admin/data/flush', ops, { confirm: 'DELETE ALL DATA' })).status, 403);

    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, 'p1.jpg'), 'x');
    await q(`UPDATE sites SET photos='["/files/p1.jpg"]' WHERE id=$1`, [siteId]);

    const sum = await call('GET', '/admin/data/summary', owner);
    assert.equal(sum.data.photos.count, 1);

    const zip = await call('GET', '/admin/data/export', owner);
    assert.equal(zip.status, 200);
    assert.match(zip.headers.get('content-type') || '', /zip/);
    assert.equal((zip.data as Buffer).subarray(0, 2).toString(), 'PK', 'is a ZIP file');
    assert.ok((zip.data as Buffer).includes(Buffer.from('bookings.csv')));
    assert.ok(!(zip.data as Buffer).includes(Buffer.from('password_hash')), 'no password hashes in export');

    assert.equal((await call('POST', '/admin/data/empty-photos', owner, { confirm: 'nope' })).status, 400);
    const emptied = await call('POST', '/admin/data/empty-photos', owner, { confirm: 'DELETE PHOTOS' });
    assert.equal(emptied.data.photosDeleted, 1);
    assert.equal(fs.existsSync(path.join(UPLOAD_DIR, 'p1.jpg')), false);
    assert.deepEqual((await one<any>(`SELECT photos FROM sites WHERE id=$1`, [siteId])).photos, []);
  });

  it('6. Flush deletes customers and activity but keeps setup', async () => {
    assert.equal((await call('POST', '/admin/data/flush', owner, { confirm: 'delete all data' })).status, 400);
    const r = await call('POST', '/admin/data/flush', owner, { confirm: 'DELETE ALL DATA' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const n = await one<any>(
      `SELECT (SELECT count(*)::int FROM users WHERE role='customer') AS customers, (SELECT count(*)::int FROM bookings) AS bookings,
              (SELECT count(*)::int FROM sites) AS sites, (SELECT count(*)::int FROM users WHERE role='worker') AS workers,
              (SELECT count(*)::int FROM zones) AS zones, (SELECT count(*)::int FROM service_types) AS services,
              (SELECT count(*)::int FROM users WHERE role='admin') AS admins`,
    );
    assert.deepEqual([n.customers, n.bookings, n.sites], [0, 0, 0]);
    assert.ok(n.workers >= 1 && n.zones >= 1 && n.services >= 1 && n.admins >= 2, 'setup kept');
    assert.equal((await call('GET', '/bookings', cust)).status, 401, 'old customer token no longer works');
  });
  it('7. A login whose role no longer matches the account is refused', async () => {
    const w = await one<any>(`SELECT id FROM users WHERE role='worker' LIMIT 1`);
    const forged = signToken({ id: w.id, role: 'admin' });
    assert.equal((await call('GET', '/admin/overview', forged)).status, 401);
    assert.equal((await call('GET', '/worker/jobs', signToken({ id: w.id, role: 'worker' }))).status, 200);
  });
});
