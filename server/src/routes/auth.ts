import { Router } from 'express';
import { q, one, tx } from '../db.js';
import { h, bad, signToken, notify, otp, auth, DEMO_MODE, HttpError, ensureDefaultAdmin } from '../lib.js';
import { rateLimit, safeEqual, verifyPassword } from '../security.js';
import { verifyGoogleIdToken, getAllowedGoogleClientIds } from '../googleAuth.js';
import { deleteCustomerAccount } from '../accountDeletion.js';

export const authRouter = Router();

const MAX_OTP_ATTEMPTS = 5;

const normPhone = (p: string) => {
  const d = String(p || '').replace(/\D/g, '');
  const ten = d.length > 10 ? d.slice(-10) : d;
  if (!/^[6-9]\d{9}$/.test(ten)) throw bad('Enter a valid 10-digit Indian mobile number');
  return ten;
};

const safePhoneKey = (p: unknown) => {
  const d = String(p || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : null;
};

/**
 * App Store / Play Store reviewers test from outside India and cannot receive our SMS.
 * When REVIEW_TEST_PHONE and REVIEW_TEST_OTP are both set, that one customer number gets a fixed
 * OTP and no SMS is sent. Keep only sample data on that account.
 */
export function reviewLogin(): { phone: string; code: string } | null {
  const phone = String(process.env.REVIEW_TEST_PHONE || '').replace(/\D/g, '').slice(-10);
  const code = String(process.env.REVIEW_TEST_OTP || '').trim();
  if (!/^[6-9]\d{9}$/.test(phone) || !/^\d{6}$/.test(code)) return null;
  return { phone, code };
}

/**
 * A number typed in by a Google sign-in user without an SMS check is "unverified". It must never let
 * anyone into that account, so whoever proves the number with an SMS code takes it over: the number is
 * removed from the Google account (they can add another one) and the code-holder gets their own account.
 */
async function releaseUnverifiedPhone(phone: string, exceptUserId: number | null = null) {
  await q(
    `UPDATE users SET phone=NULL, phone_verified=true
      WHERE role='customer' AND phone=$1 AND NOT phone_verified AND ($2::int IS NULL OR id<>$2)`,
    [phone, exceptUserId],
  );
}

export const smsLoginEnabled = () => DEMO_MODE || Boolean((process.env.MSG91_AUTH_KEY || '').trim());

function sanitizeUser(u: any) {
  if (!u) return null;
  const { password_hash: _ph, ...rest } = u;
  return rest;
}

/**
 * Verifies the latest active OTP for (phone, role) inside `tx()`.
 * Returns an HttpError instead of throwing so the caller's transaction commits
 * the incremented `attempts` / `used=true` counter before throwing to Express.
 */
async function verifyOtpTx(phone: string, role: string, submittedCode: string): Promise<HttpError | null> {
  const code = String(submittedCode || '').trim();
  if (!code) return bad('Enter the OTP');

  const row = await one<any>(
    `SELECT id, code, attempts FROM otp_codes
     WHERE phone=$1 AND role=$2 AND NOT used AND expires_at > now()
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [phone, role],
  );
  if (!row) return bad('Incorrect or expired OTP');

  if (!safeEqual(row.code, code)) {
    const nextAttempts = Number(row.attempts || 0) + 1;
    const locked = nextAttempts >= MAX_OTP_ATTEMPTS;
    await q(`UPDATE otp_codes SET attempts=$2, used=$3 WHERE id=$1`, [row.id, nextAttempts, locked]);
    if (locked) return bad('Too many incorrect OTP attempts. Please request a new OTP.');
    return bad('Incorrect or expired OTP');
  }

  await q(`UPDATE otp_codes SET used=true WHERE id=$1`, [row.id]);
  return null;
}

// Rate limiters
const otpReqIpLimit = rateLimit({ name: 'otp-req-ip', max: 20, windowMs: 15 * 60_000 });
const otpReqPhoneLimit = rateLimit({
  name: 'otp-req-phone',
  max: 5,
  windowMs: 15 * 60_000,
  keyFn: (req) => safePhoneKey(req.body?.phone),
  message: 'Too many OTP requests for this number. Please wait 15 minutes.',
});
const otpVerifyIpLimit = rateLimit({ name: 'otp-verify-ip', max: 30, windowMs: 15 * 60_000 });
const otpVerifyPhoneLimit = rateLimit({
  name: 'otp-verify-phone',
  max: 10,
  windowMs: 15 * 60_000,
  keyFn: (req) => safePhoneKey(req.body?.phone),
  message: 'Too many OTP verification attempts. Please wait before trying again.',
});
const adminLoginLimit = rateLimit({
  name: 'admin-login',
  max: 10,
  windowMs: 15 * 60_000,
  message: 'Too many login attempts. Please wait 15 minutes.',
});

// Public auth configuration (lets Login screens hide demo hints/modals in production)
authRouter.get(
  '/config',
  h(async () => {
    const clientIds = getAllowedGoogleClientIds();
    return {
      demoMode: DEMO_MODE,
      googleEnabled: clientIds.length > 0 || DEMO_MODE,
      googleClientId: clientIds[0] || null,
      // Without an SMS provider, login codes are not delivered (only the reviewer number works),
      // so the app shows Google sign-in first.
      smsEnabled: smsLoginEnabled(),
      // Customers log in with Google only. A small extra sign-in link is shown while the store
      // reviewer number is configured; remove REVIEW_TEST_PHONE after approval and it disappears.
      reviewLogin: !!reviewLogin(),
    };
  }),
);

// Step 1: request OTP (uses MSG91 OTP template when configured, demoOtp returned only in DEMO_MODE)
authRouter.post(
  '/otp/request',
  otpReqIpLimit,
  otpReqPhoneLimit,
  h(async (req) => {
    const phone = normPhone(req.body.phone);
    const role = req.body.role === 'worker' ? 'worker' : 'customer';
    if (role === 'worker') {
      const w = await one(`SELECT id FROM users WHERE role='worker' AND phone=$1 AND active`, [phone]);
      if (!w) throw bad('This number is not registered as a Dr Solar technician. Contact the admin.');
    }
    const review = reviewLogin();
    const isReview = role === 'customer' && review?.phone === phone;
    // Technicians still use codes (the office reads them out from the Message outbox until SMS is connected).
    if (role === 'customer' && !isReview && !smsLoginEnabled()) {
      throw bad('Login codes by SMS are not available. Please use "Continue with Google". If you do not see it, update the app.');
    }
    const code = isReview ? review!.code : otp(6);
    await tx(async () => {
      await q(`UPDATE otp_codes SET used=true WHERE phone=$1 AND role=$2 AND NOT used`, [phone, role]);
      await q(`INSERT INTO otp_codes(phone, role, code, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`, [phone, role, code]);
    });
    if (isReview) return { ok: true, demoOtp: DEMO_MODE ? code : undefined };
    await notify(
      null,
      ['sms'],
      'Login OTP',
      `${code} is your Dr Solar login OTP. Valid for 10 minutes.`,
      '+91' + phone,
      {
        templateId: process.env.MSG91_OTP_TEMPLATE_ID || undefined,
        variables: { otp: code, var1: code },
      },
    );
    return { ok: true, demoOtp: DEMO_MODE ? code : undefined };
  }),
);

// Step 2: verify OTP → JWT
authRouter.post(
  '/otp/verify',
  otpVerifyIpLimit,
  otpVerifyPhoneLimit,
  h(async (req) => {
    const phone = normPhone(req.body.phone);
    const role = req.body.role === 'worker' ? 'worker' : 'customer';

    const outcome = await tx(async () => {
      const err = await verifyOtpTx(phone, role, req.body.code);
      if (err) return { err };

      if (role === 'customer') await releaseUnverifiedPhone(phone);
      let u = await one<any>(`SELECT * FROM users WHERE role=$1 AND phone=$2`, [role, phone]);
      let created = false;
      if (!u) {
        if (role === 'worker') return { err: bad('This number is not registered as a Dr Solar technician. Contact the admin.') };
        created = true;
        u = await one<any>(`INSERT INTO users(role, phone) VALUES ('customer', $1) RETURNING *`, [phone]);
      } else if (role === 'worker' && !u.active) {
        return { err: new HttpError(403, 'This technician account is inactive. Contact the admin.') };
      }
      return { err: null, user: u, isNew: created };
    });

    if (outcome.err) throw outcome.err;
    const user = outcome.user!;
    return { token: signToken({ id: user.id, role: user.role }), user: sanitizeUser(user), isNew: outcome.isNew || !user.name };
  }),
);

// Google Sign-In: verifies real Google OAuth RS256 ID token; demo email fallback allowed ONLY in DEMO_MODE.
authRouter.post(
  '/google',
  otpVerifyIpLimit,
  h(async (req) => {
    const idToken = req.body?.idToken ? String(req.body.idToken).trim() : '';
    let googleId: string;
    let email: string;
    let name: string | null;

    if (idToken) {
      const profile = await verifyGoogleIdToken(idToken);
      googleId = profile.sub;
      email = profile.email;
      name = profile.name;
    } else if (DEMO_MODE) {
      email = String(req.body.email || '').trim().toLowerCase();
      name = String(req.body.name || '').trim() || null;
      if (!/^\S+@\S+\.\S+$/.test(email)) throw bad('Valid email required');
      googleId = 'demo-' + email;
    } else {
      throw bad('Google ID token is required');
    }

    const { user, isNew } = await tx(async () => {
      let u = await one<any>(`SELECT * FROM users WHERE role='customer' AND google_id=$1`, [googleId]);
      let created = false;
      if (!u) {
        u = await one<any>(`SELECT * FROM users WHERE role='customer' AND lower(email)=$1`, [email]);
        if (u) {
          u = await one<any>(`UPDATE users SET google_id=$2, name=COALESCE(name, $3) WHERE id=$1 RETURNING *`, [u.id, googleId, name]);
        } else {
          created = true;
          u = await one<any>(
            `INSERT INTO users(role, email, name, google_id) VALUES ('customer',$1,$2,$3) RETURNING *`,
            [email, name, googleId],
          );
        }
      }
      return { user: u, isNew: created };
    });

    return { token: signToken({ id: user.id, role: 'customer' }), user: sanitizeUser(user), isNew: isNew || !user.phone };
  }),
);

// Admin login: supports multi-admin email+password and legacy password-only login using salted scrypt hashes.
authRouter.post(
  '/admin',
  adminLoginLimit,
  h(async (req) => {
    const password = String(req.body.password || '');
    const email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;
    if (!password) throw new HttpError(401, 'Wrong password');

    await ensureDefaultAdmin();

    const admin = email
      ? await one<any>(`SELECT * FROM users WHERE role='admin' AND active AND lower(email)=$1 LIMIT 1`, [email])
      : await one<any>(`SELECT * FROM users WHERE role='admin' AND active ORDER BY id ASC LIMIT 1`);

    if (!admin || !verifyPassword(password, admin.password_hash)) {
      throw new HttpError(401, 'Invalid email or password');
    }
    return { token: signToken({ id: admin.id, role: 'admin' }), user: sanitizeUser(admin) };
  }),
);

authRouter.get(
  '/me',
  auth(),
  h(async (req) =>
    one(`SELECT id, role, phone, phone_verified, email, name, admin_role, partner_share, partner_prompted_at, created_at FROM users WHERE id=$1`, [req.user!.id]),
  ),
);

// In-app account deletion (Apple 5.1.1(v), Google Play User Data policy).
authRouter.delete(
  '/me',
  auth('customer'),
  h(async (req) => deleteCustomerAccount(req.user!.id, 'customer')),
);

// Web account deletion for people who no longer have the app (Google Play requires a public URL).
// Step 1: send an OTP. The reply is the same whether or not the number has an account.
authRouter.post(
  '/delete-account/request',
  otpReqIpLimit,
  otpReqPhoneLimit,
  h(async (req) => {
    if (!smsLoginEnabled()) throw bad('SMS codes are not available. Delete your account inside the app, or contact us.');
    const phone = normPhone(req.body.phone);
    const u = await one(`SELECT id FROM users WHERE role='customer' AND phone=$1 AND deleted_at IS NULL`, [phone]);
    if (!u) return { ok: true };
    const review = reviewLogin();
    const isReview = review?.phone === phone;
    const code = isReview ? review!.code : otp(6);
    await tx(async () => {
      await q(`UPDATE otp_codes SET used=true WHERE phone=$1 AND role='account_delete' AND NOT used`, [phone]);
      await q(`INSERT INTO otp_codes(phone, role, code, expires_at) VALUES ($1,'account_delete',$2, now() + interval '10 minutes')`, [phone, code]);
    });
    if (!isReview) {
      await notify(
        null,
        ['sms'],
        'Delete account OTP',
        `${code} is your Dr Solar OTP to delete your account. Valid for 10 minutes.`,
        '+91' + phone,
        { templateId: process.env.MSG91_OTP_TEMPLATE_ID || undefined, variables: { otp: code, var1: code } },
      );
    }
    return { ok: true, demoOtp: DEMO_MODE ? code : undefined };
  }),
);

// Step 2: verify the OTP and delete the account.
authRouter.post(
  '/delete-account/confirm',
  otpVerifyIpLimit,
  otpVerifyPhoneLimit,
  h(async (req) => {
    const phone = normPhone(req.body.phone);
    const outcome = await tx(async () => {
      const err = await verifyOtpTx(phone, 'account_delete', req.body.code);
      if (err) return { err, user: null };
      const user = await one<{ id: number }>(`SELECT id FROM users WHERE role='customer' AND phone=$1 AND deleted_at IS NULL`, [phone]);
      return { err: null, user };
    });
    if (outcome.err) throw outcome.err;
    if (!outcome.user) throw bad('No Dr Solar account was found for this number');
    return deleteCustomerAccount(outcome.user.id, 'web');
  }),
);

// Register / refresh Expo Push device token for customer or worker
authRouter.post(
  '/push-token',
  auth('customer', 'worker'),
  h(async (req) => {
    const token = String(req.body?.token || '').trim();
    const platform = ['android', 'ios', 'web'].includes(String(req.body?.platform)) ? String(req.body.platform) : 'unknown';
    if (!token || token.length < 10 || token.length > 256) {
      throw bad('Valid push token is required');
    }
    await q(
      `INSERT INTO device_tokens(user_id, token, platform, active, updated_at)
       VALUES ($1, $2, $3, true, now())
       ON CONFLICT (token) DO UPDATE SET user_id=EXCLUDED.user_id, platform=EXCLUDED.platform, active=true, updated_at=now()`,
      [req.user!.id, token, platform],
    );
    return { ok: true };
  }),
);

// Deactivate device push token on logout
authRouter.delete(
  '/push-token',
  auth('customer', 'worker'),
  h(async (req) => {
    const token = String(req.body?.token || req.query?.token || '').trim();
    if (token) {
      await q(`UPDATE device_tokens SET active=false, updated_at=now() WHERE user_id=$1 AND token=$2`, [req.user!.id, token]);
    } else {
      await q(`UPDATE device_tokens SET active=false, updated_at=now() WHERE user_id=$1`, [req.user!.id]);
    }
    return { ok: true };
  }),
);

// Phone-link / phone-change Step 1: request OTP to verify ownership of the new number.
authRouter.post(
  '/phone/request',
  auth('customer'),
  otpReqIpLimit,
  otpReqPhoneLimit,
  h(async (req) => {
    const phone = normPhone(req.body.phone);
    const clash = await one(`SELECT id FROM users WHERE role='customer' AND phone=$1 AND id<>$2 AND phone_verified`, [phone, req.user!.id]);
    if (clash) throw bad('This mobile number is already linked to another account');
    const code = otp(6);
    await tx(async () => {
      await q(`UPDATE otp_codes SET used=true WHERE phone=$1 AND role='phone_verify' AND NOT used`, [phone]);
      await q(`INSERT INTO otp_codes(phone, role, code, expires_at) VALUES ($1,'phone_verify',$2, now() + interval '10 minutes')`, [phone, code]);
    });
    await notify(
      null,
      ['sms'],
      'Verify mobile number',
      `${code} is your Dr Solar verification OTP. Valid for 10 minutes.`,
      '+91' + phone,
      {
        templateId: process.env.MSG91_OTP_TEMPLATE_ID || undefined,
        variables: { otp: code, var1: code },
      },
    );
    return { ok: true, demoOtp: DEMO_MODE ? code : undefined };
  }),
);

// Phone-link / phone-change Step 2: verify OTP and update user's phone atomically.
authRouter.post(
  '/phone/verify',
  auth('customer'),
  otpVerifyIpLimit,
  otpVerifyPhoneLimit,
  h(async (req) => {
    const phone = normPhone(req.body.phone);
    const outcome = await tx(async () => {
      const err = await verifyOtpTx(phone, 'phone_verify', req.body.code);
      if (err) return { err };
      await releaseUnverifiedPhone(phone, req.user!.id);
      const clash = await one(`SELECT id FROM users WHERE role='customer' AND phone=$1 AND id<>$2`, [phone, req.user!.id]);
      if (clash) return { err: bad('This mobile number is already linked to another account') };
      const updated = await one(`UPDATE users SET phone=$2, phone_verified=true WHERE id=$1 RETURNING phone_verified, id, role, phone, email, name, partner_share, partner_prompted_at`, [req.user!.id, phone]);
      return { err: null, user: updated };
    });
    if (outcome.err) throw outcome.err;
    return outcome.user;
  }),
);

authRouter.patch(
  '/me',
  auth('customer'),
  h(async (req) => {
    const { name, email, phone, phoneOtp } = req.body;
    if (email !== undefined && email !== null && String(email).trim() !== '') {
      if (!/^\S+@\S+\.\S+$/.test(String(email).trim())) throw bad('Enter a valid email address');
    }

    const outcome = await tx(async () => {
      const cur = await one<any>(`SELECT id, phone, phone_verified, google_id FROM users WHERE id=$1 FOR UPDATE`, [req.user!.id]);
      if (!cur) return { err: new HttpError(404, 'Account not found') };

      if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
        const p = normPhone(phone);
        if (p !== cur.phone || !cur.phone_verified) {
          if (phoneOtp) {
            const err = await verifyOtpTx(p, 'phone_verify', phoneOtp);
            if (err) return { err };
            await releaseUnverifiedPhone(p, req.user!.id);
            const clash = await one(`SELECT id FROM users WHERE role='customer' AND phone=$1 AND id<>$2`, [p, req.user!.id]);
            if (clash) return { err: bad('This mobile number is already linked to another account') };
            await q(`UPDATE users SET phone=$2, phone_verified=true WHERE id=$1`, [req.user!.id, p]);
          } else if (cur.google_id && (!cur.phone || !cur.phone_verified)) {
            // Google sign-in users may add a contact number without an SMS code; it is stored as unverified.
            const clash = await one(`SELECT id, phone_verified FROM users WHERE role='customer' AND phone=$1 AND id<>$2`, [p, req.user!.id]);
            if (clash) return { err: bad('This mobile number already has a Dr Solar account. Log in with that number instead.') };
            await q(`UPDATE users SET phone=$2, phone_verified=false WHERE id=$1`, [req.user!.id, p]);
          } else {
            return { err: bad('Mobile number changes require OTP verification. Request an OTP via /api/auth/phone/request first.') };
          }
        }
      }

      await q(`UPDATE users SET name=COALESCE($2,name), email=COALESCE($3,email) WHERE id=$1`, [
        req.user!.id,
        name ? String(name).trim() : null,
        email ? String(email).trim().toLowerCase() : null,
      ]);
      const updated = await one(`SELECT id, role, phone, phone_verified, email, name, partner_share, partner_prompted_at FROM users WHERE id=$1`, [req.user!.id]);
      return { err: null, user: updated };
    });

    if (outcome.err) throw outcome.err;
    return outcome.user;
  }),
);
