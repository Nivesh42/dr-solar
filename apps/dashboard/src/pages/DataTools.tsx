import { useState } from 'react';
import { Database, Download, Eraser, HardDrive, ImageMinus, TriangleAlert } from 'lucide-react';
import { api, getToken } from '../api';
import { useLoad, useAction } from '../ui';

/** Downloads a file from the API with the admin's login token (a plain link can't send it). */
async function download(path: string, fallbackName: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Download failed (${res.status})`);
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0);
/** Supabase free plan storage limit. */
const FREE_LIMIT_MB = 1024;

export default function DataTools() {
  const { data: d, error, reload } = useLoad<any>('/admin/data/summary');
  const { busy, run } = useAction();
  const [confirmPhotos, setConfirmPhotos] = useState('');
  const [confirmFlush, setConfirmFlush] = useState('');
  if (error) return <div className="card">{error}</div>;
  if (!d) return <div className="muted">Loading…</div>;
  const usedPct = Math.min(100, Math.round((d.photos.bytes / (FREE_LIMIT_MB * 1024 * 1024)) * 100));

  return (
    <div style={{ maxWidth: 860 }}>
      <h1>Data</h1>

      <div className="grid g4" style={{ marginBottom: 14 }}>
        <div className="card stat"><div className="l">Customers</div><div className="v">{d.customers}</div></div>
        <div className="card stat"><div className="l">Bookings</div><div className="v">{d.bookings}</div></div>
        <div className="card stat"><div className="l">Photos</div><div className="v">{d.photos.count}</div></div>
        <div className="card stat"><div className="l">Photo storage</div><div className="v">{mb(d.photos.bytes)} MB</div></div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <h3 className="h-icon"><HardDrive className="i" /> Photo storage</h3>
        {d.photos.error ? (
          <div className="err">{d.photos.error}</div>
        ) : (
          <>
            <div style={{ background: 'var(--line)', borderRadius: 4, height: 8 }}>
              <div style={{ background: 'var(--ink)', borderRadius: 4, height: 8, width: `${Math.max(usedPct, 1)}%` }} />
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              {mb(d.photos.bytes)} MB of {FREE_LIMIT_MB} MB on the Supabase free plan ({usedPct}%). Photos are shrunk to about 200–400 KB each before they are stored.
            </div>
          </>
        )}
      </div>

      <div className="grid g2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3 className="h-icon"><Database className="i" /> Export all data</h3>
          <p className="small muted">A ZIP with one spreadsheet (CSV) per table: customers, sites, bookings, payments, AMC plans and more. Passwords are not included.</p>
          <button className="primary" disabled={busy} onClick={() => run(() => download('/admin/data/export', 'dr-solar-data.zip'), 'Data downloaded')}>
            <Download className="i" /> Download data
          </button>
        </div>
        <div className="card">
          <h3 className="h-icon"><Download className="i" /> Export all photos</h3>
          <p className="small muted">A ZIP of every photo in storage. This can take a while if there are many photos.</p>
          <button disabled={busy || !d.photos.count} onClick={() => run(() => download('/admin/data/photos', 'dr-solar-photos.zip'), 'Photos downloaded')}>
            <Download className="i" /> Download photos
          </button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14, borderColor: 'var(--bad)' }}>
        <h3 className="h-icon"><ImageMinus className="i" /> Empty photo storage</h3>
        <p className="small muted">
          Deletes every photo ({d.photos.count}) from storage and removes them from bookings, sites and complaints. Bookings and everything else stay. <b>This cannot be undone</b> – download the photos first if you need them.
        </p>
        <div className="row">
          <input placeholder="Type DELETE PHOTOS" value={confirmPhotos} onChange={(e) => setConfirmPhotos(e.target.value)} style={{ width: 220 }} />
          <button
            className="danger"
            disabled={busy || confirmPhotos !== 'DELETE PHOTOS'}
            onClick={() =>
              run(async () => {
                const r = await api.post('/admin/data/empty-photos', { confirm: confirmPhotos });
                setConfirmPhotos('');
                reload();
                return r;
              }, 'All photos deleted')
            }
          >
            <Eraser className="i" /> Delete all photos
          </button>
        </div>
      </div>

      <div className="card" style={{ borderColor: 'var(--bad)' }}>
        <h3 className="h-icon"><TriangleAlert className="i" /> Delete all activity data</h3>
        <p className="small muted">
          Deletes all customers ({d.customers}), their solar systems, bookings ({d.bookings}), payments, AMC subscriptions, complaints, notifications and all photos.
          Keeps your setup: services, AMC plans, zones & pincodes, technicians, admin logins and settings. <b>This cannot be undone</b> – download the data and photos first.
        </p>
        <div className="row">
          <input placeholder="Type DELETE ALL DATA" value={confirmFlush} onChange={(e) => setConfirmFlush(e.target.value)} style={{ width: 220 }} />
          <button
            className="danger"
            disabled={busy || confirmFlush !== 'DELETE ALL DATA'}
            onClick={() =>
              confirm('Last check: delete ALL customers, bookings, payments and photos? This cannot be undone.') &&
              run(async () => {
                const r = await api.post('/admin/data/flush', { confirm: confirmFlush });
                setConfirmFlush('');
                reload();
                return r;
              }, 'All activity data deleted')
            }
          >
            <Eraser className="i" /> Delete all activity data
          </button>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: 14 }}>Only the owner (superadmin) can use this page. Every deletion is recorded in the Message outbox.</p>
    </div>
  );
}
