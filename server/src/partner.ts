import crypto from 'node:crypto';
import { q, one, getSetting } from './db.js';
import { bad, notFound } from './lib.js';

/**
 * Opt-in sharing of customer and plant data with one partner business.
 *
 * Law (India DPDP Act 2023): contact details go to the partner only after a clear, unticked-by-default
 * "yes" from the customer, the exact wording they saw is recorded, and they can withdraw any time.
 * Plant data that cannot identify anyone (no name, phone, address or exact bill) is shared for all customers.
 */

export type PartnerConfig = { name: string; offer: string; text: string };

export function consentText(name: string, offer: string) {
  return (
    `Share my name, contact details, address and solar system details with ${name} so they can contact me about ${offer}. ` +
    `I can turn this off any time in Account.`
  );
}

/** Null when no partner is set up (Settings → Partner name empty): the app then shows no prompts. */
export async function partnerConfig(): Promise<PartnerConfig | null> {
  const name = String((await getSetting<string>('partner_name')) || '').trim();
  if (!name) return null;
  const offer = String((await getSetting<string>('partner_offer')) || '').trim() || 'related solar services';
  return { name, offer, text: consentText(name, offer) };
}

export type ConsentSource = 'site_form' | 'after_service' | 'account' | 'account_deleted';

/**
 * Records a consent decision. Must run inside the caller's transaction when used with other writes.
 * - granted=true: turns sharing on, gives the customer a stable partner_ref, logs the exact text.
 * - granted=false while sharing: a withdrawal; logged so the partner's removal list picks it up.
 * - granted=false while not sharing ("No thanks"): only stops further prompts.
 */
export async function setPartnerConsent(userId: number, granted: boolean, source: ConsentSource) {
  const cfg = await partnerConfig();
  const u = await one<any>(`SELECT id, role, partner_share, partner_ref FROM users WHERE id=$1 FOR UPDATE`, [userId]);
  if (!u || u.role !== 'customer') throw notFound('Account not found');

  if (granted) {
    if (!cfg) throw bad('Sharing is not available right now');
    const ref = u.partner_ref || 'DS-' + crypto.randomBytes(6).toString('hex').toUpperCase();
    if (!u.partner_share) {
      await q(`INSERT INTO partner_consents(user_id, granted, text, source) VALUES ($1, true, $2, $3)`, [userId, cfg.text, source]);
    }
    await q(`UPDATE users SET partner_share=true, partner_ref=$2, partner_prompted_at=COALESCE(partner_prompted_at, now()) WHERE id=$1`, [userId, ref]);
  } else {
    if (u.partner_share) {
      const text = source === 'account_deleted' ? 'Account deleted' : 'Turned off sharing';
      await q(`INSERT INTO partner_consents(user_id, granted, text, source) VALUES ($1, false, $2, $3)`, [userId, text, source]);
    }
    await q(`UPDATE users SET partner_share=false, partner_prompted_at=COALESCE(partner_prompted_at, now()) WHERE id=$1`, [userId]);
  }
  return one(`SELECT id, role, phone, email, name, partner_share, partner_prompted_at FROM users WHERE id=$1`, [userId]);
}

// ---------------------------------------------------------------------------
// Exports (CSV, opened in Excel / Google Sheets by the partner)
// ---------------------------------------------------------------------------

/** Quotes a CSV cell and defuses spreadsheet formulas (a name like "=HYPERLINK(...)" would run in Excel). */
function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const lines = [columns.join(',')];
  for (const r of rows) lines.push(columns.map((c) => cell(r[c])).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n'; // BOM so Excel reads ₹ and Hindi names correctly
}

/** Per-site service history, shared by both exports. */
const SITE_STATS = `
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE b.status='completed')::int AS services_completed,
           max(b.completed_at) AS last_service_at,
           round(avg(b.rating) FILTER (WHERE b.rating IS NOT NULL), 1) AS avg_rating,
           (SELECT st.name FROM bookings b2 JOIN service_types st ON st.id=b2.service_type_id
             WHERE b2.site_id=s.id AND b2.status='completed' ORDER BY b2.completed_at DESC NULLS LAST LIMIT 1) AS last_service_type,
           (SELECT b3.worker_notes FROM bookings b3 WHERE b3.site_id=s.id AND b3.status='completed' AND b3.worker_notes IS NOT NULL
             ORDER BY b3.completed_at DESC NULLS LAST LIMIT 1) AS last_technician_notes
      FROM bookings b WHERE b.site_id=s.id
  ) bs ON true
  LEFT JOIN LATERAL (SELECT count(*)::int AS issues_reported FROM issues i JOIN bookings bi ON bi.id=i.booking_id WHERE bi.site_id=s.id) iss ON true
  LEFT JOIN LATERAL (
    SELECT p.name AS amc_plan, sub.end_date AS amc_end FROM subscriptions sub JOIN amc_plans p ON p.id=sub.plan_id
     WHERE sub.site_id=s.id AND sub.status='active' ORDER BY sub.end_date DESC LIMIT 1
  ) amc ON true
  LEFT JOIN zones z ON z.id=s.zone_id
`;

