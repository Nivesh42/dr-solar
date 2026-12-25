import { useEffect, useState } from 'react';
import { api } from '../api';
import { useLoad, useAction } from '../ui';

export default function Settings() {
  const { data } = useLoad<any>('/admin/settings');
  const [s, setS] = useState<any>(null);
  const { busy, run } = useAction();
  useEffect(() => {
    if (data) setS({ ...data, slot_text: (data.slot_times || []).join('\n') });
  }, [data]);
  if (!s) return <div className="muted">Loading…</div>;
  const save = () =>
    run(
      () =>
        api.put('/admin/settings', {
          business_name: s.business_name,
          support_phone: s.support_phone,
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
