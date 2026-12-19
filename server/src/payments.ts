import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { q, one, tx, getSetting } from './db.js';
import { bad, conflict, notFound, notify, notifyAdmin, HttpError, DEMO_MODE, JWT_SECRET } from './lib.js';
import { safeEqual } from './security.js';
import { amountDue } from './routes/customer.js';

export type PaymentProviderKind = 'razorpay' | 'demo';

export function getRazorpayConfig() {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const enabled = Boolean(keyId && keySecret);
  return { keyId, keySecret, webhookSecret, enabled };
}

export function getActivePaymentProvider(): PaymentProviderKind {
  const cfg = getRazorpayConfig();
  if (cfg.enabled) return 'razorpay';
  if (DEMO_MODE) return 'demo';
  throw new HttpError(503, 'Online payments are not configured yet (missing Razorpay credentials).');
}

/** Computes Razorpay checkout HMAC-SHA256 signature for `order_id|payment_id`. */
export function computeCheckoutSignature(orderId: string, paymentId: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

/** Constant-time verification of Razorpay checkout callback signature. */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string, provider: PaymentProviderKind): boolean {
  const secret = provider === 'razorpay' ? getRazorpayConfig().keySecret : JWT_SECRET;
  if (!secret || !signature) return false;
  const expected = computeCheckoutSignature(orderId, paymentId, secret);
  return safeEqual(expected, signature);
}

/** Constant-time verification of Razorpay webhook `x-razorpay-signature` against raw request bytes. */
export function verifyWebhookSignature(rawBody: Buffer | string, signature: string | undefined, secret?: string): boolean {
  const effectiveSecret = secret ?? (getRazorpayConfig().webhookSecret || (DEMO_MODE ? JWT_SECRET : ''));
  if (!effectiveSecret || !signature) return false;
  const expected = crypto.createHmac('sha256', effectiveSecret).update(rawBody).digest('hex');
  return safeEqual(expected, signature);
}

/** Short-lived token scoped strictly to rendering one hosted checkout page. */
export function signCheckoutToken(orderId: string, customerId: number): string {
  return jwt.sign({ purpose: 'checkout', orderId, customerId }, JWT_SECRET, { expiresIn: '20m' });
}

export function verifyCheckoutToken(token: string, expectedOrderId: string): { orderId: string; customerId: number } {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as any;
    if (payload?.purpose !== 'checkout' || payload?.orderId !== expectedOrderId) {
      throw new HttpError(401, 'Invalid checkout session');
    }
    return { orderId: payload.orderId, customerId: Number(payload.customerId) };
  } catch {
    throw new HttpError(401, 'Checkout session expired. Please retry payment from the app.');
  }
}

async function createRazorpayRemoteOrder(params: {
  amountPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ id: string }> {
  const { keyId, keySecret } = getRazorpayConfig();
  const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: 'INR',
      receipt: params.receipt.slice(0, 40),
      notes: params.notes,
    }),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data?.id) {
    throw new HttpError(502, data?.error?.description || 'Failed to create Razorpay order');
  }
  return { id: String(data.id) };
}

