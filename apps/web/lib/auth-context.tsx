'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from './api';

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

interface AuthContextValue {
  account: AuthAccount | null;
  loading: boolean;
  refresh: () => Promise<AuthAccount | null>;
  clearLocal: () => void;
  signOut: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue>({
  account: null,
  loading: true,
  refresh: async () => null,
  clearLocal: () => {},
  signOut: async () => false,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const res = await apiFetch<AuthAccount>('auth/me', { method: 'GET' });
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
    const deviceId = account?.sessions?.find((s) => s.isCurrent)?.deviceId ?? 'registration';
    const res = await apiFetch('auth/session/revoke', {
      method: 'POST',
      body: { deviceId },
      headers: { 'x-mf-current-device': '1' },
    });
    setAccount(null);
    return res.ok;
  }, [account]);

  return (
    <AuthContext.Provider value={{ account, loading, refresh, clearLocal, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
