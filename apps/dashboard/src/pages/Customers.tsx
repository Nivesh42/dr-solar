import { useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { formatINR } from '@shared';
import { useLoad, StatusPill, When, Stars, Photos, Empty, DeleteButton } from '../ui';
import { ClipboardList, FileText, Repeat, Sun } from 'lucide-react';

export default function Customers() {
  const [qs, setQs] = useState('');
  const { data } = useLoad<any[]>(`/admin/customers?q=${encodeURIComponent(qs)}`, []);
  const nav = useNavigate();
  return (
    <div>
      <div className="topbar">
        <h1>Customers</h1>
        <input placeholder="Search name / phone / email" value={qs} onChange={(e) => setQs(e.target.value)} style={{ width: 280 }} />
      </div>
      <div className="card tablewrap">
        {!data?.length ? (
          <Empty>No customers yet</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Contact</th>
                <th>Sites</th>
                <th>Bookings</th>
                <th>AMC</th>
                <th>Total paid</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id} className="click" onClick={() => nav('/customers/' + c.id)}>
                  <td><b>{c.name || 'Unnamed'}</b></td>
                  <td className="small">{c.phone}<div className="muted">{c.email}</div></td>
                  <td>{c.sites}</td>
                  <td>{c.bookings}</td>
                  <td>{c.amc ? <span className="tag">Active AMC</span> : '—'}</td>
                  <td>{formatINR(c.spent)}</td>
                  <td className="small muted">{new Date(c.created_at).toLocaleDateString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function CustomerDetail() {
  const { id } = useParams();
  const { data: c } = useLoad<any>(`/admin/customers/${id}`, [id]);
  const nav = useNavigate();
  if (!c) return <div className="muted">Loading…</div>;
  return (
    <div className="stack">
      <div>
        <Link to="/customers" className="small">← Customers</Link>
        <div className="topbar" style={{ margin: '4px 0 0' }}>
          <h1>{c.name || 'Unnamed customer'}</h1>
          <DeleteButton path={`/admin/customers/${c.id}`} label={`${c.name || 'this customer'} and all their personal data`} onDone={() => nav('/customers')} />
        </div>
        <div className="muted">{c.phone} · {c.email}</div>
      </div>
      <div className="grid g2">
        {c.sites.map((s: any) => (
          <div key={s.id} className="card">
            <h3 className="h-icon"><Sun className="i" /> {s.label}</h3>
            <div className="small">{s.address} – {s.pincode} <span className="tag">{s.zone_name}</span></div>
            <div className="small" style={{ marginTop: 6 }}>{s.system_kw} kW · {s.panel_count} panels · {s.panel_brand} / {s.inverter_brand} · installed {s.install_year || '—'}</div>
            <div className="small muted">{s.roof_type} · {s.roof_height} · water {s.water_available ? 'yes' : 'no'}</div>
            {s.notes && <div className="small"><FileText className="i" /> {s.notes}</div>}
            <div style={{ marginTop: 8 }}><Photos urls={s.photos} /></div>
          </div>
        ))}
      </div>
      {c.subscriptions.length > 0 && (
        <div className="card">
          <h3 className="h-icon"><Repeat className="i" /> AMC</h3>
          {c.subscriptions.map((s: any) => (
            <div key={s.id} className="small">
              <b>{s.plan_name}</b> · {s.start_date} → {s.end_date} · {formatINR(s.price)} · {s.payment_status}
            </div>
          ))}
        </div>
      )}
      <div className="card tablewrap">
        <h3 className="h-icon"><ClipboardList className="i" /> Bookings</h3>
        <table>
          <tbody>
            {c.bookings.map((b: any) => (
              <tr key={b.id} className="click" onClick={() => nav('/bookings/' + b.id)}>
                <td><b>{b.code}</b> <span className="small muted">{b.service_name}</span></td>
                <td><When date={b.date} slot={b.slot} /></td>
                <td>{b.worker_name || '—'}</td>
                <td><StatusPill s={b.status} /></td>
                <td><Stars n={b.rating} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
