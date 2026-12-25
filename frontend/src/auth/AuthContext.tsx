import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { ReactNode } from 'react';
import { demoSignIn, login as apiLogin, fetchMe, logout as apiLogout } from '../api/auth';
import { USE_MOCK, getToken, setToken, setUnauthorizedHandler, watchSessionChange } from '../api/client';
import type { User } from '../types';

interface AuthState {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string, expectedId?: number) => Promise<void>;
  signInDemo: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    return setUnauthorizedHandler(() => setUser(null));
  }, []);

  useEffect(watchSessionChange, []);

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    let active = true;
    fetchMe()
      .then(me => { if (active) setUser(me); })
      .catch(() => { if (active) setToken(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!USE_MOCK || !user) return;
    let active = true;
    const token = getToken();
    const refresh = () => {
      if (!active || getToken() !== token) return;
      fetchMe().then(me => {
        if (active && getToken() === token && me.role !== user.role) setUser(me);
      }).catch(() => {
        if (active && getToken() === token) { setToken(null); setUser(null); }
      });
    };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('demo-access') : null;
    channel?.addEventListener('message', refresh);
    window.addEventListener('demo-access', refresh);
    if (!channel) window.addEventListener('focus', refresh);
    return () => {
      active = false;
      channel?.close();
      window.removeEventListener('demo-access', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [user]);

  const signIn = useCallback(async (email: string, password: string, expectedId?: number) => {
    const session = await apiLogin(email, password);
    try {
      const me = await fetchMe();
      if (expectedId !== undefined && me.id !== expectedId) throw Error('Профиль не соответствует регистрации');
      if (getToken() !== session.access_token) throw Error('Сессия изменилась');
      setUser(me);
    } catch (error) {
      if (getToken() === session.access_token) setToken(null);
      throw error;
    }
  }, []);

  const signInDemo = useCallback(async (email: string) => {
    await demoSignIn(email);
    setUser(await fetchMe());
  }, []);

  const signOut = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signInDemo, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
