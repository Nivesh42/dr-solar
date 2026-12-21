import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-gphone-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;

const { initDb, closeDb, one } = await import('../db.js');
const { createApp } = await import('../app.js');
const { resetRateLimits } = await import('../security.js');

let server: Server;
let base: string;

async function call(method: string, p: string, token?: string, body?: any) {
  const res = await fetch(base + '/api' + p, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
/** Demo-mode Google login (the server verifies real ID tokens in production). */
const google = async (email: string, name: string) => (await call('POST', '/auth/google', undefined, { email, name })).data;
const otpLogin = async (phone: string) => {
  const r = await call('POST', '/auth/otp/request', undefined, { phone, role: 'customer' });
  return (await call('POST', '/auth/otp/verify', undefined, { phone, role: 'customer', code: r.data.demoOtp })).data;
};

describe('Google sign-in with an unverified contact number; online payment flag', () => {
  before(async () => {
    await initDb();
    const app = createApp();
    await new Promise<void>((r) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as any).port}`;
        r();
      });
    });
  });
  beforeEach(() => resetRateLimits());
  after(async () => {
    await new Promise<void>((r) => server?.close(() => r()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. Config tells the app about SMS and online payments', async () => {
    const cfg = (await call('GET', '/auth/config')).data;
    assert.equal(cfg.smsEnabled, true, 'demo mode shows codes on screen, so SMS login works');
    const cat = (await call('GET', '/catalog')).data;
    assert.equal(cat.settings.online_payments, true, 'demo mode has the simulated checkout');
  });

  it('2. A Google user can add a contact number without an SMS code; it is marked unverified', async () => {
    const g = await google('priya@gmail.com', 'Priya');
    assert.equal(g.isNew, true);
    const r = await call('PATCH', '/auth/me', g.token, { name: 'Priya', phone: '9811144444' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.phone, '9811144444');
    assert.equal(r.data.phone_verified, false);
  });

  it('3. The real owner of that number logs in with an SMS code and gets their OWN account', async () => {
    const owner = await otpLogin('9811144444');
    assert.ok(owner.token);
    assert.equal(owner.isNew, true, 'a fresh account, not the Google user\'s');
    const googleUser = await one<any>(`SELECT phone, phone_verified FROM users WHERE email='priya@gmail.com'`);
    assert.equal(googleUser.phone, null, 'number removed from the Google account');
    const ownerRow = await one<any>(`SELECT phone_verified FROM users WHERE phone='9811144444'`);
    assert.equal(ownerRow.phone_verified, true);
  });

  it('4. A Google user cannot claim a number that already has a verified account', async () => {
    const g = await google('ravi@gmail.com', 'Ravi');
    const r = await call('PATCH', '/auth/me', g.token, { phone: '9811144444' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /already has a Dr Solar account/);
  });

  it('5. Phone-OTP customers still need an SMS code to change their number', async () => {
    const c = await otpLogin('9811155555');
    const r = await call('PATCH', '/auth/me', c.token, { phone: '9811166666' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /OTP verification/);
  });

  it('6. A Google user who later verifies the number by SMS becomes verified', async () => {
    const g = await google('kavya@gmail.com', 'Kavya');
    await call('PATCH', '/auth/me', g.token, { phone: '9811177777' });
    const req = await call('POST', '/auth/phone/request', g.token, { phone: '9811177777' });
    assert.equal(req.status, 200, JSON.stringify(req.data));
    const v = await call('POST', '/auth/phone/verify', g.token, { phone: '9811177777', code: req.data.demoOtp });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    assert.equal(v.data.phone_verified, true);
  });
});
