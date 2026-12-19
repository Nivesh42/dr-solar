// Runs pending versioned SQL migrations and exits cleanly. Usage: `npm run migrate`
import { initDb, closeDb, dbDriver } from './db.js';
import { runMigrations } from './migrations.js';

async function main() {
  await initDb();
  const status = await runMigrations();
  console.log(`✅ Database (${dbDriver()}) is at migration version v${status.currentVersion}`);
}

main()
  .then(() => closeDb())
  .catch(async (e) => {
    console.error('❌ Migration failed:', e);
    await closeDb().catch(() => {});
    process.exit(1);
  });
