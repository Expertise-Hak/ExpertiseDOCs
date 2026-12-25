import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { register } from '../api/auth';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { emailError } from '../api/validation';
import type { RegisterRequest } from '../types';
import { useFieldGroup } from './useFieldError';

const fieldNames = ['full_name', 'email', 'password'] as const;
const validationMessages = {
  full_name: 'Укажите ФИО длиной от 2 до 255 символов.',
  email: 'Проверьте адрес электронной почты, например name@example.ru.',
  password: 'Пароль должен содержать от 8 до 128 символов.',
};

type Field = keyof RegisterRequest;
type Issues = Partial<Record<Field, string>>;

function registrationError(error: unknown): { fields?: Issues; message?: string } {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return { fields: { email: 'Эта почта уже зарегистрирована. Войдите или укажите другой адрес.' } };
    }
    if (error.status === 422) {
      const fields: Issues = {};
      for (const key of fieldNames) {
        if (error.fields.includes(key)) fields[key] = validationMessages[key];
      }
      if (Object.keys(fields).length) return { fields };
      return { message: 'Сервер отклонил данные. Проверьте заполнение формы.' };
    }
    if (!error.status || [502, 503, 504].includes(error.status)) {
      return { message: 'Нет связи с сервером. Проверьте подключение и повторите попытку позже.' };
    }
    if (error.status >= 500) return { message: 'Ошибка сервера при регистрации. Попробуйте позже.' };
  }
  return { message: 'Не удалось подтвердить регистрацию. Попробуйте войти или повторите попытку позже.' };
}

export function RegisterPage({ onManualLogin }: { onManualLogin: (email: string) => void }) {
  const { signIn } = useAuth();
  const [values, setValues] = useState<RegisterRequest>({ full_name: '', email: '', password: '' });
  const [visible, setVisible] = useState(false);
  const [server, setServer] = useState<Issues>({});
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);

  // Pydantic counts Unicode code points, not UTF-16 code units.
  const nameLength = Array.from(values.full_name.trim()).length;
  const passwordLength = Array.from(values.password).length;
  const issues = {
    full_name: !nameLength ? 'Укажите ФИО' : nameLength < 2 || nameLength > 255 ? validationMessages.full_name : '',
    email: emailError(values.email),
    password: !passwordLength ? 'Введите пароль' : passwordLength < 8 || passwordLength > 128 ? validationMessages.password : '',
    ...server,
  };
  const fields = useFieldGroup(issues);

  function change(field: Field, value: string) {
    setValues(previous => ({ ...previous, [field]: value }));
    setServer(previous => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setMessage('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (!fields.check()) {
      const first = fieldNames.find(key => issues[key]);
      if (first) event.currentTarget.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    pending.current = true;
    setLoading(true);
    setMessage('');
    try {
      const user = await register(values);
      try {
        await signIn(user.email, values.password, user.id);
        history.replaceState(null, '', location.pathname + location.search);
      } catch {
        onManualLogin(user.email);
      }
    } catch (error) {
      const result = registrationError(error);
      setServer(result.fields ?? {});
      setMessage(result.message ?? '');
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return (
    <form className="login-card" noValidate onSubmit={submit} aria-busy={loading}>
      <h2>Регистрация</h2>
      <div className="input-group">
        <label htmlFor="full_name">ФИО *</label>
        <input id="full_name" name="full_name" autoComplete="name" required disabled={loading}
          {...fields.props('full_name')} value={values.full_name} onChange={e => change('full_name', e.target.value)} />
        {fields.hint('full_name')}
      </div>
      <div className="input-group">
        <label htmlFor="email">Электронная почта *</label>
        <input id="email" name="email" type="email" autoComplete="email" required disabled={loading}
          {...fields.props('email')} value={values.email} onChange={e => change('email', e.target.value)} />
        {fields.hint('email')}
      </div>
      <div className="input-group">
        <label htmlFor="password">Пароль *</label>
        <div className="register-password">
          <input id="password" name="password" type={visible ? 'text' : 'password'} autoComplete="new-password"
            required disabled={loading} {...fields.props('password')}
            aria-describedby={fields.props('password')['aria-describedby'] ?? 'password-help'}
            value={values.password} onChange={e => change('password', e.target.value)} />
          <button type="button" disabled={loading} aria-controls="password"
            aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setVisible(!visible)}>
            {visible ? 'Скрыть' : 'Показать'}
          </button>
        </div>
        {fields.hint('password') || <small id="password-help">От 8 до 128 символов</small>}
      </div>
      {message && <div className="error" role="alert">{message}</div>}
      <button className="login-button" disabled={loading} type="submit">
        {loading ? 'Регистрируем…' : 'Зарегистрироваться'}
      </button>
      {!loading && <p>Уже есть аккаунт? <a href="#/login">Войти</a></p>}
    </form>
  );
}
