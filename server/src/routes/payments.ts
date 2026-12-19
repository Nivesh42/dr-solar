import { Router } from 'express';
import { one, getSetting } from '../db.js';
import { h, bad, auth, notFound, HttpError } from '../lib.js';
import {
  createPaymentOrder,
  verifyAndFinalizeOrder,
  verifyWebhookSignature,
  handleRazorpayWebhookEvent,
  verifyCheckoutToken,
  getRazorpayConfig,
} from '../payments.js';

export const paymentsApiRouter = Router();
export const paymentsWebRouter = Router();

// Customer: create a Razorpay (or demo) order for a booking or AMC subscription
paymentsApiRouter.post(
  '/payments/orders',
  auth('customer'),
  h(async (req) => {
    const bookingId = req.body.bookingId ? Number(req.body.bookingId) : undefined;
    const subscriptionId = req.body.subscriptionId ? Number(req.body.subscriptionId) : undefined;
    const idempotencyKey = (req.headers['idempotency-key'] as string) || req.body.idempotencyKey;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const host = req.get('host');
    const baseUrl = host ? `${proto}://${host}` : undefined;
    return createPaymentOrder({
      customerId: req.user!.id,
      bookingId,
      subscriptionId,
      idempotencyKey,
      baseUrl,
    });
  }),
);

// Customer: verify HMAC checkout signature and finalize payment
paymentsApiRouter.post(
  '/payments/verify',
  auth('customer'),
  h(async (req) =>
    verifyAndFinalizeOrder({
      orderId: String(req.body.orderId || req.body.razorpay_order_id || ''),
      paymentId: String(req.body.paymentId || req.body.razorpay_payment_id || ''),
      signature: String(req.body.signature || req.body.razorpay_signature || ''),
      customerId: req.user!.id,
    }),
  ),
);

// Razorpay server-to-server webhook (raw body HMAC verification)
paymentsApiRouter.post(
  '/webhooks/razorpay',
  h(async (req) => {
    const sig = req.headers['x-razorpay-signature'] as string | undefined;
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
    if (!verifyWebhookSignature(raw, sig)) {
      throw new HttpError(401, 'Invalid webhook signature');
    }
    const eventId = req.headers['x-razorpay-event-id'] as string | undefined;
    return handleRazorpayWebhookEvent(eventId, req.body);
  }),
);

// Hosted Razorpay Checkout page (opened by customer mobile app in browser for live Razorpay orders)
paymentsWebRouter.get('/checkout/:orderId', async (req, res, next) => {
  try {
    const orderId = String(req.params.orderId);
    const ct = String(req.query.ct || '');
    const session = verifyCheckoutToken(ct, orderId);
    const order = await one<any>(`SELECT * FROM payment_orders WHERE order_id=$1 AND customer_id=$2`, [orderId, session.customerId]);
    if (!order) throw notFound('Order not found');
    const user = await one<any>(`SELECT name, email, phone FROM users WHERE id=$1`, [order.customer_id]);
    const businessName = await getSetting<string>('business_name');
    const cfg = getRazorpayConfig();
    if (order.provider !== 'razorpay' || !cfg.enabled) {
      throw bad('Hosted Razorpay checkout is only available for live Razorpay orders');
    }

    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' https://checkout.razorpay.com https://api.razorpay.com; script-src 'unsafe-inline' https://checkout.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; style-src 'unsafe-inline';",
    );
    res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(businessName)} – Pay ₹${Math.round(order.amount_paise / 100)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background:#0F172A; color:#F8FAFC; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; text-align:center; }
    .card { background:#1E293B; border-radius:16px; padding:28px; max-width:380px; width:100%; }
    button { background:#F59E0B; color:#0F172A; border:0; border-radius:12px; padding:14px 20px; font-weight:800; font-size:16px; width:100%; cursor:pointer; margin-top:16px; }
    .muted { color:#94A3B8; font-size:14px; }
  </style>
</head>
<body>
  <div class="card">
    <h2 style="margin:0 0 8px">${escapeHtml(businessName)}</h2>
    <p class="muted" id="status">Opening secure Razorpay checkout…</p>
    <h1 style="margin:12px 0">₹${Math.round(order.amount_paise / 100)}</h1>
    <button id="payBtn" onclick="openCheckout()">Pay Now</button>
  </div>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <script>
    const opts = ${JSON.stringify({
      key: cfg.keyId,
      amount: order.amount_paise,
      currency: order.currency,
      name: businessName,
      order_id: order.order_id,
      prefill: {
        name: user?.name || '',
        email: user?.email || '',
        contact: user?.phone ? '+91' + user.phone : '',
      },
      theme: { color: '#F59E0B' },
    })};
    const ct = ${JSON.stringify(ct)};
    function openCheckout() {
      const rzp = new Razorpay({
        ...opts,
        handler: async function (resp) {
          document.getElementById('status').textContent = 'Verifying payment…';
          document.getElementById('payBtn').style.display = 'none';
          const r = await fetch('/payments/checkout-verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ct,
              orderId: resp.razorpay_order_id,
              paymentId: resp.razorpay_payment_id,
              signature: resp.razorpay_signature
            })
          });
          if (r.ok) {
            document.getElementById('status').textContent = '✅ Payment confirmed! You can now return to the Dr Solar app.';
          } else {
            document.getElementById('status').textContent = 'Payment captured — confirming shortly. Return to the Dr Solar app.';
          }
        },
        modal: {
          ondismiss: function () {
            document.getElementById('status').textContent = 'Checkout closed. Tap below to retry or return to the app.';
          }
        }
      });
      rzp.open();
    }
    window.addEventListener('load', openCheckout);
  </script>
</body>
</html>`);
  } catch (err) {
    next(err);
  }
});

// Callback endpoint called by the hosted Razorpay checkout page above
paymentsWebRouter.post(
  '/checkout-verify',
  h(async (req) => {
    const ct = String(req.body.ct || '');
    const orderId = String(req.body.orderId || '');
    const session = verifyCheckoutToken(ct, orderId);
    return verifyAndFinalizeOrder({
      orderId,
      paymentId: String(req.body.paymentId || ''),
      signature: String(req.body.signature || ''),
      customerId: session.customerId,
    });
  }),
);

function escapeHtml(s: string) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}
