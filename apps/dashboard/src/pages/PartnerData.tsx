import { Link } from 'react-router-dom';
import { getToken } from '../api';
import { useLoad, useAction } from '../ui';

/** Downloads a CSV from the API with the admin's login token (a plain link can't send it). */
async function download(kind: string) {
  const res = await fetch(`/api/admin/partner/export/${kind}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Download failed (${res.status})`);
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `${kind}.csv`;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PartnerData() {
  const { data, error, reload } = useLoad<any>('/admin/partner/summary');
  const { busy, run } = useAction();
  if (error) return <div className="card">{error}</div>;
  if (!data) return <div className="muted">Loading…</div>;
  const pct = data.customers ? Math.round((data.sharing / data.customers) * 100) : 0;
  const get = (kind: string, label: string) => run(async () => {
    await download(kind);
    reload();
  }, `${label} downloaded`);

  return (
    <div style={{ maxWidth: 860 }}>
      <h1>Partner data</h1>
      {!data.partner ? (
        <div className="card">
          Partner sharing is off. Set a <b>Partner name</b> in <Link to="/settings">Settings</Link> to turn it on. Customers
          then see an opt-in tick box when they add their solar system, a one-time offer after a happy visit, and a switch in
          their Account.
        </div>
      ) : (
        <div className="card muted small">
          Sharing with <b>{data.partner.name}</b>. Customers see this wording: “{data.partner.text}”
        </div>
      )}

      <div className="grid g4" style={{ margin: '14px 0' }}>
        <div className="card stat"><div className="l">Customers</div><div className="v">{data.customers}</div></div>
        <div className="card stat"><div className="l">Opted in</div><div className="v">{data.sharing} <span className="small muted">({pct}%)</span></div></div>
        <div className="card stat"><div className="l">Solar plants</div><div className="v">{data.plants}</div></div>
        <div className={'card stat' + (data.withdrawals ? ' warn' : '')}><div className="l">To remove</div><div className="v">{data.withdrawals}</div></div>
      </div>

      <div className="grid g3">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Leads (opted in)</h3>
          <p className="small muted">
            Name, phone, email, address, full plant details, service history and the latest technician notes, for customers who
            said yes. Each has a fixed <b>partner_ref</b>.
          </p>
          <button className="primary" disabled={busy || !data.sharing} onClick={() => get('leads', 'Leads')}>Download leads CSV</button>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>All plants (anonymous)</h3>
          <p className="small muted">
            Every customer's plant: pincode, area, size, brands, age, battery, bill range and service history. No name, phone,
            address or exact dates.
          </p>
          <button className="primary" disabled={busy || !data.plants} onClick={() => get('plants', 'Plant data')}>Download plants CSV</button>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Remove these</h3>
          <p className="small muted">
            People who turned sharing off or deleted their account. The partner must delete them by <b>partner_ref</b> and stop
            contacting them.
          </p>
          <button disabled={busy || !data.withdrawals} onClick={() => get('withdrawals', 'Removal list')}>Download removal list</button>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: 14 }}>
        Only the owner (superadmin) can open this page. Every download is recorded in the Message outbox.
      </p>
    </div>
  );
}