async function createRazorpayRemoteRefund(providerPaymentId: string, amountPaise: number, reason?: string): Promise<{ id: string }> {
  const { keyId, keySecret } = getRazorpayConfig();
  const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}/refund`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      notes: reason ? { reason: reason.slice(0, 200) } : undefined,
    }),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data?.id) {
    throw new HttpError(502, data?.error?.description || 'Failed to initiate Razorpay refund');
  }
  return { id: String(data.id) };
}

export async function createPaymentOrder(opts: {
  customerId: number;
  bookingId?: number;
  subscriptionId?: number;
  idempotencyKey?: string;
  baseUrl?: string;
}) {
  const hasBooking = Boolean(opts.bookingId);
  const hasSub = Boolean(opts.subscriptionId);
  if (hasBooking === hasSub) {
    throw bad('Provide either bookingId or subscriptionId');
  }

  const idemKey = opts.idempotencyKey ? String(opts.idempotencyKey).trim().slice(0, 128) : null;
  const user = await one<any>(`SELECT id, name, email, phone FROM users WHERE id=$1`, [opts.customerId]);
  if (!user) throw notFound('Customer not found');

  // Return existing open order for the same idempotency key
  if (idemKey) {
    const existing = await one<any>(
      `SELECT * FROM payment_orders WHERE customer_id=$1 AND idempotency_key=$2`,
      [opts.customerId, idemKey],
    );
    if (existing) return formatOrderResponse(existing, user, opts.baseUrl);
  }

  let bookingId: number | null = null;
  let subscriptionId: number | null = null;
  let bookingAmount = 0;
  let subscriptionAmount = 0;
  let receipt = '';
  let description = 'Dr Solar service payment';

  if (opts.bookingId) {
    const b = await one<any>(`SELECT * FROM bookings WHERE id=$1 AND customer_id=$2`, [opts.bookingId, opts.customerId]);
    if (!b) throw notFound('Booking not found');
    const due = await amountDue(b);
    if (due.total <= 0) throw conflict('Nothing is due on this booking right now');
    bookingId = b.id;
    subscriptionId = due.subscription > 0 ? b.subscription_id : null;
    bookingAmount = due.booking;
    subscriptionAmount = due.subscription;
    receipt = `bk_${b.code || b.id}_${Date.now()}`;
    description = `Payment for booking ${b.code}`;
  } else if (opts.subscriptionId) {
    const s = await one<any>(
      `SELECT sub.*, p.name AS plan_name FROM subscriptions sub JOIN amc_plans p ON p.id=sub.plan_id
       WHERE sub.id=$1 AND sub.customer_id=$2`,
      [opts.subscriptionId, opts.customerId],
    );
    if (!s) throw notFound('Subscription not found');
    if (s.payment_status === 'paid') throw conflict('This AMC plan is already paid');
    subscriptionId = s.id;
    subscriptionAmount = Number(s.price);
    receipt = `sub_${s.id}_${Date.now()}`;
    description = `AMC Plan: ${s.plan_name}`;
  }

  const totalINR = bookingAmount + subscriptionAmount;
  const amountPaise = Math.round(totalINR * 100);
  const provider = getActivePaymentProvider();

  const orderId =
    provider === 'razorpay'
      ? (
          await createRazorpayRemoteOrder({
            amountPaise,
            receipt,
            notes: {
              customer_id: String(opts.customerId),
              booking_id: bookingId ? String(bookingId) : '',
              subscription_id: subscriptionId ? String(subscriptionId) : '',
              description,
            },
          })
        ).id
      : `order_DEMO_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  const created = await one<any>(
    `INSERT INTO payment_orders(
       order_id, customer_id, booking_id, subscription_id, amount_paise,
       booking_amount, subscription_amount, currency, status, provider, receipt, idempotency_key
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'INR','created',$8,$9,$10) RETURNING *`,
    [orderId, opts.customerId, bookingId, subscriptionId, amountPaise, bookingAmount, subscriptionAmount, provider, receipt, idemKey],
  );

  return formatOrderResponse(created, user, opts.baseUrl, description);
}

