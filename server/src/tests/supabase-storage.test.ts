import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const storageMod = await import('../storage.js');
const demoPhotoMod = await import('../demoPhoto.js');
const libMod = await import('../lib.js');

const { getStorage, resetStorageForTest, setStorageFetchForTest, isSafeUploadUrl } = storageMod;
const { panelPng } = demoPhotoMod;
const { validateProductionConfig } = libMod;

describe('Supabase Storage Adapter', () => {
  afterEach(() => {
    resetStorageForTest();
    setStorageFetchForTest(null);
    delete process.env.STORAGE_PROVIDER;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_STORAGE_BUCKET;
  });

  it('1. Uploads a valid PNG to Supabase Storage REST API and returns a safe public HTTPS URL', async () => {
    process.env.STORAGE_PROVIDER = 'supabase';
    process.env.SUPABASE_URL = 'https://abc123.supabase.co/';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_key';
    process.env.SUPABASE_STORAGE_BUCKET = 'photos';

    const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
    setStorageFetchForTest(async (url: any, init: any) => {
      calls.push({ url: String(url), method: String(init?.method || 'GET'), headers: init?.headers || {} });
      return new Response(JSON.stringify({ Key: 'photos/ok.png' }), { status: 200 });
    });

    const storage = getStorage();
    const saved = await storage.saveImage(panelPng(true, 7));

    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST');
    assert.match(calls[0].url, /^https:\/\/abc123\.supabase\.co\/storage\/v1\/object\/photos\/\d{4}-\d{2}\/.*\.webp$/);
    assert.equal(calls[0].headers['apikey'], 'sb_secret_test_key');
    assert.equal(calls[0].headers['Authorization'], undefined, 'new secret keys must not be sent as Bearer');
    assert.equal(calls[0].headers['Content-Type'], 'image/webp');
    assert.match(saved.url, /^https:\/\/abc123\.supabase\.co\/storage\/v1\/object\/public\/photos\/\d{4}-\d{2}\/.*\.webp$/);
    assert.equal(isSafeUploadUrl(saved.url), true);

    await storage.delete(saved.key);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].method, 'DELETE');
  });

  it('2. Rejects non-image payloads locally via magic bytes before calling Supabase', async () => {
    process.env.STORAGE_PROVIDER = 'supabase';
    process.env.SUPABASE_URL = 'https://abc123.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test_key';

    let networkCalled = false;
    setStorageFetchForTest(async () => {
      networkCalled = true;
      return new Response('{}', { status: 200 });
    });

    const storage = getStorage();
    await assert.rejects(() => storage.saveImage(Buffer.from('<html>bad</html>')), /Only valid JPEG, PNG, WebP, or HEIC/);
    assert.equal(networkCalled, false);
  });

  it('3. Fails fast in production validation when STORAGE_PROVIDER=supabase is missing keys', () => {
    process.env.STORAGE_PROVIDER = 'supabase';
    assert.throws(
      () =>
        validateProductionConfig({
          demoMode: false,
          jwtSecret: 'x'.repeat(40),
          adminPassword: 'StrongPassword123!',
          corsOrigins: 'https://dr-solar-api.onrender.com',
        }),
      /SUPABASE_URL/,
    );
  });

  it('Sends legacy service_role JWT keys as both apikey and Bearer', async () => {
    process.env.STORAGE_PROVIDER = 'supabase';
    process.env.SUPABASE_URL = 'https://abc123.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.legacy.sig';
    const calls: any[] = [];
    setStorageFetchForTest(async (_url: any, init?: any) => {
      calls.push(init?.headers || {});
      return new Response('{}', { status: 200 });
    });
    await getStorage().delete('2026-12/x.png');
    assert.equal(calls[0]['apikey'], 'eyJhbGciOiJIUzI1NiJ9.legacy.sig');
    assert.equal(calls[0]['Authorization'], 'Bearer eyJhbGciOiJIUzI1NiJ9.legacy.sig');
  });
});
