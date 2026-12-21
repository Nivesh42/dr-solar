import { useState } from 'react';
import { formatINR } from '@shared';
import { api } from '../api';
import { useLoad, Modal, useAction, DeleteButton } from '../ui';

export default function Plans() {
  const { data, reload } = useLoad<any[]>('/admin/plans');
  const { data: types } = useLoad<any[]>('/admin/service-types');
  const [edit, setEdit] = useState<any | null>(null);
  const { busy, run } = useAction();
  const tname = (id: number) => types?.find((t) => t.id === id)?.name || '?';
  const save = async () => {
    await run(() => (edit.id ? api.patch(`/admin/plans/${edit.id}`, edit) : api.post('/admin/plans', edit)), 'Plan saved');
    setEdit(null);
    reload();
  };
  return (
    <div>
      <div className="topbar">
        <h1>AMC plans</h1>
        <button className="primary" onClick={() => setEdit({ name: '', description: '', duration_months: 12, visits: [{ service_type_id: types?.[0]?.id, count: 4 }], base_price: 1500, price_per_panel: 150, active: true })}>
          + New plan
        </button>
      </div>
      <div className="grid g3">
        {data?.map((p) => (
          <div key={p.id} className="card" style={{ opacity: p.active ? 1 : 0.5 }}>
            <div className="spread">
              <h2 style={{ margin: 0 }}>{p.name}</h2>
              <button onClick={() => setEdit({ ...p })}>Edit</button>
            </div>
            <div className="small muted" style={{ margin: '6px 0' }}>{p.description}</div>
            {p.visits.map((v: any, i: number) => (
              <div key={i} className="small">• {v.count}× {tname(v.service_type_id)}</div>
            ))}
            <div style={{ marginTop: 8 }}>
              <b>{formatINR(p.base_price)}</b> + <b>{formatINR(p.price_per_panel)}</b>/panel · {p.duration_months} months
            </div>
            <div className="small muted">e.g. 10 panels = {formatINR(p.base_price + p.price_per_panel * 10)}</div>
          </div>
        ))}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Edit plan' : 'New AMC plan'} onClose={() => setEdit(null)}>
          <div className="field"><label className="f">Name</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="field"><label className="f">Description</label><textarea value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></div>
          <div className="grid g3">
            <div className="field"><label className="f">Duration (months)</label><input type="number" value={edit.duration_months} onChange={(e) => setEdit({ ...edit, duration_months: Number(e.target.value) })} /></div>
            <div className="field"><label className="f">Base price ₹</label><input type="number" value={edit.base_price} onChange={(e) => setEdit({ ...edit, base_price: Number(e.target.value) })} /></div>
            <div className="field"><label className="f">Per panel ₹</label><input type="number" value={edit.price_per_panel} onChange={(e) => setEdit({ ...edit, price_per_panel: Number(e.target.value) })} /></div>
          </div>
          <label className="f">Visits included (spread evenly across the plan)</label>
          {edit.visits.map((v: any, i: number) => (
            <div key={i} className="row" style={{ marginBottom: 6 }}>
              <input type="number" min={1} value={v.count} style={{ width: 80 }}
                onChange={(e) => setEdit({ ...edit, visits: edit.visits.map((x: any, j: number) => (j === i ? { ...x, count: Number(e.target.value) } : x)) })} />
              ×
              <select value={v.service_type_id}
                onChange={(e) => setEdit({ ...edit, visits: edit.visits.map((x: any, j: number) => (j === i ? { ...x, service_type_id: Number(e.target.value) } : x)) })}>
                {types?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button onClick={() => setEdit({ ...edit, visits: edit.visits.filter((_: any, j: number) => j !== i) })}>✕</button>
            </div>
          ))}
          <button onClick={() => setEdit({ ...edit, visits: [...edit.visits, { service_type_id: types?.[0]?.id, count: 1 }] })}>+ Visit type</button>
          <div className="spread" style={{ marginTop: 14 }}>
            <label className="small row" style={{ gap: 4 }}>
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active
            </label>
            {edit.id && <DeleteButton path={`/admin/plans/${edit.id}`} label={edit.name} onDone={() => { setEdit(null); reload(); }} />}
            <button className="primary" disabled={busy} onClick={save}>Save</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
