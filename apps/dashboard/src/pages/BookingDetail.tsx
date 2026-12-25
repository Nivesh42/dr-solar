import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { formatINR, currentStageIndex, isMissed, isOverdue, slotPassed, STATUS_LABELS, type BookingStatus } from '@shared';
import { api } from '../api';
import PriceEditor from './PriceEditor';
import { openInvoice } from './Invoices';
import { useLoad, StatusPill, When, Stars, Photos, Modal, SlotPicker, useAction, ServiceIcon } from '../ui';
import { Calendar, Camera, Check, FileText, Flag, HardHat, History, ListChecks, MapPin, Repeat, Square, SquareCheck, Star, Sun, TriangleAlert, UserRound, Wallet } from 'lucide-react';

export default function BookingDetail() {
  const { id } = useParams();
  const { data: b, reload } = useLoad<any>(`/admin/bookings/${id}`, [id], 8000);
  const { data: aw, reload: reloadW } = useLoad<any>(`/admin/bookings/${id}/available-workers`, [id]);
  const { busy, run } = useAction();
  const [resched, setResched] = useState<{ date?: string; slot?: string } | null>(null);
  const [redo, setRedo] = useState<{ date?: string; slot?: string } | null>(null);
  if (!b) return <div className="muted">Loading…</div>;

  const act = async (fn: () => Promise<any>, msg: string) => {
    await run(fn, msg);
    reload();
    reloadW();
  };
  const canAssign = ['booked', 'assigned', 'on_the_way'].includes(b.status);
  // Reschedule only before work starts; after that a complaint gets exactly one free redo.
  const canReschedule = ['unscheduled', 'booked', 'assigned', 'on_the_way'].includes(b.status);
  const missed = isMissed(b);
  const openIssue = (b.issues || []).find((i: any) => i.status !== 'resolved' && !i.redo_booking_id);
  const redoIssue = (b.issues || []).find((i: any) => i.redo_booking_id);
  const stages = b.stages || [];
  const cur = currentStageIndex(stages, b.status as BookingStatus);

  return (
    <div className="stack">
      <div className="topbar">
        <div>
          <Link to="/bookings" className="small">← Bookings</Link>
          <h1 style={{ marginTop: 4 }}>
            <ServiceIcon code={b.service_code} /> {b.code} · {b.service_name} <StatusPill s={b.status} />
          </h1>
          <div className="muted small">
            {b.plan_name ? `AMC: ${b.plan_name} · visit ${b.visit_no}` : b.is_redo ? 'Free redo visit' : 'One-time booking'} · created{' '}
            {new Date(b.created_at).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="row">
          {redoIssue && (
            <Link to={`/bookings/${redoIssue.redo_booking_id}`} className="btn">
              Open free redo →
            </Link>
          )}
          {!redoIssue && openIssue && (
            <button className="primary" onClick={() => setRedo({})}>
              <Repeat className="i" /> Book free redo
            </button>
          )}
          {!['completed', 'cancelled'].includes(b.status) && (
            <>
              {canReschedule && <button onClick={() => setResched({})}>Reschedule</button>}
              <button
                className="danger"
                disabled={busy}
                onClick={() => {
                  const reason = prompt('Reason for cancelling?');
                  if (reason !== null) act(() => api.post(`/admin/bookings/${b.id}/cancel`, { reason }), 'Booking cancelled');
                }}
              >
                Cancel
              </button>
            </>
          )}
          {['work_submitted', 'issue_raised'].includes(b.status) && (
            <button className="primary" disabled={busy} onClick={() => confirm('Mark this job as completed?') && act(() => api.post(`/admin/bookings/${b.id}/complete`), 'Marked completed')}>
              <Check className="i" /> Mark completed
            </button>
          )}
          {['assigned', 'on_the_way', 'started', 'quote_pending', 'in_progress'].includes(b.status) && (
            <button
              disabled={busy}
              title="The technician hasn't submitted this job yet"
              onClick={() => {
                const missing = [
                  !b.before_photos.length && 'before photos',
                  !b.after_photos.length && 'after photos',
                  !Object.values(b.checklist_results || {}).some(Boolean) && 'checklist',
                ].filter(Boolean);
                const msg =
                  `${b.worker_name || 'The technician'} has NOT submitted this job yet` +
                  (missing.length ? ` (missing: ${missing.join(', ')})` : '') +
                  `.\n\nThe customer won't be able to review before/after photos or rate before completion.\n\nComplete it anyway?`;
                if (confirm(msg)) act(() => api.post(`/admin/bookings/${b.id}/complete`, { force: true }), 'Marked completed');
              }}
            >
              <TriangleAlert className="i" /> Force complete
            </button>
          )}
        </div>
      </div>

      {stages.length > 0 && b.status !== 'cancelled' && (
        <div className="card">
          <h3>Customer sees these stages</h3>
          <div className="stages">
            {stages.map((s: any, i: number) => (
              <div key={i} className={i < cur ? 'done' : i === cur ? 'cur' : ''}>
                {s.label}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid g3">
        <div className="card">
          <h3 className="h-icon"><Calendar className="i" /> Schedule</h3>
          <div style={{ fontSize: 16 }}>
            <When date={b.date} slot={b.slot} />
          </div>
          {!b.date && b.due_date && <div className="muted small">Due around {b.due_date}</div>}
          <div className="muted small" style={{ marginTop: 6 }}>Zone: {b.zone_name}</div>
          <div className="small" style={{ marginTop: 6 }}>
            Start OTP: <b style={{ letterSpacing: 2 }}>{b.start_otp}</b>
          </div>
        </div>
        <div className="card">
          <h3 className="h-icon"><UserRound className="i" /> Customer</h3>
          <Link to={`/customers/${b.customer_id}`}>
            <b>{b.customer_name || 'Unnamed'}</b>
          </Link>
          <div className="small">{b.customer_phone}</div>
          <div className="small muted" style={{ marginTop: 6 }}>
            {b.site_label}: {b.address} – {b.pincode}
          </div>
          <div className="small" style={{ marginTop: 4 }}>
            <MapPin className="i" />{' '}
            {b.lat != null ? (
              <a href={`https://www.google.com/maps/search/?api=1&query=${b.lat},${b.lng}`} target="_blank" rel="noreferrer">Exact location on map</a>
            ) : (
              <span className="bad">No exact map pin yet</span>
            )}
          </div>
          <div className="small" style={{ marginTop: 6 }}>
            <Sun className="i" /> {b.system_kw} kW · {b.panel_count} panels · {b.panel_brand} / {b.inverter_brand}
          </div>
          <div className="small muted">
            {b.roof_type} · {b.roof_height} · water {b.water_available ? 'available' : 'NOT available'}
          </div>
          {b.customer_notes && <div className="small" style={{ marginTop: 6 }}><FileText className="i" /> {b.customer_notes}</div>}
        </div>
        <div className="card">
          <h3 className="h-icon"><HardHat className="i" /> Technician</h3>
          {b.worker_name ? (
            <div>
              <b>{b.worker_name}</b> <span className="small muted">{b.worker_phone}</span>
            </div>
          ) : (
            <div style={{ color: 'var(--bad)', fontWeight: 600 }}>Not assigned yet</div>
          )}
          {(missed || isOverdue(b)) && (
            <div className="err" style={{ marginTop: 8 }}>
              <b>This slot is over.</b> {missed ? 'Nobody was assigned in time.' : 'The job was not started.'} Pick a new time first, then assign a technician.
              <div style={{ marginTop: 8 }}>
                <button className="primary" onClick={() => setResched({})}>Reschedule</button>
              </div>
            </div>
          )}
          {canAssign && b.date && aw && !slotPassed(b.date, b.slot) && (
            <div style={{ marginTop: 10 }}>
              <label className="f">{b.worker_name ? 'Reassign to' : 'Assign to'} (free on {b.date} {b.slot})</label>
              {aw.free.length ? (
                <div className="stack" style={{ marginTop: 6 }}>
                  {aw.free
                    .filter((w: any) => w.id !== b.worker_id)
                    .map((w: any) => (
                      <div key={w.id} className="spread">
                        <span className="small">
                          {w.name} <span className="muted">({w.jobs_that_day}/{w.daily_capacity} jobs that day)</span>
                        </span>
                        <button className="brand" disabled={busy} onClick={() => act(() => api.post(`/admin/bookings/${b.id}/assign`, { workerId: w.id }), `Assigned to ${w.name}`)}>
                          Assign
                        </button>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="err" style={{ marginTop: 6 }}>No technician free in this zone & slot. Reschedule or add capacity.</div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h3 className="h-icon"><Wallet className="i" /> Price & payment</h3>
          <div className="small">
            Estimate shown to customer: {b.payment_mode === 'amc' ? 'Covered by AMC' : `${formatINR(b.estimate_min)} – ${formatINR(b.estimate_max)}`}
          </div>
          {b.quote_items?.length > 0 && (
            <table style={{ marginTop: 8 }}>
              <tbody>
                {b.quote_items.map((i: any, k: number) => (
                  <tr key={k}>
                    <td>{i.label}</td>
                    <td style={{ textAlign: 'right' }}>{formatINR(i.amount)}</td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <b>{b.payment_mode === 'amc' ? 'Extras' : 'Final price'}</b> <span className="tag">{b.quote_status === 'pending' ? 'waiting for customer' : b.quote_status}</span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <b>{formatINR(b.final_amount)}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          )}
          <div className="small" style={{ marginTop: 8 }}>
            Preference: <b>{b.payment_mode}</b> · Status: <b>{b.payment_status}</b> · Paid so far: <b>{formatINR(b.paid_amount)}</b>
            {b.amount_due?.total > 0 && <span style={{ color: 'var(--bad)' }}> · Due: {formatINR(b.amount_due.total)}</span>}
          </div>
          <PriceEditor b={b} onSaved={reload} />
          {b.invoices?.length > 0 && (
            <div className="row" style={{ gap: 8, margin: '8px 0', flexWrap: 'wrap' }}>
              {b.invoices.map((i: any) => <button key={i.id} onClick={() => run(() => openInvoice(i.id))}>Invoice {i.number}</button>)}
            </div>
          )}
          {b.payments.map((p: any) => (
            <div key={p.id} className="small muted">
              {new Date(p.created_at).toLocaleString('en-IN')} — {formatINR(p.amount)} via {p.method}
              {p.subscription_id ? ' (AMC fee)' : ''} {p.ref ? `· ${p.ref}` : ''}
            </div>
          ))}
        </div>
        <div className="card">
          <h3 className="h-icon"><Star className="i" /> Feedback</h3>
          <Stars n={b.rating} /> {b.review && <div className="small">“{b.review}”</div>}
          {b.completed_by && <div className="small muted">Completed by: {b.completed_by}</div>}
          {b.issues.map((i: any) => (
            <div key={i.id} className="err" style={{ marginTop: 8 }}>
              <Flag className="i" /> {i.description} {i.wants_redo && <b>(wants redo)</b>} — <i>{i.status}</i>{' '}
              <Link to="/issues">Handle →</Link>
            </div>
          ))}
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h3 className="h-icon"><Camera className="i" /> Before</h3>
          <Photos urls={b.before_photos} />
          <h3 style={{ marginTop: 14 }} className="h-icon"><Camera className="i" /> After</h3>
          <Photos urls={b.after_photos} />
        </div>
        <div className="card">
          <h3 className="h-icon"><ListChecks className="i" /> Checklist</h3>
          {(b.checklist || []).map((c: string) => (
            <div key={c} className="small">
              {b.checklist_results?.[c] ? <SquareCheck className="i" /> : <Square className="i" style={{ color: 'var(--faint)' }} />} {c}
            </div>
          ))}
          {b.worker_notes && <div className="small" style={{ marginTop: 8 }}><FileText className="i" /> Technician notes: {b.worker_notes}</div>}
        </div>
      </div>

      <div className="card">
        <h3 className="h-icon"><History className="i" /> Timeline</h3>
        <ul className="timeline">
          {b.events.map((e: any) => (
            <li key={e.id}>
              <b>{STATUS_LABELS[e.status as BookingStatus] || e.status}</b> <span className="muted">by {e.actor}</span>
              {e.note && <span> — {e.note}</span>}
              <div className="muted small">{new Date(e.at).toLocaleString('en-IN')}</div>
            </li>
          ))}
        </ul>
      </div>

      {redo && openIssue && (
        <Modal title={`Free redo visit for ${b.code}`} onClose={() => setRedo(null)}>
          <p className="small muted" style={{ marginTop: 0 }}>Complaint: {openIssue.description}</p>
          <SlotPicker zoneId={b.zone_id} value={redo} onChange={setRedo} />
          <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
            <button
              className="primary"
              disabled={!redo.date || busy}
              onClick={async () => {
                await act(() => api.post(`/admin/issues/${openIssue.id}/redo`, redo), 'Free redo booked – assign a technician');
                setRedo(null);
              }}
            >
              Book redo visit
            </button>
          </div>
        </Modal>
      )}
      {resched && (
        <Modal title={`Reschedule ${b.code}`} onClose={() => setResched(null)}>
          <SlotPicker zoneId={b.zone_id} value={resched} onChange={setResched} />
          <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
            <button
              className="primary"
              disabled={!resched.date || busy}
              onClick={async () => {
                await act(() => api.post(`/admin/bookings/${b.id}/reschedule`, resched), 'Rescheduled – assign a technician');
                setResched(null);
              }}
            >
              Save new time
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
