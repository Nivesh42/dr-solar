// Works while the server is asleep or the phone has no signal (same file in the customer and technician apps):
//  1. everything loaded is kept on the phone and shown straight away next time;
//  2. every action is saved on the phone first, then sent in order as soon as the server answers.
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File as ExpoFile, Paths } from 'expo-file-system';
import { ApiError, type Api } from '@shared';

type Patch = { set?: Record<string, any>; append?: Record<string, any[]>; remove?: Record<string, any[]> };
export type Action = {
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: any;
  /** Shown to the user, e.g. "Start job DS1005" */
  label: string;
  /** Actions of one group are sent strictly in order; if one is refused, the later ones wait. e.g. "job:12" */
  group: string;
  /** What kind of step this is; doing a refused step again replaces it. */
  kind: string;
  /** Only the latest of this kind matters (e.g. checklist ticks), so replace an unsent one. */
  latestOnly?: boolean;
  /** How the screen should look until the server confirms. */
  patch?: Patch;
  /** Photos on the phone; uploaded first, then their URLs are added to body[filesTo]. */
  files?: string[];
  filesTo?: string;
  /** Screen data this action returns, so the screen updates without another request. */
  returns?: string;
};
export type QueuedAction = Action & { id: string; at: number; state: 'waiting' | 'refused'; error?: string; uploaded: string[] };

let api: Api;
let userId: number | null = null;
let items: QueuedAction[] = [];
let sendingId: string | null = null;
let serverUp: boolean | null = null;
let pumping = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let version = 0;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;

// ---------------------------------------------------------------- change listeners
const listeners = new Set<() => void>();
const results = new Set<(path: string, data: any) => void>();
const finished = new Set<() => void>();
function changed() {
  version++;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** Re-renders when anything is queued, sent or refused, or the connection changes. */
export function useOffline() {
  useSyncExternalStore(subscribe, () => version, () => version);
  return { items, serverUp, sending: !!sendingId };
}
/** Called with fresh screen data when a queued action returns it. */
export const onResult = (fn: (path: string, data: any) => void) => {
  results.add(fn);
  return () => void results.delete(fn);
};
/** Called after a queued action has been carried out by the server. */
export const onSent = (fn: () => void) => {
  finished.add(fn);
  return () => void finished.delete(fn);
};

export function setReachable(up: boolean) {
  if (serverUp === up) return;
  serverUp = up;
  changed();
  if (up && items.some((i) => i.state === 'waiting') && !pumping) {
    failures = 0;
    schedule(0);
  }
}

// ---------------------------------------------------------------- saved screen data
const MAX_CACHED = 80;
const lastSaved = new Map<string, string>();
const cacheKey = (path: string) => `cache:${userId ?? 0}:${path}`;

export async function readCache<T>(path: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(path));
    return raw ? (JSON.parse(raw).data as T) : null;
  } catch {
    return null;
  }
}
/** Keeps data for later use without showing it, e.g. the details of today's jobs before driving off. */
const prefetched = new Map<string, number>();
export async function prefetch(paths: string[], maxAgeMs = 10 * 60_000) {
  for (const p of paths) {
    if (serverUp === false || userId == null) return;
    if (Date.now() - (prefetched.get(p) || 0) < maxAgeMs) continue;
    try {
      writeCache(p, await api.get(p));
      prefetched.set(p, Date.now());
    } catch {
      return;
    }
  }
}
export function writeCache(path: string, data: any) {
  if (userId == null) return; // signed out while loading
  const key = cacheKey(path);
  const text = JSON.stringify(data) ?? 'null';
  if (text.length > 400_000 || lastSaved.get(key) === text) return;
  lastSaved.set(key, text);
  AsyncStorage.setItem(key, `{"at":${Date.now()},"data":${text}}`).catch(() => {});
}
async function pruneCache() {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('cache:'));
  if (keys.length <= MAX_CACHED) return;
  const rows = await AsyncStorage.multiGet(keys);
  const byAge = rows.map(([k, v]) => ({ k, at: Number(/^\{"at":(\d+)/.exec(v || '')?.[1] || 0) })).sort((a, b) => b.at - a.at);
  await AsyncStorage.multiRemove(byAge.slice(MAX_CACHED).map((r) => r.k));
}

