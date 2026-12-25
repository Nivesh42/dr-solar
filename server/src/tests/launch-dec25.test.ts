import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dr-solar-dec25-"));
process.env.STORAGE_DIR = tmpDir;
process.env.NODE_ENV = "test";
process.env.STORAGE_PROVIDER = "local";
delete process.env.DATABASE_URL;
process.env.DEMO_MODE = "true";

const { initDb, closeDb, q, one, todayIST, addDays } = await import("../db.js");
const { signToken, slotHasPassed, runSlotWatch } = await import("../lib.js");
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
let techId: number, custId: number, zoneId: number, siteId: number, stId: number;
let n = 0;
const booking = (status: string, date: string, worker: number | null = null, slot = "09:00-11:00") =>
  one<any>(
    `INSERT INTO bookings(code, customer_id, site_id, service_type_id, status, start_otp, date, slot, zone_id, worker_id) VALUES ($1,$2,$3,$4,$5,'1234',$6,$7,$8,$9) RETURNING *`,
    [`L${++n}`, custId, siteId, stId, status, date, slot, zoneId, worker],
  );

describe("Map pin, missed slots, sponsored space", () => {
  before(async () => {
    await start();
    const admin = async (role: string) => signToken({ id: (await one<any>(`INSERT INTO users(role,name,email,admin_role) VALUES ('admin',$1,$1||'@x.in',$1) RETURNING id`, [role])).id, role: "admin" });
    owner = await admin("superadmin");
    ops = await admin("ops");
    zoneId = (await one<any>(`INSERT INTO zones(name,pincodes) VALUES ('Z','["313001"]') RETURNING id`)).id;
    stId = (await one<any>(`INSERT INTO service_types(code,name) VALUES ('l-clean','Cleaning') RETURNING id`)).id;
    techId = (await one<any>(`INSERT INTO users(role,name,phone,zone_ids) VALUES ('worker','Tech','9876544441',$1) RETURNING id`, [JSON.stringify([zoneId])])).id;
    tech = signToken({ id: techId, role: "worker" });
    custId = (await one<any>(`INSERT INTO users(role,name,phone) VALUES ('customer','Cust','9811199991') RETURNING id`)).id;
    cust = signToken({ id: custId, role: "customer" });
  });
  after(stop);

  it("1. Customer pins the exact location; bad points are refused; technician and office get it", async () => {
    const body = { address: "Lake Rd", pincode: "313001", panel_count: 8, system_kw: 3 };
    assert.equal((await call("POST", "/api/sites", cust, { ...body, lat: 73.71, lng: 24.58 })).status, 400, "swapped numbers");
    const s = await call("POST", "/api/sites", cust, { ...body, lat: 24.5854, lng: 73.7125 });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    assert.deepEqual([s.data.lat, s.data.lng, s.data.location_source], [24.5854, 73.7125, "customer"]);
    siteId = s.data.id;
    const kept = await call("PATCH", `/api/sites/${siteId}`, cust, { label: "Office" });
    assert.equal(kept.data.lat, 24.5854, "editing other fields keeps the pin");
    const b = await booking("assigned", addDays(todayIST(), 1), techId);
    assert.equal((await call("GET", `/api/worker/jobs/${b.id}`, tech)).data.lat, 24.5854);
    assert.equal((await call("GET", `/api/admin/bookings/${b.id}`, owner)).data.lng, 73.7125);
  });

  it("2. Technician can correct the pin only on site and only with good GPS", async () => {
    const early = await booking("assigned", addDays(todayIST(), 2), techId);
    assert.equal((await call("POST", `/api/worker/jobs/${early.id}/location`, tech, { lat: 24.6, lng: 73.7, accuracy: 10 })).status, 400);
    const live = await booking("started", todayIST(), techId);
    assert.equal((await call("POST", `/api/worker/jobs/${live.id}/location`, tech, { lat: 24.6, lng: 73.7, accuracy: 500 })).status, 400);
    const ok = await call("POST", `/api/worker/jobs/${live.id}/location`, tech, { lat: 24.6, lng: 73.7, accuracy: 10 });
    assert.deepEqual([ok.status, ok.data.lat, ok.data.location_source], [200, 24.6, "technician"]);
    const same = await call("PATCH", `/api/sites/${siteId}`, cust, { label: "Home" });
    assert.equal(same.data.location_source, "technician", "unrelated edits keep who set the pin");
  });

  it("3. Slot end is judged in India time", () => {
    assert.equal(slotHasPassed("2026-12-25", "09:00-11:00", new Date("2026-12-25T05:29:00Z")), false); // 10:59 IST
    assert.equal(slotHasPassed("2026-12-25", "09:00-11:00", new Date("2026-12-25T05:31:00Z")), true); // 11:01 IST
    assert.equal(slotHasPassed(null, null), false);
  });

  it("4. A past slot cannot be assigned; rescheduling makes it assignable", async () => {
    const b = await booking("booked", addDays(todayIST(), -1));
    const aw = await call("GET", `/api/admin/bookings/${b.id}/available-workers`, owner);
    assert.deepEqual([aw.data.free.length, aw.data.slot_passed], [0, true]);
    const r = await call("POST", `/api/admin/bookings/${b.id}/assign`, owner, { workerId: techId });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /already over/);
    assert.equal((await call("POST", `/api/admin/bookings/${b.id}/reschedule`, owner, { date: addDays(todayIST(), 3), slot: "09:00-11:00" })).status, 200);
    assert.equal((await call("POST", `/api/admin/bookings/${b.id}/assign`, owner, { workerId: techId })).data.status, "assigned");
  });

  it("5. Unfinished jobs from earlier days stay in the technician's Today list", async () => {
    const old = await booking("assigned", addDays(todayIST(), -2), techId);
    const done = await booking("completed", addDays(todayIST(), -2), techId);
    const ids = (await call("GET", "/api/worker/jobs?scope=today", tech)).data.map((j: any) => j.id);
    assert.ok(ids.includes(old.id) && !ids.includes(done.id));
  });

  it("6. Missed slots alert the customer and office once per slot, and again if missed again", async () => {
    const b = await booking("booked", addDays(todayIST(), -1));
    const count = async () => (await one<any>(`SELECT count(*)::int AS c FROM messages WHERE user_id=$1 AND title LIKE 'Sorry, we missed%' AND body LIKE '%' || $2 || ' on%' AND channel='push'`, [custId, b.code])).c;
    await runSlotWatch();
    await runSlotWatch();
    assert.equal(await count(), 1);
    await q(`UPDATE bookings SET date=$2 WHERE id=$1`, [b.id, addDays(todayIST(), -3)]);
    await runSlotWatch();
    assert.equal(await count(), 2);
    await q(`UPDATE bookings SET status='cancelled' WHERE id=$1`, [b.id]);
  });

  it("7. The office is warned once, within 3 hours of an unassigned slot", async () => {
    const b = await booking("booked", todayIST(), null, "16:00-18:00");
    const at = (hhmm: string) => new Date(`${todayIST()}T${hhmm}:00+05:30`);
    const warned = async () => (await one<any>(`SELECT count(*)::int AS c FROM messages WHERE title='Technician needed soon' AND body LIKE $1 || ' %'`, [b.code])).c;
    await runSlotWatch(at("12:00"));
    assert.equal(await warned(), 0);
    await runSlotWatch(at("13:30"));
    await runSlotWatch(at("13:31"));
    assert.equal(await warned(), 1);
  });

  it("8. Sponsored space: on by default, unsafe links dropped, only the owner can change it", async () => {
    assert.equal((await call("GET", "/api/catalog")).data.sponsor.name, "Surya Deep Energy");
    assert.equal((await call("PUT", "/api/admin/settings", ops, { sponsor_name: "Other" })).status, 403);
    assert.equal((await call("PUT", "/api/admin/settings", ops, { sponsor_name: "Surya Deep Energy", business_name: "Dr Solar" })).status, 200, "unchanged values are fine");
    await call("PUT", "/api/admin/settings", owner, { sponsor_phone: "+91 98290-12345", sponsor_url: "javascript:alert(1)" });
    const s = (await call("GET", "/api/catalog")).data.sponsor;
    assert.deepEqual([s.phone, s.url], ["+919829012345", null]);
    assert.match((await call("GET", "/privacy")).data, /Sponsored.*Surya Deep Energy/s);
    await call("PUT", "/api/admin/settings", owner, { sponsor_name: "" });
    assert.equal((await call("GET", "/api/catalog")).data.sponsor, null);
  });

  it("9. Map page loads with safe numbers only and lets OpenStreetMap see the referer", async () => {
    const r = await call("GET", "/map-picker?lat=24.6&lng=73.7");
    assert.match(r.data, /setView\(\[24.6, 73.7\], 18\)/);
    assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.match((await call("GET", "/map-picker?lat=1);alert(1&lng=2")).data, /setView\(\[24.5854, 73.7125\], 13\)/);
    assert.equal((await call("GET", "/vendor/leaflet/leaflet.js")).status, 200);
  });

  it("10. Deleting a customer erases the pin; only the owner can do it from the dashboard", async () => {
    await q(`UPDATE bookings SET status='completed' WHERE customer_id=$1`, [custId]);
    assert.equal((await call("DELETE", `/api/admin/customers/${custId}`, ops)).status, 403);
    assert.equal((await call("DELETE", `/api/admin/customers/${custId}`, owner)).status, 200);
    const s = await one<any>(`SELECT lat, lng FROM sites WHERE id=$1`, [siteId]);
    assert.deepEqual([s.lat, s.lng], [null, null]);
    assert.ok(!(await call("GET", "/api/admin/customers", owner)).data.some((c: any) => c.id === custId));
    await assert.rejects(deleteCustomerAccount(custId), /not found/i);
  });
});
