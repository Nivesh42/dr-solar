import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-compliance-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;

const { initDb, closeDb, q, one, UPLOAD_DIR } = await import('../db.js');
const { signToken } = await import('../lib.js');
const { createApp } = await import('../app.js');
const { resetRateLimits } = await import('../security.js');
const { storageKeyFromUrl } = await import('../accountDeletion.js');

let server: Server;
let baseUrl: string;
let serviceTypeId: number;

async function api(urlPath: string, opts: { method?: string; token?: string; body?: any } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, headers: res.headers };
}

/** Customer with a site (with a photo on disk), one upcoming booking, and one completed paid booking. */
async function makeCustomer(phone: string) {
  const u = await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer','Ravi',$1,'ravi@example.com') RETURNING *`, [phone]);
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const photoKey = `test-${phone}.jpg`;
  fs.writeFileSync(path.join(UPLOAD_DIR, photoKey), 'x');
  const site = await one<any>(
    `INSERT INTO sites(customer_id, address, pincode, photos, notes) VALUES ($1,'12 Lake Road, Udaipur','313001',$2,'Gate code 1234') RETURNING *`,
    [u.id, JSON.stringify([`/files/${photoKey}`])],
  );
  const upcoming = await one<any>(
    `INSERT INTO bookings(code, customer_id, site_id, service_type_id, status, start_otp, customer_notes, date, slot)
     VALUES ($1,$2,$3,$4,'booked','1234','Call before coming','2027-01-10','09:00-11:00') RETURNING *`,
    [`T${phone}a`, u.id, site.id, serviceTypeId],
  );
  const done = await one<any>(
    `INSERT INTO bookings(code, customer_id, site_id, service_type_id, status, start_otp, review, rating, final_amount)
     VALUES ($1,$2,$3,$4,'completed','1234','Great job',5,800) RETURNING *`,
    [`T${phone}b`, u.id, site.id, serviceTypeId],
  );
  await q(`INSERT INTO payments(customer_id, booking_id, amount, method) VALUES ($1,$2,800,'cash')`, [u.id, done.id]);
  await q(`INSERT INTO messages(channel, user_id, "to", title, body) VALUES ('push',$1,$2,'Hi','Hello')`, [u.id, phone]);
  return { user: u, site, upcoming, done, photoKey, token: signToken({ id: u.id, role: 'customer' }) };
}

