import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { UPLOAD_DIR } from './db.js';
import sharp from 'sharp';
import { bad, HttpError } from './lib.js';

export type DetectedImage = { ext: '.jpg' | '.png' | '.webp' | '.heic'; mime: string };

/**
 * Server-side safety net for photo size (the apps already shrink photos before upload):
 * longest side at most 1600 px, WebP at 74% quality (about a quarter smaller than JPEG), rotated upright, and all metadata
 * (including GPS location) removed. If the image can't be processed (e.g. HEIC, which sharp's
 * prebuilt binaries don't decode) the original is kept.
 */
export const MAX_PHOTO_SIDE = 1600;
export async function optimizeImage(buf: Buffer, detected: DetectedImage): Promise<{ buf: Buffer; detected: DetectedImage }> {
  try {
    const out = await sharp(buf, { failOn: 'none' })
      .rotate()
      .resize({ width: MAX_PHOTO_SIDE, height: MAX_PHOTO_SIDE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 74 })
      .toBuffer();
    return { buf: out, detected: { ext: '.webp', mime: 'image/webp' } };
  } catch {
    return { buf, detected };
  }
}

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'avif']);

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = globalThis.fetch.bind(globalThis);

export function setStorageFetchForTest(fn: FetchLike | null) {
  fetchImpl = fn ?? globalThis.fetch.bind(globalThis);
}

/**
 * Inspects file magic bytes (never trusts file extensions or client MIME headers).
 * Blocks HTML, SVG, JS, executables, and polyglots.
 */
export function detectImageType(buf: Buffer): DetectedImage | null {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp' };
  }
  // HEIC / HEIF / AVIF: ....ftyp<brand>
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (HEIF_BRANDS.has(brand)) return { ext: '.heic', mime: 'image/heic' };
  }
  return null;
}

export interface StorageProvider {
  saveImage(buf: Buffer): Promise<{ key: string; url: string; mime: string }>;
  delete(key: string): Promise<void>;
  /** Every stored photo with its size in bytes (used by export and "empty photos"). */
  list(): Promise<{ key: string; size: number }[]>;
  read(key: string): Promise<Buffer>;
  deleteMany(keys: string[]): Promise<void>;
}

