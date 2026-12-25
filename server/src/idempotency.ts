import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { q, one, json } from './db.js';
import { JWT_SECRET } from './lib.js';

/**
 * The phone apps save actions while there is no connection and send them later, possibly more than once (a reply can
 * get lost after the server did the work). Requests with an Idempotency-Key run once; repeats get the first answer.
 */
export const idempotency: RequestHandler = (req, res, next) => {
  const key = String(req.headers['idempotency-key'] || '');
  if (!key || !['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return next();
  if (!/^[\w-]{8,80}$/.test(key)) return res.status(400).json({ error: 'Bad Idempotency-Key' });
  let userId: number;
  try {
    userId = Number((jwt.verify(String(req.headers.authorization || '').replace(/^Bearer /, ''), JWT_SECRET) as any).id);
  } catch {
    return next(); // not signed in: the route itself will refuse
  }

  (async () => {
    const claimed = await one(
      `INSERT INTO idempotency_keys(user_id, key) VALUES ($1,$2)
       ON CONFLICT (user_id, key) DO UPDATE SET created_at=now()
         WHERE idempotency_keys.status IS NULL AND idempotency_keys.created_at < now() - interval '2 minutes'
       RETURNING key`,
      [userId, key],
    );
    if (!claimed) {
      const prev = await one<any>(`SELECT status, response FROM idempotency_keys WHERE user_id=$1 AND key=$2`, [userId, key]);
      if (prev?.status) return void res.status(prev.status).json(prev.response);
      return void res.status(503).json({ error: 'Still working on this, try again in a moment' });
    }
    const send = res.json.bind(res);
    let stored = false;
    const release = () => q(`DELETE FROM idempotency_keys WHERE user_id=$1 AND key=$2`, [userId, key]);
    res.json = (body: any) => {
      if (stored) return send(body);
      stored = true;
      // Temporary failures may be retried with the same key; real answers (including refusals) are final.
      const final = res.statusCode < 500 && ![401, 429].includes(res.statusCode);
      (final ? q(`UPDATE idempotency_keys SET status=$3, response=$4 WHERE user_id=$1 AND key=$2`, [userId, key, res.statusCode, json(body)]) : release())
        .catch((e) => console.error('[idempotency]', e?.message))
        .finally(() => send(body));
      return res;
    };
    next();
  })().catch(next);
};

export const cleanIdempotencyKeys = () => q(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '14 days'`);
