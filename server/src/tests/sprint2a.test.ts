import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-sprint2a-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;
process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test_secret_12345';

const dbMod = await import('../db.js');
const libMod = await import('../lib.js');
const appMod = await import('../app.js');

const { initDb, closeDb, q, one, json, todayIST, addDays } = dbMod;
const { signToken, ensureDefaultAdmin } = libMod;
const { createApp } = appMod;

let server: Server;
let baseUrl: string;
let customerToken: string;
let workerToken: string;
let adminToken: string;
let siteId: number;
let cleaningId: number;
let planId: number;
let workerId: number;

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
  return { status: res.status, data };
}

function signWebhook(bodyStr: string, secret = process.env.RAZORPAY_WEBHOOK_SECRET!) {
  return crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
}

describe('Sprint 2A: Razorpay Orders, HMAC Verification, Idempotent Webhooks & Refunds', () => {
  before(async () => {
    await initDb();
    await ensureDefaultAdmin();

    const z1 = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Udaipur Central', $1) RETURNING *`, [json(['313001'])]);
    const st1 = await one<any>(
      `INSERT INTO service_types(code, name, base_min, base_max, per_panel_min, per_panel_max) VALUES ('cleaning','Cleaning',300,400,40,50) RETURNING *`,
    );
    cleaningId = st1.id;

    const pl = await one<any>(
      `INSERT INTO amc_plans(name, description, duration_months, visits, base_price, price_per_panel)
       VALUES ('Quarterly Care', '4 visits', 12, $1, 1500, 150) RETURNING *`,
      [json([{ service_type_id: cleaningId, count: 4 }])],
    );
    planId = pl.id;

    const cust = await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer','Riya','9876543222','riya@example.com') RETURNING *`);
    const worker = await one<any>(
      `INSERT INTO users(role, name, phone, zone_ids, work_start, work_end, daily_capacity)
       VALUES ('worker','Karan','9111111122',$1,'09:00','18:00',6) RETURNING *`,
      [json([z1.id])],
    );
    workerId = worker.id;

    const site = await one<any>(
      `INSERT INTO sites(customer_id, label, address, pincode, zone_id, system_kw, panel_count)
       VALUES ($1,'Home','10 Panchwati','313001',$2,5,10) RETURNING *`,
      [cust.id, z1.id],
    );
    siteId = site.id;

    customerToken = signToken({ id: cust.id, role: 'customer' });
    workerToken = signToken({ id: worker.id, role: 'worker' });

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const admLogin = await api('/api/auth/admin', { method: 'POST', body: { password: libMod.ADMIN_PASSWORD } });
    adminToken = admLogin.data.token;
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function makeApprovedBooking(daysAhead: number, slot: string, amount = 750) {
    const created = await api('/api/bookings', {
      method: 'POST',
      token: customerToken,
      body: { siteId, serviceTypeId: cleaningId, date: addDays(todayIST(), daysAhead), slot },
    });
    assert.equal(created.status, 200);
    await q(`UPDATE bookings SET final_amount=$2, quote_status='approved', worker_id=$3 WHERE id=$1`, [created.data.id, amount, workerId]);
    return created.data.id as number;
  }

  it('1. Creates idempotent payment orders and verifies HMAC checkout signatures', async () => {
    const bookingId = await makeApprovedBooking(2, '09:00-11:00', 750);

    const o1 = await api('/api/payments/orders', {
      method: 'POST',
      token: customerToken,
      headers: { 'Idempotency-Key': 'idem-booking-1' },
      body: { bookingId },
    });
    const o2 = await api('/api/payments/orders', {
      method: 'POST',
      token: customerToken,
      headers: { 'Idempotency-Key': 'idem-booking-1' },
      body: { bookingId },
    });
    assert.equal(o1.status, 200);
    assert.equal(o2.status, 200);
    assert.equal(o1.data.orderId, o2.data.orderId);
    assert.equal(o1.data.amountPaise, 75000);

    // Reject forged signature
    const badSig = await api('/api/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        orderId: o1.data.orderId,
        paymentId: o1.data.demoCheckout.paymentId,
        signature: 'forged_signature_hex',
      },
    });
    assert.equal(badSig.status, 400);

    // Accept valid signature
    const goodSig = await api('/api/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        orderId: o1.data.orderId,
        paymentId: o1.data.demoCheckout.paymentId,
        signature: o1.data.demoCheckout.signature,
      },
    });
    assert.equal(goodSig.status, 200);
    assert.equal(goodSig.data.amount, 750);

    // Re-verifying the same order is idempotent (no duplicate payment rows)
    const repeat = await api('/api/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        orderId: o1.data.orderId,
        paymentId: o1.data.demoCheckout.paymentId,
        signature: o1.data.demoCheckout.signature,
      },
    });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.data.alreadyPaid, true);

    const rows = await q(`SELECT * FROM payments WHERE booking_id=$1`, [bookingId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].provider_order_id, o1.data.orderId);
  });

  it('2. Finalizes payment via HMAC-signed Razorpay webhook and deduplicates replays', async () => {
    const bookingId = await makeApprovedBooking(2, '11:00-13:00', 900);
    const order = await api('/api/payments/orders', { method: 'POST', token: customerToken, body: { bookingId } });
    assert.equal(order.status, 200);

    const payload = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: { id: 'pay_WEBHOOK_9001', order_id: order.data.orderId, amount: 90000 },
        },
      },
    };
    const rawBody = JSON.stringify(payload);

    // Reject invalid webhook signature
    const badRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'wrong', 'x-razorpay-event-id': 'evt_1' },
      body: rawBody,
    });
    assert.equal(badRes.status, 401);

    // Valid webhook finalizes the unpaid booking
    const validSig = signWebhook(rawBody);
    const okRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_1' },
      body: rawBody,
    });
    assert.equal(okRes.status, 200);

    const bk = await one<any>(`SELECT payment_status FROM bookings WHERE id=$1`, [bookingId]);
    assert.equal(bk.payment_status, 'paid');

    // Replay of same event ID is ignored cleanly
    const replayRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_1' },
      body: rawBody,
    });
    assert.equal(replayRes.status, 200);
    const replayJson: any = await replayRes.json();
    assert.equal(replayJson.duplicate, true);

    const rows = await q(`SELECT * FROM payments WHERE booking_id=$1`, [bookingId]);
    assert.equal(rows.length, 1);
  });

  it('3. Flags cash-vs-online conflict when technician collects cash before webhook arrives', async () => {
    const bookingId = await makeApprovedBooking(2, '14:00-16:00', 600);
    const order = await api('/api/payments/orders', { method: 'POST', token: customerToken, body: { bookingId } });
    assert.equal(order.status, 200);

    // Technician collects cash first
    const cash = await api(`/api/worker/jobs/${bookingId}/collect`, {
      method: 'POST',
      token: workerToken,
      body: { method: 'cash' },
    });
    assert.equal(cash.status, 200);

    // Late webhook arrives for the online payment
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_CONFLICT_1', order_id: order.data.orderId } } },
    });
    const whRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signWebhook(rawBody), 'x-razorpay-event-id': 'evt_conflict_1' },
      body: rawBody,
    });
    assert.equal(whRes.status, 200);
    const whJson: any = await whRes.json();
    assert.equal(whJson.conflict, true);

    const ordRow = await one<any>(`SELECT status FROM payment_orders WHERE order_id=$1`, [order.data.orderId]);
    assert.equal(ordRow.status, 'paid_conflict');
  });

  it('4. Admin can refund a verified online payment once and reopens booking payment_status', async () => {
    const bookingId = await makeApprovedBooking(3, '09:00-11:00', 850);
    const order = await api('/api/payments/orders', { method: 'POST', token: customerToken, body: { bookingId } });
    await api('/api/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        orderId: order.data.orderId,
        paymentId: order.data.demoCheckout.paymentId,
        signature: order.data.demoCheckout.signature,
      },
    });

    const payRow = await one<any>(`SELECT * FROM payments WHERE booking_id=$1`, [bookingId]);
    const ref1 = await api(`/api/admin/payments/${payRow.id}/refund`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Customer cancelled before visit' },
    });
    assert.equal(ref1.status, 200);
    assert.equal(ref1.data.status, 'refunded');
    assert.match(ref1.data.refund_id, /^rfnd_DEMO_/);

    // Booking payment_status reopened
    const bk = await one<any>(`SELECT payment_status FROM bookings WHERE id=$1`, [bookingId]);
    assert.equal(bk.payment_status, 'unpaid');

    // Double refund rejected with 409
    const ref2 = await api(`/api/admin/payments/${payRow.id}/refund`, { method: 'POST', token: adminToken, body: {} });
    assert.equal(ref2.status, 409);
  });

  it('5. Removes payNow bypass on POST /subscriptions (requires verified order payment)', async () => {
    const subRes = await api('/api/subscriptions', {
      method: 'POST',
      token: customerToken,
      body: { siteId, planId, date: addDays(todayIST(), 4), slot: '09:00-11:00', payNow: true },
    });
    assert.equal(subRes.status, 200);
    assert.equal(subRes.data.subscription.payment_status, 'unpaid');

    // Pay via real order + signature verification flow
    const subOrder = await api('/api/payments/orders', {
      method: 'POST',
      token: customerToken,
      body: { subscriptionId: subRes.data.subscription.id },
    });
    assert.equal(subOrder.status, 200);

    const ver = await api('/api/payments/verify', {
      method: 'POST',
      token: customerToken,
      body: {
        orderId: subOrder.data.orderId,
        paymentId: subOrder.data.demoCheckout.paymentId,
        signature: subOrder.data.demoCheckout.signature,
      },
    });
    assert.equal(ver.status, 200);

    const updatedSub = await one<any>(`SELECT payment_status FROM subscriptions WHERE id=$1`, [subRes.data.subscription.id]);
    assert.equal(updatedSub.payment_status, 'paid');
  });
});
