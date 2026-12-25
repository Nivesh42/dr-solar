import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import { StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import './styles.css';
import { api, getToken, setToken } from './api';
import { ToastProvider, useLoad } from './ui';
import {
  CalendarDays, ClipboardList, Database, Droplets, Menu, Monitor, Moon, Flag, Handshake, HardHat, LayoutDashboard, LogOut, Mail, MapPin, Package, ReceiptText, Repeat, Settings as SettingsIcon, Sun, Users, Wallet,
} from 'lucide-react';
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
import Invoices from './pages/Invoices';
import Issues from './pages/Issues';
import { turnAlertsOff } from './alerts';
import Outbox from './pages/Outbox';
import Settings from './pages/Settings';
import PartnerData from './pages/PartnerData';
import DataTools from './pages/DataTools';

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
          <span style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}><Sun /></span> Dr Solar Admin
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

// ---- light / dark mode (System follows the computer's setting) ----
type ThemeMode = 'system' | 'light' | 'dark';
const THEME_KEY = 'drsolar_admin_theme';
const savedTheme = (): ThemeMode => {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
};
document.documentElement.dataset.theme = savedTheme();

function ThemeSwitch() {
  const [mode, setMode] = useState<ThemeMode>(savedTheme);
  const pick = (m: ThemeMode) => {
    setMode(m);
    document.documentElement.dataset.theme = m;
    try {
      localStorage.setItem(THEME_KEY, m);
    } catch {}
  };
  const opts: [ThemeMode, string, ReactNode][] = [
    ['system', 'Auto', <Monitor key="s" />],
    ['light', 'Light', <Sun key="l" />],
    ['dark', 'Dark', <Moon key="d" />],
  ];
  return (
    <div className="theme-switch" role="group" aria-label="Appearance">
      {opts.map(([m, label, icon]) => (
        <button key={m} className={mode === m ? 'on' : ''} aria-pressed={mode === m} onClick={() => pick(m)} title={m === 'system' ? 'Follow this computer' : label}>
          {icon} {label}
        </button>
      ))}
    </div>
  );
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const { data: ov } = useLoad<any>('/admin/overview', [], 15000);
  const L = ({ to, icon, children, badge }: any) => (
    <NavLink to={to} end={to === '/'}>
      {icon} {children}
      {badge ? <span className="badge">{badge}</span> : null}
    </NavLink>
  );
  // Phone layout: the menu becomes a drawer, and table rows become cards labelled with their column names.
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const main = document.querySelector('.main')!;
    const label = () =>
      main.querySelectorAll('table').forEach((t) => {
        const heads = [...t.querySelectorAll('thead th')].map((h) => h.textContent || '');
        if (heads.length) t.querySelectorAll('tbody tr').forEach((r) => [...r.children].forEach((c, i) => c.setAttribute('data-label', heads[i] || '')));
      });
    label();
    const mo = new MutationObserver(label);
    mo.observe(main, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return (
    <div className="shell">
      <header className="mobilebar">
        <button aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)}><Menu /></button>
        <b>Dr Solar</b>
        {ov?.unassigned ? <span className="badge" title="Bookings without a technician">{ov.unassigned}</span> : null}
      </header>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <nav className={'side' + (menu ? ' open' : '')}>
        <div className="logo">
          <span><Sun /></span> Dr Solar
        </div>
        <L to="/" icon={<LayoutDashboard />}>Overview</L>
        <L to="/bookings" icon={<ClipboardList />} badge={ov?.unassigned}>Bookings</L>
        <L to="/schedule" icon={<CalendarDays />}>Schedule</L>
        <L to="/issues" icon={<Flag />} badge={ov?.open_issues}>Issues</L>
        <div className="sec">People</div>
        <L to="/customers" icon={<Users />}>Customers</L>
        <L to="/workers" icon={<HardHat />}>Technicians</L>
        <L to="/amc" icon={<Repeat />}>AMC subscriptions</L>
        <L to="/payments" icon={<Wallet />}>Payments</L>
        <L to="/invoices" icon={<ReceiptText />}>Invoices</L>
        <L to="/partner" icon={<Handshake />}>Partner data</L>
        <div className="sec">Setup</div>
        <L to="/services" icon={<Droplets />}>Services & stages</L>
        <L to="/plans" icon={<Package />}>AMC plans</L>
        <L to="/zones" icon={<MapPin />}>Zones & pincodes</L>
        <L to="/settings" icon={<SettingsIcon />}>Settings</L>
        <L to="/outbox" icon={<Mail />}>Message outbox</L>
        <L to="/data" icon={<Database />}>Data</L>
        <a
          href="#"
          onClick={async (e) => {
            e.preventDefault();
            await Promise.race([turnAlertsOff().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
            setToken(null);
            onLogout();
          }}
          style={{ marginTop: 16 }}
        >
          <LogOut /> Log out
        </a>
        <ThemeSwitch />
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
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/services" element={<Services />} />
          <Route path="/plans" element={<Plans />} />
          <Route path="/zones" element={<Zones />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/partner" element={<PartnerData />} />
          <Route path="/data" element={<DataTools />} />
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