describe('Store compliance: account deletion, review login, public pages', () => {
  before(async () => {
    await initDb();
    serviceTypeId = (await one<any>(`INSERT INTO service_types(code, name) VALUES ('cmp-clean','Cleaning') RETURNING id`)).id;
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
        resolve();
      });
    });
  });

  beforeEach(() => {
    resetRateLimits();
    delete process.env.REVIEW_TEST_PHONE;
    delete process.env.REVIEW_TEST_OTP;
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. DELETE /api/auth/me erases personal data, keeps payment records, cancels upcoming visits and kills the token', async () => {
    const c = await makeCustomer('9811100001');
    const res = await api('/api/auth/me', { method: 'DELETE', token: c.token });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.cancelledBookings, 1);

    const u = await one<any>(`SELECT * FROM users WHERE id=$1`, [c.user.id]);
    assert.equal(u.phone, null);
    assert.equal(u.email, null);
    assert.equal(u.google_id, null);
    assert.equal(u.active, false);
    assert.ok(u.deleted_at);

    const site = await one<any>(`SELECT * FROM sites WHERE id=$1`, [c.site.id]);
    assert.equal(site.address, 'Deleted');
    assert.equal(site.notes, null);
    assert.deepEqual(site.photos, []);
    assert.equal(fs.existsSync(path.join(UPLOAD_DIR, c.photoKey)), false, 'photo file should be removed');

    assert.equal((await one<any>(`SELECT status FROM bookings WHERE id=$1`, [c.upcoming.id])).status, 'cancelled');
    const done = await one<any>(`SELECT * FROM bookings WHERE id=$1`, [c.done.id]);
    assert.equal(done.review, null);
    assert.equal(done.final_amount, 800, 'invoice amount kept');
    assert.equal((await one<any>(`SELECT count(*)::int AS n FROM payments WHERE customer_id=$1`, [c.user.id])).n, 1, 'payment kept');
    assert.equal((await one<any>(`SELECT count(*)::int AS n FROM messages WHERE user_id=$1`, [c.user.id])).n, 0);

    const again = await api('/api/auth/me', { token: c.token });
    assert.equal(again.status, 401, 'old token must stop working');
    const bookings = await api('/api/bookings', { token: c.token });
    assert.equal(bookings.status, 401);
  });

  it('2. The same phone can sign up again as a fresh account after deletion', async () => {
    const req = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9811100001' } });
    const v = await api('/api/auth/otp/verify', { method: 'POST', body: { phone: '9811100001', code: req.data.demoOtp } });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    assert.equal(v.data.isNew, true);
    assert.equal(v.data.user.name, null);
  });

  it('3. Deletion is refused while a technician visit is under way', async () => {
    const c = await makeCustomer('9811100002');
    await q(`UPDATE bookings SET status='in_progress' WHERE id=$1`, [c.upcoming.id]);
    const res = await api('/api/auth/me', { method: 'DELETE', token: c.token });
    assert.equal(res.status, 409);
    assert.match(res.data.error, /under way/);
    assert.equal((await one<any>(`SELECT deleted_at FROM users WHERE id=$1`, [c.user.id])).deleted_at, null);
  });

  it('4. Workers cannot use the customer delete endpoint', async () => {
    const w = await one<any>(`INSERT INTO users(role, name, phone) VALUES ('worker','Tech','9811100009') RETURNING id`);
    const res = await api('/api/auth/me', { method: 'DELETE', token: signToken({ id: w.id, role: 'worker' }) });
    assert.equal(res.status, 403);
  });

  it('5. Web deletion: OTP request + confirm deletes the account; unknown numbers get the same reply', async () => {
    const c = await makeCustomer('9811100003');
    const unknown = await api('/api/auth/delete-account/request', { method: 'POST', body: { phone: '9811199999' } });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.data.demoOtp, undefined);

    const req = await api('/api/auth/delete-account/request', { method: 'POST', body: { phone: '9811100003' } });
    assert.equal(req.status, 200);
    const wrong = await api('/api/auth/delete-account/confirm', { method: 'POST', body: { phone: '9811100003', code: '000000' === req.data.demoOtp ? '111111' : '000000' } });
    assert.equal(wrong.status, 400);
    const ok = await api('/api/auth/delete-account/confirm', { method: 'POST', body: { phone: '9811100003', code: req.data.demoOtp } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.ok((await one<any>(`SELECT deleted_at FROM users WHERE id=$1`, [c.user.id])).deleted_at);
  });

  it('6. Review login: fixed OTP for the configured number, no SMS sent; other numbers unaffected', async () => {
    process.env.REVIEW_TEST_PHONE = '+91 98111 00004';
    process.env.REVIEW_TEST_OTP = '246810';
    const before = (await one<any>(`SELECT count(*)::int AS n FROM messages WHERE channel='sms'`)).n;
    const req = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9811100004' } });
    assert.equal(req.status, 200);
    assert.equal((await one<any>(`SELECT count(*)::int AS n FROM messages WHERE channel='sms'`)).n, before, 'no SMS for the review number');
    const v = await api('/api/auth/otp/verify', { method: 'POST', body: { phone: '9811100004', code: '246810' } });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    assert.ok(v.data.token);

    const other = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9811100005' } });
    assert.notEqual(other.data.demoOtp, undefined);
    const bad = await api('/api/auth/otp/verify', { method: 'POST', body: { phone: '9811100005', code: other.data.demoOtp === '246810' ? '135790' : '246810' } });
    assert.equal(bad.status, 400, 'fixed OTP must not work for other numbers');
  });

  it('7. Review login is off unless both env values are valid', async () => {
    process.env.REVIEW_TEST_PHONE = '9811100006';
    process.env.REVIEW_TEST_OTP = '12'; // too short
    const req = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9811100006' } });
    assert.notEqual(req.data.demoOtp, '12');
    assert.match(req.data.demoOtp, /^\d{6}$/);
  });

  it('8. Public /privacy, /support and /delete-account pages are served as HTML', async () => {
    for (const p of ['/privacy', '/support', '/delete-account']) {
      const res = await api(p);
      assert.equal(res.status, 200, p);
      assert.match(res.headers.get('content-type') || '', /text\/html/);
      assert.match(String(res.data), /Dr Solar/);
    }
    assert.match(String((await api('/privacy')).data), /Delete your account|delete your account/i);
    assert.match(String((await api('/delete-account')).data), /\/api\/auth\/delete-account\/request/);
  });

  it('9. storageKeyFromUrl handles local and Supabase URLs', () => {
    assert.equal(storageKeyFromUrl('/files/abc.jpg'), 'abc.jpg');
    assert.equal(storageKeyFromUrl('https://x.supabase.co/storage/v1/object/public/photos/2026-12/a%20b.jpg'), '2026-12/a b.jpg');
    assert.equal(storageKeyFromUrl('https://example.com/other.jpg'), null);
  });
});
