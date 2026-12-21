import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useLoad, Modal, SlotPicker, useAction, Photos, Stars, Empty } from '../ui';

export default function Issues() {
  const { data, reload } = useLoad<any[]>('/admin/issues', [], 15000);
  const [redo, setRedo] = useState<any | null>(null);
  const [slot, setSlot] = useState<{ date?: string; slot?: string }>({});
  const { busy, run } = useAction();
  return (
    <div>
      <div className="topbar">
        <h1>Issues & complaints</h1>
      </div>
      <div className="stack">
        {!data?.length && <Empty>No open issues</Empty>}
        {data?.map((i) => (
          <div key={i.id} className="card" style={{ borderLeft: `4px solid ${i.status === 'open' ? 'var(--bad)' : 'var(--ok)'}` }}>
            <div className="spread">
              <div>
                <b>
                  <Link to={`/bookings/${i.booking_id}`}>{i.code}</Link> · {i.service_name}
                </b>{' '}
                <span className="tag">{i.status.replace('_', ' ')}</span> {i.wants_redo && <span className="tag">wants redo</span>}
                <div className="small muted">
                  {i.customer_name} ({i.customer_phone}) · technician {i.worker_name || '—'} · <Stars n={i.rating} /> · {new Date(i.created_at).toLocaleString('en-IN')}
                </div>
              </div>
              {i.status === 'open' && (
                <div className="row">
                  <button
                    disabled={busy}
                    onClick={async () => {
                      const note = prompt('Resolution note for the customer (optional)');
                      if (note === null) return;
                      await run(() => api.post(`/admin/issues/${i.id}/resolve`, { note }), 'Issue resolved');
                      reload();
                    }}
                  >
                    Resolve
                  </button>
                  <button className="brand" onClick={() => { setRedo(i); setSlot({}); }}>
                    Book free redo
                  </button>
                </div>
              )}
            </div>
            <div style={{ marginTop: 8 }}>“{i.description}”</div>
            {i.photos?.length > 0 && <div style={{ marginTop: 8 }}><Photos urls={i.photos} /></div>}
            {i.admin_note && <div className="small muted" style={{ marginTop: 6 }}>Admin note: {i.admin_note}</div>}
            {i.redo_booking_id && <div className="small" style={{ marginTop: 6 }}>Redo booking: <Link to={`/bookings/${i.redo_booking_id}`}>open →</Link></div>}
          </div>
        ))}
      </div>
      {redo && (
        <Modal title={`Free redo visit for ${redo.code}`} onClose={() => setRedo(null)}>
          <SlotPicker zoneId={redo.zone_id} value={slot} onChange={setSlot} />
          <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
            <button
              className="primary"
              disabled={!slot.date || busy}
              onClick={async () => {
                await run(() => api.post(`/admin/issues/${redo.id}/redo`, slot), 'Redo visit booked – assign a technician');
                setRedo(null);
                reload();
              }}
            >
              Book redo visit
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
