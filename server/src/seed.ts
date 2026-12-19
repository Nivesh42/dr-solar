// Seeds Udaipur demo data. `npm run seed` (only if empty) or `npm run reset` (wipe + reseed).
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { q, one, json, initDb, syncBookingCodeSequence, todayIST, addDays, UPLOAD_DIR, DB_DIR, backupDb, closeDb, dbDriver } from './db.js';
import { addEvent, otp, estimateFor, ensureDefaultAdmin, DEMO_MODE } from './lib.js';
import { ensureBaseServiceTypes } from './catalogDefaults.js';
import { demoPhoto } from './demoPhoto.js';

const reset = process.argv.includes('--reset');

/** True if something (normally the API) is listening on the port – embedded PGlite must not be opened twice. */
const portInUse = (port: number) =>
  new Promise<boolean>((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('error', () => resolve(false));
  });

async function main() {
  if (!DEMO_MODE) {
    console.error('❌ Refusing to run demo seed when DEMO_MODE=false. Use `npm run bootstrap` in production.');
    process.exit(1);
  }

  const port = Number(process.env.PORT || 4000);
  if (dbDriver() === 'pglite' && (await portInUse(port))) {
    console.error(`❌ The Dr Solar API is running (port ${port}). Stop it first (Ctrl+C in its window) – the embedded database can't be opened twice.`);
    process.exit(1);
  }

  if (reset) {
    if (dbDriver() === 'pglite') {
      fs.rmSync(DB_DIR, { recursive: true, force: true });
      for (const f of fs.readdirSync(UPLOAD_DIR)) fs.unlinkSync(path.join(UPLOAD_DIR, f));
      console.log('Embedded database wiped.');
    } else {
      await initDb();
      await q(`TRUNCATE TABLE messages, payments, issues, booking_events, bookings, subscriptions, sites, amc_plans, service_types, zones, otp_codes, users RESTART IDENTITY CASCADE`);
      console.log('PostgreSQL tables truncated.');
    }
  }

  await initDb();
  const existing = await one<any>(`SELECT count(*)::int AS c FROM zones`);
  if (existing!.c > 0) {
    console.log('Already seeded. Use `npm run reset` to wipe and reseed.');
    return;
  }

  // Zones – Udaipur and nearby
  const zCity = await one<any>(`INSERT INTO zones(name,pincodes) VALUES ($1,$2) RETURNING id`, [
    'Udaipur City', json(['313001', '313002', '313003', '313004', '313011', '313015']),
  ]);
  const zOut = await one<any>(`INSERT INTO zones(name,pincodes) VALUES ($1,$2) RETURNING id`, [
    'Udaipur Outskirts (Debari, Bhuwana, Badgaon)', json(['313024', '313031', '313038', '313022']),
  ]);
  const zNear = await one<any>(`INSERT INTO zones(name,pincodes) VALUES ($1,$2) RETURNING id`, [
    'Nathdwara / Rajsamand / Mavli', json(['313301', '313324', '313203', '313205']),
  ]);

  const services = await ensureBaseServiceTypes();
  const cleaning = services.cleaning;
  const maint = services.maintenance;
  const repair = services.repair;

  // AMC plans (admin-defined)
  const plan = async (name: string, description: string, visits: any[], base: number, perPanel: number) =>
    one<any>(`INSERT INTO amc_plans(name,description,duration_months,visits,base_price,price_per_panel) VALUES ($1,$2,12,$3,$4,$5) RETURNING *`, [name, description, json(visits), base, perPanel]);
  const pCare = await plan('Solar Care – Quarterly', '4 cleanings + 1 maintenance visit per year', [{ service_type_id: cleaning.id, count: 4 }, { service_type_id: maint.id, count: 1 }], 1500, 150);
  await plan('Solar Plus – Monthly', '12 cleanings + 2 maintenance visits per year. Best for dusty areas.', [{ service_type_id: cleaning.id, count: 12 }, { service_type_id: maint.id, count: 2 }], 3500, 380);
  await plan('Solar Max – Fortnightly', '24 cleanings + 4 maintenance visits per year + priority repairs', [{ service_type_id: cleaning.id, count: 24 }, { service_type_id: maint.id, count: 4 }], 6000, 650);

  // Field workers
  const w = async (name: string, phone: string, zones: number[], cap = 4) =>
    one<any>(`INSERT INTO users(role,name,phone,zone_ids,daily_capacity) VALUES ('worker',$1,$2,$3,$4) RETURNING *`, [name, phone, json(zones), cap]);
  const ramesh = await w('Ramesh Kumar', '9876500001', [zCity!.id, zOut!.id]);
  const suresh = await w('Suresh Meena', '9876500002', [zCity!.id], 5);
  await w('Mahesh Gurjar', '9876500003', [zOut!.id, zNear!.id], 3);

  await ensureDefaultAdmin();

  // Customers + sites
  const cust = async (name: string, phone: string, email: string) =>
    one<any>(`INSERT INTO users(role,name,phone,email) VALUES ('customer',$1,$2,$3) RETURNING *`, [name, phone, email]);
  const site = async (cid: number, label: string, address: string, pincode: string, zone: number, kw: number, panels: number, extra: any = {}) =>
    one<any>(
      `INSERT INTO sites(customer_id,label,address,pincode,zone_id,system_kw,panel_count,panel_brand,inverter_brand,roof_type,roof_height,water_available,install_year)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [cid, label, address, pincode, zone, kw, panels, extra.panel || 'Waaree', extra.inv || 'Growatt', extra.roof || 'RCC flat roof', extra.h || '1–2 floors', true, extra.y || 2023],
    );
  const priya = await cust('Priya Sharma', '9829000001', 'priya@example.com');
  const anil = await cust('Anil Jain', '9829000002', 'anil@example.com');
  const kavita = await cust('Kavita Rathore', '9829000003', 'kavita@example.com');
  const deepak = await cust('Deepak Paliwal', '9829000004', 'deepak@example.com');
  const sPriya = await site(priya!.id, 'Home', '12, Fatehpura Circle, Near Sukhadia Circle, Udaipur', '313004', zCity!.id, 5, 12);
  const sAnil = await site(anil!.id, 'Home', 'B-45, Hiran Magri Sector 4, Udaipur', '313002', zCity!.id, 3, 8, { panel: 'Adani', inv: 'Havells' });
  const sKavita = await site(kavita!.id, 'Factory', 'Plot 18, RIICO Industrial Area, Madri, Udaipur', '313003', zCity!.id, 25, 60, { panel: 'Tata Power', inv: 'SMA', roof: 'Tin shed', h: 'Ground floor' });
  const sDeepak = await site(deepak!.id, 'Home', '7, Shobhagpura, 100 ft Road, Udaipur', '313011', zCity!.id, 4, 10, { panel: 'Vikram', inv: 'Solis' });

  const today = todayIST();
  let n = 0;
  const book = async (o: any) => {
    const stype = await one<any>(`SELECT * FROM service_types WHERE id=$1`, [o.st.id]);
    const s = o.site;
    const est = estimateFor(stype, s.panel_count);
    const code = 'DS' + (1001 + n++);
    const b = await one<any>(
      `INSERT INTO bookings(code,customer_id,site_id,service_type_id,date,slot,due_date,zone_id,worker_id,status,start_otp,estimate_min,estimate_max,payment_mode,
         quote_items,quote_status,final_amount,before_photos,after_photos,checklist_results,rating,review,submitted_at,completed_at,completed_by,subscription_id,visit_no,payment_status,worker_notes)
       VALUES ($1,$2,$3,$4,$5,$6,$5,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) RETURNING *`,
      [
        code, s.customer_id, s.id, stype.id, o.date ?? null, o.slot ?? null, s.zone_id, o.worker?.id ?? null, o.status, otp(4),
        o.amc ? 0 : est.min, o.amc ? 0 : est.max, o.amc ? 'amc' : o.pay || 'later',
        json(o.quote || []), o.quote ? 'approved' : 'none', o.quote ? o.quote.reduce((a: number, i: any) => a + i.amount, 0) : null,
        json(o.before || []), json(o.after || []), json(o.checklist || {}), o.rating ?? null, o.review ?? null,
        o.submitted ?? null, o.completed ?? null, o.completed ? 'customer' : null, o.sub ?? null, o.visit ?? null, o.paid ? 'paid' : 'unpaid', o.notes ?? null,
      ],
    );
    const flow = ['booked', 'assigned', 'on_the_way', 'started', 'in_progress', 'work_submitted', 'completed'];
    const upto = flow.indexOf(o.status);
    for (let i = 0; i <= Math.max(0, upto); i++) await addEvent(b.id, flow[i], i === 0 ? 'customer' : i === 1 ? 'admin' : 'worker', i === 1 && o.worker ? `Assigned to ${o.worker.name}` : undefined);
    if (o.status === 'issue_raised') for (const s2 of ['booked', 'assigned', 'started', 'work_submitted', 'issue_raised']) await addEvent(b.id, s2, 'system');
    if (o.paid && o.quote) {
      const amt = o.quote.reduce((a: number, i: any) => a + i.amount, 0);
      await q(`INSERT INTO payments(customer_id,booking_id,amount,method,collected_by,settled) VALUES ($1,$2,$3,$4,$5,$6)`, [
        s.customer_id, b.id, amt, o.payMethod || 'cash', o.payMethod === 'online' ? null : o.worker?.id, !!o.settled,
      ]);
    }
    return b;
  };
  const allChecked = (st: any) => Object.fromEntries((st.checklist as string[]).map((c) => [c, true]));
  const ts = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString();

  // Past completed jobs
  await book({ st: cleaning, site: sPriya, date: addDays(today, -20), slot: '09:00-11:00', worker: ramesh, status: 'completed',
    quote: [{ label: 'Panel cleaning – 12 panels', amount: 700 }], before: [demoPhoto('demo-before-1.png', true, 11)], after: [demoPhoto('demo-after-1.png', false, 11)],
    checklist: allChecked(cleaning), rating: 5, review: 'Very neat work, panels look brand new!', submitted: ts(20), completed: ts(20), paid: true, payMethod: 'upi', settled: true, notes: 'Generation reading 18.4 kWh' });
  await book({ st: maint, site: sKavita, date: addDays(today, -9), slot: '11:00-13:00', worker: suresh, status: 'completed',
    quote: [{ label: 'Preventive maintenance – 60 panels', amount: 3900 }, { label: 'MC4 connector replacement x4', amount: 480 }],
    before: [demoPhoto('demo-before-2.png', true, 22)], after: [demoPhoto('demo-after-2.png', false, 22)], checklist: allChecked(maint),
    rating: 4, review: 'Good. Came 20 minutes late.', submitted: ts(9), completed: ts(8), paid: true, payMethod: 'online' });
  // Low-rated job with open issue
  const bad = await book({ st: cleaning, site: sDeepak, date: addDays(today, -3), slot: '14:00-16:00', worker: suresh, status: 'issue_raised',
    quote: [{ label: 'Panel cleaning – 10 panels', amount: 650 }], before: [demoPhoto('demo-before-3.png', true, 33)], after: [demoPhoto('demo-after-3.png', true, 34)],
    checklist: allChecked(cleaning), rating: 2, review: 'Two panels still dusty', submitted: ts(3), paid: true, payMethod: 'cash' });
  await q(`INSERT INTO issues(booking_id,customer_id,description,wants_redo) VALUES ($1,$2,$3,true)`, [bad.id, deepak!.id, 'Corner panels were not cleaned properly, still dusty in the after photo.']);

  // Waiting for customer review (auto-completes after 48h)
  await book({ st: cleaning, site: sAnil, date: addDays(today, -1), slot: '09:00-11:00', worker: ramesh, status: 'work_submitted',
    quote: [{ label: 'Panel cleaning – 8 panels', amount: 550 }], before: [demoPhoto('demo-before-4.png', true, 44)], after: [demoPhoto('demo-after-4.png', false, 44)],
    checklist: allChecked(cleaning), submitted: ts(0.8), notes: 'Generation reading 11.2 kWh' });

  // Today – assigned to Ramesh (use for the live worker demo)
  await book({ st: cleaning, site: sAnil, date: today, slot: '16:00-18:00', worker: ramesh, status: 'assigned' });
  // Upcoming – unassigned (admin assigns in the demo)
  await book({ st: repair, site: sKavita, date: addDays(today, 1), slot: '11:00-13:00', status: 'booked' });
  await book({ st: cleaning, site: sDeepak, date: addDays(today, 2), slot: '09:00-11:00', status: 'booked', pay: 'online' });

  // Priya has an AMC subscription
  const price = 1500 + 150 * sPriya!.panel_count;
  const sub = await one<any>(
    `INSERT INTO subscriptions(customer_id,site_id,plan_id,start_date,end_date,price,payment_status) VALUES ($1,$2,$3,$4,$5,$6,'paid') RETURNING *`,
    [priya!.id, sPriya!.id, pCare!.id, addDays(today, -20), addDays(today, 344), price],
  );
  await q(`INSERT INTO payments(customer_id,subscription_id,amount,method,ref) VALUES ($1,$2,$3,'online','pay_DEMOseed')`, [priya!.id, sub.id, price]);
  await q(`UPDATE bookings SET subscription_id=$1, visit_no=1, payment_mode='amc' WHERE customer_id=$2`, [sub.id, priya!.id]);
  const dues = [70, 160, 250, 340];
  for (let i = 0; i < dues.length; i++) {
    await book({ st: i === 1 ? maint : cleaning, site: sPriya, status: 'unscheduled', amc: true, sub: sub.id, visit: i + 2 });
    await q(`UPDATE bookings SET due_date=$1 WHERE id=(SELECT max(id) FROM bookings)`, [addDays(today, dues[i] - 20)]);
  }
  await q(`UPDATE bookings SET status='unscheduled', date=NULL WHERE status='unscheduled'`);

  await syncBookingCodeSequence();

  await q(`INSERT INTO messages(channel,user_id,"to",title,body) VALUES ('push',NULL,'admin','Welcome','Demo data loaded for Udaipur. Try assigning booking DS1006!')`);
  console.log(`✅ Seeded Udaipur demo data (driver: ${dbDriver()}).`);
  console.log('   Workers:   9876500001 (Ramesh), 9876500002 (Suresh), 9876500003 (Mahesh)');
  console.log('   Customers: 9829000001 (Priya – AMC), 9829000002 (Anil), 9829000003 (Kavita), 9829000004 (Deepak)');
}

main()
  .then(async () => {
    await backupDb(true);
    await closeDb();
  })
  .catch(async (e) => {
    console.error(e);
    await closeDb().catch(() => {});
    process.exit(1);
  });
