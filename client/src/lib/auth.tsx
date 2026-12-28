import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { clearLocalData } from './local';
import { api, refreshSession, setAccessToken, setSessionLostHandler } from './api';
import { stopPushOnThisPhone } from './notifications';

export type Role = 'SUPER_ADMIN' | 'MANAGEMENT' | 'STORE_STAFF' | 'HOTEL_STAFF' | 'RENAMY_STAFF';
export type Business = 'STORE' | 'HOTEL' | 'RENAMY';
export type Me = {
  user: {
    id: string; fullName: string; username: string | null; email: string | null; phone: string | null;
    hasPhoto: boolean; role: Role; business: Business | null; mustChangePassword: boolean;
  };
  permissions: string[];
  businesses: { code: Business; name: string }[];
};

type AuthState = {
  me: Me | null;
  loading: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
  setToken: (token: string) => Promise<void>;
  can: (permission: string) => boolean;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  const reload = useCallback(async () => setMe(await api<Me>('/auth/me')), []);
  const setToken = useCallback(async (token: string) => { setAccessToken(token); await reload(); }, [reload]);

  useEffect(() => {
    setSessionLostHandler(() => { setAccessToken(null); queryClient.clear(); setMe(null); });
    (async () => {
      try {
        if (await refreshSession()) await reload();
      } catch { /* signed out */ }
      setLoading(false);
    })();
  }, [reload, queryClient]);

  const value = useMemo<AuthState>(() => ({
    me, loading, reload, setToken,
    login: async (identifier, password) => {
      const { accessToken } = await api<{ accessToken: string }>('/auth/login', { method: 'POST', json: { identifier, password } });
      queryClient.clear(); // never show one person's cached data to the next person on a shared phone
      await setToken(accessToken);
    },
    logout: async () => {
      await stopPushOnThisPhone();
      await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
      setAccessToken(null);
      queryClient.clear();
      clearLocalData();
      setMe(null);
    },
    can: (p) => !!me?.permissions.includes(p),
  }), [me, loading, reload, setToken, queryClient]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export const ROLE_LABEL: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin', MANAGEMENT: 'Management', STORE_STAFF: 'Store staff', HOTEL_STAFF: 'Hotel staff', RENAMY_STAFF: 'Renamy staff',
};
