import crypto from 'node:crypto';
import { bad, HttpError } from './lib.js';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export type VerifiedGoogleProfile = {
  sub: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
};

type JwkKey = crypto.JsonWebKey & { kid?: string; alg?: string; use?: string };

let jwksCache: { keys: JwkKey[]; expiresAt: number } | null = null;

export function getAllowedGoogleClientIds(): string[] {
  return (process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_WEB_CLIENT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function decodeBase64UrlJson<T = any>(segment: string): T {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw bad('Malformed Google ID token');
  }
}

async function fetchGoogleJwks(forceRefresh = false): Promise<JwkKey[]> {
  const now = Date.now();
  if (!forceRefresh && jwksCache && jwksCache.expiresAt > now) {
    return jwksCache.keys;
  }
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) throw new HttpError(502, 'Unable to fetch Google signing keys');
  const data: any = await res.json();
  const keys: JwkKey[] = Array.isArray(data?.keys) ? data.keys : [];
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  jwksCache = { keys, expiresAt: now + ttlMs };
  return keys;
}

/**
 * Cryptographically verifies a Google OAuth ID token (RS256) against Google's JWKS.
 * Optional `opts` allow injecting JWKS / client IDs in automated tests.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  opts: { allowedClientIds?: string[]; jwks?: JwkKey[]; nowSec?: number } = {},
): Promise<VerifiedGoogleProfile> {
  const allowed = opts.allowedClientIds ?? getAllowedGoogleClientIds();
  if (!allowed.length) {
    throw new HttpError(503, 'Google Sign-In is not configured on the server (missing GOOGLE_CLIENT_IDS)');
  }

  const parts = String(idToken || '').trim().split('.');
  if (parts.length !== 3) throw bad('Invalid Google ID token');
  const [headerB64, payloadB64, sigB64] = parts;

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw bad('Unsupported Google ID token algorithm');
  }

  let keys = opts.jwks ?? (await fetchGoogleJwks(false));
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk && !opts.jwks) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw bad('Google ID token key ID not recognized');

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii');
  const signature = Buffer.from(sigB64, 'base64url');
  const verified = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!verified) throw bad('Invalid Google ID token signature');

  const payload = decodeBase64UrlJson<any>(payloadB64);
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!payload.iss || !VALID_ISSUERS.has(String(payload.iss))) {
    throw bad('Invalid Google ID token issuer');
  }
  if (!payload.aud || !allowed.includes(String(payload.aud))) {
    throw bad('Google ID token audience mismatch');
  }
  if (!payload.exp || Number(payload.exp) + 60 < nowSec) {
    throw bad('Google ID token has expired');
  }
  if (payload.nbf && Number(payload.nbf) - 60 > nowSec) {
    throw bad('Google ID token is not yet valid');
  }

  const email = String(payload.email || '').trim().toLowerCase();
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  if (!email || !emailVerified) {
    throw bad('Google account must have a verified email address');
  }
  if (!payload.sub) throw bad('Google ID token missing subject');

  return {
    sub: String(payload.sub),
    email,
    name: payload.name ? String(payload.name).trim() : null,
    emailVerified: true,
  };
}
