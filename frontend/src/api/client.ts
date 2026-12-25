import type { LoginResponse } from '../types';

const API_BASE = '';
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';
const session = () => USE_MOCK ? sessionStorage : localStorage;
const TOKEN_KEY = 'expertise_token';
const REFRESH_KEY = 'expertise_refresh';
let renewal: { from: string; to: string } | undefined;

export function getToken(): string | null {
  return session().getItem(TOKEN_KEY);
}

export function watchSessionChange() {
  if (USE_MOCK) return;
  function sync(event: StorageEvent) {
    if (event.storageArea === localStorage && event.key === TOKEN_KEY) {
      sessionStorage.removeItem(REFRESH_KEY);
      location.reload();
    }
  }
  window.addEventListener('storage', sync);
  return () => window.removeEventListener('storage', sync);
}

export function setToken(token: string | null) {
  renewal = undefined;
  if (!USE_MOCK) sessionStorage.removeItem(REFRESH_KEY);
  if (token) session().setItem(TOKEN_KEY, token);
  else session().removeItem(TOKEN_KEY);
}

export function saveSession(data: LoginResponse) {
  if (!data || typeof data.access_token !== 'string' || !data.access_token ||
      typeof data.refresh_token !== 'string' || !data.refresh_token || data.token_type !== 'bearer') {
    throw new ApiError(0, 'INVALID_RESPONSE', 'Сервер не подтвердил авторизацию');
  }
  setToken(data.access_token);
  sessionStorage.setItem(REFRESH_KEY, data.refresh_token);
}

let refreshing: { token: string; promise: Promise<void> } | undefined;

function refresh(token: string) {
  if (refreshing?.token === token) return refreshing.promise;
  const refresh_token = sessionStorage.getItem(REFRESH_KEY);
  if (USE_MOCK || !refresh_token) return expireSession();
  const promise = apiRequest<LoginResponse>('/refresh', {
    method: 'POST', body: JSON.stringify({ refresh_token }),
  }).then(data => {
    if (getToken() !== token) throw new ApiError(401, 'SESSION_CHANGED', 'Сессия изменилась');
    saveSession(data);
    renewal = { from: token, to: data.access_token };
  }).catch(error => {
    if (getToken() === token && error instanceof ApiError && [401,403].includes(error.status)) expireSession();
    throw error;
  }).finally(() => {
    if (refreshing?.token === token) refreshing = undefined;
  });
  refreshing = { token, promise };
  return promise;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: string[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
  return () => { if (onUnauthorized === fn) onUnauthorized = null; };
}

export function expireSession(): never {
  setToken(null);
  onUnauthorized?.();
  throw new ApiError(401, 'UNAUTHORIZED', 'Сессия истекла, войдите заново');
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  expectedStatus?: number,
  retried = false,
): Promise<T> {
  const publicRoute = ['/register', '/login', '/refresh'].includes(path);
  const token = publicRoute ? null : getToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');

  // Не ставим Content-Type для FormData — браузер сам поставит multipart/form-data
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Нет связи с сервером');
  }

  if (response.status === 401 && !publicRoute) {
    if (!retried && token && renewal?.from === token && renewal.to === getToken() && token !== renewal.to)
      return apiRequest<T>(path, options, expectedStatus, true);
    if (token !== getToken()) throw new ApiError(401, 'SESSION_CHANGED', 'Сессия изменилась. Обновите данные.');
    if (!token || retried) return expireSession();
    // FastAPI rejects invalid JWTs in the dependency before entering the handler.
    await refresh(token);
    options.signal?.throwIfAborted();
    return apiRequest<T>(path, options, expectedStatus, true);
  }
  if (response.ok && headers.get('Accept') === 'application/octet-stream') {
    if (/text\/html|application\/json/i.test(response.headers.get('Content-Type') ?? ''))
      throw new ApiError(response.status, 'INVALID_RESPONSE', 'Вместо файла получен некорректный ответ');
    return await response.blob() as T;
  }

  let payload: unknown = null;
  if (response.status !== 204) {
    try {
      payload = await response.json();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      payload = null;
    }
  }

  if (!response.ok) {
    if (response.status >= 500) throw new ApiError(response.status, 'SERVER_ERROR', 'Ошибка сервера. Попробуйте позже.');
    if (response.status === 401 && path === '/login') throw new ApiError(401, 'UNAUTHORIZED', 'Неверный email или пароль');
    const body = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
    const detail = body.detail;
    const nested = detail && typeof detail === 'object' && 'message' in detail ? detail.message : undefined;
    const message = [detail, nested, body.message].find((v): v is string => typeof v === 'string');
    const code = typeof body.error === 'string' ? body.error : typeof detail === 'string' ? detail : 'HTTP_ERROR';
    // Keep only field names. Pydantic's input can contain passwords.
    const fields = Array.isArray(detail) ? detail.flatMap(issue => {
      const loc = issue?.loc;
      return Array.isArray(loc) && loc[0] === 'body' && typeof loc[1] === 'string' ? [loc[1]] : [];
    }) : [];
    const missing = detail && typeof detail === 'object' && 'missing' in detail && Array.isArray(detail.missing)
      ? detail.missing.filter(v => typeof v === 'string').join(', ') : '';
    const fallback = response.status === 422 ? 'Проверьте заполнение полей' : 'Ошибка ' + response.status;
    throw new ApiError(response.status, code, [message || fallback, missing].filter(Boolean).join(': '), fields);
  }
  if ((expectedStatus !== undefined && response.status !== expectedStatus) || (response.status !== 204 && payload == null)) {
    throw new ApiError(response.status, 'INVALID_RESPONSE', 'Неожиданный ответ сервера');
  }

  return payload as T;
}
