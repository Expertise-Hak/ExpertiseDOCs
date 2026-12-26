import { useRef, useState } from 'react';
import { roles } from '../api/admin.interface';
import { useAuth } from '../auth/AuthContext';
import { UniversityLogo } from './UniversityLogo';

interface NavItem {
  label: string;
  count?: number;
  active: boolean;
  action: () => void;
}

interface Props {
  items?: NavItem[];
  busy?: boolean;
  chair?: boolean;
  onLogout?: () => void;
  canLogout?: () => boolean;
}

function NavigationIcon({ label }: { label: string }) {
  const paths: Record<string, string> = {
    'Все заявки': 'M3 5h18v14H3z M3 9h18 M8 9v10',
    'Назначить группу': 'M2 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M16 9h7 M19.5 5.5v7',
    'На экспертизе': 'M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0 M14 14l7 7',
    'Заключения': 'M5 3h14v18H5z M8 8h8 M8 13l3 3 5-5',
    'Пользователи': 'M15 20v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2 M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M16 4a3 3 0 0 1 0 6 M17 13a5 5 0 0 1 4 5v2',
    'Эксперты по направлениям': 'M14 20v-1a6 6 0 0 0-12 0v1 M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M15 10l2 2 5-6',
    'Направления': 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
    'Председатели': 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5l-8-3ZM8 12l3 3 5-6',
  };
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[label] ?? 'M5 3h10l4 4v14H5z M9 11h6 M9 15h6 M14 3v5h5'} />
  </svg>;
}

export function DashboardPage({ items = [], busy, chair, onLogout, canLogout }: Props) {
  const { user, signOut } = useAuth();
  const drawer = useRef<HTMLDialogElement>(null);
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  async function logout() {
    if (canLogout && !canLogout()) return;
    setLeaving(true);
    setLogoutError(false);
    try {
      await signOut();
      onLogout?.();
    } catch {
      setLogoutError(true);
    } finally {
      setLeaving(false);
    }
  }

  if (!user) return null;
  const role = chair ? 'chair' : user.role === 'IECC_secretary' ? 'secretary' : user.role;
  const navigation = <nav aria-label="Кабинет" className="dashboard-nav">
    {items.map(item => <button key={item.label} className="nav-button" disabled={busy}
      aria-current={item.active ? 'page' : undefined}
      onClick={() => {
        drawer.current?.close();
        item.action();
        window.scrollTo(0, 0);
      }}><NavigationIcon label={item.label} />{item.label}
        {item.count !== undefined && <span className="nav-count">{item.count}</span>}
      </button>)}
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
      <button className="logout-button" disabled={leaving || (canLogout && busy)} onClick={() => void logout()}>Выйти</button>
    </header>
    {logoutError && <p role="alert">Не удалось завершить сессию. Проверьте соединение и повторите выход.</p>}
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
