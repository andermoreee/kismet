import { useEffect, useState } from 'react';
import { HashRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Home, MessageCircle, Settings as Cog, ShieldCheck, UserRound } from 'lucide-react';
import { useAuth } from './state/auth';
import { ConnectionsProvider, useConns } from './state/data';
import { isRestricted } from './lib/standing';
import AuthPage from './pages/AuthPage';
import Onboarding from './pages/Onboarding';
import { BanScreen, KickScreen, WarningGate } from './pages/Gates';
import HomePage from './pages/HomePage';
import MessagesPage from './pages/MessagesPage';
import ProfilePage from './pages/ProfilePage';
import SettingsPage from './pages/SettingsPage';
import RatePage from './pages/RatePage';
import AdminApp from './pages/admin/AdminApp';
import { useUnread } from './pages/unread';
import { useMatchmaker } from './state/matchmaker';

function Splash() { return <div className="splash"><div className="brand" style={{ fontSize: 44, animation: 'pulse2 1.4s infinite' }}>kismet<i>.</i></div></div>; }

function Shell() {
  const { isAdmin, user } = useAuth();
  const loc = useLocation();
  const conns = useConns();
  const unread = useUnread(conns, user!.uid);
  useMatchmaker();
  const chatOpen = /^\/messages\/.+/.test(loc.pathname);
  const items = [
    { to: '/', icon: Home, label: 'Today', end: true },
    { to: '/messages', icon: MessageCircle, label: 'Messages', badge: unread },
    { to: '/me', icon: UserRound, label: 'Profile' },
    { to: '/settings', icon: Cog, label: 'Settings' },
  ];
  const links = (cls?: string) => items.map(i => (
    <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => `navlink ${isActive ? 'active' : ''} ${cls ?? ''}`}>
      <i.icon size={21} strokeWidth={1.7} />{i.label}{!!i.badge && <span className="dot">{i.badge > 9 ? '9+' : i.badge}</span>}
    </NavLink>
  ));
  return (
    <div className="shell">
      <aside className="rail">
        <NavLink to="/" className="brand">k<i>.</i></NavLink>
        <nav>{links()}</nav>
        <div className="spacer" />
        {isAdmin && <NavLink to="/admin" className="navlink" style={{ width: 'calc(100% - 20px)' }}><ShieldCheck size={21} strokeWidth={1.7} />Admin</NavLink>}
      </aside>
      <main className={`main ${chatOpen ? 'chat-open' : ''}`}>
        <AnimatePresence mode="wait">
          <motion.div key={loc.pathname.split('/')[1] || 'home'} style={{ height: '100%' }} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: .28, ease: [0.22, 1, 0.36, 1] }}>
            <Routes location={loc}>
              <Route path="/" element={<HomePage />} />
              <Route path="/messages/:cid?" element={<MessagesPage />} />
              <Route path="/me" element={<ProfilePage />} />
              <Route path="/u/:uid" element={<ProfilePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/rate/:cid" element={<RatePage />} />
              <Route path="/admin/*" element={isAdmin ? <AdminApp /> : <Navigate to="/" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
      </main>
      <nav className={`tabbar ${chatOpen ? 'hide' : ''}`}>{links()}</nav>
    </div>
  );
}

function Gate() {
  const { user, ready, profile, profileReady, moderation, kicked, warnings } = useAuth();
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(x => x + 1), 15_000); return () => clearInterval(i); }, []);
  if (!ready) return <Splash />;
  if (!user) return <AuthPage />;
  if (kicked) return <KickScreen />;
  if (!profileReady || !moderation) return <Splash />;
  if (isRestricted(moderation)) return <BanScreen />;
  if (!profile) return <Onboarding />;
  return <><ConnectionsProvider uid={user.uid}><Shell /></ConnectionsProvider>{warnings.length > 0 && <WarningGate />}</>;
}

export default function App() { return <HashRouter><Gate /></HashRouter>; }
