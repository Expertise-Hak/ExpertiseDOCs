import { apiRequest, setToken } from './client';
import type { LoginResponse, User } from '../types';

export async function login(username: string, password: string): Promise<LoginResponse> {
  const data = await apiRequest<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  setToken(data.token);
  return data;
}

export async function fetchMe(): Promise<User> {
  return apiRequest<User>('/api/auth/me');
}

export async function logout(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    setToken(null);
  }
}