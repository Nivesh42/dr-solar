import { useState } from 'react';
import { formatINR } from '@shared';
import { Plus, Receipt, X } from 'lucide-react';
import { api } from '../api';
import { Modal, useAction, useLoad } from '../ui';

type Line = { label: string; amount: string };

/**
 * Office sets the final price (or AMC extras) for a booking. Technicians cannot quote;
 * the customer approves the price in their app before it becomes payable.
 */
export default function PriceEditor({ b, onSaved }: { b: any; onSaved: () => void }) {
  const isAmc = b.payment_mode === 'amc';
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const { data: services } = useLoad<any[]>(open ? '/admin/service-types' : null, [open]);
  const { busy, run } = useAction();

  const requests = (b.events || []).filter((e: any) => String(e.note || '').startsWith('Extra work requested'));
  const locked = b.status === 'cancelled' || (b.payment_status === 'paid' && b.quote_status === 'approved');

  const start = () => {
    setLines(
      b.quote_items?.length
        ? b.quote_items.map((i: any) => ({ label: i.label, amount: String(i.amount) }))
        : isAmc || b.is_redo
          ? [{ label: '', amount: '' }]
          : [{ label: `${b.service_name} – ${b.panel_count} panels`, amount: String(b.estimate_min || '') }],
    );
    setOpen(true);
  };

  /** Rough price for a catalogue service at this site's panel count (the admin can change it). */
  const suggest = (s: any) => {
    const raw = Number(s.base_min || 0) + Number(s.per_panel_min || 0) * Number(b.panel_count || 0);
    return String(Math.max(0, Math.round(raw / 50) * 50));
  };

  const total = lines.reduce((a, l) => a + (Number(l.amount) || 0), 0);
  const save = () =>
    run(async () => {
      await api.post(`/admin/bookings/${b.id}/price`, { items: lines.map((l) => ({ label: l.label, amount: Number(l.amount) })) });
      setOpen(false);
      onSaved();
    }, 'Sent to the customer for approval');

  return (
    <>
      {!locked && (
        <button className={b.quote_status === 'approved' || isAmc ? '' : 'primary'} style={{ marginTop: 10 }} onClick={start}>
          <Receipt className="i" />
          {isAmc ? 'Add extra charges' : b.quote_items?.length ? 'Change price / add extras' : 'Set final price'}
        </button>
      )}
      {requests.length > 0 && (
        <div className="small" style={{ marginTop: 10 }}>
          <b>Technician asked for:</b>
          {requests.map((e: any) => (
            <div key={e.id} className="muted">• {String(e.note).replace('Extra work requested: ', '')}</div>
          ))}
        </div>
      )}
      {open && (
        <Modal title={isAmc ? `Extra charges for ${b.code}` : `Final price for ${b.code}`} onClose={() => setOpen(false)}>
          <p className="small muted" style={{ marginTop: 0 }}>
            {isAmc ? 'The visit itself is covered by the AMC plan. Add only extras such as parts or extra services.' : `Estimate shown to the customer was ${formatINR(b.estimate_min)} – ${formatINR(b.estimate_max)}.`}{' '}
            The customer must approve this in their app before it can be paid.
          </p>
          {requests.length > 0 && (
            <div className="small" style={{ marginBottom: 10 }}>
              <b>Technician asked for:</b> {requests.map((e: any) => String(e.note).replace('Extra work requested: ', '')).join(' · ')}
            </div>
          )}
          {lines.map((l, i) => (
            <div key={i} className="row" style={{ marginBottom: 8, flexWrap: 'nowrap' }}>
              <input style={{ flex: 3 }} placeholder="What is it for?" value={l.label} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />
              <input style={{ flex: 1, minWidth: 90 }} type="number" min={0} placeholder="₹" value={l.amount} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, amount: e.target.value } : x)))} />
              <button title="Remove line" onClick={() => setLines(lines.filter((_, k) => k !== i))}>
                <X className="i" />
              </button>
            </div>
          ))}
          <div className="row" style={{ marginTop: 4 }}>
            <button onClick={() => setLines([...lines, { label: '', amount: '' }])}>
              <Plus className="i" /> Custom line
            </button>
            <select
              value=""
              onChange={(e) => {
                const s = (services || []).find((x) => String(x.id) === e.target.value);
                if (s) setLines([...lines, { label: s.name, amount: suggest(s) }]);
              }}
            >
              <option value="">+ Add a service…</option>
              {(services || []).filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (about {formatINR(Number(suggest(s)))})
                </option>
              ))}
            </select>
          </div>
          <div className="spread" style={{ marginTop: 16, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div>
              Total <b style={{ fontSize: 18, marginLeft: 6 }}>{formatINR(total)}</b>
            </div>
            <button className="primary" disabled={busy || total <= 0 || lines.some((l) => Number(l.amount) > 0 && !l.label.trim())} onClick={save}>
              Send to customer for approval
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
