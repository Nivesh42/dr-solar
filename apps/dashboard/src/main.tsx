import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes, Navigate } from 'react-router-dom';
import './styles.css';
import { api, getToken, setToken } from './api';
import { ToastProvider, useLoad } from './ui';
import Overview from './pages/Overview';
import Bookings from './pages/Bookings';
import BookingDetail from './pages/BookingDetail';
import Schedule from './pages/Schedule';
import Workers from './pages/Workers';
import Customers, { CustomerDetail } from './pages/Customers';
import Amc from './pages/Amc';
import Services from './pages/Services';
import Plans from './pages/Plans';
import Zones from './pages/Zones';
import Payments from './pages/Payments';
import Issues from './pages/Issues';
import Outbox from './pages/Outbox';
import Settings from './pages/Settings';
import PartnerData from './pages/PartnerData';

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    api.get<any>('/auth/config').then((c) => setDemoMode(!!c.demoMode)).catch(() => {});
  }, []);

  return (
    <div className="login">
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          try {
            const r = await api.post('/auth/admin', { email: email.trim() || undefined, password: pw });
            setToken(r.token);
            onDone();
          } catch (e: any) {
            setErr(e.message);
          }
        }}
      >
        <div className="logo" style={{ color: 'var(--ink)', padding: 0 }}>
          <span>☀️</span> Dr Solar Admin
        </div>
        {err && <div className="err">{err}</div>}
        <div>
          <label className="f">Admin email (optional for default admin)</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@drsolar.in" style={{ width: '100%' }} />
        </div>
        <div>
          <label className="f">Admin password</label>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} style={{ width: '100%' }} autoFocus />
          {demoMode && <div className="muted small" style={{ marginTop: 6 }}>Demo password: admin123</div>}
        </div>
        <button className="primary" type="submit">
          Log in
        </button>
      </form>
    </div>
  );
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const { data: ov } = useLoad<any>('/admin/overview', [], 15000);
  const L = ({ to, icon, children, badge }: any) => (
    <NavLink to={to} end={to === '/'}>
      <span>{icon}</span> {children}
      {badge ? <span className="badge">{badge}</span> : null}
    </NavLink>
  );
  return (
    <div className="shell">
      <nav className="side">
        <div className="logo">
          <span>☀️</span> Dr Solar
        </div>
        <L to="/" icon="📊">Overview</L>
        <L to="/bookings" icon="📋" badge={ov?.unassigned}>Bookings</L>
        <L to="/schedule" icon="🗓️">Schedule</L>
        <L to="/issues" icon="🚩" badge={ov?.open_issues}>Issues</L>
        <div className="sec">People</div>
        <L to="/customers" icon="👥">Customers</L>
        <L to="/workers" icon="👷">Technicians</L>
        <L to="/amc" icon="🔁">AMC subscriptions</L>
        <L to="/payments" icon="💰">Payments</L>
        <L to="/partner" icon="🤝">Partner data</L>
        <div className="sec">Setup</div>
        <L to="/services" icon="🧽">Services & stages</L>
        <L to="/plans" icon="📦">AMC plans</L>
        <L to="/zones" icon="📍">Zones & pincodes</L>
        <L to="/settings" icon="⚙️">Settings</L>
        <L to="/outbox" icon="📨">Message outbox</L>
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setToken(null);
            onLogout();
          }}
          style={{ marginTop: 16 }}
        >
          <span>🚪</span> Log out
        </a>
      </nav>
      <main className="main">
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/bookings" element={<Bookings />} />
          <Route path="/bookings/:id" element={<BookingDetail />} />
          <Route path="/schedule" element={<Schedule />} />
          <Route path="/issues" element={<Issues />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/customers/:id" element={<CustomerDetail />} />
          <Route path="/workers" element={<Workers />} />
          <Route path="/amc" element={<Amc />} />
          <Route path="/payments" element={<Payments />} />
          <Route path="/services" element={<Services />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/zones" element={<Zones />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/partner" element={<PartnerData />} />
          <Route path="/outbox" element={<Outbox />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}

function App() {
  const [authed, setAuthed] = useState(!!getToken());
  return (
    <ToastProvider>
      <BrowserRouter>{authed ? <Shell onLogout={() => setAuthed(false)} /> : <Login onDone={() => setAuthed(true)} />}</BrowserRouter>
    </ToastProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
