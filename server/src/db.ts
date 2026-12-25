import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { runMigrations } from './migrations.js';

const { Pool } = pg;

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');
// STORAGE_DIR env lets tests run against a throwaway copy instead of the demo data
export const STORAGE_DIR = process.env.STORAGE_DIR ? path.resolve(process.env.STORAGE_DIR) : path.join(ROOT, 'storage');
export const UPLOAD_DIR = path.join(STORAGE_DIR, 'uploads');
export const DB_DIR = path.join(STORAGE_DIR, 'db');
export const BACKUP_DIR = path.join(STORAGE_DIR, 'backups');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export type DbDriver = 'postgres' | 'pglite';
export function dbDriver(): DbDriver {
  return process.env.DATABASE_URL ? 'postgres' : 'pglite';
}

// Active database handle: `pg.Pool` when DATABASE_URL is set, otherwise embedded `PGlite`.
export let db: PGlite = null as any;
export let pool: pg.Pool | null = null;
let writesSinceBackup = 0;

type Queryable = {
  query<T = any>(sql: string, params?: any[]): Promise<{ rows: T[] }>;
};
const txStorage = new AsyncLocalStorage<Queryable>();
let savepointSeq = 0;

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const listBackups = () =>
  fs.readdirSync(BACKUP_DIR).filter((f) => /^db-.*\.tar\.gz$/.test(f)).sort(); // oldest → newest

async function tryOpenPglite(opts: { loadDataDir?: Blob } = {}) {
  const p = new PGlite(DB_DIR, opts);
  await p.waitReady;
  await p.query('SELECT 1');
  return p;
}

/**
 * Checks the PGlite data folder in a separate, short-lived process. A PGlite instance that crashed
 * on a damaged folder keeps its files locked on Windows, so the check must not happen in this process.
 */
