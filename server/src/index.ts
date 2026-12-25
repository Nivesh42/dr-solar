import os from 'node:os';
import http from 'node:http';
import { initDb, backupDb, closeDb } from './db.js';
import { runAutoComplete, runSlotWatch, validateProductionConfig, ensureDefaultAdmin } from './lib.js';
import { createApp } from './app.js';
import { cleanIdempotencyKeys } from './idempotency.js';

// 0) Fail fast if running in production mode with weak/missing secrets or CORS origins.
try {
  validateProductionConfig();
} catch (e: any) {
  console.error(`\n❌ ${e.message}\n`);
  process.exit(1);
}

const PORT = Number(process.env.PORT || 4000);
let ready = false;
const app = createApp({ isReady: () => ready });

// 1) Claim the port FIRST so two processes never open the same embedded PGlite DB.
const server = await new Promise<http.Server>((resolve) => {
  const s = app.listen(PORT, '0.0.0.0', () => resolve(s));
  s.on('error', (e: any) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\n❌ Port ${PORT} is already in use – the Dr Solar API is probably already running in another window.`);
      console.error('   Close the other API window first (Ctrl+C), then start this one again.\n');
    } else console.error(e);
    process.exit(1);
  });
});

// 2) Open the database and ensure an initial hashed admin account exists.
try {
  await initDb();
  await ensureDefaultAdmin();
} catch (e: any) {
  console.error(`\n❌ ${e.message}\n`);
  server.close();
  process.exit(1);
}
ready = true;

setInterval(() => runAutoComplete().catch(console.error), 60_000);
runAutoComplete().catch(console.error);
setInterval(() => runSlotWatch().catch(console.error), 60_000);
runSlotWatch().catch(console.error);
setInterval(() => cleanIdempotencyKeys().catch(console.error), 6 * 3600_000);

// 3) Snapshot every 10 minutes when something changed, plus one right after startup.
setInterval(() => backupDb().then((n) => n && console.log(`[backup] saved ${n}`)).catch(console.error), 10 * 60_000);
backupDb(true).then((n) => n && console.log(`[backup] saved ${n}`)).catch(console.error);

// 4) Close the database cleanly on Ctrl+C, window close (SIGHUP on Windows) or restart.
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`\n${signal} received – closing database safely…`);
  ready = false;
  server.close();
  try {
    if (signal !== 'SIGHUP') await backupDb();
    await closeDb();
    console.log('Database closed. Bye!');
  } catch (e) {
    console.error(e);
  }
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(sig, () => void shutdown(sig));

const ips = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i!.address);
console.log(`\n☀️  Dr Solar API running on port ${PORT}`);
for (const ip of ips) console.log(`   http://${ip}:${PORT}/api/health`);
console.log('   Stop it with Ctrl+C (closes the database safely).\n');
