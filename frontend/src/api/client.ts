const API_BASE = ''; // пусто — потому что Vite проксирует /api на бэкенд
const TOKEN_KEY = 'expertise_token';

// ─── Работа с токеном ──────────────────────────────────────────
export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

// ─── Ошибка с кодом (чтобы отличать 401 от 403 от чего угодно) ─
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

// ─── Колбэк "токен протух, разлогинь" ──────────────────────────
// AuthContext подпишется на это, чтобы сбросить user в null.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

// ─── Универсальный запрос ──────────────────────────────────────
export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');

  // Если отправляем тело — говорим, что это JSON
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  // Прикладываем токен, если он есть
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    // fetch не смог достучаться (нет сети, бэкенд лежит)
    throw new ApiError(0, 'NETWORK_ERROR', 'Нет связи с сервером');
  }

  // 401 — токен истёк или его нет → разлогиниваем
  if (response.status === 401) {
    setToken(null);
    onUnauthorized?.();
    throw new ApiError(401, 'UNAUTHORIZED', 'Сессия истекла, войдите заново');
  }

  // Пытаемся прочитать тело (у 204 его нет)
  let payload: any = null;
  if (response.status !== 204) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  // Любая другая ошибка — 403, 400, 500 → бросаем с кодом из бэка
  if (!response.ok) {
    const code = payload?.error ?? 'HTTP_ERROR';
    const message = payload?.message ?? `Ошибка ${response.status}`;
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}