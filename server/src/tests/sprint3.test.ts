import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-sprint3-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;

const dbMod = await import('../db.js');
const libMod = await import('../lib.js');
const appMod = await import('../app.js');

const { initDb, closeDb, q, one, json, todayIST, addDays } = dbMod;
const { signToken, ensureDefaultAdmin } = libMod;
const { createApp } = appMod;

let server: Server;
let baseUrl: string;
let customerToken: string;
let adminToken: string;

async function api(urlPath: string, opts: { method?: string; token?: string; body?: any; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, headers: res.headers };
}

describe('Sprint 3: Pagination Headers, Envelopes & CORS Header Exposure', () => {
  before(async () => {
    await initDb();
    await ensureDefaultAdmin();

    const z1 = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Udaipur City', $1) RETURNING *`, [json(['313001'])]);
    const st1 = await one<any>(
      `INSERT INTO service_types(code, name, base_min, base_max, per_panel_min, per_panel_max) VALUES ('cleaning','Cleaning',300,400,40,50) RETURNING *`,
    );

    const cust = await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer','Kiran','9876543288','kiran@example.com') RETURNING *`);
    await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer','Mohan','9876543289','mohan@example.com') RETURNING *`);
    await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer','Sita','9876543290','sita@example.com') RETURNING *`);

    const site = await one<any>(
      `INSERT INTO sites(customer_id, label, address, pincode, zone_id, system_kw, panel_count)
       VALUES ($1,'Home','100 ft Road','313001',$2,5,10) RETURNING *`,
      [cust.id, z1.id],
    );

    for (let i = 1; i <= 5; i++) {
      const bk = await one<any>(
        `INSERT INTO bookings(code, customer_id, site_id, service_type_id, date, slot, zone_id, status, start_otp)
         VALUES ($1,$2,$3,$4,$5,'09:00-11:00',$6,'booked','1234') RETURNING id`,
        [`DS200${i}`, cust.id, site.id, st1.id, addDays(todayIST(), i), z1.id],
      );
      await q(`INSERT INTO payments(customer_id, booking_id, amount, method) VALUES ($1,$2,$3,'online')`, [cust.id, bk.id, 500 + i * 50]);
      await q(`INSERT INTO messages(channel, user_id, "to", title, body) VALUES ('sms',$1,'9876543288','Hi','Msg ' || $2)`, [cust.id, String(i)]);
    }

    customerToken = signToken({ id: cust.id, role: 'customer' });

    const app = createApp({ allowedOrigins: ['https://admin.drsolar.in'], demoMode: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await api('/api/auth/admin', { method: 'POST', body: { password: libMod.ADMIN_PASSWORD } });
    adminToken = loginRes.data.token;
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. Paginates /api/admin/bookings with backward-compatible array default + X-Total-Count headers', async () => {
    const page1 = await api('/api/admin/bookings?limit=2&page=1', {
      token: adminToken,
      headers: { Origin: 'https://admin.drsolar.in' },
    });
    assert.equal(page1.status, 200);
    assert.ok(Array.isArray(page1.data));
    assert.equal(page1.data.length, 2);
    assert.equal(page1.headers.get('x-total-count'), '5');
    assert.equal(page1.headers.get('x-limit'), '2');
    assert.equal(page1.headers.get('x-offset'), '0');
    assert.equal(page1.headers.get('x-has-more'), 'true');
    assert.match(page1.headers.get('access-control-expose-headers') || '', /X-Total-Count/i);

    const page3 = await api('/api/admin/bookings?limit=2&page=3&paginated=1', { token: adminToken });
    assert.equal(page3.status, 200);
    assert.equal(page3.data.items.length, 1);
    assert.equal(page3.data.total, 5);
    assert.equal(page3.data.offset, 4);
    assert.equal(page3.data.hasMore, false);
  });

  it('2. Paginates /api/admin/payments, /api/admin/customers, /api/admin/outbox, and customer /api/bookings', async () => {
    const pays = await api('/api/admin/payments?limit=2&offset=2&paginated=1', { token: adminToken });
    assert.equal(pays.status, 200);
    assert.equal(pays.data.items.length, 2);
    assert.equal(pays.data.total, 5);
    assert.equal(pays.data.hasMore, true);

    const custs = await api('/api/admin/customers?limit=2&page=1&paginated=1', { token: adminToken });
    assert.equal(custs.status, 200);
    assert.equal(custs.data.items.length, 2);
    assert.equal(custs.data.total, 3);
    assert.equal(custs.data.hasMore, true);

    const outbox = await api('/api/admin/outbox?channel=sms&limit=3&paginated=1', { token: adminToken });
    assert.equal(outbox.status, 200);
    assert.equal(outbox.data.items.length, 3);
    assert.equal(outbox.data.total, 5);

    const myBookings = await api('/api/bookings?limit=2&offset=0', { token: customerToken });
    assert.equal(myBookings.status, 200);
    assert.ok(Array.isArray(myBookings.data));
    assert.equal(myBookings.data.length, 2);
    assert.equal(myBookings.headers.get('x-total-count'), '5');
  });
});
