import { useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';

export function LoginPage() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      await signIn(username.trim(), password);
      // Успех — AuthContext обновит user, App перерисуется на Dashboard
    } catch (err) {
      if (err instanceof ApiError) {
        switch (err.code) {
          case 'INVALID_CREDENTIALS':
            setError('Неверный логин или пароль');
            break;
          case 'USER_BLOCKED':
            setError('Доступ заблокирован, обратитесь к администратору');
            break;
          case 'NO_ROLE':
            setError('Обратитесь к администратору для назначения роли');
            break;
          case 'NETWORK_ERROR':
            setError('Нет связи с сервером. Проверьте соединение.');
            break;
          default:
            // Для всего остального — сообщение с бэка как есть
            setError(err.message);
        }
      } else {
        setError('Что-то пошло не так. Попробуйте позже.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <h1>Экспертиза-Сириус</h1>
        <p className="subtitle">Вход через корпоративный SSO Университета</p>

        <label>
          Корпоративный логин
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
            disabled={loading}
          />
        </label>

        <label>
          Пароль
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            disabled={loading}
          />
        </label>

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}

        <button type="submit" disabled={loading || !username || !password}>
          {loading ? 'Входим…' : 'Войти'}
        </button>

        <p className="hint">
          Тестовые учётки: <code>author</code>, <code>secretary</code>,{' '}
          <code>expert</code>, <code>admin</code> · пароль <code>password</code>
        </p>
      </form>
    </div>
  );
}