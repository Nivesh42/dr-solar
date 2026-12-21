import { useState } from 'react';
import { STAGE_STATUSES, STATUS_LABELS, formatINR } from '@shared';
import { api } from '../api';
import { useLoad, Modal, useAction, ServiceIcon, DeleteButton } from '../ui';

export default function Services() {
  const { data, reload } = useLoad<any[]>('/admin/service-types');
  const [edit, setEdit] = useState<any | null>(null);
  const { busy, run } = useAction();

  const save = async () => {
    const body = { ...edit, checklist: String(edit.checklist_text).split('\n').map((s) => s.trim()).filter(Boolean) };
    await run(() => (edit.id ? api.patch(`/admin/service-types/${edit.id}`, body) : api.post('/admin/service-types', body)), 'Service saved');
    setEdit(null);
    reload();
  };
  const setStage = (i: number, k: string, v: string) => setEdit({ ...edit, stages: edit.stages.map((s: any, j: number) => (j === i ? { ...s, [k]: v } : s)) });

  return (
    <div>
      <div className="topbar">
        <h1>Services, stages & checklists</h1>
        <button
          className="primary"
          onClick={() =>
            setEdit({
              code: '', name: '', description: '', icon: '', base_min: 300, base_max: 500, per_panel_min: 40, per_panel_max: 60, sort: 10, active: true,
              stages: [{ status: 'booked', label: 'Booked' }, { status: 'assigned', label: 'Technician assigned' }, { status: 'started', label: 'Started' }, { status: 'work_submitted', label: 'Done' }, { status: 'completed', label: 'Completed' }],
              checklist_text: '',
            })
          }
        >
          + Add service
        </button>
      </div>
      <div className="grid g2">
        {data?.map((s) => (
          <div key={s.id} className="card" style={{ opacity: s.active ? 1 : 0.5 }}>
            <div className="spread">
              <h2 className="h-icon" style={{ margin: 0 }}><ServiceIcon code={s.code} /> {s.name}</h2>
              <button onClick={() => setEdit({ ...s, checklist_text: (s.checklist || []).join('\n') })}>Edit</button>
            </div>
            <div className="small muted" style={{ margin: '6px 0' }}>{s.description}</div>
            <div className="small">
              Estimate: {formatINR(s.base_min)}–{formatINR(s.base_max)} + {formatINR(s.per_panel_min)}–{formatINR(s.per_panel_max)} per panel
            </div>
            <div className="stages">{s.stages.map((st: any, i: number) => <div key={i}>{st.label}</div>)}</div>
            <div className="small muted">Checklist: {(s.checklist || []).length} items</div>
          </div>
        ))}
      </div>
      {edit && (
        <Modal title={edit.id ? `Edit ${edit.name}` : 'New service'} onClose={() => setEdit(null)}>
          <div className="grid g2">
            <div className="field"><label className="f">Code</label><input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></div>
            <div className="field"><label className="f">Sort</label><input type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: Number(e.target.value) })} /></div>
          </div>
          <div className="field"><label className="f">Name</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="field"><label className="f">Description (shown to customer)</label><textarea value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></div>
          <label className="f">Rough estimate = base + per panel × panels (final price confirmed on site)</label>
          <div className="grid g4">
            {[['base_min', 'Base min'], ['base_max', 'Base max'], ['per_panel_min', '/panel min'], ['per_panel_max', '/panel max']].map(([k, l]) => (
              <div key={k} className="field"><label className="f">{l} ₹</label><input type="number" value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: Number(e.target.value) })} /></div>
            ))}
          </div>
          <label className="f">Customer-facing stages (label → internal step)</label>
          {edit.stages.map((s: any, i: number) => (
            <div key={i} className="row" style={{ marginBottom: 6 }}>
              <input value={s.label} onChange={(e) => setStage(i, 'label', e.target.value)} style={{ flex: 1 }} />
              <select value={s.status} onChange={(e) => setStage(i, 'status', e.target.value)}>
                {STAGE_STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}
              </select>
              <button onClick={() => setEdit({ ...edit, stages: edit.stages.filter((_: any, j: number) => j !== i) })}>✕</button>
            </div>
          ))}
          <button onClick={() => setEdit({ ...edit, stages: [...edit.stages, { status: 'in_progress', label: 'New stage' }] })}>+ Stage</button>
          <div className="field" style={{ marginTop: 12 }}>
            <label className="f">Technician checklist (one item per line)</label>
            <textarea style={{ minHeight: 120 }} value={edit.checklist_text} onChange={(e) => setEdit({ ...edit, checklist_text: e.target.value })} />
          </div>
          <div className="spread">
            <label className="small row" style={{ gap: 4 }}>
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active (bookable)
            </label>
            {edit.id && <DeleteButton path={`/admin/service-types/${edit.id}`} label={edit.name} onDone={() => { setEdit(null); reload(); }} />}
            <button className="primary" disabled={busy} onClick={save}>Save</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
