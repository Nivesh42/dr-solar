import { q, one, tx, json, getSetting } from './db.js';
import { businessDetails } from './business.js';

/**
 * Invoices: one per received payment, numbered without gaps per financial year (DS/26-27/0001).
 * Everything printed is stored in a snapshot when the invoice is issued. Prices include GST when a GST number is set.
 */
export type InvoiceSnapshot = {
  title: 'Tax Invoice' | 'Invoice';
  seller: { name: string; brand: string; address: string; gstin: string; phone: string; email: string };
  buyer: { name: string; phone: string; address: string; gstin: string };
  ref: string;
  sac: string;
  lines: { label: string; amount: number }[];
  tax: null | { rate: number; taxable: number; cgst: number; sgst: number; igst: number };
  total: number;
  payment: { method: string; ref: string | null };
  note: string;
};

/** Indian financial year (April to March) of a date, in India time: "26-27". */
export function financialYear(d: Date): string {
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Splits a GST-inclusive amount in rupees. Works in paise so the parts always add up exactly. */
export function splitTax(amount: number, rate: number, sameState: boolean) {
  const paise = Math.round(amount * 100);
  const taxable = Math.round((paise * 100) / (100 + rate));
  const tax = paise - taxable;
  const cgst = sameState ? Math.floor(tax / 2) : 0;
  return { rate, taxable: taxable / 100, cgst: cgst / 100, sgst: sameState ? (tax - cgst) / 100 : 0, igst: sameState ? 0 : tax / 100 };
}

const RAJASTHAN = '08';
const isRajasthanPin = (pin: string) => /^3[0-4]\d{4}$/.test(pin);

/** Issues invoices for payments that do not have one yet. Safe to call often and from several requests at once. */
export async function issueInvoices(): Promise<number> {
  const missing = await q<any>(
    `SELECT p.id FROM payments p LEFT JOIN invoices i ON i.payment_id=p.id WHERE i.id IS NULL AND p.status='success' AND p.amount > 0 ORDER BY p.id LIMIT 200`,
  );
  let issued = 0;
  for (const { id } of missing) if (await issueOne(id)) issued++;
  return issued;
}

async function issueOne(paymentId: number): Promise<boolean> {
  return tx(async () => {
    const p = await one<any>(`SELECT * FROM payments WHERE id=$1 FOR UPDATE`, [paymentId]);
    if (!p || p.status !== 'success' || (await one(`SELECT id FROM invoices WHERE payment_id=$1`, [paymentId]))) return false;
    const c = await one<any>(`SELECT name, phone FROM users WHERE id=$1`, [p.customer_id]);
    const b = p.booking_id
      ? await one<any>(`SELECT b.code, b.quote_items, b.site_id, st.name AS service FROM bookings b JOIN service_types st ON st.id=b.service_type_id WHERE b.id=$1`, [p.booking_id])
      : null;
    const sub = p.subscription_id
      ? await one<any>(`SELECT s.*, pl.name AS plan FROM subscriptions s JOIN amc_plans pl ON pl.id=s.plan_id WHERE s.id=$1`, [p.subscription_id])
      : null;
    const site = await one<any>(`SELECT address, pincode FROM sites WHERE id=$1`, [sub?.site_id ?? b?.site_id ?? 0]);

    let lines: InvoiceSnapshot['lines'];
    if (sub) lines = [{ label: `AMC plan: ${sub.plan} (${sub.start_date} to ${sub.end_date})`, amount: p.amount }];
    else {
      const items = (b?.quote_items || []).map((i: any) => ({ label: String(i.label), amount: Number(i.amount) }));
      const sum = items.reduce((a: number, i: any) => a + i.amount, 0);
      lines = items.length && sum === p.amount ? items : [{ label: `${b?.service || 'Service'} (balance)`, amount: p.amount }];
    }

    const biz = await businessDetails();
    const rate = Number(await getSetting('invoice_gst_rate')) || 0;
    const sellerInRajasthan = biz.gstin.startsWith(RAJASTHAN);
    const sameState = sellerInRajasthan ? !site || isRajasthanPin(String(site.pincode)) : !(site && isRajasthanPin(String(site.pincode)));
    const snapshot: InvoiceSnapshot = {
      title: biz.gstin ? 'Tax Invoice' : 'Invoice',
      seller: { name: biz.legalName, brand: biz.brand, address: biz.address, gstin: biz.gstin, phone: biz.phone, email: biz.email },
      buyer: { name: c?.name || 'Customer', phone: c?.phone || '', address: site ? `${site.address}, ${site.pincode}` : '', gstin: '' },
      ref: b?.code || '',
      sac: biz.gstin ? String((await getSetting('invoice_sac')) || '') : '',
      lines,
      tax: biz.gstin && rate > 0 ? splitTax(p.amount, rate, sameState) : null,
      total: p.amount,
      payment: { method: p.method, ref: p.ref || null },
      note: String((await getSetting('invoice_note')) || ''),
    };
    const paidAt = new Date(p.created_at);
    const fy = financialYear(paidAt);
    const { last } = (await one<{ last: number }>(
      `INSERT INTO invoice_counters(fy, last) VALUES ($1, 1) ON CONFLICT (fy) DO UPDATE SET last=invoice_counters.last+1 RETURNING last`,
      [fy],
    ))!;
    const prefix = String((await getSetting('invoice_prefix')) || 'DS');
    await q(
      `INSERT INTO invoices(number, payment_id, customer_id, booking_id, subscription_id, amount, snapshot, issued_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [`${prefix}/${fy}/${String(last).padStart(4, '0')}`, p.id, p.customer_id, p.booking_id, p.subscription_id, p.amount, json(snapshot), paidAt],
    );
    return true;
  });
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const inr = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Printable A4 page. The app turns it into a PDF on the phone; the dashboard prints it from the browser. */
export function invoiceHtml(inv: { number: string; issued_at: string | Date; snapshot: InvoiceSnapshot; payment_status?: string }) {
  const s = inv.snapshot;
  const date = new Date(inv.issued_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
  const row = (l: string, v: string, strong = false) => `<tr${strong ? ' class="total"' : ''}><td>${esc(l)}</td><td class="n">${v}</td></tr>`;
  const refunded = inv.payment_status === 'refunded';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(inv.number)}</title><style>
@page{size:A4;margin:16mm}*{box-sizing:border-box}body{font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Devanagari",sans-serif;color:#0a0a0a;margin:0 auto;max-width:760px;padding:24px;background:#fff}
h1{font-size:24px;margin:0;letter-spacing:-.02em}.top,.two{display:flex;justify-content:space-between;gap:32px}.top{border-bottom:2px solid #0a0a0a;padding-bottom:16px;margin-bottom:20px}.two>div{flex:1}
.m{color:#666}.k{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#666;margin-bottom:4px}.r{text-align:right}table{width:100%;border-collapse:collapse;margin-top:24px}th{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#666;text-align:left;border-bottom:1px solid #0a0a0a;padding:8px 0}
td{padding:9px 0;border-bottom:1px solid #e5e5e5;vertical-align:top}.n{text-align:right;white-space:nowrap}.sum{width:300px;max-width:100%;margin:8px 0 0 auto}.sum td{border:0;padding:4px 0}.total td{font-weight:700;font-size:17px;border-top:2px solid #0a0a0a;padding-top:10px}
.stamp{display:inline-block;border:2px solid ${refunded ? '#b91c1c' : '#15803d'};color:${refunded ? '#b91c1c' : '#15803d'};font-weight:700;padding:3px 12px;border-radius:6px;margin-top:8px}.foot{margin-top:36px;padding-top:12px;border-top:1px solid #e5e5e5;font-size:12px;color:#666}
</style></head><body>
<div class="top"><div><h1>${esc(s.seller.name)}</h1>${s.seller.brand !== s.seller.name ? `<div>${esc(s.seller.brand)}</div>` : ''}<div class="m">${esc(s.seller.address)}</div>
<div class="m">${[s.seller.phone, s.seller.email].filter(Boolean).map(esc).join(' · ')}</div>${s.seller.gstin ? `<div><b>GSTIN: ${esc(s.seller.gstin)}</b></div>` : ''}</div>
<div class="r"><h1>${s.title}</h1><div><b>${esc(inv.number)}</b></div><div class="m">${date}</div><div class="stamp">${refunded ? 'REFUNDED' : 'PAID'}</div></div></div>
<div class="two"><div><div class="k">Bill to</div><b>${esc(s.buyer.name)}</b><div class="m">${esc(s.buyer.address)}</div><div class="m">${esc(s.buyer.phone)}</div>${s.buyer.gstin ? `<div>GSTIN: ${esc(s.buyer.gstin)}</div>` : ''}</div>
<div class="r">${s.ref ? `<div class="k">Booking</div><div>${esc(s.ref)}</div>` : ''}${s.sac ? `<div class="k" style="margin-top:8px">SAC</div><div>${esc(s.sac)}</div>` : ''}</div></div>
<table><thead><tr><th>Description</th><th class="n">Amount</th></tr></thead><tbody>${s.lines.map((l) => row(l.label, inr(l.amount))).join('')}</tbody></table>
<table class="sum">${
    s.tax
      ? row('Taxable value', inr(s.tax.taxable)) +
        (s.tax.igst
          ? row(`IGST ${s.tax.rate}%`, inr(s.tax.igst))
          : row(`CGST ${s.tax.rate / 2}%`, inr(s.tax.cgst)) + row(`SGST ${s.tax.rate / 2}%`, inr(s.tax.sgst)))
      : ''
  }${row('Total', inr(s.total), true)}</table>
<p class="m">${s.tax ? 'Prices include GST. ' : ''}Paid by ${esc(s.payment.method === 'upi' ? 'UPI' : s.payment.method)}${s.payment.ref ? ` (ref ${esc(s.payment.ref)})` : ''}.</p>
${s.note ? `<p>${esc(s.note)}</p>` : ''}<div class="foot">This is a computer-generated invoice and does not need a signature.</div></body></html>`;
}

export const invoiceById = (id: number, customerId?: number) =>
  one<any>(
    `SELECT i.*, p.status AS payment_status FROM invoices i JOIN payments p ON p.id=i.payment_id WHERE i.id=$1 AND ($2::int IS NULL OR i.customer_id=$2)`,
    [id, customerId ?? null],
  );
