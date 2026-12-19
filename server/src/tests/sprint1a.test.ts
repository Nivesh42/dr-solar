import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-sprint1a-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';

// Dynamic imports so db.ts reads STORAGE_DIR after it is set above
const dbMod = await import('../db.js');
const libMod = await import('../lib.js');
const customerMod = await import('../routes/customer.js');
const adminMod = await import('../routes/admin.js');

const { initDb, closeDb, q, one, json, todayIST, addDays, addMonths } = dbMod;
const { signToken, HttpError } = libMod;
const { customerRouter, scheduleAmcVisits } = customerMod;
const { adminRouter } = adminMod;

let server: Server;
let baseUrl: string;
let customerToken: string;
let adminToken: string;
let zone1Id: number;
let zone2Id: number;
let siteId: number;
let cleaningId: number;
let maintId: number;
let worker1Id: number;
let worker2Id: number;

async function api(urlPath: string, opts: { method?: string; token?: string; body?: any } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe('Sprint 1A: DB Integrity, Concurrency, AMC Spacing & Admin Validation', () => {
  before(async () => {
    await initDb();

    // Minimal fixture data: 2 zones, 2 service types, 1 customer + site, 1 admin, 2 workers
    const z1 = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Udaipur Central', $1) RETURNING *`, [json(['313001'])]);
    const z2 = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Hiran Magri', $1) RETURNING *`, [json(['313002'])]);
    zone1Id = z1.id;
    zone2Id = z2.id;

    const st1 = await one<any>(
      `INSERT INTO service_types(code, name, base_min, base_max, per_panel_min, per_panel_max) VALUES ('cleaning','Cleaning',300,400,40,50) RETURNING *`,
    );
    const st2 = await one<any>(
      `INSERT INTO service_types(code, name, base_min, base_max, per_panel_min, per_panel_max) VALUES ('maintenance','Maintenance',500,700,50,70) RETURNING *`,
    );
    cleaningId = st1.id;
    maintId = st2.id;

    const cust = await one<any>(`INSERT INTO users(role, name, phone) VALUES ('customer','Aarav','9876543210') RETURNING *`);
    const adm = await one<any>(`INSERT INTO users(role, name, phone) VALUES ('admin','Admin','9000000000') RETURNING *`);

    // Only ONE worker covers zone1, capacity 2/day, shift 09:00-18:00
    const w1 = await one<any>(
      `INSERT INTO users(role, name, phone, zone_ids, work_start, work_end, daily_capacity, leave_dates)
       VALUES ('worker','Ramesh','9111111111',$1,'09:00','18:00',2,$2) RETURNING *`,
      [json([zone1Id]), json([addDays(todayIST(), 10)])],
    );
    // Worker 2 covers zone2 ONLY
    const w2 = await one<any>(
      `INSERT INTO users(role, name, phone, zone_ids, work_start, work_end, daily_capacity)
       VALUES ('worker','Suresh','9222222222',$1,'09:00','18:00',4) RETURNING *`,
      [json([zone2Id])],
    );
    worker1Id = w1.id;
    worker2Id = w2.id;

    const site = await one<any>(
      `INSERT INTO sites(customer_id, label, address, pincode, zone_id, system_kw, panel_count)
       VALUES ($1,'Home','12 Fatehpura','313001',$2,5,10) RETURNING *`,
      [cust.id, zone1Id],
    );
    siteId = site.id;

    customerToken = signToken({ id: cust.id, role: 'customer' });
    adminToken = signToken({ id: adm.id, role: 'admin' });

    const app = express();
    app.use(express.json());
    app.use('/api', customerRouter);
    app.use('/api/admin', adminRouter);
    app.use((err: any, _req: any, res: any, _next: any) => {
      const status = err instanceof HttpError ? err.status : 500;
      res.status(status).json({ error: err?.message || 'Internal error' });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. Generates unique sequence-based booking codes even under concurrency', async () => {
    const d1 = addDays(todayIST(), 2);
    const d2 = addDays(todayIST(), 3);
    const [r1, r2] = await Promise.all([
      api('/api/bookings', { method: 'POST', token: customerToken, body: { siteId, serviceTypeId: cleaningId, date: d1, slot: '09:00-11:00' } }),
      api('/api/bookings', { method: 'POST', token: customerToken, body: { siteId, serviceTypeId: cleaningId, date: d2, slot: '09:00-11:00' } }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.notEqual(r1.data.code, r2.data.code);
    assert.match(r1.data.code, /^DS\d+$/);
    assert.match(r2.data.code, /^DS\d+$/);
  });

  it('2. Prevents concurrent overbooking on the last open slot in a zone', async () => {
    const targetDate = addDays(todayIST(), 4);
    const reqBody = { siteId, serviceTypeId: cleaningId, date: targetDate, slot: '11:00-13:00' };
    const [a, b] = await Promise.all([
      api('/api/bookings', { method: 'POST', token: customerToken, body: reqBody }),
      api('/api/bookings', { method: 'POST', token: customerToken, body: reqBody }),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409]);
  });

  it('3. Schedules high-frequency AMC plans (28 visits) strictly inside [start_date, end_date]', () => {
    const start = '2026-01-01';
    const end = addDays(addMonths(start, 12), -1); // 2026-12-31
    const visits = scheduleAmcVisits(start, end, [
      { service_type_id: cleaningId, count: 24 },
      { service_type_id: maintId, count: 4 },
    ]);
    assert.equal(visits.length, 28);
    assert.equal(visits[0].due, start);
    for (let i = 0; i < visits.length; i++) {
      assert.ok(visits[i].due >= start, `visit ${i} before start: ${visits[i].due}`);
      assert.ok(visits[i].due <= end, `visit ${i} overflowed end_date (${end}): ${visits[i].due}`);
      if (i > 0) {
        assert.ok(visits[i].due > visits[i - 1].due, `visit ${i} collided with previous visit`);
      }
    }
  });

  it('4. Enforces worker zone, leave, and slot validation on admin assignment', async () => {
    const d = addDays(todayIST(), 5);
    const created = await api('/api/bookings', {
      method: 'POST',
      token: customerToken,
      body: { siteId, serviceTypeId: cleaningId, date: d, slot: '14:00-16:00' },
    });
    assert.equal(created.status, 200);
    const bookingId = created.data.id;

    // Worker 2 does not cover zone 1 -> 400
    const wrongZone = await api(`/api/admin/bookings/${bookingId}/assign`, {
      method: 'POST',
      token: adminToken,
      body: { workerId: worker2Id },
    });
    assert.equal(wrongZone.status, 400);

    // Worker 1 covers zone 1 -> 200
    const rightZone = await api(`/api/admin/bookings/${bookingId}/assign`, {
      method: 'POST',
      token: adminToken,
      body: { workerId: worker1Id },
    });
    assert.equal(rightZone.status, 200);
    assert.equal(rightZone.data.worker_id, worker1Id);

    // Rescheduling to a past date -> 400
    const pastResched = await api(`/api/admin/bookings/${bookingId}/reschedule`, {
      method: 'POST',
      token: adminToken,
      body: { date: addDays(todayIST(), -1), slot: '09:00-11:00' },
    });
    assert.equal(pastResched.status, 400);
  });

  it('5. Returns clean 400/409 errors on invalid or duplicate admin CRUD payloads', async () => {
    const dupService = await api('/api/admin/service-types', {
      method: 'POST',
      token: adminToken,
      body: { code: 'cleaning', name: 'Duplicate Cleaning', base_min: 300, base_max: 500, per_panel_min: 40, per_panel_max: 60 },
    });
    assert.equal(dupService.status, 409);

    const badPrice = await api('/api/admin/service-types', {
      method: 'POST',
      token: adminToken,
      body: { code: 'bad_price', name: 'Bad', base_min: 600, base_max: 300 },
    });
    assert.equal(badPrice.status, 400);

    const dupWorker = await api('/api/admin/workers', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Clone', phone: '9111111111' },
    });
    assert.equal(dupWorker.status, 409);
  });

  it('6. Prevents double payment under concurrent requests', async () => {
    const d = addDays(todayIST(), 6);
    const created = await api('/api/bookings', {
      method: 'POST',
      token: customerToken,
      body: { siteId, serviceTypeId: cleaningId, date: d, slot: '16:00-18:00' },
    });
    const bookingId = created.data.id;
    await q(`UPDATE bookings SET final_amount=800, quote_status='approved' WHERE id=$1`, [bookingId]);

    const [p1, p2] = await Promise.all([
      api(`/api/bookings/${bookingId}/pay`, { method: 'POST', token: customerToken }),
      api(`/api/bookings/${bookingId}/pay`, { method: 'POST', token: customerToken }),
    ]);
    assert.deepEqual([p1.status, p2.status].sort(), [200, 409]);

    const rows = await q(`SELECT * FROM payments WHERE booking_id=$1`, [bookingId]);
    assert.equal(rows.length, 1);
  });
});
