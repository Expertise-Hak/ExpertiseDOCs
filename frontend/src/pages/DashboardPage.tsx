import { roles } from '../api/admin.interface';
import { useAuth } from '../auth/AuthContext';

const ROLE_LABELS: Record<string, string> = {
  AUTHOR: 'Автор',
  ...roles,
  SECRETARY: roles.IECC_secretary,
  EXPERT: roles.expert,
  ADMIN: roles.admin,
};

interface Props {
  onNavigate?: (page: 'requests' | 'wizard' | 'certificate') => void;
  currentPage?: string;
  onLogout?: () => void;
}

export function DashboardPage({ onNavigate, currentPage, onLogout }: Props) {
  const { user, signOut } = useAuth();
  if (!user) return null;

  const roleLabel = ROLE_LABELS[user.role] ?? user.role;

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="dashboard-header-left">
          <div className="dashboard-brand" aria-hidden="true">✦</div>
          <div className="dashboard-user">
            <strong>{user.full_name ?? user.email}</strong>
            <span className="role-badge">{roleLabel}</span>
          </div>
        </div>
        <nav className="dashboard-nav" aria-label="Кабинет">
          {onNavigate && (
            <>
              <button
                className={`nav-button ${currentPage === 'requests' ? 'active' : ''}`}
                aria-current={currentPage === 'requests' ? 'page' : undefined}
                onClick={() => onNavigate('requests')}
              >
                Мои заявки
              </button>
              <button
                className={`nav-button ${currentPage === 'certificate' ? 'active' : ''}`}
                aria-current={currentPage === 'certificate' ? 'page' : undefined}
                onClick={() => onNavigate('certificate')}
              >
                Авторская справка
              </button>
            </>
          )}
          <button className="logout-button" onClick={() => { onLogout?.(); signOut(); }}>
            Выйти
          </button>
        </nav>
      </header>
    </div>
  );
}
