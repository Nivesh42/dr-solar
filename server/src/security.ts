import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

/** Constant-time string comparison (hashes both values so length is never leaked). */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Hashes a password with a random 16-byte salt using Node's built-in scrypt. */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/** Verifies a plaintext password against a stored `scrypt$salt$hash` string. */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// In-memory sliding-window rate limiter (swap store for Redis in multi-node prod)
// ---------------------------------------------------------------------------
type Bucket = { hits: number[]; windowMs: number };
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 20_000;

function pruneBuckets(now: number) {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, b] of buckets) {
    if (!b.hits.length || now - b.hits[b.hits.length - 1] > b.windowMs) buckets.delete(k);
  }
}

export function consumeRateLimit(key: string, max: number, windowMs: number): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const now = Date.now();
  pruneBuckets(now);
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [], windowMs };
    buckets.set(key, bucket);
  }
  const cutoff = now - windowMs;
  while (bucket.hits.length && bucket.hits[0] <= cutoff) bucket.hits.shift();

  if (bucket.hits.length >= max) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.hits[0] + windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  bucket.hits.push(now);
  return { allowed: true, remaining: Math.max(0, max - bucket.hits.length), retryAfterSec: 0 };
}

export function resetRateLimits() {
  buckets.clear();
}

export function getClientIp(req: Request): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

export function rateLimit(opts: {
  name: string;
  max: number;
  windowMs: number;
  message?: string;
  keyFn?: (req: Request) => string | null;
}): RequestHandler {
  return (req, res, next) => {
    const subKey = opts.keyFn ? opts.keyFn(req) : getClientIp(req);
    if (!subKey) return next();
    const resLimit = consumeRateLimit(`${opts.name}:${subKey}`, opts.max, opts.windowMs);
    if (!resLimit.allowed) {
      res.setHeader('Retry-After', String(resLimit.retryAfterSec));
      return res.status(429).json({
        error: opts.message || `Too many requests. Please try again in ${resLimit.retryAfterSec} seconds.`,
      });
    }
    next();
  };
}
