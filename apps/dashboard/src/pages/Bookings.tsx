import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatINR } from '@shared';
import { useLoad, StatusPill, When, Stars, Empty, ServiceIcon, SlotFlag } from '../ui';

const FILTERS: [string, string][] = [
  ['', 'All'],
  ['unassigned', 'Needs technician'],
  ['assigned', 'Assigned'],
  ['live', 'Live'],
  ['quote_pending', 'Quote pending'],
  ['work_submitted', 'Awaiting review'],
  ['completed', 'Completed'],
  ['issue_raised', 'Issues'],
  ['unscheduled', 'AMC – unscheduled'],
  ['cancelled', 'Cancelled'],
];

export default function Bookings() {
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') || '';
  const [qs, setQs] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearch(qs.trim()), 350); // search once typing pauses, not on every key
    return () => clearTimeout(t);
  }, [qs]);
  const [date, setDate] = useState('');
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (search) params.set('q', search);
  if (date) params.set('date', date);
  const { data } = useLoad<any[]>('/admin/bookings?' + params.toString(), [], 15000);
  const nav = useNavigate();
  return (
    <div>
      <div className="topbar">
        <h1>Bookings</h1>
        <div className="row">
          <input placeholder="Search code, name, phone, address" value={qs} onChange={(e) => setQs(e.target.value)} style={{ width: 280 }} />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {date && <button onClick={() => setDate('')}>Clear date</button>}
        </div>
      </div>
      <div className="tabs">
        {FILTERS.map(([k, l]) => (
          <button key={k} className={status === k ? 'on' : ''} onClick={() => setSp(k ? { status: k } : {})}>
            {l}
          </button>
        ))}
      </div>
      <div className="card tablewrap">
        {!data ? (
          <div className="muted">Loading…</div>
        ) : !data.length ? (
          <Empty>No bookings match.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Booking</th>
                <th>Customer</th>
                <th>When</th>
                <th>Area</th>
                <th>Technician</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Rating</th>
              </tr>
            </thead>
            <tbody>
              {data.map((b) => (
                <tr key={b.id} className="click" onClick={() => nav('/bookings/' + b.id)}>
                  <td>
                    <b>{b.code}</b>
                    <div className="small muted">
                      <span className="h-icon" style={{ gap: 5 }}><ServiceIcon code={b.service_code} /> {b.service_name}</span>
                    </div>
                    {b.subscription_id && <span className="tag">AMC visit {b.visit_no}</span>}
                    {b.is_redo && <span className="tag">Redo</span>}
                  </td>
                  <td>
                    {b.customer_name || '—'}
                    <div className="small muted">{b.customer_phone}</div>
                  </td>
                  <td>
                    <When date={b.date} slot={b.slot} />
                    <SlotFlag b={b} />
                    {!b.date && b.due_date && <div className="small muted">due {b.due_date}</div>}
                  </td>
                  <td className="small">
                    {b.zone_name}
                    <div className="muted">
                      {b.panel_count} panels · {b.system_kw} kW
                    </div>
                  </td>
                  <td>{b.worker_name || <span style={{ color: 'var(--bad)' }}>Unassigned</span>}</td>
                  <td className="small">
                    {b.final_amount != null ? formatINR(b.final_amount) : b.payment_mode === 'amc' ? 'AMC' : `${formatINR(b.estimate_min)}–${formatINR(b.estimate_max)}`}
                    <div className="muted">{b.payment_status === 'paid' ? 'paid' : b.payment_mode === 'online' ? 'pay online' : b.payment_mode === 'amc' ? '' : 'pay later'}</div>
                  </td>
                  <td>
                    <StatusPill s={b.status} />
                  </td>
                  <td>
                    <Stars n={b.rating} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