async function formatOrderResponse(order: any, user: any, baseUrl?: string, description?: string) {
  const cfg = getRazorpayConfig();
  const businessName = await getSetting<string>('business_name');
  const checkoutToken = signCheckoutToken(order.order_id, order.customer_id);
  const origin = (process.env.PUBLIC_API_URL || baseUrl || '').replace(/\/$/, '');
  const checkoutPath = `/payments/checkout/${encodeURIComponent(order.order_id)}?ct=${encodeURIComponent(checkoutToken)}`;

  // In demo mode only, generate a signed demo payment payload so client tests / Demo PaySheet can verify cleanly
  let demoCheckout: { paymentId: string; signature: string } | undefined;
  if (order.provider === 'demo' && DEMO_MODE) {
    const paymentId = `pay_DEMO_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    demoCheckout = {
      paymentId,
      signature: computeCheckoutSignature(order.order_id, paymentId, JWT_SECRET),
    };
  }

  return {
    orderId: order.order_id,
    amount: Math.round(order.amount_paise / 100),
    amountPaise: order.amount_paise,
    currency: order.currency,
    provider: order.provider as PaymentProviderKind,
    keyId: order.provider === 'razorpay' ? cfg.keyId : 'rzp_demo_local',
    businessName,
    description: description || 'Dr Solar payment',
    checkoutUrl: origin ? `${origin}${checkoutPath}` : checkoutPath,
    prefill: {
      name: user?.name || '',
      email: user?.email || '',
      contact: user?.phone ? `+91${user.phone}` : '',
    },
    demoCheckout,
  };
}

/**
 * Atomically marks a Razorpay order as paid and inserts verified payment row(s).
 * Safe to call concurrently from both client `/payments/verify` and `/webhooks/razorpay`.
 */
export async function finalizeOrderPayment(opts: {
  orderId: string;
  providerPaymentId: string;
  source: 'verify' | 'webhook';
  expectedCustomerId?: number;
}) {
  const outcome = await tx(async () => {
    const order = await one<any>(`SELECT * FROM payment_orders WHERE order_id=$1 FOR UPDATE`, [opts.orderId]);
    if (!order) throw notFound('Payment order not found');
    if (opts.expectedCustomerId && order.customer_id !== opts.expectedCustomerId) {
      throw notFound('Payment order not found');
    }

    // Strict idempotency: already finalized
    if (order.status === 'paid') {
      return {
        alreadyPaid: true,
        conflict: false,
        amount: Math.round(order.amount_paise / 100),
        ref: order.provider_payment_id || opts.providerPaymentId,
        order,
        booking: order.booking_id ? await one<any>(`SELECT id, code, worker_id FROM bookings WHERE id=$1`, [order.booking_id]) : null,
      };
    }

    // Duplicate provider_payment_id guard
    const dupPay = await one<any>(`SELECT id FROM payments WHERE provider_payment_id=$1`, [opts.providerPaymentId]);
    if (dupPay) {
      await q(`UPDATE payment_orders SET status='paid', provider_payment_id=$2, paid_at=COALESCE(paid_at, now()) WHERE id=$1`, [
        order.id,
        opts.providerPaymentId,
      ]);
      return {
        alreadyPaid: true,
        conflict: false,
        amount: Math.round(order.amount_paise / 100),
        ref: opts.providerPaymentId,
        order,
        booking: order.booking_id ? await one<any>(`SELECT id, code, worker_id FROM bookings WHERE id=$1`, [order.booking_id]) : null,
      };
    }

    let recorded = 0;
    const booking = order.booking_id ? await one<any>(`SELECT * FROM bookings WHERE id=$1 FOR UPDATE`, [order.booking_id]) : null;

    if (order.booking_id && order.booking_amount > 0) {
      const claimed = await one(
        `UPDATE bookings SET payment_status='paid' WHERE id=$1 AND payment_status<>'paid' RETURNING id`,
        [order.booking_id],
      );
      if (claimed) {
        const payRef = order.subscription_amount > 0 ? `${opts.providerPaymentId}:bk` : opts.providerPaymentId;
        await q(
          `INSERT INTO payments(customer_id, booking_id, amount, method, ref, provider_order_id, provider_payment_id, idempotency_key)
           VALUES ($1,$2,$3,'online',$4,$5,$6,$7)`,
          [order.customer_id, order.booking_id, order.booking_amount, opts.providerPaymentId, order.order_id, payRef, `${order.order_id}:bk`],
        );
        recorded += order.booking_amount;
      }
    }

    if (order.subscription_id && order.subscription_amount > 0) {
      const claimed = await one(
        `UPDATE subscriptions SET payment_status='paid' WHERE id=$1 AND payment_status<>'paid' RETURNING id`,
        [order.subscription_id],
      );
      if (claimed) {
        const payRef = order.booking_amount > 0 ? `${opts.providerPaymentId}:sub` : opts.providerPaymentId;
        await q(
          `INSERT INTO payments(customer_id, booking_id, subscription_id, amount, method, ref, provider_order_id, provider_payment_id, idempotency_key)
           VALUES ($1,$2,$3,$4,'online',$5,$6,$7,$8)`,
          [
            order.customer_id,
            order.booking_id,
            order.subscription_id,
            order.subscription_amount,
            opts.providerPaymentId,
            order.order_id,
            payRef,
            `${order.order_id}:sub`,
          ],
        );
        recorded += order.subscription_amount;
      }
    }

    // Edge case: technician collected cash/UPI while customer's online payment was in-flight
    if (recorded === 0) {
      await q(`UPDATE payment_orders SET status='paid_conflict', provider_payment_id=$2, paid_at=now() WHERE id=$1`, [
        order.id,
        opts.providerPaymentId,
      ]);
      return {
        alreadyPaid: false,
        conflict: true,
        amount: Math.round(order.amount_paise / 100),
        ref: opts.providerPaymentId,
        order,
        booking,
      };
    }

    await q(`UPDATE payment_orders SET status='paid', provider_payment_id=$2, paid_at=now() WHERE id=$1`, [
      order.id,
      opts.providerPaymentId,
    ]);

    return {
      alreadyPaid: false,
      conflict: false,
      amount: recorded,
      ref: opts.providerPaymentId,
      order,
      booking,
    };
  });

  // Post-commit notifications
  if (outcome.conflict) {
    await notifyAdmin(
      '⚠️ Duplicate online payment needs refund',
      `Order ${outcome.order.order_id} (${outcome.ref}) captured ₹${outcome.amount}, but ${outcome.booking?.code || 'AMC'} was already marked paid.`,
    );
    return { ok: true, conflict: true, ref: outcome.ref, amount: outcome.amount };
  }

  if (!outcome.alreadyPaid) {
    const label = outcome.booking?.code ? `for ${outcome.booking.code}` : 'for your AMC plan';
    await notify(outcome.order.customer_id, ['push', 'email'], 'Payment received', `₹${outcome.amount} received ${label}. Ref ${outcome.ref}.`);
    if (outcome.booking?.worker_id) {
      await notify(
        outcome.booking.worker_id,
        ['push'],
        'Customer paid online 💳',
        `${outcome.booking.code}: ₹${outcome.amount} paid online. Don't collect cash/UPI.`,
      );
    }
    await notifyAdmin('Online payment', `${outcome.booking?.code || `AMC #${outcome.order.subscription_id}`}: ₹${outcome.amount} paid online (${opts.source})`);
  }

  return { ok: true, alreadyPaid: outcome.alreadyPaid, ref: outcome.ref, amount: outcome.amount };
}

