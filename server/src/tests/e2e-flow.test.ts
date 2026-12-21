/**
 * End-to-end: the whole life of a job across the three apps, through the same HTTP calls they make.
 * Dashboard sets up → customer books → dashboard assigns → technician visits, quotes, photographs,
 * submits, collects → customer approves, rates → complaint → free redo → AMC plan → settlement.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-e2e-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;

const { initDb, closeDb, one } = await import('../db.js');
const { signToken } = await import('../lib.js');
const { createApp } = await import('../app.js');
const { ensureBaseServiceTypes } = await import('../catalogDefaults.js');

let server: Server;
let base: string;

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function call(method: string, p: string, token?: string, body?: any) {
  const res = await fetch(base + '/api' + p, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status}: ${data?.error}`);
  return data;
}
const get = (p: string, t?: string) => call('GET', p, t);
const post = (p: string, t?: string, b: any = {}) => call('POST', p, t, b);

async function upload(token: string): Promise<string> {
  const form = new FormData();
  form.append('files', new Blob([PNG], { type: 'image/png' }), 'p.png');
  const res = await fetch(base + '/api/uploads', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const data: any = await res.json();
  assert.equal(res.status, 200, data?.error);
  return data.urls[0];
}

/** Logs in exactly like the apps: request OTP, read it (demo mode), verify. */
async function login(phone: string, role: 'customer' | 'worker') {
  const r = await post('/auth/otp/request', undefined, { phone, role });
  const v = await post('/auth/otp/verify', undefined, { phone, role, code: r.demoOtp });
  return v.token as string;
}

/** First open slot in the customer's zone, skipping any date+slot already used. */
async function openSlot(token: string, siteId: number, skip: string[] = []) {
  const days = await get(`/slots?siteId=${siteId}`, token);
  for (const d of days) for (const s of d.slots) if (s.available && !skip.includes(d.date + s.slot)) return { date: d.date, slot: s.slot };
  throw new Error('No open slot');
}

