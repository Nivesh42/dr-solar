import { formatINR } from '@shared';
import { Link } from 'react-router-dom';
import { useLoad, Empty } from '../ui';
import { CircleCheck } from 'lucide-react';

export default function Amc() {
  const { data } = useLoad<any[]>('/admin/subscriptions');
  return (
    <div>
      <div className="topbar">
        <h1>AMC subscriptions</h1>
      </div>
      <div className="card tablewrap">
        {!data?.length ? (
          <Empty>No AMC subscriptions yet</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Plan</th>
                <th>Period</th>
                <th>Visits done</th>
                <th>Price</th>
                <th>Payment</th>
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link to={`/customers/${s.customer_id}`}><b>{s.customer_name || 'Unnamed'}</b></Link>
                    <div className="small muted">{s.customer_phone}</div>
                  </td>
                  <td>{s.plan_name}<div className="small muted">{s.address}</div></td>
                  <td className="small">{s.start_date} → {s.end_date}</td>
                  <td>
                    {s.visits_done} / {s.visits_total}
                    <div style={{ background: 'var(--line)', borderRadius: 4, height: 6, width: 100, marginTop: 4 }}>
                      <div style={{ background: 'var(--ok)', height: 6, borderRadius: 4, width: `${(100 * s.visits_done) / Math.max(1, s.visits_total)}%` }} />
                    </div>
                  </td>
                  <td>{formatINR(s.price)}</td>
                  <td>{s.payment_status === 'paid' ? <span className="ok h-icon" style={{ gap: 4 }}><CircleCheck className="i" /> Paid</span> : <span style={{ color: 'var(--bad)' }}>Unpaid</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
