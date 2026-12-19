const API_BASE = '';
const TOKEN_KEY = 'expertise_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');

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

  if (response.status === 401) {
    setToken(null);
    onUnauthorized?.();
    throw new ApiError(401, 'UNAUTHORIZED', 'Сессия истекла, войдите заново');
  }

  let payload: any = null;
  if (response.status !== 204) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const code = payload?.error ?? payload?.detail ?? 'HTTP_ERROR';
    const message =
      typeof payload?.detail === 'string'
        ? payload.detail
        : payload?.message ?? `Ошибка ${response.status}`;
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}