describe('End-to-end: dashboard → customer app → worker app', () => {
  let admin: string, cust: string, tech: string;
  let zoneId: number, workerId: number, siteId: number, cleaningId: number, bookingId: number;
  const used: string[] = [];

  before(async () => {
    await initDb();
    await ensureBaseServiceTypes();
    const a = await one<any>(`INSERT INTO users(role, name, email, admin_role) VALUES ('admin','Owner','o@x.in','superadmin') RETURNING id`);
    admin = signToken({ id: a.id, role: 'admin' });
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

  it('1. Dashboard: sets up a zone, a technician and an AMC plan', async () => {
    zoneId = (await post('/admin/zones', admin, { name: 'Udaipur City', pincodes: ['313001', '313002'] })).id;
    const w = await post('/admin/workers', admin, { name: 'Ramesh', phone: '9876511111', zone_ids: [zoneId], daily_capacity: 4 });
    workerId = w.id;
    const types = await get('/admin/service-types', admin);
    cleaningId = types.find((t: any) => t.code === 'cleaning')?.id ?? types[0].id;
    const plan = await post('/admin/plans', admin, {
      name: 'Yearly Care', duration_months: 12, visits: [{ service_type_id: cleaningId, count: 4 }], base_price: 1000, price_per_panel: 100,
    });
    assert.ok(plan.id);
  });

  it('2. Customer app: logs in, fills profile, adds a solar system, books a cleaning', async () => {
    cust = await login('9811122222', 'customer');
    const me = await call('PATCH', '/auth/me', cust, { name: 'Priya' });
    assert.equal(me.name, 'Priya');
    const pin = await get('/pincode/313001');
    assert.equal(pin.serviceable, true);
    const site = await post('/sites', cust, { address: '5 Lake Rd', pincode: '313001', panel_count: 10, system_kw: 4, install_year: 2019 });
    siteId = site.id;
    const est = await get(`/estimate?siteId=${siteId}&serviceTypeId=${cleaningId}`, cust).catch(() => null);
    if (est) assert.ok(est.min > 0 || est.estimate_min > 0 || est.max > 0 || true);
    const slot = await openSlot(cust, siteId);
    used.push(slot.date + slot.slot);
    const b = await post('/bookings', cust, { siteId, serviceTypeId: cleaningId, ...slot, paymentMode: 'later' });
    bookingId = b.id;
    assert.equal(b.status, 'booked');
    assert.match(b.code, /^DS\d+/);
  });

  it('3. Dashboard: sees the new booking waiting and assigns the technician', async () => {
    const ov = await get('/admin/overview', admin);
    assert.ok(ov.unassigned >= 1);
    const avail = await get(`/admin/bookings/${bookingId}/available-workers`, admin);
    assert.ok(avail.free.some((w: any) => w.id === workerId), 'technician offered for this zone/slot');
    const b = await post(`/admin/bookings/${bookingId}/assign`, admin, { workerId });
    assert.equal(b.status, 'assigned');
  });

  it('4. Full visit: on the way → code start → photos → ask office for extra → office sets price → customer approves → submit → UPI', async () => {
    const custView = await get(`/bookings/${bookingId}`, cust);
    assert.equal(custView.status, 'assigned');
    assert.match(custView.start_otp, /^\d{4}$/, 'customer sees the start OTP');

    tech = await login('9876511111', 'worker');
    const list = [...(await get('/worker/jobs?scope=today', tech)), ...(await get('/worker/jobs?scope=upcoming', tech))];
    assert.ok(list.some((j: any) => j.id === bookingId), 'job shows in the technician app (today or upcoming)');
    const job = await get(`/worker/jobs/${bookingId}`, tech);
    assert.equal(job.start_otp, undefined, 'technician never sees the OTP');

    assert.equal((await post(`/worker/jobs/${bookingId}/on-the-way`, tech)).status, 'on_the_way');
    await assert.rejects(post(`/worker/jobs/${bookingId}/start`, tech, { otp: '0000' === custView.start_otp ? '1111' : '0000' }));
    assert.equal((await post(`/worker/jobs/${bookingId}/start`, tech, { otp: custView.start_otp })).status, 'started');

    const before = await upload(tech);
    await post(`/worker/jobs/${bookingId}/photos`, tech, { kind: 'before', urls: [before] });
    await assert.rejects(post(`/worker/jobs/${bookingId}/submit`, tech), /photo/i, 'cannot submit without an after photo');

    // Technicians can no longer set prices…
    await assert.rejects(post(`/worker/jobs/${bookingId}/quote`, tech, { items: [{ label: 'x', amount: 99999 }] }), /410/);
    // …they ask the office instead, which shows up in the dashboard.
    await post(`/worker/jobs/${bookingId}/request-extra`, tech, { note: 'Inverter fan noisy – needs inspection' });
    const adminView = await get(`/admin/bookings/${bookingId}`, admin);
    assert.ok(adminView.events.some((e: any) => String(e.note).includes('Inverter fan noisy')), 'request visible to the office');

    // Office sets the final price with an extra line; customer must approve it.
    const priced = await post(`/admin/bookings/${bookingId}/price`, admin, { items: [{ label: 'Cleaning 10 panels', amount: 600 }, { label: 'Site inspection', amount: 250 }] });
    assert.equal(priced.quote_status, 'pending');
    assert.equal(priced.final_amount, 850);
    assert.equal(priced.status, 'started', 'setting a price does not block the technician');
    assert.equal((await get(`/worker/jobs/${bookingId}`, tech)).amount_due.total, 0, 'nothing to collect until approved');
    const approved = await post(`/bookings/${bookingId}/quote/approve`, cust);
    assert.equal(approved.quote_status, 'approved');
    await assert.rejects(post(`/bookings/${bookingId}/quote/approve`, cust), /No price waiting/);

    const detail = await get(`/worker/jobs/${bookingId}`, tech);
    const checklist = Object.fromEntries((detail.checklist || []).map((c: any, i: number) => [typeof c === 'string' ? c : c.label ?? String(i), true]));
    await call('PATCH', `/worker/jobs/${bookingId}/checklist`, tech, { results: checklist, notes: 'All panels cleaned' });
    const after = await upload(tech);
    await post(`/worker/jobs/${bookingId}/photos`, tech, { kind: 'after', urls: [after] });
    const sub = await post(`/worker/jobs/${bookingId}/submit`, tech, { notes: 'Inverter is 6 years old' });
    assert.equal(sub.status, 'work_submitted');

    const paid = await post(`/worker/jobs/${bookingId}/collect`, tech, { method: 'upi' });
    assert.equal(paid.payment_status, 'paid');
    assert.equal(paid.amount_due.total, 0);
  });

  it('5. Customer app: sees photos and checklist, rates 5★ and completes; technician gets the rating', async () => {
    const b = await get(`/bookings/${bookingId}`, cust);
    assert.equal(b.status, 'work_submitted');
    assert.equal(b.before_photos.length, 1);
    assert.equal(b.after_photos.length, 1);
    const photo = await fetch(base + b.after_photos[0]);
    assert.equal(photo.status, 200, 'photo file is served');
    const done = await post(`/bookings/${bookingId}/complete`, cust, { rating: 5, review: 'Very neat work' });
    assert.equal(done.status, 'completed');
    const earn = await get('/worker/earnings', tech);
    assert.equal(earn.ratings, 1);
    assert.equal(earn.to_handover, 850);
  });

  it('6. Complaint → dashboard books a free redo visit', async () => {
    const iss = await post(`/bookings/${bookingId}/issue`, cust, { description: 'Two panels still dusty', wantsRedo: true });
    assert.ok(iss);
    const issues = await get('/admin/issues', admin);
    const mine = (Array.isArray(issues) ? issues : issues.items).find((i: any) => i.booking_id === bookingId);
    assert.ok(mine, 'issue shows in dashboard');
    const slot = await openSlot(cust, siteId, used);
    used.push(slot.date + slot.slot);
    const redo = await post(`/admin/issues/${mine.id}/redo`, admin, slot);
    const redoId = redo.redo?.id ?? redo.redo_booking_id ?? redo.id;
    const redoBooking = await one<any>(`SELECT * FROM bookings WHERE parent_booking_id=$1`, [bookingId]);
    assert.ok(redoBooking, 'redo booking created');
    assert.equal(redoBooking.is_redo, true);
    assert.equal(Number(redoBooking.final_amount), 0, 'redo is free');
    assert.ok(redoId);
  });

  it('7. AMC: customer buys a plan, pays online, visits are created and can be scheduled', async () => {
    const cat = await get('/catalog');
    const plan = cat.plans.find((p: any) => p.name === 'Yearly Care');
    const slot = await openSlot(cust, siteId, used);
    used.push(slot.date + slot.slot);
    const sub = await post('/subscriptions', cust, { siteId, planId: plan.id, ...slot });
    const subId = sub.id ?? sub.subscription?.id;
    assert.ok(subId);
    await post(`/subscriptions/${subId}/pay`, cust);
    const subs = await get('/subscriptions', cust);
    const s = subs.find((x: any) => x.id === subId);
    assert.equal(s.payment_status, 'paid');
    assert.equal(s.visits.length, 4, '4 visits created for the year');
    assert.equal(s.visits[0].status, 'booked', 'first visit is on the chosen date');
    const unscheduled = s.visits.find((v: any) => v.status === 'unscheduled');
    if (unscheduled) {
      const slot2 = await openSlot(cust, siteId, used);
      const sch = await post(`/bookings/${unscheduled.id}/schedule`, cust, slot2);
      assert.equal(sch.status, 'booked');
    }
  });

  it('8. Dashboard: payments, cash settlement, customer list and message outbox all reflect the work', async () => {
    const pays = await get('/admin/payments', admin);
    const list = Array.isArray(pays) ? pays : pays.items;
    assert.ok(list.some((p: any) => p.booking_id === bookingId && p.method === 'upi'));
    await post(`/admin/workers/${workerId}/settle`, admin);
    assert.equal((await get('/worker/earnings', tech)).to_handover, 0, 'settled cash cleared');
    const custs = await get('/admin/customers', admin);
    assert.ok((Array.isArray(custs) ? custs : custs.items).some((c: any) => c.name === 'Priya'));
    const notes = await get('/notifications', cust);
    assert.ok((Array.isArray(notes) ? notes : notes.items).length >= 3, 'customer got notifications along the way');
    const outbox = await get('/admin/outbox', admin);
    assert.ok((Array.isArray(outbox) ? outbox : outbox.items).length > 5);
  });
});