class LocalStorageProvider implements StorageProvider {
  async saveImage(buf: Buffer) {
    let detected = detectImageType(buf);
    if (!detected) throw bad('Only valid JPEG, PNG, WebP, or HEIC images are allowed');
    ({ buf, detected } = await optimizeImage(buf, detected));
    const key = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${detected.ext}`;
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    await fs.writeFile(path.join(UPLOAD_DIR, key), buf);
    return { key, url: `/files/${key}`, mime: detected.mime };
  }

  async delete(key: string) {
    const safe = path.basename(key);
    await fs.rm(path.join(UPLOAD_DIR, safe), { force: true });
  }

  async list() {
    const names = await fs.readdir(UPLOAD_DIR).catch(() => [] as string[]);
    const out: { key: string; size: number }[] = [];
    for (const n of names) {
      if (!/\.(jpg|jpeg|png|webp|heic)$/i.test(n)) continue;
      const st = await fs.stat(path.join(UPLOAD_DIR, n)).catch(() => null);
      if (st?.isFile()) out.push({ key: n, size: st.size });
    }
    return out;
  }

  async read(key: string) {
    return fs.readFile(path.join(UPLOAD_DIR, path.basename(key)));
  }

  async deleteMany(keys: string[]) {
    for (const k of keys) await this.delete(k);
  }
}

class SupabaseStorageProvider implements StorageProvider {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly bucket: string;

  /**
   * New Supabase secret keys (sb_secret_...) are not JWTs and must go only in the apikey header.
   * Legacy service_role JWTs (retiring in 2027) also need Authorization: Bearer.
   */
  private authHeaders(): Record<string, string> {
    if (this.serviceKey.startsWith('sb_')) return { apikey: this.serviceKey };
    return { Authorization: `Bearer ${this.serviceKey}`, apikey: this.serviceKey };
  }

  constructor(baseUrl: string, serviceKey: string, bucket: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.serviceKey = serviceKey;
    this.bucket = bucket;
  }

  async saveImage(buf: Buffer) {
    let detected = detectImageType(buf);
    if (!detected) throw bad('Only valid JPEG, PNG, WebP, or HEIC images are allowed');
    ({ buf, detected } = await optimizeImage(buf, detected));

    const dateFolder = new Date().toISOString().slice(0, 7); // YYYY-MM
    const key = `${dateFolder}/${Date.now()}-${crypto.randomBytes(8).toString('hex')}${detected.ext}`;
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    const uploadUrl = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodedKey}`;

    const res = await fetchImpl(uploadUrl, {
      method: 'POST',
      headers: {
        ...this.authHeaders(),
        'Content-Type': detected.mime,
        'cache-control': '31536000',
        'x-upsert': 'false',
      },
      body: new Uint8Array(buf),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new HttpError(502, `Photo storage upload failed (${res.status}): ${errBody.slice(0, 160)}`);
    }

    const publicUrl = `${this.baseUrl}/storage/v1/object/public/${encodeURIComponent(this.bucket)}/${encodedKey}`;
    return { key, url: publicUrl, mime: detected.mime };
  }

  async delete(key: string) {
    const cleanKey = key.replace(/^\/+/, '');
    const encodedKey = cleanKey.split('/').map(encodeURIComponent).join('/');
    const delUrl = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodedKey}`;
    const res = await fetchImpl(delUrl, {
      method: 'DELETE',
      headers: {
        ...this.authHeaders(),
      },
    });
    if (!res.ok && res.status !== 404) {
      throw new HttpError(502, `Failed to delete photo from storage (${res.status})`);
    }
  }

  /** Lists one folder level (Supabase returns folders as entries without an id). */
  private async listLevel(prefix: string): Promise<any[]> {
    const all: any[] = [];
    for (let offset = 0; ; offset += 1000) {
      const res = await fetchImpl(`${this.baseUrl}/storage/v1/object/list/${encodeURIComponent(this.bucket)}`, {
        method: 'POST',
        headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
      });
      if (!res.ok) throw new HttpError(502, `Could not list photos in storage (${res.status})`);
      const page = (await res.json()) as any[];
      all.push(...page);
      if (page.length < 1000) return all;
    }
  }

  async list() {
    const out: { key: string; size: number }[] = [];
    const walk = async (prefix: string, depth: number) => {
      for (const e of await this.listLevel(prefix)) {
        const key = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.id) out.push({ key, size: Number(e.metadata?.size || 0) });
        else if (depth < 3) await walk(key, depth + 1);
      }
    };
    await walk('', 0);
    return out.filter((o) => !o.key.endsWith('.emptyFolderPlaceholder'));
  }

  async read(key: string) {
    const encodedKey = key.split('/').map(encodeURIComponent).join('/');
    const res = await fetchImpl(`${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodedKey}`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new HttpError(502, `Could not download ${key} (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async deleteMany(keys: string[]) {
    for (let i = 0; i < keys.length; i += 500) {
      const res = await fetchImpl(`${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}`, {
        method: 'DELETE',
        headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: keys.slice(i, i + 500) }),
      });
      if (!res.ok && res.status !== 404) throw new HttpError(502, `Could not delete photos from storage (${res.status})`);
    }
  }
}

let cachedProvider: StorageProvider | null = null;

export function resetStorageForTest() {
  cachedProvider = null;
}

export function getStorage(): StorageProvider {
  if (cachedProvider) return cachedProvider;
  const driver = (process.env.STORAGE_PROVIDER || 'local').toLowerCase();
  if (driver === 'local') {
    cachedProvider = new LocalStorageProvider();
    return cachedProvider;
  }
  if (driver === 'supabase') {
    const url = (process.env.SUPABASE_URL || '').trim();
    const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'photos').trim();
    if (!url || !key) {
      throw new Error('STORAGE_PROVIDER="supabase" requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    }
    cachedProvider = new SupabaseStorageProvider(url, key, bucket);
    return cachedProvider;
  }
  throw new Error(`Unsupported STORAGE_PROVIDER="${driver}". Supported values: "local", "supabase".`);
}

/** Validates photo URLs stored in DB (prevents javascript: URIs and path traversal). */
export function isSafeUploadUrl(url: unknown): boolean {
  if (typeof url !== 'string' || url.length === 0 || url.length > 512) return false;
  if (/^\/files\/[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp|heic)$/i.test(url) && !url.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
