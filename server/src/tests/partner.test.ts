import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-partner-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.STORAGE_PROVIDER = 'local';
delete process.env.DATABASE_URL;

const { initDb, closeDb, q, one } = await import('../db.js');
const { signToken } = await import('../lib.js');
const { createApp } = await import('../app.js');
const { resetRateLimits } = await import('../security.js');
const { toCsv } = await import('../partner.js');

let server: Server;
let baseUrl: string;
let ownerToken: string;
let opsToken: string;
let zoneId: number;

async function api(urlPath: string, opts: { method?: string; token?: string; body?: any } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, headers: res.headers };
}

/** Parses our CSV output (BOM, quoted cells) into objects. */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(cur), (cur = '');
    else if (c === '\n') row.push(cur.replace(/\r$/, '')), rows.push(row), (row = []), (cur = '');
    else cur += c;
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

async function customer(phone: string, name: string) {
  const u = await one<any>(`INSERT INTO users(role, name, phone, email) VALUES ('customer',$1,$2,$3) RETURNING *`, [name, phone, `${phone}@example.com`]);
  return { id: u.id as number, token: signToken({ id: u.id, role: 'customer' }) };
}

describe('Partner sharing: opt-in consent, exports, withdrawal', () => {
  before(async () => {
    await initDb();
    zoneId = (await one<any>(`INSERT INTO zones(name, pincodes) VALUES ('Udaipur City','["313001"]') RETURNING id`)).id;
    const owner = await one<any>(`INSERT INTO users(role, name, email, admin_role) VALUES ('admin','Owner','owner@x.in','superadmin') RETURNING id`);
    const ops = await one<any>(`INSERT INTO users(role, name, email, admin_role) VALUES ('admin','Ops','ops@x.in','ops') RETURNING id`);
    ownerToken = signToken({ id: owner.id, role: 'admin' });
    opsToken = signToken({ id: ops.id, role: 'admin' });
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;
        resolve();
      });
    });
  });

  beforeEach(() => resetRateLimits());

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. With no partner set, the app gets no prompt and consent is refused', async () => {
    const c = await customer('9822200001', 'Asha');
    const cat = await api('/api/catalog');
    assert.equal(cat.data.partner, null);
    const res = await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: true, source: 'account' } });
    assert.equal(res.status, 400);
  });

  it('2. Admin sets a partner; catalog shows the exact consent wording', async () => {
    const r = await api('/api/admin/settings', { method: 'PUT', token: ownerToken, body: { partner_name: 'SunPlus Energy', partner_offer: 'battery storage' } });
    assert.equal(r.status, 200);
    const cat = await api('/api/catalog');
    assert.equal(cat.data.partner.name, 'SunPlus Energy');
    assert.match(cat.data.partner.text, /SunPlus Energy.*battery storage.*turn this off/);
  });

  it('3. New plant fields are saved and validated', async () => {
    const c = await customer('9822200002', 'Bharat');
    const site = await api('/api/sites', {
      method: 'POST',
      token: c.token,
      body: { address: '1 Fateh Sagar Rd', pincode: '313001', panel_count: 10, system_kw: 4, install_year: 2018, system_type: 'hybrid', has_battery: true, monthly_bill: 3200 },
    });
    assert.equal(site.status, 200, JSON.stringify(site.data));
    assert.equal(site.data.system_type, 'hybrid');
    assert.equal(site.data.has_battery, true);
    assert.equal(site.data.monthly_bill, 3200);
    const bad = await api(`/api/sites/${site.data.id}`, { method: 'PATCH', token: c.token, body: { system_type: 'nuclear', monthly_bill: -5 } });
    assert.equal(bad.data.system_type, null);
    assert.equal(bad.data.monthly_bill, null);
    assert.equal(bad.data.has_battery, true, 'untouched fields keep their value');
  });

  it('4. Opt-in: consent is logged with the exact text; customer appears in leads; anonymous file has no personal data', async () => {
    const c = await customer('9822200003', '=HYPERLINK("http://evil")');
    await q(
      `INSERT INTO sites(customer_id, address, pincode, zone_id, system_kw, panel_count, inverter_brand, install_year, monthly_bill)
       VALUES ($1,'7 Lake View','313001',$2,5,12,'Growatt',2017,5000)`,
      [c.id, zoneId],
    );
    const before = await api('/api/auth/me', { token: c.token });
    assert.equal(before.data.partner_share, false, 'never on by default');

    const yes = await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: true, source: 'site_form' } });
    assert.equal(yes.status, 200);
    assert.equal(yes.data.partner_share, true);
    const log = await one<any>(`SELECT * FROM partner_consents WHERE user_id=$1`, [c.id]);
    assert.equal(log.granted, true);
    assert.equal(log.source, 'site_form');
    assert.match(log.text, /SunPlus Energy/);

    const leads = await api('/api/admin/partner/export/leads', { token: ownerToken });
    assert.equal(leads.status, 200);
    assert.match(leads.headers.get('content-type') || '', /text\/csv/);
    const rows = parseCsv(leads.data);
    const mine = rows.find((r) => r.phone === '9822200003');
    assert.ok(mine, 'opted-in customer is in leads');
    assert.match(mine.partner_ref, /^DS-[0-9A-F]{12}$/);
    assert.equal(mine.inverter_brand, 'Growatt');
    assert.equal(mine.monthly_bill, '5000');
    assert.ok(mine.name.startsWith("'="), 'formula in a name is defused');
    assert.ok(!rows.some((r) => r.phone === '9822200002'), 'customers who did not opt in are not in leads');

    const plants = parseCsv((await api('/api/admin/partner/export/plants', { token: ownerToken })).data);
    assert.ok(plants.length >= 2, 'anonymous file covers everyone');
    const cols = Object.keys(plants[0]);
    for (const banned of ['name', 'phone', 'email', 'address', 'partner_ref', 'monthly_bill', 'id', 'customer_id']) {
      assert.ok(!cols.includes(banned), `anonymous file must not have ${banned}`);
    }
    assert.ok(plants.some((p) => p.monthly_bill_range === '3000-6000'));
  });

  it('5. Turning sharing off removes the customer from leads and puts them on the removal list', async () => {
    const c = await customer('9822200004', 'Chetan');
    await q(`INSERT INTO sites(customer_id, address, pincode, panel_count) VALUES ($1,'x','313001',6)`, [c.id]);
    await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: true, source: 'account' } });
    const ref = (await one<any>(`SELECT partner_ref FROM users WHERE id=$1`, [c.id])).partner_ref;

    const off = await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: false, source: 'account' } });
    assert.equal(off.data.partner_share, false);
    assert.ok(!parseCsv((await api('/api/admin/partner/export/leads', { token: ownerToken })).data).some((r) => r.partner_ref === ref));
    const removals = parseCsv((await api('/api/admin/partner/export/withdrawals', { token: ownerToken })).data);
    assert.equal(removals.find((r) => r.partner_ref === ref)?.reason, 'Turned off sharing');

    // Saying yes again keeps the same ref and takes them off the removal list.
    await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: true, source: 'account' } });
    assert.equal((await one<any>(`SELECT partner_ref FROM users WHERE id=$1`, [c.id])).partner_ref, ref);
    const removals2 = parseCsv((await api('/api/admin/partner/export/withdrawals', { token: ownerToken })).data);
    assert.ok(!removals2.some((r) => r.partner_ref === ref));
  });

  it('6. "No thanks" only stops the prompt; it does not create a removal entry', async () => {
    const c = await customer('9822200005', 'Divya');
    const no = await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: false, source: 'after_service' } });
    assert.equal(no.data.partner_share, false);
    assert.ok(no.data.partner_prompted_at);
    assert.equal((await one<any>(`SELECT count(*)::int AS n FROM partner_consents WHERE user_id=$1`, [c.id])).n, 0);
  });

  it('7. Deleting the account puts a sharing customer on the removal list', async () => {
    const c = await customer('9822200006', 'Esha');
    await api('/api/partner-consent', { method: 'POST', token: c.token, body: { granted: true, source: 'account' } });
    const ref = (await one<any>(`SELECT partner_ref FROM users WHERE id=$1`, [c.id])).partner_ref;
    const del = await api('/api/auth/me', { method: 'DELETE', token: c.token });
    assert.equal(del.status, 200);
    const removals = parseCsv((await api('/api/admin/partner/export/withdrawals', { token: ownerToken })).data);
    assert.equal(removals.find((r) => r.partner_ref === ref)?.reason, 'Account deleted');
  });

  it('8. Only the superadmin can see or download partner data; downloads are logged', async () => {
    assert.equal((await api('/api/admin/partner/summary', { token: opsToken })).status, 403);
    assert.equal((await api('/api/admin/partner/export/leads', { token: opsToken })).status, 403);
    const anyCustomer = await customer('9822200007', 'Farah');
    assert.equal((await api('/api/admin/partner/export/leads', { token: anyCustomer.token })).status, 403);
    assert.equal((await api('/api/admin/partner/export/nope', { token: ownerToken })).status, 404);

    const sum = await api('/api/admin/partner/summary', { token: ownerToken });
    assert.equal(sum.status, 200);
    assert.equal(sum.data.partner.name, 'SunPlus Energy');
    assert.ok(sum.data.sharing >= 2);
    assert.ok(sum.data.withdrawals >= 1);
    const logged = await one<any>(`SELECT count(*)::int AS n FROM messages WHERE title='Partner data exported'`);
    assert.ok(logged.n >= 1);
  });

  it('9. Privacy policy names the partner and what they get', async () => {
    const html = String((await api('/privacy')).data);
    assert.match(html, /Sharing with SunPlus Energy \(only if you agree\)/);
    assert.match(html, /do not identify you/);
  });

  it('10. CSV helper quotes commas, quotes and newlines', () => {
    const csv = toCsv([{ a: 'x,y', b: 'say "hi"', c: 'line1\nline2', d: null }], ['a', 'b', 'c', 'd']);
    assert.equal(csv, '\uFEFFa,b,c,d\r\n"x,y","say ""hi""","line1\nline2",\r\n');
  });
});
