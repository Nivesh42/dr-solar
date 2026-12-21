import { useState } from 'react';
import { formatINR } from '@shared';
import { api } from '../api';
import { useLoad, Modal, useAction, Empty, DeleteButton } from '../ui';

export default function Workers() {
  const { data, reload } = useLoad<any[]>('/admin/workers');
  const { data: zones } = useLoad<any[]>('/admin/zones');
  const [edit, setEdit] = useState<any | null>(null);
  const { busy, run } = useAction();
  const zoneName = (id: number) => zones?.find((z) => z.id === id)?.name || id;

  const save = async () => {
    const body = { ...edit, leave_dates: String(edit.leave_text || '').split(/[\s,]+/).filter(Boolean) };
    await run(() => (edit.id ? api.patch(`/admin/workers/${edit.id}`, body) : api.post('/admin/workers', body)), 'Technician saved');
    setEdit(null);
    reload();
  };

  return (
    <div>
      <div className="topbar">
        <h1>Technicians</h1>
        <button className="primary" onClick={() => setEdit({ name: '', phone: '', zone_ids: [], work_start: '09:00', work_end: '18:00', daily_capacity: 4, active: true, leave_text: '' })}>
          + Add technician
        </button>
      </div>
      <div className="card tablewrap">
        {!data?.length ? (
          <Empty>No technicians yet</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Zones</th>
                <th>Hours / capacity</th>
                <th>Jobs done</th>
                <th>Rating</th>
                <th>Cash to settle</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.map((w) => (
                <tr key={w.id} style={{ opacity: w.active ? 1 : 0.5 }}>
                  <td>
                    <b>{w.name}</b>
                    <div className="small muted">{w.phone}</div>
                    {!w.active && <span className="tag">inactive</span>}
                  </td>
                  <td>{(w.zone_ids || []).map((z: number) => <span key={z} className="tag">{zoneName(z)}</span>)}</td>
                  <td className="small">
                    {w.work_start}–{w.work_end}
                    <div className="muted">max {w.daily_capacity} jobs/day</div>
                    {(w.leave_dates || []).length > 0 && <div className="muted">Leave: {w.leave_dates.join(', ')}</div>}
                  </td>
                  <td>{w.jobs_done}</td>
                  <td>{w.avg_rating ? `${w.avg_rating} / 5` : '—'}</td>
                  <td>
                    <b style={{ color: w.cash_to_settle ? 'var(--bad)' : undefined }}>{formatINR(w.cash_to_settle)}</b>
                    {w.cash_to_settle > 0 && (
                      <div>
                        <button
                          style={{ marginTop: 4, fontSize: 12 }}
                          disabled={busy}
                          onClick={async () => {
                            if (!confirm(`Confirm you received ${formatINR(w.cash_to_settle)} from ${w.name}?`)) return;
                            await run(() => api.post(`/admin/workers/${w.id}/settle`), 'Cash settled');
                            reload();
                          }}
                        >
                          Mark received
                        </button>
                      </div>
                    )}
                  </td>
                  <td>
                    <button onClick={() => setEdit({ ...w, leave_text: (w.leave_dates || []).join(', ') })}>Edit</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Edit technician' : 'Add technician'} onClose={() => setEdit(null)}>
          <div className="grid g2">
            <div className="field">
              <label className="f">Name</label>
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </div>
            <div className="field">
              <label className="f">Mobile (used for OTP login)</label>
              <input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
            </div>
            <div className="field">
              <label className="f">Work start</label>
              <input type="time" value={edit.work_start} onChange={(e) => setEdit({ ...edit, work_start: e.target.value })} />
            </div>
            <div className="field">
              <label className="f">Work end</label>
              <input type="time" value={edit.work_end} onChange={(e) => setEdit({ ...edit, work_end: e.target.value })} />
            </div>
            <div className="field">
              <label className="f">Max jobs per day</label>
              <input type="number" min={1} value={edit.daily_capacity} onChange={(e) => setEdit({ ...edit, daily_capacity: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label className="f">Status</label>
              <select value={edit.active ? '1' : '0'} onChange={(e) => setEdit({ ...edit, active: e.target.value === '1' })}>
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label className="f">Zones covered</label>
            <div className="row">
              {zones?.map((z) => (
                <label key={z.id} className="small row" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={edit.zone_ids.includes(z.id)}
                    onChange={(e) =>
                      setEdit({ ...edit, zone_ids: e.target.checked ? [...edit.zone_ids, z.id] : edit.zone_ids.filter((x: number) => x !== z.id) })
                    }
                  />
                  {z.name}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label className="f">Leave dates (YYYY-MM-DD, comma separated)</label>
            <input value={edit.leave_text} onChange={(e) => setEdit({ ...edit, leave_text: e.target.value })} placeholder="2026-12-25, 2026-12-26" />
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            {edit.id && <DeleteButton path={`/admin/workers/${edit.id}`} label={edit.name} onDone={() => { setEdit(null); reload(); }} />}
            <button className="primary" disabled={busy} onClick={save}>
              Save
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
