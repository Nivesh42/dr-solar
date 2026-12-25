import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { UPLOAD_DIR, ROOT, one, dbDriver } from './db.js';
import { HttpError, auth, h, bad, DEMO_MODE } from './lib.js';
import { newSamplePhoto } from './demoPhoto.js';
import { getStorage } from './storage.js';
import { authRouter } from './routes/auth.js';
import { customerRouter } from './routes/customer.js';
import { workerRouter } from './routes/worker.js';
import { adminRouter } from './routes/admin.js';
import { paymentsApiRouter, paymentsWebRouter } from './routes/payments.js';
import { legalRouter } from './routes/legal.js';
import { mapRouter } from './routes/map.js';
import { idempotency } from './idempotency.js';

const DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i;

export function isOriginAllowed(origin: string | undefined, opts: { demoMode?: boolean; allowedOrigins?: string[] } = {}): boolean {
  // Mobile apps (React Native), curl, and same-origin requests omit the Origin header
  if (!origin) return true;
  const allowList =
    opts.allowedOrigins ??
    (process.env.CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  if (allowList.includes(origin)) return true;
  if ((opts.demoMode ?? DEMO_MODE) && DEV_ORIGIN_RE.test(origin)) return true;
  return false;
}

export function createApp(opts: { isReady?: () => boolean; demoMode?: boolean; allowedOrigins?: string[] } = {}) {
  const isReady = opts.isReady ?? (() => true);
  const app = express();
  app.disable('x-powered-by');

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(
    cors({
      origin: (origin, cb) => cb(null, isOriginAllowed(origin, { demoMode: opts.demoMode, allowedOrigins: opts.allowedOrigins })),
      credentials: false,
      exposedHeaders: ['X-Total-Count', 'X-Limit', 'X-Offset', 'X-Has-More'],
    }),
  );

  app.use('/api', (_req, res, next) => (isReady() ? next() : res.status(503).json({ error: 'Server is starting, try again in a moment' })));
  app.use(
    express.json({
      limit: '5mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use('/api', idempotency);
  app.use((req, _res, next) => {
    if (req.path.startsWith('/api') && process.env.NODE_ENV !== 'test') {
      console.log(`${new Date().toLocaleTimeString()} ${req.method} ${req.path}`);
    }
    next();
  });

  // Hardened static file serving for uploaded images only (prevents stored XSS / HTML execution)
  app.use(
    '/files',
    (req, res, next) => {
      if (!/^\/[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp|heic)$/i.test(req.path) || req.path.includes('..')) {
        return res.status(404).end();
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Content-Disposition', 'inline');
      next();
    },
    express.static(UPLOAD_DIR, { maxAge: '7d', dotfiles: 'deny', index: false }),
  );

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024, files: 10 },
  });

  app.post(
    '/api/uploads',
    auth(),
    upload.array('files', 10),
    h(async (req) => {
      const files = (req.files as Express.Multer.File[]) || [];
      if (!files.length) throw bad('The photo did not reach the server. Please try again (check Wi-Fi).');
      const storage = getStorage();
      const saved = await Promise.all(files.map((f) => storage.saveImage(f.buffer)));
      return { urls: saved.map((s) => s.url) };
    }),
  );

  // Demo only: generates a sample panel photo for devices without a camera.
  app.post(
    '/api/uploads/sample',
    auth(),
    h(async (req) => {
      if (!DEMO_MODE) throw new HttpError(404, 'Not available');
      return { urls: [newSamplePhoto(req.body?.kind !== 'after')] };
    }),
  );

  app.get(
    '/api/health',
    h(async (_req, res) => {
      try {
        await one(`SELECT 1 AS ok`);
        return { ok: true, name: 'Dr Solar API', db: dbDriver(), time: new Date().toISOString() };
      } catch {
        res.status(503);
        return { ok: false, name: 'Dr Solar API', db: dbDriver(), error: 'Database unavailable' };
      }
    }),
  );
  app.use('/payments', paymentsWebRouter);
  app.use(mapRouter); // /map-picker (shown inside the customer app)
  app.use(legalRouter); // /privacy, /support, /delete-account (public pages for the app stores)
  app.use('/api/auth', authRouter);
  app.use('/api/worker', workerRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', paymentsApiRouter);
  app.use('/api', customerRouter);

  // Serve the built dashboard if present (npm run build in apps/dashboard)
  const dashDist = path.join(ROOT, 'apps', 'dashboard', 'dist');
  if (fs.existsSync(dashDist)) {
    app.use(express.static(dashDist));
    app.get(/^\/(?!api|files|payments).*/, (_req, res) => res.sendFile(path.join(dashDist, 'index.html')));
  }

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Unknown API route')));
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const isMulterLimit = err?.code === 'LIMIT_FILE_SIZE' || err?.code === 'LIMIT_FILE_COUNT' || err?.code === 'LIMIT_UNEXPECTED_FILE';
    const status = err instanceof HttpError ? err.status : isMulterLimit ? 400 : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server' : err.message });
  });

  return app;
}
