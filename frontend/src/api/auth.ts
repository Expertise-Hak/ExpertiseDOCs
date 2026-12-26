import { demoAccounts } from './directory';
export { demoAccounts, demoAuthors } from './directory';
import { apiRequest, ApiError, expireSession, getToken, saveSession, setToken, USE_MOCK } from './client';
import { store } from './mockStore';
import type { LoginResponse, RegisterRequest, RegisterResponse, User } from '../types';

export function listDemoAccounts() {
  if (!USE_MOCK) throw new ApiError(403, 'FORBIDDEN', 'Демонстрационный вход отключён');
  return store(false, state => state.directory.accounts.map(({id, email, full_name, role}) => ({id, email, full_name, role})));
}

export function mockUser(role?: User['role']): User {
  const [prefix, id, expires] = (getToken() ?? '').split(':');
  if (prefix !== 'demo' || !(Number(expires) > Date.now())) return expireSession();
  const user = demoAccounts.find(u => u.id === Number(id));
  if (user?.blocked) throw new ApiError(403, 'FORBIDDEN', 'Учётная запись заблокирована');
  if (!user || (role && user.role !== role)) throw new ApiError(403, 'FORBIDDEN', 'Нет прав на выполнение операции');
  return { id:user.id, role:user.role, full_name:user.full_name, email:user.email };
}

export const mockAuthor = () => mockUser('author');

export async function demoSignIn(email: string): Promise<LoginResponse> {
  if (!USE_MOCK) throw new ApiError(403, 'FORBIDDEN', 'Демонстрационный вход отключён');
  const account = email.toLowerCase();
  if (account === 'blocked@example.com' || account === 'norole@example.com')
    throw new ApiError(403, 'FORBIDDEN', 'Учётная запись заблокирована или роль не назначена');
  const id = await store(true, state => {
    const user = state.directory.accounts.find(u => u.email === account);
    if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Неизвестная учётная запись');
    if (user.blocked) throw new ApiError(403, 'FORBIDDEN', 'Учётная запись заблокирована');
    user.lastLogin = new Date().toISOString();
    state.audit.push({ actor: user.id, action: 'Вход', at: user.lastLogin });
    return user.id;
  });
  const token = 'demo:' + id + ':' + (Date.now() + 8 * 3600000);
  setToken(token);
  return { access_token: token, refresh_token: '', token_type: 'bearer' };
}

export async function register(input: RegisterRequest): Promise<RegisterResponse> {
  if (USE_MOCK) throw new ApiError(403, 'FORBIDDEN', 'В деморежиме регистрация недоступна');
  const data = await apiRequest<RegisterResponse>('/register', {
    method: 'POST',
    body: JSON.stringify({
      full_name: input.full_name.trim(),
      email: input.email.trim(),
      password: input.password,
    }),
  }, 201);
  if (!data || !Number.isInteger(data.id) || typeof data.full_name !== 'string' ||
      typeof data.email !== 'string' || !data.email || (data.role !== null && typeof data.role !== 'string')) {
    throw new ApiError(201, 'INVALID_RESPONSE', 'Сервер не вернул данные созданного пользователя');
  }
  return data;
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  if (USE_MOCK) {
    if (password !== 'password') throw new ApiError(401, 'UNAUTHORIZED', 'Неверные данные');
    return demoSignIn(email);
  }
  const data = await apiRequest<LoginResponse>('/login', {
    method: 'POST', body: JSON.stringify({ email, password }),
  });
  saveSession(data);
  return data;
}

export async function fetchMe(): Promise<User> {
  if (USE_MOCK) return store(false, () => mockUser());
  const profile = await apiRequest<User>('/me', { cache: 'no-store' });
  if (!Number.isInteger(profile.id) || typeof profile.email !== 'string' || !profile.email ||
      typeof profile.full_name !== 'string' || !['admin','IECC_secretary','author','expert'].includes(profile.role)) {
    throw new ApiError(403, 'INVALID_PROFILE', 'Не удалось получить профиль и роль пользователя');
  }
  return profile;
}

export async function logout(): Promise<void> {
  const token = getToken();
  if (!USE_MOCK && token) {
    await apiRequest<void>('/logout', { method: 'POST', signal: AbortSignal.timeout(10_000) });
  }
  setToken(null);
}
