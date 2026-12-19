import { useAuth } from '../auth/AuthContext';

const ROLE_LABELS: Record<string, string> = {
  AUTHOR: 'Автор',
  author: 'Автор',
  SECRETARY: 'Секретарь КВЭК',
  IECC_secretary: 'Секретарь КВЭК',
  EXPERT: 'Эксперт',
  expert: 'Эксперт',
  ADMIN: 'Администратор',
  admin: 'Администратор',
};

interface Props {
  onNavigate?: (page: 'requests' | 'wizard' | 'certificate') => void;
  currentPage?: string;
}

export function DashboardPage({ onNavigate, currentPage }: Props) {
  const { user, signOut } = useAuth();
  if (!user) return null;

  const roleLabel = ROLE_LABELS[user.role] ?? user.role;

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="dashboard-header-left">
          <div className="dashboard-brand">✦</div>
          <div className="dashboard-user">
            <strong>{user.full_name ?? user.email}</strong>
            <span className="role-badge">{roleLabel}</span>
          </div>
        </div>
        <div className="dashboard-nav">
          {onNavigate && (
            <>
              <button
                className={`nav-button ${currentPage === 'requests' ? 'active' : ''}`}
                onClick={() => onNavigate('requests')}
              >
                Мои заявки
              </button>
              <button
                className={`nav-button ${currentPage === 'certificate' ? 'active' : ''}`}
                onClick={() => onNavigate('certificate')}
              >
                Авторская справка
              </button>
            </>
          )}
          <button className="logout-button" onClick={signOut}>
            Выйти
          </button>
        </div>
      </header>
    </div>
  );
}