const SYSTEM_AGE = `CASE WHEN s.install_year IS NOT NULL THEN EXTRACT(YEAR FROM now())::int - s.install_year END`;

export const LEAD_COLUMNS = [
  'partner_ref', 'consent_date', 'name', 'phone', 'email', 'site', 'address', 'pincode', 'area',
  'system_kw', 'panel_count', 'panel_brand', 'inverter_brand', 'install_year', 'system_age_years', 'system_type',
  'has_battery', 'monthly_bill', 'roof_type', 'roof_height', 'services_completed', 'last_service_date',
  'last_service_type', 'avg_rating', 'issues_reported', 'amc_plan', 'amc_end', 'last_technician_notes',
];

/** Customers who said yes: full contact + plant + service history, one row per site. */
export async function leadRows() {
  return q<any>(
    `SELECT u.partner_ref,
            (SELECT max(pc.created_at) FROM partner_consents pc WHERE pc.user_id=u.id AND pc.granted) AS consent_date,
            u.name, u.phone, u.email, s.label AS site, s.address, s.pincode, z.name AS area,
            s.system_kw, s.panel_count, s.panel_brand, s.inverter_brand, s.install_year, ${SYSTEM_AGE} AS system_age_years,
            s.system_type, s.has_battery, s.monthly_bill, s.roof_type, s.roof_height,
            bs.services_completed, bs.last_service_at AS last_service_date, bs.last_service_type, bs.avg_rating,
            iss.issues_reported, amc.amc_plan, amc.amc_end, bs.last_technician_notes
       FROM users u JOIN sites s ON s.customer_id=u.id
       ${SITE_STATS}
      WHERE u.role='customer' AND u.partner_share AND u.deleted_at IS NULL
      ORDER BY u.id, s.id`,
  );
}

export const PLANT_COLUMNS = [
  'pincode', 'area', 'system_kw', 'panel_count', 'panel_brand', 'inverter_brand', 'install_year', 'system_age_years',
  'system_type', 'has_battery', 'monthly_bill_range', 'roof_type', 'services_completed', 'last_service_month',
  'last_service_type', 'issues_reported', 'has_amc',
];

/**
 * Every active customer's plant, with nothing that identifies the person: no name, phone, email,
 * address, notes, internal ids, exact bill or exact dates. Rows are shuffled so they can't be
 * matched back to sign-up order.
 */
export async function plantRows() {
  return q<any>(
    `SELECT s.pincode, z.name AS area, s.system_kw, s.panel_count, s.panel_brand, s.inverter_brand, s.install_year,
            ${SYSTEM_AGE} AS system_age_years, s.system_type, s.has_battery,
            CASE WHEN s.monthly_bill IS NULL THEN NULL
                 WHEN s.monthly_bill < 1500 THEN 'Under 1500'
                 WHEN s.monthly_bill < 3000 THEN '1500-3000'
                 WHEN s.monthly_bill < 6000 THEN '3000-6000'
                 ELSE '6000+' END AS monthly_bill_range,
            s.roof_type, bs.services_completed, to_char(bs.last_service_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS last_service_month,
            bs.last_service_type, iss.issues_reported, (amc.amc_plan IS NOT NULL) AS has_amc
       FROM users u JOIN sites s ON s.customer_id=u.id
       ${SITE_STATS}
      WHERE u.role='customer' AND u.deleted_at IS NULL
      ORDER BY random()`,
  );
}

export const WITHDRAWAL_COLUMNS = ['partner_ref', 'withdrawn_at', 'reason'];

/** Customers who had said yes and later turned sharing off or deleted their account: the partner must remove them. */
export async function withdrawalRows() {
  // Latest withdrawal per customer, and only if they have not said yes again since.
  return q<any>(
    `SELECT * FROM (
       SELECT DISTINCT ON (u.id) u.partner_ref, pc.created_at AS withdrawn_at,
              CASE pc.source WHEN 'account_deleted' THEN 'Account deleted' ELSE 'Turned off sharing' END AS reason
         FROM partner_consents pc JOIN users u ON u.id=pc.user_id
        WHERE NOT pc.granted AND NOT u.partner_share AND u.partner_ref IS NOT NULL
        ORDER BY u.id, pc.id DESC
     ) w ORDER BY withdrawn_at DESC`,
  );
}

export async function partnerSummary() {
  const cfg = await partnerConfig();
  const counts = await one<any>(
    `SELECT count(*) FILTER (WHERE role='customer' AND deleted_at IS NULL)::int AS customers,
            count(*) FILTER (WHERE role='customer' AND deleted_at IS NULL AND partner_share)::int AS sharing,
            (SELECT count(*)::int FROM sites s JOIN users u2 ON u2.id=s.customer_id WHERE u2.deleted_at IS NULL) AS plants,
            count(*) FILTER (WHERE role='customer' AND NOT partner_share AND partner_ref IS NOT NULL)::int AS withdrawals
       FROM users`,
  );
  return { partner: cfg, ...counts };
}
