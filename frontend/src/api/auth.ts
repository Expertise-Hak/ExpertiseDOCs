import { apiRequest, setToken } from './client';
import type { LoginResponse, User } from '../types';

// ⬇⬇⬇ ГЛАВНЫЙ ПЕРЕКЛЮЧАТЕЛЬ ⬇⬇⬇
const USE_MOCK = true;

export async function login(email: string, password: string): Promise<LoginResponse> {
  if (USE_MOCK) {
    // Имитация: принимаем любой email + пароль "password"
    if (password !== 'password') {
      throw new Error('Неверный пароль (мок: используйте "password")');
    }
    return {
      access_token: 'mock-token-' + email,
      refresh_token: 'mock-refresh-' + email,
      token_type: 'bearer',
    };
  }
  const data = await apiRequest<LoginResponse>('/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setToken(data.access_token);
  return data;
}

export async function fetchMe(): Promise<User> {
  if (USE_MOCK) {
    // Возвращаем "текущего пользователя" — автора
    return {
      id: 1,
      email: 'author@example.com',
      role: 'author',
      full_name: 'Иванов Иван Иванович',
    };
  }
  return apiRequest<User>('/me');
}

export async function logout(): Promise<void> {
  setToken(null);
}