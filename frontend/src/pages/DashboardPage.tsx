import { useRef } from 'react';
import { roles } from '../api/admin.interface';
import { useAuth } from '../auth/AuthContext';
import { UniversityLogo } from './UniversityLogo';

interface NavItem {
  label: string;
  active: boolean;
  action: () => void;
}

interface Props {
  items?: NavItem[];
  busy?: boolean;
  chair?: boolean;
  onLogout?: () => void;
}

export function DashboardPage({ items = [], busy, chair, onLogout }: Props) {
  const { user, signOut } = useAuth();
  const drawer = useRef<HTMLDialogElement>(null);
  if (!user) return null;
  const role = chair ? 'chair' : user.role === 'IECC_secretary' ? 'secretary' : user.role;
  const navigation = <nav aria-label="Кабинет" className="dashboard-nav">
    {items.map(item => <button key={item.label} className="nav-button" disabled={busy}
      aria-current={item.active ? 'page' : undefined}
      onClick={() => {
        drawer.current?.close();
        item.action();
        window.scrollTo(0, 0);
      }}>{item.label}</button>)}
  </nav>;

  return <div className="dashboard">
    <header className="dashboard-header">
      {!!items.length && <button className="menu-toggle" aria-haspopup="dialog"
        onClick={() => drawer.current?.showModal()}>Меню</button>}
      <div className="dashboard-brand"><UniversityLogo /><span>Экспертиза-Сириус</span></div>
      <div className="dashboard-user">
        <strong>{user.full_name || user.email}</strong>
        <span className={'role-badge role-' + role}>{chair ? 'Председатель КВЭК' : roles[user.role] ?? user.role}</span>
      </div>
      <button className="logout-button" onClick={() => { onLogout?.(); signOut(); }}>Выйти</button>
    </header>
    {!!items.length && <>
      {navigation}
      <dialog ref={drawer} aria-label="Разделы кабинета">
        <div className="drawer-header">
          <h2>Разделы кабинета</h2>
          <button className="back-button" onClick={() => drawer.current?.close()}>Закрыть меню</button>
        </div>
        {navigation}
      </dialog>
    </>}
  </div>;
}
