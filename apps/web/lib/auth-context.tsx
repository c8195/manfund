'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from './api';
import { logoutSessions } from './logout-session';

export interface ActiveSession {
  sessionId: string;
  deviceId: string;
  createdAt: number;
  expiresAt: number;
  isCurrent: boolean;
}

export interface AuthAccount {
  accountId: string;
  email: string;
  status: 'INCOMPLETE_EMAIL_REQUIRED' | 'INCOMPLETE_PHONE_REQUIRED' | 'CONTACTS_VERIFIED';
  emailVerifiedAt: number | null;
  phoneVerifiedAt: number | null;
  ageEligible: boolean;
  currentSessionId: string;
  sessions: ActiveSession[];
  externalIdentity?: {
    issuer: string;
    subject: string;
    audience: string;
    subjectExpiresAt: number;
  };
}

export interface OidcUser {
  issuer: string;
  subject: string;
  email: string;
  name: string;
  emailVerified: boolean;
  provider: string;
  authenticatedAt: number;
  expiresAt: number;
}

interface AuthContextValue {
  account: AuthAccount | null;
  oidcUser: OidcUser | null;
  loading: boolean;
  refresh: () => Promise<AuthAccount | null>;
  clearLocal: () => void;
  signOut: () => Promise<boolean>;
  signOutOidc: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  account: null,
  oidcUser: null,
  loading: true,
  refresh: async () => null,
  clearLocal: () => {},
  signOut: async () => false,
  signOutOidc: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [oidcUser, setOidcUser] = useState<OidcUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const [res, oidcRes] = await Promise.all([
      apiFetch<AuthAccount>('auth/me', { method: 'GET' }),
      fetch('/api/auth/oidc/me', { cache: 'no-store', credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { authenticated: false, user: null }))
        .catch(() => ({ authenticated: false, user: null })),
    ]);
    setOidcUser(oidcRes?.authenticated && oidcRes.user ? (oidcRes.user as OidcUser) : null);
    if (res.ok && res.data?.accountId) {
      setAccount(res.data);
      setLoading(false);
      return res.data;
    }
    setAccount(null);
    setLoading(false);
    return null;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const clearLocal = useCallback(() => {
    setAccount(null);
  }, []);

  const signOut = useCallback(async () => {
    const ok = await logoutSessions(async () => {
      if (!account) return true;
      const deviceId = account.sessions?.find((s) => s.isCurrent)?.deviceId ?? 'registration';
      const res = await apiFetch('auth/session/revoke', {
        method: 'POST', body: { deviceId }, headers: { 'x-mf-current-device': '1' },
      });
      return res.ok;
    }, async () => {
      const res = await fetch('/api/auth/oidc/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
      return res?.ok === true;
    });
    if (ok) { setAccount(null); setOidcUser(null); }
    return ok;
  }, [account]);

  const signOutOidc = useCallback(async () => {
    if (await signOut() && typeof window !== 'undefined') window.location.href = '/login';
  }, [signOut]);
  return (
    <AuthContext.Provider value={{ account, oidcUser, loading, refresh, clearLocal, signOut, signOutOidc }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
