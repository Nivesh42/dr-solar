import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { STATUS_COLORS, SLOT_LABEL, type BookingStatus } from '@shared';
import { useLoad } from '../ui';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const shift = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
};

export default function Schedule() {
  const [date, setDate] = useState(today());
  const { data: jobs } = useLoad<any[]>(`/admin/bookings?date=${date}`, [date], 15000);
  const { data: workers } = useLoad<any[]>('/admin/workers');
  const { data: settings } = useLoad<any>('/admin/settings');
  const nav = useNavigate();
  const slots: string[] = settings?.slot_times || [];
  const rows = [...(workers || []).filter((w) => w.active), { id: null, name: 'Unassigned' }];
  const list = (jobs || []).filter((j) => j.status !== 'cancelled');
  return (
    <div>
      <div className="topbar">
        <h1>Schedule</h1>
        <div className="row">
          <button onClick={() => setDate(shift(date, -1))}>←</button>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <button onClick={() => setDate(shift(date, 1))}>→</button>
          <button onClick={() => setDate(today())}>Today</button>
        </div>
      </div>
      <div className="card tablewrap">
        <div className="sched" style={{ gridTemplateColumns: `160px repeat(${slots.length}, minmax(150px, 1fr))` }}>
          <div className="hdr">Technician</div>
          {slots.map((s) => (
            <div key={s} className="hdr">
              {SLOT_LABEL(s)}
            </div>
          ))}
          {rows.map((w: any) => (
            <Fragment key={'r' + w.id}>
              <div className="hdr" style={{ color: w.id ? undefined : 'var(--bad)' }}>
                {w.name}
                {w.id && (
                  <div className="muted small" style={{ fontWeight: 400 }}>
                    {list.filter((j) => j.worker_id === w.id).length}/{w.daily_capacity} jobs
                    {(w.leave_dates || []).includes(date) && ' · ON LEAVE'}
                  </div>
                )}
              </div>
              {slots.map((s) => (
                <div key={w.id + s} className="cell">
                  {list
                    .filter((j) => j.slot === s && (j.worker_id ?? null) === w.id)
                    .map((j) => (
                      <div key={j.id} className="job" style={{ borderLeftColor: STATUS_COLORS[j.status as BookingStatus] }} onClick={() => nav('/bookings/' + j.id)}>
                        <b>{j.code}</b> {j.service_icon}
                        <div className="muted">{j.customer_name} · {j.zone_name?.split(' ')[0]}</div>
                      </div>
                    ))}
                </div>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}
