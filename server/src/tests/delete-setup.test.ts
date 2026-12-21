import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-del-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;

const { initDb, closeDb, q, one } = await import('../db.js');
const { signToken } = await import('../lib.js');
const { createApp } = await import('../app.js');

let server: Server;
let base: string;
let admin: string;
let customerId: number;
let siteId: number;

async function call(method: string, p: string, body?: any) {
  const res = await fetch(base + '/api' + p, {
    method,
    headers: { Authorization: `Bearer ${admin}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const del = (p: string) => call('DELETE', p);
let seq = 0;
async function booking(fields: Record<string, any>) {
  const st = fields.service_type_id ?? (await one<any>(`SELECT id FROM service_types LIMIT 1`)).id;
  return one<any>(
    `INSERT INTO bookings(code, customer_id, site_id, service_type_id, status, start_otp, worker_id, zone_id, date, slot)
     VALUES ($1,$2,$3,$4,$5,'1234',$6,$7,'2027-01-05','09:00-11:00') RETURNING *`,
    [`DEL${++seq}`, customerId, siteId, st, fields.status ?? 'completed', fields.worker_id ?? null, fields.zone_id ?? null],
  );
}
const worker = async (name: string, phone: string, zones: number[] = []) =>
  one<any>(`INSERT INTO users(role,name,phone,zone_ids) VALUES ('worker',$1,$2,$3) RETURNING *`, [name, phone, JSON.stringify(zones)]);

describe('Delete technicians, services, AMC plans and zones safely', () => {
  before(async () => {
    await initDb();
    admin = signToken({ id: (await one<any>(`INSERT INTO users(role,name,email,admin_role) VALUES ('admin','A','a@x.in','superadmin') RETURNING id`)).id, role: 'admin' });
    customerId = (await one<any>(`INSERT INTO users(role,name,phone) VALUES ('customer','C','9811188888') RETURNING id`)).id;
    siteId = (await one<any>(`INSERT INTO sites(customer_id,address,pincode,panel_count) VALUES ($1,'a','313001',8) RETURNING id`, [customerId])).id;
    await q(`INSERT INTO service_types(code,name) VALUES ('del-base','Base service')`);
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

  it('1. Technicians: unused → deleted; open job or unsettled cash → refused; with history → archived and locked out', async () => {
    const fresh = await worker('Fresh', '9876533331');
    const r1 = await del(`/admin/workers/${fresh.id}`);
    assert.equal(r1.data.result, 'removed');
    assert.equal(await one(`SELECT id FROM users WHERE id=$1`, [fresh.id]), null);

    const busy = await worker('Busy', '9876533332');
    await booking({ status: 'assigned', worker_id: busy.id });
    const r2 = await del(`/admin/workers/${busy.id}`);
    assert.equal(r2.status, 409);
    assert.match(r2.data.error, /open job/);

    const cashy = await worker('Cashy', '9876533333');
    const b = await booking({ status: 'completed', worker_id: cashy.id });
    await q(`INSERT INTO payments(customer_id, booking_id, amount, method, collected_by) VALUES ($1,$2,500,'cash',$3)`, [customerId, b.id, cashy.id]);
    const r3 = await del(`/admin/workers/${cashy.id}`);
    assert.equal(r3.status, 409);
    assert.match(r3.data.error, /₹500/);

    await q(`UPDATE payments SET settled=true WHERE collected_by=$1`, [cashy.id]);
    const r4 = await del(`/admin/workers/${cashy.id}`);
    assert.equal(r4.data.result, 'archived');
    const row = await one<any>(`SELECT active, deleted_at, phone, name FROM users WHERE id=$1`, [cashy.id]);
    assert.equal(row.active, false);
    assert.ok(row.deleted_at);
    assert.equal(row.phone, null, 'number freed for a new technician');
    assert.equal(row.name, 'Cashy', 'past jobs keep the name');
    assert.ok(!(await call('GET', '/admin/workers')).data.some((w: any) => w.id === cashy.id), 'hidden from the list');
    const tok = signToken({ id: cashy.id, role: 'worker' });
    const jobs = await fetch(`${base}/api/worker/jobs`, { headers: { Authorization: `Bearer ${tok}` } });
    assert.equal(jobs.status, 401, 'removed technician is logged out');
    assert.equal((await call('POST', '/admin/workers', { name: 'New', phone: '9876533333' })).status, 200, 'same number can be reused');
  });

  it('2. Services: in an AMC plan → refused; used by bookings → archived; unused → deleted', async () => {
    const inPlan = await one<any>(`INSERT INTO service_types(code,name) VALUES ('del-p','In plan') RETURNING id`);
    await q(`INSERT INTO amc_plans(name, visits) VALUES ('Plan X', $1)`, [JSON.stringify([{ service_type_id: inPlan.id, count: 2 }])]);
    const r1 = await del(`/admin/service-types/${inPlan.id}`);
    assert.equal(r1.status, 409);
    assert.match(r1.data.error, /Plan X/);

    const usedSt = await one<any>(`INSERT INTO service_types(code,name) VALUES ('del-u','Used') RETURNING id`);
    await booking({ service_type_id: usedSt.id });
    const r2 = await del(`/admin/service-types/${usedSt.id}`);
    assert.equal(r2.data.result, 'archived');
    assert.ok(!(await call('GET', '/admin/service-types')).data.some((s: any) => s.id === usedSt.id));
    const cat = await (await fetch(`${base}/api/catalog`)).json();
    assert.ok(!cat.serviceTypes.some((s: any) => s.id === usedSt.id), 'customers cannot book it');

    const unused = await one<any>(`INSERT INTO service_types(code,name) VALUES ('del-n','Unused') RETURNING id`);
    assert.equal((await del(`/admin/service-types/${unused.id}`)).data.result, 'removed');
  });

  it('3. AMC plans: with subscriptions → archived (subscriptions continue); unused → deleted', async () => {
    const st = (await one<any>(`SELECT id FROM service_types WHERE code='del-base'`)).id;
    const used = await one<any>(`INSERT INTO amc_plans(name, visits) VALUES ('Old plan', $1) RETURNING id`, [JSON.stringify([{ service_type_id: st, count: 1 }])]);
    await q(`INSERT INTO subscriptions(customer_id, site_id, plan_id, start_date, end_date, price) VALUES ($1,$2,$3,'2026-01-01','2026-12-31',1000)`, [customerId, siteId, used.id]);
    const r1 = await del(`/admin/plans/${used.id}`);
    assert.equal(r1.data.result, 'archived');
    assert.match(r1.data.message, /1 existing subscription/);
    assert.equal((await one<any>(`SELECT status FROM subscriptions WHERE plan_id=$1`, [used.id])).status, 'active');

    const unused = await one<any>(`INSERT INTO amc_plans(name, visits) VALUES ('Never sold', $1) RETURNING id`, [JSON.stringify([{ service_type_id: st, count: 1 }])]);
    assert.equal((await del(`/admin/plans/${unused.id}`)).data.result, 'removed');
  });

  it('4. Zones: upcoming bookings → refused; history → archived; technicians stop covering it; unused → deleted', async () => {
    const z = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Busy zone','["313099"]') RETURNING id`);
    const w = await worker('ZoneTech', '9876533334', [z.id, 999]);
    const open = await booking({ status: 'booked', zone_id: z.id });
    const r1 = await del(`/admin/zones/${z.id}`);
    assert.equal(r1.status, 409);
    await q(`UPDATE bookings SET status='completed' WHERE id=$1`, [open.id]);
    const r2 = await del(`/admin/zones/${z.id}`);
    assert.equal(r2.data.result, 'archived');
    assert.deepEqual((await one<any>(`SELECT zone_ids FROM users WHERE id=$1`, [w.id])).zone_ids, [999]);
    const pin = await (await fetch(`${base}/api/pincode/313099`)).json();
    assert.equal(pin.serviceable, false);

    const empty = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Empty','[]') RETURNING id`);
    assert.equal((await del(`/admin/zones/${empty.id}`)).data.result, 'removed');
  });
});
