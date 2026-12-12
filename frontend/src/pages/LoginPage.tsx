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
      <div className="login-container">
        <header className="login-header">
          <div className="brand-mark">✦</div>
          <h1>Университет «Сириус»</h1>
          <p className="subtitle">Экспертиза-Сириус</p>
        </header>

        <form className="login-card" onSubmit={handleSubmit}>
          <h2>Вход в систему</h2>
          <p className="card-hint">Используйте корпоративную учётную запись</p>

          <div className="input-group">
            <label htmlFor="username">Корпоративный логин</label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
              disabled={loading}
              placeholder="Введите логин"
            />
          </div>

          <div className="input-group">
            <label htmlFor="password">Пароль</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              disabled={loading}
              placeholder="Введите пароль"
            />
          </div>

          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}

          <button
            type="submit"
            className="login-button"
            disabled={loading || !username || !password}
          >
            {loading ? 'Входим…' : 'Войти'}
          </button>

          <p className="demo-hint">
            Демо-доступ: <code>author|admin|expert|secretary|blocked|norole</code> / <code>password</code>
          </p>
        </form>

        <footer className="login-footer">
          <p>Научно-технологический университет «Сириус»</p>
        </footer>
      </div>
    </div>
  );
}