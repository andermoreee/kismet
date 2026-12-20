import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Flag, LayoutDashboard, ScrollText, Users } from 'lucide-react';
import { db } from '../../lib/firebase';
import Overview from './Overview';
import Reports from './Reports';
import UsersAdmin from './UsersAdmin';
import AuditLog from './AuditLog';

export default function AdminApp() {
  const [pending, setPending] = useState(0);
  useEffect(() => onSnapshot(query(collection(db, 'reports'), where('status', '==', 'pending')), s => setPending(s.size)), []);
  const L = ({ to, icon: I, children, end, count }: any) => (
    <NavLink to={to} end={end} className={({ isActive }) => `adm-link ${isActive ? 'active' : ''}`}><I size={17} />{children}{!!count && <span className="count">{count}</span>}</NavLink>
  );
  return (
    <div className="adm">
      <aside className="adm-side">
        <div className="eyebrow" style={{ padding: '0 12px 12px' }}>Moderation</div>
        <L to="/admin" end icon={LayoutDashboard}>Overview</L>
        <L to="/admin/reports" icon={Flag} count={pending}>Reports</L>
        <L to="/admin/users" icon={Users}>Users</L>
        <L to="/admin/audit" icon={ScrollText}>Audit log</L>
      </aside>
      <div style={{ overflow: 'auto', minWidth: 0 }}>
        <div className="page">
          <Routes>
            <Route index element={<Overview />} />
            <Route path="reports" element={<Reports />} />
            <Route path="users/:uid?" element={<UsersAdmin />} />
            <Route path="audit" element={<AuditLog />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
