import { useState } from 'react';
import { api } from '../api';
import { useLoad, Modal, useAction, DeleteButton } from '../ui';
import { MapPin } from 'lucide-react';

export default function Zones() {
  const { data, reload } = useLoad<any[]>('/admin/zones');
  const [edit, setEdit] = useState<any | null>(null);
  const { busy, run } = useAction();
  const save = async () => {
    const body = { ...edit, pincodes: String(edit.pin_text).split(/[\s,]+/).filter(Boolean) };
    await run(() => (edit.id ? api.patch(`/admin/zones/${edit.id}`, body) : api.post('/admin/zones', body)), 'Zone saved');
    setEdit(null);
    reload();
  };
  return (
    <div>
      <div className="topbar">
        <h1>Zones & serviceable pincodes</h1>
        <button className="primary" onClick={() => setEdit({ name: '', pin_text: '', active: true })}>+ Add zone</button>
      </div>
      <div className="grid g3">
        {data?.map((z) => (
          <div key={z.id} className="card" style={{ opacity: z.active ? 1 : 0.5 }}>
            <div className="spread">
              <h2 style={{ margin: 0 }} className="h-icon"><MapPin className="i" /> {z.name}</h2>
              <button onClick={() => setEdit({ ...z, pin_text: z.pincodes.join(', ') })}>Edit</button>
            </div>
            <div style={{ marginTop: 8 }}>{z.pincodes.map((p: string) => <span key={p} className="tag">{p}</span>)}</div>
            {!z.active && <div className="small muted">Disabled – customers here can't book</div>}
          </div>
        ))}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Edit zone' : 'New zone'} onClose={() => setEdit(null)}>
          <div className="field"><label className="f">Zone name</label><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
          <div className="field"><label className="f">Pincodes (comma separated)</label><textarea value={edit.pin_text} onChange={(e) => setEdit({ ...edit, pin_text: e.target.value })} /></div>
          <div className="spread">
            <label className="small row" style={{ gap: 4 }}>
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active
            </label>
            {edit.id && <DeleteButton path={`/admin/zones/${edit.id}`} label={edit.name} onDone={() => { setEdit(null); reload(); }} />}
            <button className="primary" disabled={busy} onClick={save}>Save</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
