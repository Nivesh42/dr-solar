import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-solar-sprint1c-'));
process.env.STORAGE_DIR = tmpDir;
process.env.DEMO_MODE = 'true';
process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL; // run against isolated PGlite

const dbMod = await import('../db.js');
const migMod = await import('../migrations.js');
const bootMod = await import('../bootstrap.js');
const libMod = await import('../lib.js');
const appMod = await import('../app.js');

const { closeDb, q, one, tx, dbDriver, syncBookingCodeSequence } = dbMod;
const { runMigrations, MIGRATIONS } = migMod;
const { bootstrapProduction } = bootMod;
const { newBookingCode } = libMod;
const { createApp } = appMod;

let server: Server;
let baseUrl: string;

describe('Sprint 1C: Migrations, Nested Savepoints, Production Bootstrap & Health', () => {
  before(async () => {
    const res = await bootstrapProduction();
    assert.equal(res.driver, 'pglite');

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('1. Tracks versioned migrations idempotently and creates Sprint 1C indexes/columns', async () => {
    const rows = await q<{ version: number; name: string }>(`SELECT version, name FROM schema_migrations ORDER BY version`);
    assert.equal(rows.length, MIGRATIONS.length);
    assert.equal(rows[rows.length - 1].version, MIGRATIONS[MIGRATIONS.length - 1].version);

    // Re-running migrations is a clean no-op
    const rerun = await runMigrations();
    assert.equal(rerun.applied.length, 0);
    assert.equal(rerun.currentVersion, MIGRATIONS[MIGRATIONS.length - 1].version);

    // Verify Migration 3 columns exist on payments
    const cols = await q<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name='payments' AND column_name IN ('provider_order_id','provider_payment_id','idempotency_key')`,
    );
    assert.equal(cols.length, 3);
  });

  it('2. Production bootstrap is idempotent and creates zero fake demo customers or bookings', async () => {
    const secondRun = await bootstrapProduction();
    assert.equal(secondRun.driver, 'pglite');

    const admins = await q(`SELECT id FROM users WHERE role='admin'`);
    const customers = await q(`SELECT id FROM users WHERE role='customer'`);
    const workers = await q(`SELECT id FROM users WHERE role='worker'`);
    const bookings = await q(`SELECT id FROM bookings`);
    const services = await q(`SELECT code FROM service_types ORDER BY sort`);

    assert.equal(admins.length, 1);
    assert.equal(customers.length, 0);
    assert.equal(workers.length, 0);
    assert.equal(bookings.length, 0);
    assert.deepEqual(
      services.map((s: any) => s.code),
      ['cleaning', 'maintenance', 'repair', 'inspection'],
    );
  });

  it('3. Supports nested transactions with SAVEPOINT rollback without losing outer transaction work', async () => {
    await tx(async () => {
      await q(`INSERT INTO zones(name, pincodes) VALUES ('Outer Zone', '["313099"]')`);
      await assert.rejects(async () => {
        await tx(async () => {
          await q(`INSERT INTO zones(name, pincodes) VALUES ('Inner Rollback Zone', '["313098"]')`);
          throw new Error('simulated inner failure');
        });
      }, /simulated inner failure/);
    });

    const outer = await one(`SELECT id FROM zones WHERE name='Outer Zone'`);
    const inner = await one(`SELECT id FROM zones WHERE name='Inner Rollback Zone'`);
    assert.ok(outer, 'Outer transaction row should persist');
    assert.equal(inner, null, 'Inner savepoint row should roll back');
  });

  it('4. Syncs booking_code_seq past existing DSxxxx rows', async () => {
    const cust = await one<any>(`INSERT INTO users(role, name, phone) VALUES ('customer','Test','9876543299') RETURNING id`);
    const site = await one<any>(`INSERT INTO sites(customer_id, address, pincode) VALUES ($1,'Addr','313001') RETURNING id`, [cust.id]);
    const st = await one<any>(`SELECT id FROM service_types LIMIT 1`);

    await q(
      `INSERT INTO bookings(code, customer_id, site_id, service_type_id, start_otp) VALUES ('DS1050',$1,$2,$3,'1234')`,
      [cust.id, site.id, st.id],
    );
    await syncBookingCodeSequence();
    const nextCode = await newBookingCode();
    assert.equal(nextCode, 'DS1051');
  });

  it('5. Reports active database driver on /api/health', async () => {
    assert.equal(dbDriver(), 'pglite');
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.db, 'pglite');
  });
});
