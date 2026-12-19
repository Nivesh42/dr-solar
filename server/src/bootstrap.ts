// Production bootstrap: applies migrations, ensures hashed superadmin, and loads base service catalog
// without creating fake demo customers, bookings, or photos. Safe to re-run (idempotent).
import { initDb, closeDb, dbDriver, one } from './db.js';
import { ensureDefaultAdmin } from './lib.js';
import { ensureBaseServiceTypes } from './catalogDefaults.js';

export async function bootstrapProduction() {
  await initDb();
  await ensureDefaultAdmin();
  await ensureBaseServiceTypes();

  const admin = await one<any>(`SELECT id, email FROM users WHERE role='admin' ORDER BY id ASC LIMIT 1`);
  if (!admin) {
    throw new Error('No admin user exists. Set ADMIN_PASSWORD (and optional ADMIN_EMAIL) before running bootstrap.');
  }
  return { driver: dbDriver(), adminEmail: admin.email };
}

const isEntrypoint = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() || '');
if (isEntrypoint) {
  bootstrapProduction()
    .then(async (res) => {
      console.log(`✅ Production bootstrap complete (driver: ${res.driver}, admin: ${res.adminEmail})`);
      await closeDb();
    })
    .catch(async (e) => {
      console.error('❌ Bootstrap failed:', e.message || e);
      await closeDb().catch(() => {});
      process.exit(1);
    });
}
