import { useAuth } from '../auth/AuthContext';

const ROLE_LABELS: Record<string, string> = {
  AUTHOR: 'Автор',
  SECRETARY: 'Секретарь КВЭК',
  EXPERT: 'Эксперт',
  ADMIN: 'Администратор',
};

export function DashboardPage() {
  const { user, signOut } = useAuth();
  if (!user) return null;

  const roleLabel = ROLE_LABELS[user.role] ?? user.role;

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <div className="dashboard-header-left">
          <div className="dashboard-brand">✦</div>
          <div className="dashboard-user">
            <strong>{user.fullName}</strong>
            <span className="role-badge">{roleLabel}</span>
          </div>
        </div>
        <button className="logout-button" onClick={signOut}>
          Выйти
        </button>
      </header>

      <main className="dashboard-main">
        <h1>Личный кабинет</h1>
        <p>
          Вы вошли как <strong>{roleLabel}</strong>.
        </p>
        <div className="dashboard-card">
          <p>Здесь будет интерфейс вашей роли — см. юзер-стори.</p>
        </div>
      </main>
    </div>
  );
}