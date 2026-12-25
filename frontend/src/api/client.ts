const API_BASE = '';
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== 'false';
const session = () => USE_MOCK ? sessionStorage : localStorage;
const TOKEN_KEY = 'expertise_token';

export function getToken(): string | null {
  return session().getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) session().setItem(TOKEN_KEY, token);
  else session().removeItem(TOKEN_KEY);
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
): Promise<T> {
  const token = getToken();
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
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Нет связи с сервером');
  }

  if (response.status === 401) expireSession();
  if (response.ok && headers.get('Accept') === 'application/octet-stream') return await response.blob() as T;

  let payload: unknown = null;
  if (response.status !== 204) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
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
    throw new ApiError(response.status, code, message ?? 'Ошибка ' + response.status, fields);
  }
  if (expectedStatus !== undefined && response.status !== expectedStatus) {
    throw new ApiError(response.status, 'INVALID_RESPONSE', 'Неожиданный ответ сервера');
  }

  return payload as T;
}
