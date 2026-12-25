import { useEffect, useState } from 'react';
import { api } from '../api';
import { useLoad, useAction } from '../ui';
import { AlertsCard } from '../alerts';

export default function Settings() {
  const { data } = useLoad<any>('/admin/settings');
  const [s, setS] = useState<any>(null);
  const { busy, run } = useAction();
  const { data: defaults } = useLoad<{ terms: string; cancellation: string }>('/admin/policy-defaults');
  useEffect(() => {
    if (data && defaults)
      setS({ ...data, slot_text: (data.slot_times || []).join('\n'), terms_text: data.terms_text || defaults.terms, cancellation_text: data.cancellation_text || defaults.cancellation });
  }, [data, defaults]);
  const ready = !!s;
  useEffect(() => {
    if (ready && location.hash) document.querySelector(location.hash)?.scrollIntoView();
  }, [ready]);
  if (!s || !defaults) return <div className="muted">Loading…</div>;
  const Policy = ({ k, l, url, original }: { k: string; l: string; url: string; original: string }) => (
    <div className="field">
      <label className="f">{l}</label>
      <textarea style={{ minHeight: 260, fontSize: 14, lineHeight: 1.5 }} value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
      <div className="row" style={{ gap: 14, marginTop: 4 }}>
        <a className="small" href={url} target="_blank" rel="noreferrer">Open the public page</a>
        {s[k].trim() !== original.trim() && <button type="button" onClick={() => setS({ ...s, [k]: original })}>Use the original text</button>}
      </div>
    </div>
  );
  const save = () =>
    run(
      () =>
        api.put('/admin/settings', {
          business_name: s.business_name,
          support_phone: s.support_phone,
          ...Object.fromEntries(['legal_name', 'legal_address', 'support_email', 'grievance_officer', 'invoice_gstin', 'invoice_sac', 'invoice_prefix', 'invoice_note'].map((k) => [k, String(s[k] ?? '').trim()])),
          invoice_gst_rate: Number(s.invoice_gst_rate) || 0,
          // Unchanged built-in text is stored as empty, so later improvements to it still reach you.
          terms_text: s.terms_text.trim() === defaults.terms.trim() ? '' : s.terms_text.trim(),
          cancellation_text: s.cancellation_text.trim() === defaults.cancellation.trim() ? '' : s.cancellation_text.trim(),
          auto_complete_hours: Number(s.auto_complete_hours),
          booking_days_ahead: Number(s.booking_days_ahead),
          low_rating_threshold: Number(s.low_rating_threshold),
          partner_name: String(s.partner_name || '').trim(),
          partner_offer: String(s.partner_offer || '').trim(),
          sponsor_name: String(s.sponsor_name || '').trim(),
          sponsor_text: String(s.sponsor_text || '').trim(),
          sponsor_phone: String(s.sponsor_phone || '').trim(),
          sponsor_url: String(s.sponsor_url || '').trim(),
          slot_times: String(s.slot_text).split('\n').map((x: string) => x.trim()).filter((x: string) => /^\d\d:\d\d-\d\d:\d\d$/.test(x)),
        }),
      'Settings saved',
    );
  const F = ({ k, l, type = 'text', hint }: any) => (
    <div className="field">
      <label className="f">{l}</label>
      <input type={type} value={s[k] ?? ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} />
      {hint && <div className="small muted">{hint}</div>}
    </div>
  );
  return (
    <div style={{ maxWidth: 640 }}>
      <h1>Settings</h1>
      <AlertsCard />
      <div className="card">
        {F({ k: 'business_name', l: 'Business name' })}
        {F({ k: 'support_phone', l: 'Support phone (shown in apps)' })}
        {F({ k: 'auto_complete_hours', l: 'Auto-complete after (hours)', type: 'number', hint: 'If the customer neither confirms nor raises an issue, the job closes automatically.' })}
        {F({ k: 'booking_days_ahead', l: 'Customers can book up to (days ahead)', type: 'number' })}
        {F({ k: 'low_rating_threshold', l: 'Alert me for ratings at or below', type: 'number' })}
        <div className="field">
          <label className="f">Time slots (one per line, HH:MM-HH:MM)</label>
          <textarea style={{ minHeight: 110 }} value={s.slot_text} onChange={(e) => setS({ ...s, slot_text: e.target.value })} />
        </div>
        <h3 id="invoice">Business and invoice details</h3>
        <p className="small muted" style={{ marginTop: 0 }}>Used on invoices and on the public terms, privacy and support pages. Invoices already issued keep the details they were issued with.</p>
        {F({ k: 'legal_name', l: 'Registered business name', hint: 'As on the GST certificate or bank account. Leave empty to use the business name above.' })}
        {F({ k: 'legal_address', l: 'Business address' })}
        {F({ k: 'support_email', l: 'Support email', type: 'email', hint: 'Shown in the app, on invoices and on the public pages. Google Play requires one.' })}
        {F({ k: 'grievance_officer', l: 'Grievance officer (name)', hint: 'The person customers can write to about their data. Usually the owner.' })}
        {F({ k: 'invoice_gstin', l: 'GST number (GSTIN)', hint: 'Leave empty if not registered: customers then get a plain invoice without tax.' })}
        {F({ k: 'invoice_gst_rate', l: 'GST rate (%)', type: 'number', hint: 'Your prices are treated as including GST. Ask your accountant for the right rate.' })}
        {F({ k: 'invoice_sac', l: 'SAC code', hint: 'The service code from your accountant. Printed only when a GST number is set.' })}
        {F({ k: 'invoice_prefix', l: 'Invoice number starts with', hint: `Example: ${s.invoice_prefix || 'DS'}/26-27/0001. Up to 4 letters or numbers.` })}
        {F({ k: 'invoice_note', l: 'Note at the bottom of invoices' })}
        <h3 id="policies">Policies</h3>
        <p className="small muted" style={{ marginTop: 0 }}>Linked in the customer app. Start a line with “## ” for a heading and “- ” for a bullet. {'{brand}'} and {'{legal_name}'} are filled in for you.</p>
        {Policy({ k: 'terms_text', l: 'Terms of service', url: '/terms', original: defaults.terms })}
        {Policy({ k: 'cancellation_text', l: 'Cancellation and refund policy', url: '/cancellation-policy', original: defaults.cancellation })}
        <p className="small muted">Other public pages: <a href="/privacy" target="_blank" rel="noreferrer">Privacy</a> · <a href="/support" target="_blank" rel="noreferrer">Support</a> · <a href="/delete-account" target="_blank" rel="noreferrer">Delete account</a></p>
        <h3>Partner sharing</h3>
        {F({ k: 'partner_name', l: 'Partner name', hint: 'The business customers can choose to share their details with. Leave empty to turn sharing off.' })}
        {F({ k: 'partner_offer', l: 'What the partner offers', hint: 'Shown to customers, e.g. "battery storage, inverter upgrades and solar maintenance".' })}
        <h3>Sponsored space</h3>
        <p className="small muted" style={{ marginTop: 0 }}>Shown in the customer app after payment and before the rating, always marked “Sponsored”. Only the owner can change it.</p>
        {F({ k: 'sponsor_name', l: 'Business name', hint: 'Leave empty to hide the space.' })}
        {F({ k: 'sponsor_text', l: 'Message' })}
        {F({ k: 'sponsor_phone', l: 'Phone (adds Call and WhatsApp buttons)' })}
        {F({ k: 'sponsor_url', l: 'Website (must start with https://)' })}
        <button className="primary" disabled={busy} onClick={save}>Save settings</button>
      </div>
    </div>
  );
}
