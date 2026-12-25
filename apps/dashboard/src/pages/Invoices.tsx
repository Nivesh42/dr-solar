import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatINR } from '@shared';
import { api } from '../api';
import { Empty, Modal, useAction, useLoad } from '../ui';

/** Opens the printable invoice; the browser's print window can save it as a PDF. */
export async function openInvoice(id: number) {
  const w = window.open('', '_blank'); // opened before waiting, otherwise pop-up blockers stop it
  try {
    const { html } = await api.get<{ html: string }>(`/admin/invoices/${id}`);
    if (!w) throw new Error('Allow pop-ups for this page to open invoices');
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
  } catch (e) {
    w?.close();
    throw e;
  }
}

export default function Invoices() {
  const [q, setQ] = useState('');
  const { data, reload } = useLoad<any[]>(`/admin/invoices?q=${encodeURIComponent(q)}`, [q]);
  const [edit, setEdit] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <>
      <h1>Invoices</h1>
      <p className="muted" style={{ marginTop: -6 }}>
        Made automatically for every payment received. Business name, GST number and tax rate come from <Link to="/settings#invoice">Settings</Link>.
      </p>
      <input placeholder="Search number, customer, phone or booking" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', maxWidth: 380, marginBottom: 14 }} />
      <div className="card tablewrap">
        <table>
          <thead>
            <tr><th>Number</th><th>Date</th><th>Bill to</th><th>Booking</th><th>Amount</th><th>GST</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {data?.map((i) => (
              <tr key={i.id}>
                <td><b style={{ whiteSpace: 'nowrap' }}>{i.number}</b>{i.payment_status === 'refunded' && <div className="small" style={{ color: 'var(--bad)' }}>Refunded</div>}</td>
                <td>{new Date(i.issued_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                <td>{i.buyer.name}<div className="small muted">{i.buyer.gstin ? `GSTIN ${i.buyer.gstin}` : i.buyer.phone}</div></td>
                <td>{i.booking_id ? <Link to={`/bookings/${i.booking_id}`}>{i.ref}</Link> : i.ref || 'AMC'}</td>
                <td>{formatINR(i.amount)}</td>
                <td>{i.tax ? formatINR(i.tax.cgst + i.tax.sgst + i.tax.igst) : '–'}</td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    <button onClick={() => run(() => openInvoice(i.id))}>View / print</button>
                    <button onClick={() => setEdit({ id: i.id, number: i.number, ...i.buyer })}>Edit bill-to</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.length && <Empty>{q ? 'Nothing matches that search.' : 'No invoices yet. The first one appears after the first payment.'}</Empty>}
      </div>
      {edit && (
        <Modal title={`Bill to · ${edit.number}`} onClose={() => setEdit(null)}>
          {(['name', 'phone', 'address', 'gstin'] as const).map((k) => (
            <div className="field" key={k}>
              <label className="f">{{ name: 'Name or company', phone: 'Phone', address: 'Address', gstin: "Customer's GST number (optional)" }[k]}</label>
              <input value={edit[k] || ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} style={{ width: '100%' }} />
            </div>
          ))}
          <button className="primary" disabled={busy} onClick={() => run(async () => { await api.patch(`/admin/invoices/${edit.id}/buyer`, edit); setEdit(null); reload(); }, 'Invoice updated')}>Save</button>
        </Modal>
      )}
    </>
  );
}
