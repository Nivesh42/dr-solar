import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatINR } from '@shared';
import { useLoad, Empty } from '../ui';

export default function Payments() {
  const { data } = useLoad<any[]>('/admin/payments');
  const [method, setMethod] = useState('');
  const list = (data || []).filter((p) => !method || p.method === method);
  const total = (m?: string) => (data || []).filter((p) => !m || p.method === m).reduce((a, p) => a + p.amount, 0);
  return (
    <div className="stack">
      <div className="topbar">
        <h1>Payments</h1>
        <span className="muted small">Online payments are simulated (Razorpay demo mode)</span>
      </div>
      <div className="grid g4">
        <div className="card stat"><div className="l">Total</div><div className="v">{formatINR(total())}</div></div>
        <div className="card stat"><div className="l">Online</div><div className="v">{formatINR(total('online'))}</div></div>
        <div className="card stat"><div className="l">UPI to technician</div><div className="v">{formatINR(total('upi'))}</div></div>
        <div className="card stat"><div className="l">Cash</div><div className="v">{formatINR(total('cash'))}</div></div>
      </div>
      <div className="tabs">
        {['', 'online', 'upi', 'cash'].map((m) => (
          <button key={m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>
            {m || 'All'}
          </button>
        ))}
      </div>
      <div className="card tablewrap">
        {!list.length ? (
          <Empty>No payments</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Customer</th>
                <th>For</th>
                <th>Method</th>
                <th>Amount</th>
                <th>Collected by</th>
                <th>Ref</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td className="small">{new Date(p.created_at).toLocaleString('en-IN')}</td>
                  <td>{p.customer_name}</td>
                  <td className="small">
                    {p.subscription_id ? `AMC: ${p.plan_name}` : ''} {p.booking_id && <Link to={`/bookings/${p.booking_id}`}>{p.code}</Link>}
                  </td>
                  <td><span className="tag">{p.method}</span></td>
                  <td><b>{formatINR(p.amount)}</b></td>
                  <td className="small">
                    {p.collected_by_name || '—'} {p.collected_by && (p.settled ? <span className="tag">settled</span> : <span className="tag" style={{ color: 'var(--bad)' }}>with technician</span>)}
                  </td>
                  <td className="small muted">{p.ref}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
