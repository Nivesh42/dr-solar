import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dr-solar-finish-"));
process.env.STORAGE_DIR = tmpDir;
process.env.NODE_ENV = "test";
process.env.STORAGE_PROVIDER = "local";
delete process.env.DATABASE_URL;
process.env.DEMO_MODE = "true";

const { initDb, closeDb, q, one, todayIST, addDays } = await import("../db.js");
const { createApp } = await import("../app.js");
const { deleteCustomerAccount } = await import("../accountDeletion.js");

let server: Server;
let base: string;
async function call(method: string, p: string, token?: string, body?: any) {
  const res = await fetch(base + p, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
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
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(server.address() as any).port}`; r(); }); });
}
async function stop() {
  await new Promise<void>((r) => server?.close(() => r()));
  await closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

let owner: string, ops: string, cust: string, tech: string;
const { signToken, notify, notifyAdmin } = await import("../lib.js");
const { isValidGstin } = await import("../business.js");
const { financialYear, issueInvoices, splitTax } = await import("../invoices.js");
const { setWebPushSenderForTest } = await import("../webPush.js");
const messaging = await import("../messaging.js");

let techId: number, custId: number, siteId: number, stId: number, zoneId: number;
let n = 9000;
const booking = (status: string, extra: Record<string, any> = {}) => {
  const f: Record<string, any> = { code: `DS${++n}`, customer_id: custId, site_id: siteId, service_type_id: stId, status, start_otp: "1234", date: todayIST(), slot: "09:00-11:00", zone_id: zoneId, worker_id: techId, ...extra };
  const k = Object.keys(f);
  return one<any>(`INSERT INTO bookings(${k.join()}) VALUES (${k.map((_, i) => `$${i + 1}`).join()}) RETURNING *`, Object.values(f));
};
const priced = { quote_status: "approved", final_amount: 1180, quote_items: JSON.stringify([{ label: "Cleaning", amount: 1180 }]) };
const keyed = async (p: string, token: string, key: string, body: any) => {
  const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": key }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
};
const count = async (sql: string, p: any[] = []) => (await one<any>(sql, p)).c;

describe("Invoices, policies, notifications, offline sync", () => {
  before(async () => {
    await start();
    const admin = async (role: string) => signToken({ id: (await one<any>(`INSERT INTO users(role,name,email,admin_role) VALUES ('admin',$1,$1||'@x.in',$1) RETURNING id`, [role])).id, role: "admin" });
    owner = await admin("superadmin");
    ops = await admin("ops");
    zoneId = (await one<any>(`INSERT INTO zones(name,pincodes) VALUES ('Z','["313001"]') RETURNING id`)).id;
    stId = (await one<any>(`INSERT INTO service_types(code,name) VALUES ('f-clean','Cleaning') RETURNING id`)).id;
    techId = (await one<any>(`INSERT INTO users(role,name,phone,zone_ids) VALUES ('worker','Tech','9876544451',$1) RETURNING id`, [JSON.stringify([zoneId])])).id;
    tech = signToken({ id: techId, role: "worker" });
    custId = (await one<any>(`INSERT INTO users(role,name,phone) VALUES ('customer','Asha <b>','9811199951') RETURNING id`)).id;
    cust = signToken({ id: custId, role: "customer" });
    siteId = (await one<any>(`INSERT INTO sites(customer_id,address,pincode,panel_count,system_kw,zone_id) VALUES ($1,'Lake Rd','313001',8,3,$2) RETURNING id`, [custId, zoneId])).id;
  });
  after(stop);

  it("1. GST number check, financial year and tax split", () => {
    assert.equal(isValidGstin("27AAPFU0939F1ZV"), true);
    assert.equal(isValidGstin("27AAPFU0939F1ZW"), false, "wrong check character");
    assert.equal(financialYear(new Date("2027-03-31T18:29:00Z")), "26-27");
    assert.equal(financialYear(new Date("2027-03-31T18:31:00Z")), "27-28", "1 April in India");
    assert.deepEqual(splitTax(1180, 18, true), { rate: 18, taxable: 1000, cgst: 90, sgst: 90, igst: 0 });
    for (const amt of [1, 99, 550, 1001, 7777]) for (const same of [true, false]) {
      const t = splitTax(amt, 18, same);
      assert.equal(Math.round((t.taxable + t.cgst + t.sgst + t.igst) * 100), amt * 100);
    }
  });

  it("2. Without a GST number a payment gets one plain invoice", async () => {
    const b = await booking("work_submitted", priced);
    const paid = await call("POST", `/api/worker/jobs/${b.id}/collect`, tech, { method: "cash", amount: 1180 });
    assert.equal(paid.status, 200, JSON.stringify(paid.data));
    const seen = await Promise.all([1, 2, 3].map(() => call("GET", `/api/bookings/${b.id}`, cust)));
    assert.equal(seen[2].data.invoices.length, 1);
    assert.match(seen[2].data.invoices[0].number, /^DS\/\d\d-\d\d\/0001$/);
    await Promise.all([issueInvoices(), issueInvoices()]);
    assert.equal(await count(`SELECT count(*)::int c FROM invoices`), 1);
    const inv = await call("GET", `/api/invoices/${seen[2].data.invoices[0].id}`, cust);
    assert.ok(!inv.data.html.includes("GST") && !inv.data.html.includes("<b>Asha <b>"), "no tax lines; names are escaped");
    const other = signToken({ id: (await one<any>(`INSERT INTO users(role,name,phone) VALUES ('customer','X','9811199952') RETURNING id`)).id, role: "customer" });
    assert.equal((await call("GET", `/api/invoices/${inv.data.id}`, other)).status, 404, "only your own invoices");
  });

  it("3. Owner sets GST details; new invoices show tax, old ones stay as issued", async () => {
    assert.equal((await call("PUT", "/api/admin/settings", owner, { invoice_gstin: "08AAAAA0000A1Z0" })).status, 400);
    assert.equal((await call("PUT", "/api/admin/settings", ops, { invoice_gst_rate: 5 })).status, 403);
    const base14 = "08AAPFU0939F1Z";
    const gstin = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c) => base14 + c).find(isValidGstin)!;
    const set = await call("PUT", "/api/admin/settings", owner, { invoice_gstin: gstin.toLowerCase(), legal_name: "Dr Solar Services", legal_address: "Hiran Magri, Udaipur", support_email: "help@drsolar.test", invoice_sac: "998533", grievance_officer: "R. Mehta" });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    const b = await booking("work_submitted", priced);
    await call("POST", `/api/worker/jobs/${b.id}/collect`, tech, { method: "upi", amount: 1180 });
    const list = (await call("GET", "/api/admin/invoices", ops)).data;
    assert.equal(list.length, 2);
    const html = (await call("GET", `/api/admin/invoices/${list[0].id}`, ops)).data.html;
    for (const t of ["Tax Invoice", gstin, "Dr Solar Services", "CGST 9%", "90.00", "1,000.00", "998533", "help@drsolar.test"]) assert.ok(html.includes(t), t);
    assert.ok(!(await call("GET", `/api/admin/invoices/${list[1].id}`, ops)).data.html.includes(gstin));
    assert.equal((await call("PATCH", `/api/admin/invoices/${list[0].id}/buyer`, ops, { name: "Asha Traders", gstin: "BAD" })).status, 400);
    assert.equal((await call("PATCH", `/api/admin/invoices/${list[0].id}/buyer`, ops, { name: "Asha Traders", gstin })).status, 200);
    assert.ok((await call("GET", `/api/admin/invoices/${list[0].id}`, ops)).data.html.includes("Asha Traders"));
  });

  it("4. Terms and cancellation pages: built-in text, the owner's text, no HTML injection", async () => {
    const t = await call("GET", "/terms");
    assert.ok(t.data.includes("Dr Solar Services") && t.data.includes("help@drsolar.test") && t.data.includes("/cancellation-policy"));
    assert.ok((await call("GET", "/cancellation-policy")).data.includes("Refunds"));
    await call("PUT", "/api/admin/settings", owner, { terms_text: "## Rules\n- one <script>x</script>\n- two\n\nBye {brand}" });
    const own = (await call("GET", "/terms")).data;
    assert.ok(own.includes("<h2>Rules</h2><ul><li>one &#60;script&#62;") || own.includes("&lt;script&gt;"), own.slice(0, 200));
    assert.ok(!own.includes("<script>x") && own.includes("<p>Bye Dr Solar</p>"));
    assert.ok((await call("GET", "/privacy")).data.includes("R. Mehta"));
    assert.equal((await call("GET", "/api/catalog")).data.settings.support_email, "help@drsolar.test");
  });

  it("5. The same saved action sent twice is carried out once", async () => {
    const b = await booking("assigned");
    const p = `/api/worker/jobs/${b.id}/on-the-way`;
    const [a, c] = await Promise.all([keyed(p, tech, "key-aaaa-1", {}), keyed(p, tech, "key-aaaa-1", {})]);
    assert.ok([a.status, c.status].includes(200) && [a.status, c.status].every((s) => s === 200 || s === 503), `${a.status} ${c.status}`);
    const again = await keyed(p, tech, "key-aaaa-1", {});
    assert.deepEqual([again.status, again.data.status], [200, "on_the_way"], "a repeat gets the first answer");
    assert.equal((await keyed(p, tech, "key-aaaa-2", {})).status, 400, "a new key is a new action");
    assert.equal(await count(`SELECT count(*)::int c FROM booking_events WHERE booking_id=$1 AND status='on_the_way'`, [b.id]), 1);
    const day = addDays(todayIST(), 3);
    const free = (await call("GET", `/api/slots?siteId=${siteId}`, cust)).data.find((d: any) => d.date === day).slots.find((x: any) => x.available).slot;
    const book = { siteId, serviceTypeId: stId, date: day, slot: free, paymentMode: "later" };
    const one1 = await keyed("/api/bookings", cust, "key-book-1", book);
    const two = await keyed("/api/bookings", cust, "key-book-1", book);
    assert.equal(one1.status, 200, JSON.stringify(one1.data));
    assert.equal(two.data.id, one1.data.id);
    assert.equal(await count(`SELECT count(*)::int c FROM bookings WHERE date=$1`, [day]), 1);
  });

  it("6. Late photos add to the list instead of replacing it", async () => {
    const b = await booking("started", { before_photos: JSON.stringify(["/files/a.webp"]) });
    const p = `/api/worker/jobs/${b.id}/photos`;
    assert.deepEqual((await call("POST", p, tech, { kind: "before", add: ["/files/b.webp"] })).data.before_photos, ["/files/a.webp", "/files/b.webp"]);
    assert.deepEqual((await call("POST", p, tech, { kind: "before", remove: ["/files/a.webp"] })).data.before_photos, ["/files/b.webp"]);
    assert.equal((await call("POST", p, tech, { kind: "before", add: ["javascript:alert(1)"] })).status, 400);
  });

  it("7. Late answers about a changed price or amount are refused", async () => {
    const b = await booking("work_submitted", { ...priced, quote_status: "pending" });
    assert.equal((await call("POST", `/api/bookings/${b.id}/quote/approve`, cust, { amount: 900 })).status, 409);
    const ok = await call("POST", `/api/bookings/${b.id}/quote/approve`, cust, { amount: 1180 });
    assert.deepEqual([ok.status, ok.data.amount_due.total], [200, 1180]);
    assert.equal((await call("POST", `/api/worker/jobs/${b.id}/collect`, tech, { method: "cash", amount: 900 })).status, 409);
  });

  it("8. Phone notifications carry the booking to open; office alerts reach subscribed browsers only", async () => {
    const b = await booking("assigned");
    assert.equal((await call("POST", "/api/auth/push-token", tech, { token: "ExponentPushToken[abc123]", platform: "android" })).status, 200);
    let sent: any[] = [];
    messaging.setMessagingFetchForTest((async (_u: any, o: any) => { sent = JSON.parse(o.body); return new Response(JSON.stringify({ data: [{ status: "ok", id: "t1" }] })); }) as any);
    await notify(techId, ["push"], "New job assigned 🔧", `${b.code} today`);
    messaging.setMessagingFetchForTest(null as any);
    assert.deepEqual([sent[0].title, sent[0].data.bookingId, sent[0].channelId, sent[0].priority], ["New job assigned", b.id, "default", "high"]);

    const pushes: any[] = [];
    setWebPushSenderForTest((async (s: any, payload: any) => { pushes.push({ s, ...JSON.parse(payload) }); if (s.endpoint.endsWith("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 }); return {} as any; }) as any);
    assert.equal((await call("GET", "/api/admin/push/key", cust)).status, 403);
    assert.ok((await call("GET", "/api/admin/push/key", ops)).data.key.length > 60);
    const sub = (e: string) => ({ endpoint: `https://push.example/${e}`, keys: { p256dh: "x", auth: "y" } });
    await call("POST", "/api/admin/push/subscribe", ops, sub("ok"));
    await call("POST", "/api/admin/push/subscribe", ops, sub("gone"));
    pushes.length = 0;
    await notifyAdmin("🚩 Issue raised", `${b.code}: dirty`);
    assert.ok(pushes.length >= 1 && pushes[0].title === "Issue raised" && pushes[0].url === `/bookings/${b.id}`);
    assert.equal(await count(`SELECT count(*)::int c FROM web_push_subscriptions`), 1, "dropped browsers are removed");
    setWebPushSenderForTest(null);
    const settings = JSON.stringify((await call("GET", "/api/admin/settings", owner)).data);
    assert.ok(!settings.includes("privateKey"));
  });

  it("9. Deleting an account removes the name from invoices but keeps amounts", async () => {
    await q(`UPDATE bookings SET status='cancelled' WHERE status NOT IN ('completed','cancelled')`);
    await deleteCustomerAccount(custId);
    const rows = await q<any>(`SELECT amount, snapshot FROM invoices WHERE customer_id=$1`, [custId]);
    assert.ok(rows.length >= 2 && rows.every((r) => r.amount === 1180 && r.snapshot.buyer.name === "Customer (details removed)" && !JSON.stringify(r.snapshot).includes("Lake Rd")));
    assert.equal(await count(`SELECT count(*)::int c FROM idempotency_keys WHERE user_id=$1`, [custId]), 0);
  });
});
