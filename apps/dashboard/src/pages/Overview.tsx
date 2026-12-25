import { useNavigate, Link } from 'react-router-dom';
import { formatINR, isMissed } from '@shared';
import { useLoad, StatusPill, When, Stars, Empty, ServiceIcon, SlotFlag } from '../ui';
import { AlertsCard } from '../alerts';
import { Bell, Calendar, Star, TriangleAlert } from 'lucide-react';

export default function Overview() {
  const { data: o } = useLoad<any>('/admin/overview', [], 10000);
  const nav = useNavigate();
  if (!o) return <div className="muted">Loading…</div>;
  const Stat = ({ l, v, warn, to }: any) => (
    <div className={'card stat' + (warn ? ' warn' : '')} style={{ cursor: to ? 'pointer' : undefined }} onClick={() => to && nav(to)}>
      <div className="l">{l}</div>
      <div className="v">{v}</div>
    </div>
  );
  return (
    <div className="stack">
      <div className="topbar">
        <h1>Good day</h1>
        <span className="muted small">Auto-refreshes every 10s</span>
      </div>
      <AlertsCard prompt />
      <div className="grid g4">
        <Stat l="Jobs today" v={o.today_jobs} to="/schedule" />
        <Stat l="Need a technician" v={o.unassigned} warn={o.unassigned > 0} to="/bookings?status=unassigned" />
        <Stat l="Live jobs" v={o.live_jobs} to="/bookings?status=live" />
        <Stat l="Open issues" v={o.open_issues} warn={o.open_issues > 0} to="/issues" />
        <Stat l="Revenue this month" v={formatINR(o.this_month)} to="/payments" />
        <Stat l="Cash with technicians" v={formatINR(o.cash_with_workers)} to="/workers" />
        <Stat l="Active AMCs" v={o.active_amc} to="/amc" />
        <Stat l="Avg rating" v={o.avg_rating ? `${o.avg_rating} / 5` : '—'} />
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="spread">
            <h2 className="h-icon"><TriangleAlert className="i" /> Waiting for a technician</h2>
            <Link to="/bookings?status=unassigned" className="small">View all</Link>
          </div>
          {o.unassigned_list.length ? (
            <table>
              <tbody>
                {o.unassigned_list.map((b: any) => (
                  <tr key={b.id} className="click" onClick={() => nav('/bookings/' + b.id)}>
                    <td><b>{b.code}</b><div className="muted small h-icon" style={{ gap: 5 }}><ServiceIcon code={b.service_code} /> {b.service_name}</div></td>
                    <td><When date={b.date} slot={b.slot} /><SlotFlag b={b} /><div className="muted small">{b.zone_name}</div></td>
                    <td><button className={isMissed(b) ? '' : 'brand'}>{isMissed(b) ? 'Reschedule' : 'Assign →'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>All bookings have a technician</Empty>
          )}
        </div>
        <div className="card">
          <h2 className="h-icon"><Bell className="i" /> Recent alerts</h2>
          {o.alerts.map((a: any) => (
            <div key={a.id} className="msg">
              <b className="small">{a.title}</b>
              <div className="small muted">{a.body}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <h2 className="h-icon"><Calendar className="i" /> Today's jobs</h2>
          {o.today.length ? (
            <table>
              <tbody>
                {o.today.map((b: any) => (
                  <tr key={b.id} className="click" onClick={() => nav('/bookings/' + b.id)}>
                    <td><b>{b.code}</b><div className="muted small">{b.customer_name}</div></td>
                    <td className="small">{b.slot}<div className="muted">{b.worker_name || 'Unassigned'}</div></td>
                    <td><StatusPill s={b.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No jobs today</Empty>
          )}
        </div>
        <div className="card">
          <h2 className="h-icon"><Star className="i" /> Low ratings</h2>
          {o.low_ratings.length ? (
            <table>
              <tbody>
                {o.low_ratings.map((b: any) => (
                  <tr key={b.id} className="click" onClick={() => nav('/bookings/' + b.id)}>
                    <td><b>{b.code}</b><div className="muted small">{b.customer_name}</div></td>
                    <td className="small">{b.worker_name}</td>
                    <td><Stars n={b.rating} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No low ratings</Empty>
          )}
        </div>
      </div>
    </div>
  );
}
