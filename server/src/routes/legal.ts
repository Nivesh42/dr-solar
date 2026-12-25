import { Router, type Response } from 'express';
import { businessDetails, policyText } from '../business.js';
import { partnerConfig } from '../partner.js';
import { sponsorConfig } from '../lib.js';
import { smsLoginEnabled } from './auth.js';

/**
 * Public pages the app stores require: a privacy policy URL, a support URL (Apple) and a
 * web page where people can delete their account without the app (Google Play).
 * Business details come from env so they can be filled in on Render without a code change.
 */
export const legalRouter = Router();

const POLICY_DATE = '25 December 2026';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function details() {
  const b = await businessDetails();
  return { ...b, name: b.legalName };
}

function page(res: Response, title: string, body: string, opts: { script?: string } = {}) {
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'${opts.script ? "; script-src 'unsafe-inline'" : ''}`,
  );
  res.type('html').send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937;max-width:720px;margin:0 auto;padding:24px 20px 64px;background:#fff}
  h1{font-size:1.7rem;margin:.2em 0 .1em}h2{font-size:1.15rem;margin-top:1.8em}
  .muted{color:#6b7280;font-size:.9rem}a{color:#0a0a0a}
  .brand{color:#0a0a0a;font-weight:700;letter-spacing:.02em}
  ul{padding-left:1.2em}li{margin:.25em 0}
  label{display:block;font-weight:600;margin:14px 0 6px}
  input{font:inherit;width:100%;max-width:320px;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;box-sizing:border-box}
  button{font:inherit;font-weight:600;margin-top:14px;padding:10px 18px;border:0;border-radius:8px;background:#dc2626;color:#fff;cursor:pointer}
  button.secondary{background:#0a0a0a}button:disabled{opacity:.6}
  .box{border:1px solid #e5e7eb;border-radius:12px;padding:16px 18px;margin:16px 0;background:#fafafa}
  #msg{margin-top:12px;font-weight:600}
</style></head>
<body><div class="brand">Dr Solar</div>${body}<p class="muted" style="margin-top:40px"><a href="/terms">Terms</a> · <a href="/cancellation-policy">Cancellation &amp; refunds</a> · <a href="/privacy">Privacy</a> · <a href="/support">Support</a></p></body>${opts.script ? `<script>${opts.script}</script>` : ''}</html>`);
}

function contactLines(d: Awaited<ReturnType<typeof details>>) {
  return [
    d.email && `Email: <a href="mailto:${esc(d.email)}">${esc(d.email)}</a>`,
    d.phone && `Phone / WhatsApp: <a href="tel:${esc(d.phone.replace(/\s/g, ''))}">${esc(d.phone)}</a>`,
    `Address: ${esc(d.address)}`,
  ]
    .filter(Boolean)
    .map((l) => `<li>${l}</li>`)
    .join('');
}

legalRouter.get('/privacy', async (_req, res, next) => {
  try {
    const d = await details();
    const partner = await partnerConfig();
    const sponsor = await sponsorConfig();
    const pn = partner ? esc(partner.name) : '';
    page(
      res,
      `Privacy Policy – ${d.name}`,
      `<h1>Privacy Policy</h1>
<p class="muted">Last updated ${POLICY_DATE}</p>
<p>${esc(d.name)} ("we") runs the Dr Solar app, which books solar panel cleaning, maintenance, repair and AMC visits.
This policy explains what personal data we collect, why, who we share it with, and how you can delete it.
We process personal data under India's Digital Personal Data Protection Act, 2023.</p>

<h2>What we collect</h2>
<ul>
  <li><b>Account details:</b> your name and email address, which we receive from Google when you sign in, and the mobile number you give us so our technician can reach you.</li>
  <li><b>Exact map location of your site (optional):</b> the pin you place on the map. If you tap "Use my current location", the app reads your phone's location once to place the pin. We never read it in the background. A technician at your site may also save or correct the pin.</li>
  <li><b>Site details:</b> the address and pincode of your solar installation, system size, number of panels, panel and inverter brand, roof type, year installed, and any notes you add. Optionally: whether it is on-grid, off-grid or hybrid, whether you have a battery, and your approximate monthly electricity bill.</li>
  <li><b>Photos:</b> photos you upload of your panels or site, and before/after photos our technicians take during a visit. Camera and photo library access is used only when you choose to add a photo.</li>
  <li><b>Bookings and service records:</b> visits, AMC plans, quotes, checklists, ratings, reviews and issues you report.</li>
  <li><b>Payments:</b> amount, status and reference numbers. Online payments are handled by Razorpay; we never see or store your card, UPI PIN or bank details.</li>
  <li><b>Device data:</b> a push notification token, if you allow notifications, so we can send you booking updates.</li>
  <li><b>On your phone:</b> the app keeps a copy of your bookings, and anything you save while offline, until it is sent. Logging out removes it.</li>
</ul>
<p>We do not track your location, and we do not collect your contacts or browsing activity.</p>${
        sponsor
          ? `
<p>The app shows one promotional space, marked "Sponsored", for ${esc(sponsor.name)}. It is the same for everyone: we do not use your data to choose it, and showing it does not share your data with ${esc(sponsor.name)}.</p>`
          : ''
      }

<h2>How we use it</h2>
<ul>
  <li>To log you in, book and schedule visits, send a technician to your site, and give you quotes and invoices.</li>
  <li>To send booking updates by SMS, WhatsApp, email or push notification.</li>
  <li>To handle payments, refunds, complaints and redo visits.</li>
  <li>To keep records that tax and accounting law requires.</li>${
    partner ? `\n  <li>Only if you agree: to let ${pn} contact you about ${esc(partner.offer)}.</li>` : ''
  }
</ul>
<p>We do not sell your personal data.</p>

<h2>Who we share it with</h2>
<ul>
  <li><b>Our technicians:</b> your name, phone number, site address, map pin and booking details, only for visits assigned to them.</li>
  <li><b>Service providers</b> who process data for us: Razorpay (payments), MSG91 (SMS), WhatsApp messaging providers, Resend (email), Expo and Google Firebase (push notifications), Google (sign-in), OpenStreetMap (map images when you place your pin), Supabase (database and photo storage) and Render (hosting).</li>
  <li><b>Authorities,</b> when the law requires it.</li>
</ul>${
        partner
          ? `
<h2>Sharing with ${pn} (only if you agree)</h2>
<p>We work with ${pn}, who offers ${esc(partner.offer)}. If you tick the box to agree, we share your name, mobile number,
email, site address, solar system details and service history with ${pn} so they can contact you about these services.
The box is never ticked for you, and booking with us does not depend on it.</p>
<p>You can turn this off any time in the app: <b>Account → Share with ${pn}</b>. When you turn it off or delete your account,
we tell ${pn} to remove your details and stop contacting you.</p>
<p>We also share statistics about solar systems with ${pn} that do not identify you: pincode and area, system size, brands,
age, battery, a monthly bill range, and service history, with no name, phone number, email or address.</p>`
          : ''
      }

<h2>How long we keep it</h2>
<p>We keep your data while your account is open. When you delete your account, we delete your name, phone number, email,
Google link, site addresses, notes, photos, reviews and notifications straight away. Invoices and payment records are kept
for as long as Indian tax law requires (generally 8 years), with your personal details removed.</p>

<h2>Delete your account</h2>
<p>In the app: <b>Account → Delete account</b>. Without the app: use our <a href="/delete-account">account deletion page</a>.</p>

<h2>Your rights</h2>
<p>You can see and correct your details in the app, ask us for a copy of your data, withdraw consent, or delete your account.
Contact us using the details below; we reply within 30 days.</p>

<h2>Security</h2>
<p>Data is sent over encrypted HTTPS connections. Access to customer data is limited to our staff and the technician assigned to your visit.</p>

<h2>Children</h2>
<p>The app is meant for adults who own or manage a solar installation. We do not knowingly collect data from children under 18.</p>

<h2>Changes</h2>
<p>If we change this policy, we will post the new version here and update the date above.</p>

<h2>Contact (Grievance Officer)</h2>
<ul>${d.grievanceOfficer ? `<li>${esc(d.grievanceOfficer)}, Grievance Officer</li>` : ''}${contactLines(d)}</ul>`,
    );
  } catch (e) {
    next(e);
  }
});

/** Plain text to safe HTML: "## " starts a heading, "- " a list item, blank lines separate paragraphs. */
export function renderPolicy(text: string) {
  let html = '';
  let list = false;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const item = /^[-•]\s+(.*)/.exec(line);
    if (item && !list) html += '<ul>';
    if (!item && list) html += '</ul>';
    list = !!item;
    if (item) html += `<li>${esc(item[1])}</li>`;
    else if (line.startsWith('## ')) html += `<h2>${esc(line.slice(3))}</h2>`;
    else if (line) html += `<p>${esc(line)}</p>`;
  }
  return html + (list ? '</ul>' : '');
}

for (const [path, kind, title] of [
  ['/terms', 'terms', 'Terms of Service'],
  ['/cancellation-policy', 'cancellation', 'Cancellation & Refund Policy'],
] as const) {
  legalRouter.get(path, async (_req, res, next) => {
    try {
      const d = await details();
      page(res, `${title} – ${d.name}`, `<h1>${esc(title)}</h1>${renderPolicy(await policyText(kind))}<h2>Contact</h2><ul><li>${esc(d.name)}</li>${contactLines(d)}</ul>`);
    } catch (e) {
      next(e);
    }
  });
}

legalRouter.get('/support', async (_req, res, next) => {
  try {
    const d = await details();
    page(
      res,
      `Support – ${d.name}`,
      `<h1>Help &amp; Support</h1>
<p>Need help with a booking, a payment, or the app? Contact us:</p>
<ul>${contactLines(d)}</ul>
<h2>Common questions</h2>
<p><b>How do I book a cleaning?</b> Open the app, add your site, choose a service and pick a date and time slot.</p>
<p><b>How do I pay?</b> Pay online in the app, or pay the technician in cash or UPI after the visit.</p>
<p><b>The work was not done properly.</b> Open the booking in the app and tap "Report an issue". We may send a technician again at no cost.</p>
<p><b>How do I delete my account?</b> In the app: Account → Delete account, or use the <a href="/delete-account">account deletion page</a>.</p>
<p><a href="/privacy">Privacy policy</a></p>`,
    );
  } catch (e) {
    next(e);
  }
});

const DELETE_SCRIPT = `
const $ = (id) => document.getElementById(id);
const say = (t, ok) => { $('msg').textContent = t; $('msg').style.color = ok ? '#15803d' : '#b91c1c'; };
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
}
$('send').onclick = async () => {
  $('send').disabled = true; say('');
  try {
    const d = await post('/api/auth/delete-account/request', { phone: $('phone').value });
    $('step2').hidden = false;
    say('If this number has a Dr Solar account, an OTP has been sent to it by SMS.' + (d.demoOtp ? ' (Demo OTP: ' + d.demoOtp + ')' : ''), true);
  } catch (e) { say(e.message); } finally { $('send').disabled = false; }
};
$('del').onclick = async () => {
  if (!confirm('Permanently delete your Dr Solar account? This cannot be undone.')) return;
  $('del').disabled = true; say('');
  try {
    await post('/api/auth/delete-account/confirm', { phone: $('phone').value, code: $('code').value });
    $('form').hidden = true;
    say('Your account has been deleted. You can close this page.', true);
  } catch (e) { say(e.message); } finally { $('del').disabled = false; }
};`;

legalRouter.get('/delete-account', async (_req, res, next) => {
  try {
    const d = await details();
    if (!smsLoginEnabled()) {
      // Customers sign in with Google and no SMS can be sent, so requests come to the office,
      // which deletes the account from the dashboard (Customers → Delete customer).
      page(
        res,
        `Delete your account – ${d.name}`,
        `<h1>Delete your Dr Solar account</h1>
<p><b>In the app (immediate):</b> open the <b>Account</b> tab and tap <b>Delete account</b>.</p>
<p><b>Without the app:</b> contact us and ask us to delete your account. Tell us the Google email address you sign in with and the mobile number on your account. We will confirm it is you and delete the account within 7 days.</p>
<ul>${contactLines(d)}</ul>
<div class="box">
  <b>What is deleted:</b> your name, mobile number, email, Google sign-in link, site addresses, map pins and notes, photos, reviews and notifications. Upcoming visits and AMC plans are cancelled.<br>
  <b>What is kept:</b> invoices and payment records, with your personal details removed, for as long as Indian tax law requires (generally 8 years).
</div>`,
      );
      return;
    }
    page(
      res,
      `Delete your account – ${d.name}`,
      `<h1>Delete your Dr Solar account</h1>
<p><b>In the app:</b> open the <b>Account</b> tab and tap <b>Delete account</b>.</p>
<p><b>Without the app:</b> enter the mobile number you log in with. We will send you an OTP to confirm it is you.</p>
<div class="box">
  <b>What is deleted:</b> your name, mobile number, email, Google sign-in link, site addresses and notes, photos, reviews and notifications. Upcoming visits and AMC plans are cancelled.<br>
  <b>What is kept:</b> invoices and payment records, with your personal details removed, for as long as Indian tax law requires (generally 8 years).
</div>
<div id="form">
  <label for="phone">Mobile number</label>
  <input id="phone" inputmode="numeric" autocomplete="tel" placeholder="10-digit mobile number" maxlength="14">
  <div><button id="send" class="secondary" type="button">Send OTP</button></div>
  <div id="step2" hidden>
    <label for="code">OTP</label>
    <input id="code" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit OTP" maxlength="6">
    <div><button id="del" type="button">Delete my account</button></div>
  </div>
</div>
<div id="msg" role="status"></div>
<p class="muted">Logged in with Google and no mobile number on your account? Contact us and we will delete it for you:</p>
<ul>${contactLines(d)}</ul>`,
      { script: DELETE_SCRIPT },
    );
  } catch (e) {
    next(e);
  }
});