/** Verifies Razorpay checkout signature and finalizes the order. */
export async function verifyAndFinalizeOrder(opts: {
  orderId: string;
  paymentId: string;
  signature: string;
  customerId?: number;
}) {
  if (!opts.orderId || !opts.paymentId || !opts.signature) {
    throw bad('Missing payment verification fields (orderId, paymentId, signature)');
  }
  const order = await one<any>(`SELECT * FROM payment_orders WHERE order_id=$1`, [opts.orderId]);
  if (!order) throw notFound('Payment order not found');
  if (opts.customerId && order.customer_id !== opts.customerId) throw notFound('Payment order not found');

  const valid = verifyCheckoutSignature(opts.orderId, opts.paymentId, opts.signature, order.provider as PaymentProviderKind);
  if (!valid) throw bad('Invalid payment signature');

  return finalizeOrderPayment({
    orderId: opts.orderId,
    providerPaymentId: opts.paymentId,
    source: 'verify',
    expectedCustomerId: opts.customerId,
  });
}

/** Processes an already-signature-verified Razorpay webhook event idempotently. */
export async function handleRazorpayWebhookEvent(eventId: string | undefined, payload: any) {
  const eventType = String(payload?.event || 'unknown');
  const dedupeKey = eventId || `${eventType}:${payload?.payload?.payment?.entity?.id || Date.now()}`;

  const inserted = await one(
    `INSERT INTO webhook_events(event_id, event_type) VALUES ($1,$2) ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
    [dedupeKey, eventType],
  );
  if (!inserted) return { ok: true, duplicate: true };

  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    const payEntity = payload?.payload?.payment?.entity;
    const orderEntity = payload?.payload?.order?.entity;
    const orderId = String(payEntity?.order_id || orderEntity?.id || '');
    const paymentId = String(payEntity?.id || '');
    if (orderId && paymentId) {
      const exists = await one(`SELECT id FROM payment_orders WHERE order_id=$1`, [orderId]);
      if (exists) {
        return finalizeOrderPayment({ orderId, providerPaymentId: paymentId, source: 'webhook' });
      }
    }
  } else if (eventType === 'payment.failed') {
    const payEntity = payload?.payload?.payment?.entity;
    const orderId = String(payEntity?.order_id || '');
    if (orderId) {
      await q(`UPDATE payment_orders SET status='failed' WHERE order_id=$1 AND status='created'`, [orderId]);
    }
  }

  return { ok: true, ignored: true };
}

/** Admin-initiated refund for an online payment. */
export async function refundPayment(paymentId: number, reason?: string) {
  const pay = await one<any>(`SELECT * FROM payments WHERE id=$1`, [paymentId]);
  if (!pay) throw notFound('Payment not found');
  if (pay.method !== 'online') throw bad('Only online payments can be refunded through Razorpay');
  if (pay.status === 'refunded' || pay.refund_id) throw conflict('This payment has already been refunded');
  if (pay.status !== 'success') throw bad('Only successful payments can be refunded');

  const providerPaymentId = String(pay.ref || pay.provider_payment_id || '').split(':')[0];
  if (!providerPaymentId) throw bad('Payment has no gateway reference to refund');

  const isDemo = providerPaymentId.startsWith('pay_DEMO');
  const refundId = isDemo
    ? `rfnd_DEMO_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
    : (await createRazorpayRemoteRefund(providerPaymentId, Math.round(pay.amount * 100), reason)).id;

  const updated = await tx(async () => {
    const fresh = await one<any>(`SELECT * FROM payments WHERE id=$1 FOR UPDATE`, [paymentId]);
    if (!fresh) throw notFound('Payment not found');
    if (fresh.status === 'refunded') throw conflict('This payment has already been refunded');

    await q(`UPDATE payments SET status='refunded', refund_id=$2, refunded_at=now() WHERE id=$1`, [fresh.id, refundId]);
    if (fresh.provider_order_id) {
      await q(`UPDATE payment_orders SET status='refunded' WHERE order_id=$1`, [fresh.provider_order_id]);
    }
    if (fresh.booking_id && !fresh.subscription_id) {
      await q(`UPDATE bookings SET payment_status='unpaid' WHERE id=$1`, [fresh.booking_id]);
    }
    if (fresh.subscription_id) {
      await q(`UPDATE subscriptions SET payment_status='unpaid' WHERE id=$1`, [fresh.subscription_id]);
    }
    return one<any>(`SELECT * FROM payments WHERE id=$1`, [fresh.id]);
  });

  await notify(
    pay.customer_id,
    ['push', 'email'],
    'Refund initiated',
    `₹${pay.amount} refund initiated (Ref ${refundId}). It will reflect in your account in 5–7 working days.`,
  );
  await notifyAdmin('Refund issued', `Payment #${pay.id} (₹${pay.amount}) refunded. Ref ${refundId}.`);
  return updated;
}
