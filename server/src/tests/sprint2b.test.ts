import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-sprint2b-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;

const dbMod = await import('../db.js');
const libMod = await import('../lib.js');
const appMod = await import('../app.js');
const googleMod = await import('../googleAuth.js');
const msgMod = await import('../messaging.js');
const secMod = await import('../security.js');

const { initDb, closeDb, q, one } = dbMod;
const { signToken, notify } = libMod;
const { createApp } = appMod;
const { verifyGoogleIdToken } = googleMod;
const { setMessagingFetchForTest } = msgMod;
const { resetRateLimits } = secMod;

let server: Server;
let baseUrl: string;
let customerId: number;
let customerToken: string;

function makeSignedRs256Jwt(
  payload: Record<string, any>,
  privateKey: crypto.KeyObject,
  kid = 'test-kid-1',
): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${headerB64}.${payloadB64}`, 'ascii'), privateKey).toString('base64url');
  return `${headerB64}.${payloadB64}.${sig}`;
}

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

describe('Sprint 2B: Google OAuth Verification, Push Tokens & Live Messaging Adapters', () => {
  before(async () => {
    await initDb();
    const cust = await one<any>(
      `INSERT INTO users(role, name, phone, email) VALUES ('customer','Neha','9876543255','neha@example.com') RETURNING *`,
    );
    customerId = cust.id;
    customerToken = signToken({ id: cust.id, role: 'customer' });

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  beforeEach(() => {
    resetRateLimits();
    setMessagingFetchForTest(null);
    delete process.env.MSG91_AUTH_KEY;
    delete process.env.MSG91_FLOW_ID;
    delete process.env.WHATSAPP_PROVIDER;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.RESEND_API_KEY;
  });

  after(async () => {
    setMessagingFetchForTest(null);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. Verifies valid RS256 Google ID tokens and rejects tampered, expired, or wrong-audience tokens', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...(publicKey.export({ format: 'jwk' }) as any), kid: 'test-kid-1', alg: 'RS256', use: 'sig' };
    const nowSec = Math.floor(Date.now() / 1000);
    const clientId = '1234567890-test.apps.googleusercontent.com';

    const validJwt = makeSignedRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'google-sub-999',
        email: 'Neha.Solar@gmail.com',
        email_verified: true,
        name: 'Neha Solar',
        exp: nowSec + 3600,
      },
      privateKey,
    );

    const profile = await verifyGoogleIdToken(validJwt, { allowedClientIds: [clientId], jwks: [jwk], nowSec });
    assert.equal(profile.sub, 'google-sub-999');
    assert.equal(profile.email, 'neha.solar@gmail.com');
    assert.equal(profile.name, 'Neha Solar');

    // Wrong audience rejected
    await assert.rejects(
      () => verifyGoogleIdToken(validJwt, { allowedClientIds: ['other-client-id'], jwks: [jwk], nowSec }),
      /audience mismatch/i,
    );

    // Expired token rejected
    const expiredJwt = makeSignedRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'google-sub-999',
        email: 'neha@gmail.com',
        email_verified: true,
        exp: nowSec - 120,
      },
      privateKey,
    );
    await assert.rejects(
      () => verifyGoogleIdToken(expiredJwt, { allowedClientIds: [clientId], jwks: [jwk], nowSec }),
      /expired/i,
    );

    // Tampered payload rejected
    const parts = validJwt.split('.');
    const fakePayload = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: clientId, sub: 'evil', email: 'evil@gmail.com', email_verified: true, exp: nowSec + 3600 })).toString('base64url');
    await assert.rejects(
      () => verifyGoogleIdToken(`${parts[0]}.${fakePayload}.${parts[2]}`, { allowedClientIds: [clientId], jwks: [jwk], nowSec }),
      /signature/i,
    );
  });

  it('2. Registers, deduplicates, and deactivates device push tokens via /api/auth/push-token', async () => {
    const token = 'ExponentPushToken[test_device_token_12345]';
    const r1 = await api('/api/auth/push-token', {
      method: 'POST',
      token: customerToken,
      body: { token, platform: 'android' },
    });
    assert.equal(r1.status, 200);

    const row = await one<any>(`SELECT * FROM device_tokens WHERE token=$1`, [token]);
    assert.equal(row.user_id, customerId);
    assert.equal(row.platform, 'android');
    assert.equal(row.active, true);

    const del = await api('/api/auth/push-token', {
      method: 'DELETE',
      token: customerToken,
      body: { token },
    });
    assert.equal(del.status, 200);

    const afterDel = await one<any>(`SELECT active FROM device_tokens WHERE token=$1`, [token]);
    assert.equal(afterDel.active, false);
  });

  it('3. Dispatches SMS (MSG91), WhatsApp (Meta), Email (Resend), and Expo Push and tracks delivery status', async () => {
    process.env.MSG91_AUTH_KEY = 'msg91_test_key';
    process.env.MSG91_FLOW_ID = 'flow_123';
    process.env.WHATSAPP_PROVIDER = 'meta';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '100200300';
    process.env.WHATSAPP_ACCESS_TOKEN = 'wa_test_token';
    process.env.RESEND_API_KEY = 're_test_key';

    const pushToken = 'ExponentPushToken[live_push_token_999]';
    await api('/api/auth/push-token', { method: 'POST', token: customerToken, body: { token: pushToken, platform: 'android' } });

    const calls: { url: string; body: any }[] = [];
    setMessagingFetchForTest(async (url: any, init: any) => {
      const urlStr = String(url);
      calls.push({ url: urlStr, body: init?.body ? JSON.parse(String(init.body)) : null });

      if (urlStr.includes('msg91.com')) {
        return new Response(JSON.stringify({ type: 'success', request_id: 'msg91_req_1' }), { status: 200 });
      }
      if (urlStr.includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ messages: [{ id: 'wamid.123' }] }), { status: 200 });
      }
      if (urlStr.includes('resend.com')) {
        return new Response(JSON.stringify({ id: 'email_resend_1' }), { status: 200 });
      }
      if (urlStr.includes('exp.host')) {
        return new Response(JSON.stringify({ data: [{ status: 'ok', id: 'expo_ticket_1' }] }), { status: 200 });
      }
      return new Response('{}', { status: 500 });
    });

    await notify(customerId, ['sms', 'whatsapp', 'email', 'push'], 'Booking confirmed', 'DS1099 confirmed');

    assert.equal(calls.length, 4);
    const rows = await q<any>(`SELECT channel, status, provider, provider_msg_id FROM messages WHERE user_id=$1 ORDER BY id DESC LIMIT 4`, [customerId]);
    const byCh = Object.fromEntries(rows.map((r) => [r.channel, r]));

    assert.equal(byCh.sms.status, 'sent');
    assert.equal(byCh.sms.provider, 'msg91');
    assert.equal(byCh.sms.provider_msg_id, 'msg91_req_1');

    assert.equal(byCh.whatsapp.status, 'sent');
    assert.equal(byCh.whatsapp.provider, 'meta');
    assert.equal(byCh.whatsapp.provider_msg_id, 'wamid.123');

    assert.equal(byCh.email.status, 'sent');
    assert.equal(byCh.email.provider, 'resend');
    assert.equal(byCh.email.provider_msg_id, 'email_resend_1');

    assert.equal(byCh.push.status, 'sent');
    assert.equal(byCh.push.provider, 'expo');
    assert.equal(byCh.push.provider_msg_id, 'expo_ticket_1');
  });

  it('4. Auto-deactivates stale Expo Push tokens on DeviceNotRegistered without crashing notify()', async () => {
    const staleToken = 'ExponentPushToken[stale_device_token_404]';
    await q(`UPDATE device_tokens SET active=false WHERE user_id=$1`, [customerId]);
    await api('/api/auth/push-token', { method: 'POST', token: customerToken, body: { token: staleToken, platform: 'ios' } });

    setMessagingFetchForTest(async () =>
      new Response(JSON.stringify({ data: [{ status: 'error', message: 'Not registered', details: { error: 'DeviceNotRegistered' } }] }), { status: 200 }),
    );

    await notify(customerId, ['push'], 'Reminder', 'Visit tomorrow');

    const tokRow = await one<any>(`SELECT active FROM device_tokens WHERE token=$1`, [staleToken]);
    assert.equal(tokRow.active, false);

    const msgRow = await one<any>(`SELECT status, provider, error FROM messages WHERE user_id=$1 AND channel='push' ORDER BY id DESC LIMIT 1`, [customerId]);
    assert.equal(msgRow.status, 'failed');
    assert.equal(msgRow.provider, 'expo');
  });

  it('5. Exposes public /api/auth/config with demoMode and googleEnabled flags', async () => {
    const res = await api('/api/auth/config');
    assert.equal(res.status, 200);
    assert.equal(res.data.demoMode, true);
    assert.equal(res.data.googleEnabled, true);
  });
});
