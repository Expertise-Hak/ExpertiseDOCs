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

  return (
    <div className="dashboard">
      <header>
        <div>
          <strong>{user.fullName}</strong>{' '}
          <span className="role-badge">{ROLE_LABELS[user.role] ?? user.role}</span>
        </div>
        <button onClick={signOut}>Выйти</button>
      </header>
      <main>
        <h1>Личный кабинет</h1>
        <p>
          Вы вошли как <b>{ROLE_LABELS[user.role] ?? user.role}</b>.
        </p>
        <p>Здесь будет интерфейс вашей роли — см. юзер-стори.</p>
      </main>
    </div>
  );
}