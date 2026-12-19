import { useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';

export function LoginPage() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      await signIn(email.trim(), password);
    } catch (err) {
      if (err instanceof ApiError) {
        switch (err.code) {
          case 'UNAUTHORIZED':
            setError('Неверный email или пароль');
            break;
          case 'HTTP_ERROR':
            setError(err.message);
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
            <label htmlFor="email">Корпоративный email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              disabled={loading}
              placeholder="user@example.com"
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
            disabled={loading || !email || !password}
          >
            {loading ? 'Входим…' : 'Войти'}
          </button>

          <p className="demo-hint">
            Демо-доступ: <code>author@example.com</code> / <code>password</code>
          </p>
        </form>

        <footer className="login-footer">
          <p>Научно-технологический университет «Сириус»</p>
        </footer>
      </div>
    </div>
  );
}