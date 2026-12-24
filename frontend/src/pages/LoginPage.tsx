import { emailError } from '../api/validation';
import { useFieldError } from './useFieldError';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { experts } from '../api/secretaryRules';
import { roles } from '../api/admin.interface';
import type { User } from '../types';
import { listDemoAccounts } from '../api/auth';
import { ApiError, USE_MOCK } from '../api/client';

export function LoginPage() {
  const { signIn, signInDemo } = useAuth();
  const [provider, setProvider] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [accounts, setAccounts] = useState<User[]>([]);
  async function toggleProvider() {
    if (provider) return setProvider(false);
    setLoading(true);
    try {
      setAccounts(await listDemoAccounts());
      setProvider(true);
    } catch { setError('Не удалось загрузить список демо-аккаунтов'); }
    finally { setLoading(false); }
  }
  const address = useFieldError(emailError(email));

  async function handleSubmit(e: FormEvent, account?: string) {
    e.preventDefault();
    setError(null);
    if (!account && !address.check()) return;
    if (!account && !password) return setError('Введите пароль');
    setLoading(true);

    try {
      if (account) await signInDemo(account);
      else await signIn(email.trim(), password);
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
        setError('Ошибка входа. Проверьте доступ браузера к хранилищу.');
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

        <form noValidate className="login-card" onSubmit={handleSubmit}>
          <h2>Вход в систему</h2>
          <p className="card-hint">{USE_MOCK ? 'Демо • только вымышленные материалы и данные' : 'Используйте корпоративную учётную запись'}</p>

          {USE_MOCK && <button className="save-draft-button" type="button" disabled={loading}
            onClick={toggleProvider} aria-expanded={provider}>Демо-вход без пароля • выбрать автора, секретаря, эксперта или администратора</button>}
          {provider && <div className="certificate-actions demo-accounts">
            {accounts.map(u => <button type="button" className="add-button" key={u.id} disabled={loading}
              onClick={e => handleSubmit(e, u.email)}>
              {roles[u.role]}{u.role === 'expert' && experts.some(e => e.id === u.id && e.chair) && ' · может председательствовать'} · {u.full_name} · {u.email}
            </button>)}
          </div>}
          <div className="input-group">
            <label htmlFor="email">Корпоративный email</label>
            <input
              id="email" {...address.props}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
              disabled={loading}
              placeholder="user@example.com"
            />
            {address.hint}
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
            disabled={loading}
          >
            {loading ? 'Входим…' : 'Войти'}
          </button>

          {USE_MOCK && <p className="demo-hint">
            Демо-доступ: <code>author@example.com</code> / <code>password</code>
          </p>}
        </form>

        <footer className="login-footer">
          <p>Научно-технологический университет «Сириус»</p>
        </footer>
      </div>
    </div>
  );
}
