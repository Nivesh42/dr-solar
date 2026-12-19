import { useState } from 'react';
import { useLoad, Empty } from '../ui';

export default function Outbox() {
  const [ch, setCh] = useState('');
  const { data } = useLoad<any[]>(`/admin/outbox${ch ? '?channel=' + ch : ''}`, [ch], 4000);
  return (
    <div>
      <div className="topbar">
        <div>
          <h1>Message outbox</h1>
          <div className="muted small">
            Demo mode: every SMS / WhatsApp / push / email the system would send appears here (including login OTPs). Connect MSG91, WhatsApp & email providers in Phase 2.
          </div>
        </div>
      </div>
      <div className="tabs">
        {['', 'sms', 'whatsapp', 'push', 'email'].map((c) => (
          <button key={c} className={ch === c ? 'on' : ''} onClick={() => setCh(c)}>
            {c || 'All'}
          </button>
        ))}
      </div>
      <div className="card">
        {!data?.length && <Empty>No messages yet</Empty>}
        {data?.map((m) => (
          <div key={m.id} className="msg">
            <div className="spread">
              <div className="row">
                <span className={'ch ' + m.channel}>{m.channel}</span>
                <b className="small">{m.title}</b>
                <span className="small muted">
                  → {m.to === 'admin' ? 'Admin' : `${m.user_name || ''} ${m.to || ''}`} {m.user_role && <span className="tag">{m.user_role}</span>}
                </span>
              </div>
              <span className="small muted">{new Date(m.created_at).toLocaleString('en-IN')}</span>
            </div>
            <div className="small" style={{ marginTop: 4 }}>{m.body}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