// ---------------------------------------------------------------- session
const outboxKey = () => `outbox:${userId}`;
let writing: Promise<unknown> = Promise.resolve();
/** Writes one after another, so an older version can never overwrite a newer one. */
const persist = () => {
  const key = outboxKey();
  const text = JSON.stringify(items);
  writing = writing.catch(() => {}).then(() => AsyncStorage.setItem(key, text));
  return writing;
};

export function initOffline(client: Api) {
  api = client;
  AppState.addEventListener('change', (s) => {
    if (s === 'active' && items.length) {
      failures = 0;
      schedule(0);
    }
  });
}
/** Load what this user still has waiting. Call when signed in. */
export async function openOffline(id: number) {
  if (userId === id) return;
  userId = id;
  let saved: QueuedAction[] = [];
  try {
    saved = JSON.parse((await AsyncStorage.getItem(outboxKey())) || '[]');
  } catch {}
  if (userId !== id) return;
  items = [...saved, ...items.filter((i) => !saved.some((x) => x.id === i.id))];
  changed();
  pruneCache().catch(() => {});
  if (items.length) schedule(0);
}
/** Sign-out: forget this user's saved data and unsent actions on this phone. */
export async function clearOffline() {
  items.forEach((i) => deleteFiles(i.files));
  items = [];
  if (timer) clearTimeout(timer);
  const key = userId == null ? null : outboxKey();
  userId = null;
  changed();
  await writing.catch(() => {});
  lastSaved.clear();
  prefetched.clear();
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('cache:') || k === key);
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
export const unsentCount = () => items.length;

// ---------------------------------------------------------------- photos kept on the phone
/** Moves a photo out of the temporary folder (Android may empty it) until it has been uploaded. */
export async function keepPhoto(uri: string): Promise<string> {
  if (Platform.OS === 'web') return uri;
  const dir = new Directory(Paths.document, 'outbox');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const to = new ExpoFile(dir, `${newId()}.jpg`);
  await new ExpoFile(uri).copy(to);
  return to.uri;
}
export const isLocal = (u: string) => /^(file|blob|data|content):/.test(u);
export function deleteFiles(uris?: string[]) {
  if (Platform.OS === 'web') return;
  for (const u of uris || []) {
    try {
      if (u.includes('/outbox/')) new ExpoFile(u).delete();
    } catch {}
  }
}
async function uploadPhoto(uri: string, key: string): Promise<string> {
  const form = new FormData();
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob().catch(() => null);
    if (!blob) throw new ApiError('A photo is no longer on this device. Remove it and add it again.', 400);
    form.append('files', blob, 'photo.jpg');
  } else {
    const file = new ExpoFile(uri);
    if (!file.exists) throw new ApiError('A photo is no longer on this phone. Remove it and add it again.', 400);
    // SDK 58's fetch needs expo-file-system's File here, not the old {uri,name,type} form.
    form.append('files', file as unknown as Blob);
  }
  return (await api.upload<{ urls: string[] }>('/uploads', form, key)).urls[0];
}

// ---------------------------------------------------------------- queue
const waiters = new Map<string, { ok: (v: any) => void; fail: (e: Error) => void }>();

/**
 * Saves the action, then sends it. Resolves with the server's answer, or with null when it could not be sent within a
 * few seconds: it is then safe on the phone and goes out later. Throws only if the server refuses it right away.
 */
export async function sendAction<T = any>(a: Action): Promise<T | null> {
  const item: QueuedAction = { ...a, id: newId(), at: Date.now(), state: 'waiting', uploaded: [] };
  const sameStep = (i: QueuedAction) => i.group === a.group && i.kind === a.kind && i.id !== sendingId;
  const replace = items.findIndex((i) => sameStep(i) && (i.state === 'refused' || a.latestOnly));
  const refused = items.findIndex((i) => i.group === a.group && i.state === 'refused');
  if (replace >= 0) items = items.map((i, k) => (k === replace ? item : i));
  else if (refused >= 0) items = [...items.slice(0, refused), item, ...items.slice(refused)];
  else items = [...items, item];
  const answer = new Promise<T>((ok, fail) => waiters.set(item.id, { ok, fail }));
  answer.catch(() => {});
  changed();
  await persist();
  failures = 0;
  schedule(0);
  let t: ReturnType<typeof setTimeout>;
  const patience = new Promise<null>((r) => (t = setTimeout(() => r(null), serverUp === false ? 400 : 4000)));
  try {
    return await Promise.race([answer, patience]);
  } finally {
    clearTimeout(t!);
    waiters.delete(item.id);
  }
}

