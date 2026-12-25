import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-dec25-'));
process.env.STORAGE_DIR = tmpDir;
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;
process.env.DEMO_MODE = 'false';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
process.env.REVIEW_TEST_PHONE = '9811100000';
process.env.REVIEW_TEST_OTP = '123456';
delete process.env.MSG91_AUTH_KEY;

const { initDb, closeDb, q } = await import('../db.js');
const { createApp } = await import('../app.js');

let server: Server;
let base: string;
async function call(method: string, p: string, token?: string, body?: any) {
  const res = await fetch(base + p, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, headers: res.headers };
}
async function start() {
  await initDb();
  const app = createApp();
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${(server.address() as any).port}`; r(); }); });
}
async function stop() {
  await new Promise<void>((r) => server?.close(() => r()));
  await closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

describe('Production without SMS: customers use Google only', () => {
  before(start);
  after(stop);

  it('1. Customer codes are refused, the reviewer number and technicians still work', async () => {
    const cfg = (await call('GET', '/api/auth/config')).data;
    assert.deepEqual([cfg.smsEnabled, cfg.reviewLogin], [false, true]);
    const no = await call('POST', '/api/auth/otp/request', undefined, { phone: '9811122233', role: 'customer' });
    assert.equal(no.status, 400);
    assert.match(no.data.error, /Continue with Google/);
    assert.equal((await call('POST', '/api/auth/otp/request', undefined, { phone: '9811100000', role: 'customer' })).status, 200);
    assert.equal((await call('POST', '/api/auth/otp/verify', undefined, { phone: '9811100000', role: 'customer', code: '123456' })).status, 200);
    await q(`INSERT INTO users(role,name,phone) VALUES ('worker','T','9876500099')`);
    const w = await call('POST', '/api/auth/otp/request', undefined, { phone: '9876500099', role: 'worker' });
    assert.deepEqual([w.status, w.data.demoOtp], [200, undefined]);
  });

  it('2. The delete-account page gives contact steps instead of an SMS form', async () => {
    const page = (await call('GET', '/delete-account')).data;
    assert.match(page, /contact us and ask us to delete/);
    assert.ok(!page.includes('Send OTP'));
    assert.equal((await call('POST', '/api/auth/delete-account/request', undefined, { phone: '9811122233' })).status, 400);
  });

  it('3. The map page cannot be framed by other sites', async () => {
    const r = await call('GET', '/map-picker');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  });
});
