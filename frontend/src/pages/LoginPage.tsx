import { emailError } from '../api/validation';
import { useFieldError } from './useFieldError';
import { useEffect, useState } from 'react';
import { RegisterPage } from './RegisterPage';
import { UniversityLogo } from './UniversityLogo';
import type { FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { experts } from '../api/secretaryRules';
import { roles } from '../api/admin.interface';
import type { User } from '../types';
import { listDemoAccounts } from '../api/auth';
import { ApiError, USE_MOCK } from '../api/client';

export function LoginPage() {
  // /register is reserved for FastAPI in both Vite and nginx.
  const [signup, setSignup] = useState(() => !USE_MOCK && location.hash === '#/register');
  const [created, setCreated] = useState('');
  useEffect(() => {
    function navigate() {
      setSignup(!USE_MOCK && location.hash === '#/register');
      setCreated('');
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  function registered(email: string) {
    history.replaceState(null, '', location.pathname + location.search);
    setCreated(email);
    setSignup(false);
  }

  return (
    <main className="login-page">
      <div className="login-container">
        <header className="login-header">
          <div className="login-university"><UniversityLogo /></div>
          <h1>Экспертиза-Сириус</h1>
          <p>Информационная система экспертизы материалов</p>
        </header>
        {signup ? <RegisterPage onManualLogin={registered} /> : <LoginForm created={created} />}
      </div>
    </main>
  );
}

function LoginForm({ created }: { created: string }) {
  const { signIn, signInDemo } = useAuth();
  const [provider, setProvider] = useState(false);
  const [email, setEmail] = useState(created);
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
  const secret = useFieldError(password ? '' : 'Введите пароль');

  async function handleSubmit(e: FormEvent, account?: string) {
    e.preventDefault();
    setError(null);
    if (loading || (!account && ![address.check(), secret.check()].every(Boolean))) return;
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
    <form noValidate className="login-card" onSubmit={handleSubmit}>
      <h2>Вход в систему</h2>
      {created && <p role="status">Аккаунт создан. Не удалось войти автоматически. Введите пароль для входа.</p>}
      {USE_MOCK && <p className="card-hint">Демо-режим. Используйте только вымышленные данные.</p>}

      {USE_MOCK && <button className="save-draft-button" type="button" disabled={loading}
        onClick={toggleProvider} aria-expanded={provider}>Демо-вход · выбрать аккаунт</button>}
      {provider && <div className="certificate-actions demo-accounts">
        {accounts.map(u => <button type="button" className="add-button" key={u.id} disabled={loading}
          onClick={e => handleSubmit(e, u.email)}>
          {roles[u.role]}{u.role === 'expert' && experts.some(e => e.id === u.id && e.chair) && ' · может председательствовать'} · {u.full_name} · {u.email}
        </button>)}
      </div>}
      <div className="input-group">
        <label htmlFor="email">Электронная почта *</label>
        <input
          id="email" name="email" {...address.props}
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
        <label htmlFor="password">Пароль *</label>
        <input
          id="password" name="password" {...secret.props}
          autoFocus={!!created}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
          disabled={loading}
          placeholder="Введите пароль"
        />
        {secret.hint}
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

      {!USE_MOCK && !loading && <p>Нет аккаунта? <a href="#/register">Зарегистрироваться</a></p>}
      {USE_MOCK && <p className="demo-hint">
        Демо-доступ: <code>author@example.com</code> / <code>password</code>
      </p>}
    </form>
  );
}