function schedule(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void pump(), ms);
}

const next = () => {
  const held = new Set<string>();
  for (const i of items) {
    if (i.state === 'refused') held.add(i.group);
    else if (!held.has(i.group)) return i;
  }
  return null;
};

async function pump() {
  if (pumping || userId == null) return;
  pumping = true;
  const owner = userId;
  try {
    for (let it = next(); it && userId === owner; it = next()) {
      sendingId = it.id;
      changed();
      try {
        for (let n = it.uploaded.length; n < (it.files?.length || 0); n++) {
          const url = await uploadPhoto(it.files![n], `${it.id}-f${n}`);
          if (userId !== owner) return;
          it.uploaded = [...it.uploaded, url];
          await persist();
        }
        const body = it.filesTo ? { ...it.body, [it.filesTo]: [...(it.body?.[it.filesTo] || []), ...it.uploaded] } : it.body;
        const answer = await api.send(it.method, it.path, body, it.id);
        if (userId !== owner) return;
        if (it.returns && answer) {
          writeCache(it.returns, answer);
          results.forEach((r) => r(it!.returns!, answer));
        }
        items = items.filter((i) => i.id !== it!.id);
        deleteFiles(it.files);
        waiters.get(it.id)?.ok(answer);
        failures = 0;
        sendingId = null;
        changed();
        await persist();
        finished.forEach((f) => f());
      } catch (e: any) {
        if (userId !== owner) return;
        if (e instanceof ApiError && !e.temporary) {
          const w = waiters.get(it.id);
          // Refused while the user is still looking at the button: tell them there, keep nothing behind.
          if (w && !it.files?.length) {
            items = items.filter((i) => i.id !== it!.id);
            w.fail(e);
          } else {
            items = items.map((i) => (i.id === it!.id ? { ...i, state: 'refused', error: e.message } : i));
            w?.fail(e);
          }
          sendingId = null;
          changed();
          await persist();
          finished.forEach((f) => f());
          continue;
        }
        // No answer or a temporary problem: try again soon, a little slower each time.
        schedule([3000, 5000, 10_000, 20_000][failures++] ?? 30_000);
        return;
      }
    }
  } finally {
    pumping = false;
    sendingId = null;
    changed();
  }
}

/** "Try again" on refused actions, and an immediate attempt for waiting ones. New id: the refusal belongs to the old one. */
export function retryAll() {
  items = items.map((i) => (i.state === 'refused' ? { ...i, id: newId(), state: 'waiting', error: undefined } : i));
  failures = 0;
  changed();
  void persist();
  schedule(0);
}
export function removeAction(id: string) {
  if (id === sendingId) return;
  deleteFiles(items.find((i) => i.id === id)?.files);
  items = items.filter((i) => i.id !== id);
  changed();
  void persist();
  schedule(0);
}
/** Removes a photo that has not been uploaded yet. False = it is being sent right now. */
export function removeLocalPhoto(uri: string): boolean {
  const it = items.find((i) => i.files?.includes(uri));
  if (!it) return true;
  if (it.id === sendingId || it.uploaded.length) return false;
  if (it.files!.length === 1) removeAction(it.id);
  else {
    const drop = (list?: any[]) => list?.filter((x) => x !== uri);
    const append = it.patch?.append && Object.fromEntries(Object.entries(it.patch.append).map(([k, v]) => [k, drop(v)!]));
    items = items.map((i) => (i.id === it.id ? { ...i, files: drop(i.files), patch: { ...i.patch, append } } : i));
    deleteFiles([uri]);
    changed();
    void persist();
  }
  return true;
}

/** Server data as it will look once this group's waiting actions are done. */
export function withPending<T>(data: T, group: string): T {
  let out: any = data;
  if (!out) return data;
  for (const i of items) {
    if (i.group !== group) continue;
    if (i.state === 'refused') break;
    const p = i.patch;
    if (!p) continue;
    out = { ...out, ...p.set };
    for (const [k, v] of Object.entries(p.append || {})) out[k] = [...(out[k] || []), ...v];
    for (const [k, v] of Object.entries(p.remove || {})) out[k] = (out[k] || []).filter((x: any) => !v.includes(x));
  }
  return out;
}
