import * as webpush from 'web-push';
import { q, one, json } from './db.js';

/**
 * Browser notifications for the dashboard. Sent from our own server with the Web Push standard: no Firebase
 * project or account needed. Works in Chrome/Edge/Firefox, and on iPhone once the dashboard is on the home screen.
 */
type Vapid = { publicKey: string; privateKey: string };
let vapid: Vapid | null = null;

/** Key pair that identifies this server to browsers; created once and kept in the database. */
async function keys(): Promise<Vapid> {
  if (vapid) return vapid;
  await q(`INSERT INTO app_secrets(key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING`, [json(webpush.generateVAPIDKeys())]);
  vapid = (await one<{ value: Vapid }>(`SELECT value FROM app_secrets WHERE key='vapid'`))!.value;
  return vapid;
}
export const webPushPublicKey = async () => (await keys()).publicKey;

type Sender = typeof webpush.sendNotification;
let send: Sender = webpush.sendNotification;
export const setWebPushSenderForTest = (fn: Sender | null) => {
  send = fn ?? webpush.sendNotification;
};

export async function saveWebPush(userId: number, sub: any) {
  await q(
    `INSERT INTO web_push_subscriptions(user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id=EXCLUDED.user_id, p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth`,
    [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth],
  );
}

/** Sends to every signed-up admin browser. Never throws; subscriptions the browser has dropped are removed. */
export async function pushToAdmins(title: string, body: string, url = '/') {
  try {
    const subs = await q<any>(
      `SELECT s.* FROM web_push_subscriptions s JOIN users u ON u.id=s.user_id WHERE u.role='admin' AND u.active`,
    );
    if (!subs.length) return 0;
    const k = await keys();
    const results = await Promise.allSettled(
      subs.map((s) =>
        send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body, url }), {
          TTL: 24 * 3600,
          urgency: 'high',
          timeout: 10_000,
          vapidDetails: { subject: process.env.PUBLIC_API_URL?.startsWith('https://') ? process.env.PUBLIC_API_URL : 'https://dr-solar.example', ...k },
        }),
      ),
    );
    let sent = 0;
    for (const [i, r] of results.entries()) {
      if (r.status === 'fulfilled') sent++;
      else if ([404, 410].includes((r.reason as any)?.statusCode)) await q(`DELETE FROM web_push_subscriptions WHERE id=$1`, [subs[i].id]);
      else console.warn('[web push]', (r.reason as any)?.statusCode || (r.reason as any)?.message);
    }
    return sent;
  } catch (e: any) {
    console.warn('[web push]', e?.message);
    return 0;
  }
}