function probeDb(dir: string): { ok: boolean; error: string } {
  if (!fs.existsSync(path.join(dir, 'PG_VERSION'))) return { ok: true, error: '' };
  const pglite = pathToFileURL(createRequire(import.meta.url).resolve('@electric-sql/pglite')).href;
  const code = `import { PGlite } from ${JSON.stringify(pglite)};
    try { const p = new PGlite(process.env.PROBE_DIR); await p.waitReady; await p.query('SELECT 1'); await p.close(); process.exit(0); }
    catch (e) { console.error(e && e.message); process.exit(2); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, PROBE_DIR: dir },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return { ok: r.status === 0, error: (r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').pop() || '' };
}

/** Opens either managed PostgreSQL (`DATABASE_URL`) or embedded PGlite. */
export async function openDb() {
  if (dbDriver() === 'postgres') {
    if (pool) return pool;
    const connStr = process.env.DATABASE_URL || '';
    const isSupabase = /supabase\.(co|com)/i.test(connStr);
    const sslEnabled =
      process.env.PG_SSL === 'true' ||
      process.env.PG_SSL === '1' ||
      (process.env.PG_SSL !== 'false' && (isSupabase || /sslmode=require/i.test(connStr)));
    pool = new Pool({
      connectionString: connStr,
      // Keep default <= 10 so Supabase Free Session Pooler connection cap is never exhausted
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000, // never let one stuck query hang a request forever
      ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    await pool.query('SELECT 1');
    return pool;
  }

  if (db) return db;
  fs.mkdirSync(DB_DIR, { recursive: true });
  const probe = probeDb(DB_DIR);
  try {
    if (!probe.ok) throw new Error(probe.error || 'database files are damaged');
    db = await tryOpenPglite();
    return db;
  } catch (e: any) {
    const broken = path.join(STORAGE_DIR, `db-damaged-${stamp()}`);
    fs.renameSync(DB_DIR, broken);
    console.error(`\n⚠️  The database files were damaged (${e.message}).`);
    console.error(`   This happens when the server is force-closed while writing. Damaged copy moved to: ${broken}`);
    const backups = listBackups();
    if (!backups.length) {
      throw new Error('No backup available to restore. Run "start-demo.cmd -Reset" (or "npm run reset") to start with fresh demo data.');
    }
    const latest = backups[backups.length - 1];
    fs.mkdirSync(DB_DIR, { recursive: true });
    db = await tryOpenPglite({ loadDataDir: new Blob([fs.readFileSync(path.join(BACKUP_DIR, latest))]) });
    console.error(`✅ Restored automatically from backup ${latest}\n`);
    return db;
  }
}

/** Snapshot of embedded PGlite into storage/backups (no-op for managed PostgreSQL). */
export async function backupDb(force = false) {
  if (dbDriver() === 'postgres') return null;
  if (!db || (!force && writesSinceBackup === 0)) return null;
  writesSinceBackup = 0;
  const file = await db.dumpDataDir('gzip');
  const name = `db-${stamp()}.tar.gz`;
  fs.writeFileSync(path.join(BACKUP_DIR, name), Buffer.from(await file.arrayBuffer()));
  const all = listBackups();
  for (const old of all.slice(0, Math.max(0, all.length - 12))) fs.rmSync(path.join(BACKUP_DIR, old), { force: true });
  return name;
}

export async function closeDb() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
  if (db) {
    const d = db;
    db = null as any;
    await d.close();
  }
}

function getRootRunner(): Queryable {
  const active = txStorage.getStore();
  if (active) return active;
  if (pool) return pool;
  if (db) return db;
  throw new Error('Database is not open yet');
}

/** Executes a multi-statement DDL/SQL script (used by versioned migrations). */
export async function execSql(sql: string): Promise<void> {
  const active = txStorage.getStore();
  if (active) {
    if ('exec' in active && typeof (active as any).exec === 'function') {
      await (active as any).exec(sql);
    } else {
      await active.query(sql);
    }
    return;
  }
  if (pool) {
    await pool.query(sql);
    return;
  }
  if (db) {
    await db.exec(sql);
    return;
  }
  throw new Error('Database is not open yet');
}

export async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const runner = getRootRunner();
  const r = await runner.query<T>(sql, params);
  if (!/^\s*select/i.test(sql)) writesSinceBackup++;
  return r.rows;
}

export async function one<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  const rows = await q<T>(sql, params);
  return rows[0] ?? null;
}

/**
 * Runs `fn` inside a PostgreSQL transaction (works identically on `pg.Pool` and `PGlite`).
 * Nested calls use a SAVEPOINT so inner rollbacks remain safe.
 */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  const parent = txStorage.getStore();
  if (parent) {
    const sp = `sp_${++savepointSeq}`;
    await parent.query(`SAVEPOINT ${sp}`);
    try {
      const result = await fn();
      await parent.query(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      await parent.query(`ROLLBACK TO SAVEPOINT ${sp}`);
      throw err;
    }
  }

  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await txStorage.run(client as Queryable, fn);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  if (!db) throw new Error('Database is not open yet');
  return db.transaction(async (client) => txStorage.run(client as Queryable, fn));
}

/**
 * Acquires a transaction-scoped advisory lock for a (zone, date) pair to serialize
 * slot availability checks, bookings, and worker assignments on that day.
 * Must be called inside `tx()`.
 */
export async function lockZoneDate(zoneId: number, date: string) {
  const dateInt = Number(date.replace(/-/g, ''));
  if (!Number.isInteger(zoneId) || !Number.isInteger(dateInt)) return;
  await q(`SELECT pg_advisory_xact_lock($1::int, $2::int)`, [zoneId, dateInt]);
}

export const json = (v: any) => JSON.stringify(v ?? null);

export const DEFAULT_SETTINGS: Record<string, any> = {
  slot_times: ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00'],
  booking_days_ahead: 14,
  auto_complete_hours: 48,
  business_name: 'Dr Solar',
  support_phone: '+91 90000 00000',
  low_rating_threshold: 2,
  // Opt-in sharing with a partner business. Empty partner_name = feature off (no prompts, no export).
  partner_name: '',
  partner_offer: 'battery storage, inverter upgrades and solar maintenance',
  // Promotional space in the customer app (after payment, before rating). Empty name = off.
  sponsor_name: 'Surya Deep Energy',
  sponsor_text: 'Solar solutions for your home and business.',
  sponsor_phone: '',
  sponsor_url: '',
  // Business details for invoices and legal pages (empty = fall back to the server's env values)
  legal_name: '',
  legal_address: '',
  support_email: '',
  grievance_officer: '',
  invoice_gstin: '',
  invoice_gst_rate: 18,
  invoice_sac: '',
  invoice_prefix: 'DS',
  invoice_note: 'Thank you for choosing us.',
  // Empty = the built-in text (see business.ts)
  terms_text: '',
  cancellation_text: '',
};

/** Advances booking_code_seq past any existing DSxxxx codes (e.g. from demo seeding). */
export async function syncBookingCodeSequence() {
  await q(`
    SELECT setval(
      'booking_code_seq',
      GREATEST(
        1000,
        COALESCE((SELECT MAX(substring(code FROM '^DS([0-9]+)$')::int) FROM bookings WHERE code ~ '^DS[0-9]+$'), 1000)
      ),
      true
    )
  `);
}

export async function initDb() {
  await openDb();
  const { applied } = await runMigrations();
  if (applied.length && process.env.NODE_ENV !== 'test') {
    console.log(`[db:${dbDriver()}] applied migrations: ${applied.join(', ')}`);
  }
  await syncBookingCodeSequence();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await q(`INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`, [k, json(v)]);
  }
}

export async function getSetting<T = any>(key: string): Promise<T> {
  const row = await one<{ value: T }>(`SELECT value FROM settings WHERE key=$1`, [key]);
  return (row?.value ?? DEFAULT_SETTINGS[key]) as T;
}

// ---- date helpers (all business dates are in IST, stored as YYYY-MM-DD) ----
export function todayIST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
export function nowTimeIST(): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
}
export function addDays(d: string, n: number): string {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day + n));
  return dt.toISOString().slice(0, 10);
}
export function addMonths(d: string, n: number): string {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, day));
  return dt.toISOString().slice(0, 10);
}
export function diffDays(start: string, end: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86_400_000);
}
