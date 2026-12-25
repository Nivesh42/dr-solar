import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-sprint1b-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';

const dbMod = await import('../db.js');
const libMod = await import('../lib.js');
const secMod = await import('../security.js');
const appMod = await import('../app.js');
const demoPhotoMod = await import('../demoPhoto.js');

const { initDb, closeDb, one, json, todayIST, addDays } = dbMod;
const { signToken, ensureDefaultAdmin, validateProductionConfig } = libMod;
const { resetRateLimits } = secMod;
const { createApp } = appMod;
const { panelPng } = demoPhotoMod;

let server: Server;
let baseUrl: string;
let customerToken: string;
let workerToken: string;
let adminToken: string;
let siteId: number;
let cleaningId: number;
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
  return { status: res.status, data, headers: res.headers };
}

describe('Sprint 1B: Security, Auth, Rate Limiting & Upload Hardening', () => {
  before(async () => {
    await initDb();
    await ensureDefaultAdmin();

    const z1 = await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Udaipur Central', $1) RETURNING *`, [json(['313001'])]);
    const st1 = await one<any>(
      `INSERT INTO service_types(code, name, base_min, base_max, per_panel_min, per_panel_max) VALUES ('cleaning','Cleaning',300,400,40,50) RETURNING *`,
    );
    cleaningId = st1.id;

    const cust = await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer','Meera','9876543211','meera@example.com') RETURNING *`);
    const worker = await one<any>(
      `INSERT INTO users(role, name, phone, zone_ids, work_start, work_end, daily_capacity)
       VALUES ('worker','Vikram','9111111112',$1,'09:00','18:00',4) RETURNING *`,
      [json([z1.id])],
    );
    workerId = worker.id;

    const site = await one<any>(
      `INSERT INTO sites(customer_id, label, address, pincode, zone_id, system_kw, panel_count)
       VALUES ($1,'Home','45 Sukhadia Circle','313001',$2,4,8) RETURNING *`,
      [cust.id, z1.id],
    );
    siteId = site.id;

    customerToken = signToken({ id: cust.id, role: 'customer' });
    workerToken = signToken({ id: worker.id, role: 'worker' });

    const app = createApp({ allowedOrigins: ['https://admin.drsolar.in'], demoMode: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await api('/api/auth/admin', { method: 'POST', body: { password: libMod.ADMIN_PASSWORD } });
    assert.equal(loginRes.status, 200);
    adminToken = loginRes.data.token;
  });

  beforeEach(() => {
    resetRateLimits();
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. Rejects spoofed/HTML/SVG uploads and serves valid PNGs with hardened headers', async () => {
    // Attempt uploading an HTML payload disguised as .jpg
    const badForm = new FormData();
    badForm.append('files', new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/jpeg' }), 'evil.jpg');
    const badRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: badForm,
    });
    assert.equal(badRes.status, 400);

    // Attempt uploading SVG
    const svgForm = new FormData();
    svgForm.append('files', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' }), 'x.svg');
    const svgRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: svgForm,
    });
    assert.equal(svgRes.status, 400);

    // Valid PNG passes magic-byte check and serves with nosniff + sandbox CSP
    const validPng = panelPng(true, 42);
    const goodForm = new FormData();
    goodForm.append('files', new Blob([validPng], { type: 'image/png' }), 'photo.html'); // malicious ext ignored
    const goodRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: goodForm,
    });
    assert.equal(goodRes.status, 200);
    const goodData: any = await goodRes.json();
    assert.match(goodData.urls[0], /^\/files\/.*\.webp$/);

    const fileRes = await fetch(`${baseUrl}${goodData.urls[0]}`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(fileRes.headers.get('content-security-policy') || '', /sandbox/);
  });

  it('2. Blocks unverified phone hijacking on PATCH /auth/me and allows OTP-verified phone updates', async () => {
    // Direct unverified phone edit -> 400
    const hijack = await api('/api/auth/me', {
      method: 'PATCH',
      token: customerToken,
      body: { phone: '9888877777' },
    });
    assert.equal(hijack.status, 400);

    // Proper OTP flow -> 200
    const reqOtp = await api('/api/auth/phone/request', {
      method: 'POST',
      token: customerToken,
      body: { phone: '9888877777' },
    });
    assert.equal(reqOtp.status, 200);
    assert.ok(reqOtp.data.demoOtp);

    const verOtp = await api('/api/auth/phone/verify', {
      method: 'POST',
      token: customerToken,
      body: { phone: '9888877777', code: reqOtp.data.demoOtp },
    });
    assert.equal(verOtp.status, 200);
    assert.equal(verOtp.data.phone, '9888877777');
  });

  it('3. Enforces OTP attempt cap (5 wrong tries invalidates OTP) and request rate limiting', async () => {
    const req1 = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9777766666', role: 'customer' } });
    assert.equal(req1.status, 200);
    const validOtp = req1.data.demoOtp;

    for (let i = 0; i < 5; i++) {
      const badTry = await api('/api/auth/otp/verify', { method: 'POST', body: { phone: '9777766666', role: 'customer', code: '000000' } });
      assert.equal(badTry.status, 400);
    }

    // Even the previously valid OTP is now invalidated
    const tooLate = await api('/api/auth/otp/verify', { method: 'POST', body: { phone: '9777766666', role: 'customer', code: validOtp } });
    assert.equal(tooLate.status, 400);

    // Rate limit on /otp/request (limit 5 per phone in 15m; 1 already sent above -> 4 more succeed, 6th returns 429)
    for (let i = 0; i < 4; i++) {
      const r = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9777766666', role: 'customer' } });
      assert.equal(r.status, 200);
    }
    const blocked = await api('/api/auth/otp/request', { method: 'POST', body: { phone: '9777766666', role: 'customer' } });
    assert.equal(blocked.status, 429);
  });

  it('4. Supports multi-admin scrypt accounts, rejects bad passwords, and hides password_hash', async () => {
    const created = await api('/api/admin/admins', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Ops Lead', email: 'ops@drsolar.in', password: 'StrongOpsPassword123', admin_role: 'ops' },
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.password_hash, undefined);

    const wrong = await api('/api/auth/admin', {
      method: 'POST',
      body: { email: 'ops@drsolar.in', password: 'WrongPassword' },
    });
    assert.equal(wrong.status, 401);

    const ok = await api('/api/auth/admin', {
      method: 'POST',
      body: { email: 'ops@drsolar.in', password: 'StrongOpsPassword123' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.password_hash, undefined);
    assert.ok(ok.data.token);
  });

  it('5. Locks worker start_otp after 5 wrong guesses and blocks photo/checklist edits outside active work states', async () => {
    const d = addDays(todayIST(), 2);
    const created = await api('/api/bookings', {
      method: 'POST',
      token: customerToken,
      body: { siteId, serviceTypeId: cleaningId, date: d, slot: '09:00-11:00' },
    });
    const bookingId = created.data.id;
    const realStartOtp = created.data.start_otp;

    await api(`/api/admin/bookings/${bookingId}/assign`, {
      method: 'POST',
      token: adminToken,
      body: { workerId },
    });

    // Cannot upload photos or edit checklist before starting
    const earlyPhoto = await api(`/api/worker/jobs/${bookingId}/photos`, {
      method: 'POST',
      token: workerToken,
      body: { kind: 'before', urls: ['/files/test.png'] },
    });
    assert.equal(earlyPhoto.status, 400);

    const earlyChecklist = await api(`/api/worker/jobs/${bookingId}/checklist`, {
      method: 'PATCH',
      token: workerToken,
      body: { results: { cleaned: true } },
    });
    assert.equal(earlyChecklist.status, 400);

    // 5 wrong start OTP guesses -> locks out with 429 on 5th
    const wrongOtp = realStartOtp === '0000' ? '9999' : '0000';
    for (let i = 0; i < 4; i++) {
      const r = await api(`/api/worker/jobs/${bookingId}/start`, { method: 'POST', token: workerToken, body: { otp: wrongOtp } });
      assert.equal(r.status, 400);
    }
    const fifth = await api(`/api/worker/jobs/${bookingId}/start`, { method: 'POST', token: workerToken, body: { otp: wrongOtp } });
    assert.equal(fifth.status, 429);

    // Even the right OTP is now locked
    const afterLock = await api(`/api/worker/jobs/${bookingId}/start`, { method: 'POST', token: workerToken, body: { otp: realStartOtp } });
    assert.equal(afterLock.status, 429);
  });

  it('6. Prevents overwriting customer rating/review and blocks worker post-submission edits', async () => {
    const d = addDays(todayIST(), 3);
    const created = await api('/api/bookings', {
      method: 'POST',
      token: customerToken,
      body: { siteId, serviceTypeId: cleaningId, date: d, slot: '11:00-13:00' },
    });
    const bookingId = created.data.id;
    const realStartOtp = created.data.start_otp;

    await api(`/api/admin/bookings/${bookingId}/assign`, { method: 'POST', token: adminToken, body: { workerId } });
    await api(`/api/worker/jobs/${bookingId}/start`, { method: 'POST', token: workerToken, body: { otp: realStartOtp } });
    await api(`/api/worker/jobs/${bookingId}/quote`, { method: 'POST', token: workerToken, body: { items: [{ label: 'Cleaning', amount: 650 }] } });
    await api(`/api/bookings/${bookingId}/quote/approve`, { method: 'POST', token: customerToken });
    await api(`/api/worker/jobs/${bookingId}/photos`, { method: 'POST', token: workerToken, body: { kind: 'before', urls: ['/files/before.png'] } });
    await api(`/api/worker/jobs/${bookingId}/photos`, { method: 'POST', token: workerToken, body: { kind: 'after', urls: ['/files/after.png'] } });

    const sub = await api(`/api/worker/jobs/${bookingId}/submit`, { method: 'POST', token: workerToken, body: {} });
    assert.equal(sub.status, 200);

    // Worker cannot mutate photos or checklist after submit
    const latePhoto = await api(`/api/worker/jobs/${bookingId}/photos`, {
      method: 'POST',
      token: workerToken,
      body: { kind: 'after', urls: ['/files/tampered.png'] },
    });
    assert.equal(latePhoto.status, 400);

    // Customer rates once -> 200, second attempt -> 409
    const rate1 = await api(`/api/bookings/${bookingId}/complete`, { method: 'POST', token: customerToken, body: { rating: 5, review: 'Great job' } });
    assert.equal(rate1.status, 200);
    const rate2 = await api(`/api/bookings/${bookingId}/complete`, { method: 'POST', token: customerToken, body: { rating: 1, review: 'Overwrite' } });
    assert.equal(rate2.status, 409);
  });

  it('7. Enforces CORS allowlist and strict production environment validation', async () => {
    const allowed = await api('/api/health', { headers: { Origin: 'https://admin.drsolar.in' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://admin.drsolar.in');

    const denied = await api('/api/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);

    // Rejects query-string JWT token leakage
    const queryAuth = await api(`/api/auth/me?token=${encodeURIComponent(customerToken)}`);
    assert.equal(queryAuth.status, 401);

    // Production config checks
    assert.throws(() => validateProductionConfig({ demoMode: false, jwtSecret: 'dr-solar-demo-secret', corsOrigins: 'https://admin.drsolar.in' }));
    assert.throws(() => validateProductionConfig({ demoMode: false, jwtSecret: 'a'.repeat(40), corsOrigins: '' }));
    assert.throws(() => validateProductionConfig({ demoMode: false, jwtSecret: 'a'.repeat(40), adminPassword: 'admin123', corsOrigins: 'https://admin.drsolar.in' }));
    assert.doesNotThrow(() =>
      validateProductionConfig({
        demoMode: false,
        jwtSecret: 'x'.repeat(40),
        adminPassword: 'SuperStrongAdminPassword!99',
        corsOrigins: 'https://admin.drsolar.in',
      }),
    );
  });
});
