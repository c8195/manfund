'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createActor } from 'xstate';
import { apiFetch } from './api';
import { clearAccountQueryCache } from '../components/query-provider';
import { logoutSessions } from './logout-session';
import {
  onboardingMachine,
  type AccountStage,
} from './onboarding-machine';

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
  handle?: string | null;
  hasHandle?: boolean;
  hasProfile?: boolean;
  stage?: Exclude<AccountStage, 'CHECKING' | 'UNAUTHENTICATED'>;
  currentSessionId: string;
  reviewAccess?: {grantExpiresAt: string | null; mfaExpiresAt: string | null};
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
  stage: AccountStage;
  handle: string | null;
  hasHandle: boolean;
  hasProfile: boolean;
  loading: boolean;
  refresh: () => Promise<AuthAccount | null>;
  clearLocal: () => void;
  signOut: () => Promise<boolean>;
  signOutOidc: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  account: null,
  oidcUser: null,
  stage: 'CHECKING',
  handle: null,
  hasHandle: false,
  hasProfile: false,
  loading: true,
  refresh: async () => null,
  clearLocal: () => {},
  signOut: async () => false,
  signOutOidc: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const actorRef = useRef<ReturnType<typeof createActor<typeof onboardingMachine>> | null>(null);
  const lastAccountIdRef = useRef<string | null>(null);
  if (!actorRef.current) {
    actorRef.current = createActor(onboardingMachine);
  }

  const [account, setAccount] = useState<AuthAccount | null>(null);
  const [oidcUser, setOidcUser] = useState<OidcUser | null>(null);
  const [stage, setStage] = useState<AccountStage>('CHECKING');
  const [handle, setHandle] = useState<string | null>(null);
  const [hasHandle, setHasHandle] = useState(false);
  const [hasProfile, setHasProfile] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const actor = actorRef.current!;
    actor.start();
    const sub = actor.subscribe((snapshot) => {
      setStage(snapshot.value as AccountStage);
      setHandle(snapshot.context.handle);
      setHasHandle(snapshot.context.hasHandle);
      setHasProfile(snapshot.context.hasProfile);
    });
    return () => {
      sub.unsubscribe();
      actor.stop();
    };
  }, []);

  const refresh = useCallback(async () => {
    const [res, oidcRes] = await Promise.all([
      apiFetch<AuthAccount>('auth/me', { method: 'GET' }),
      fetch('/api/auth/oidc/me', { cache: 'no-store', credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { authenticated: false, user: null }))
        .catch(() => ({ authenticated: false, user: null })),
    ]);
    setOidcUser(oidcRes?.authenticated && oidcRes.user ? (oidcRes.user as OidcUser) : null);
    if (res.ok && res.data?.accountId) {
      let enriched: AuthAccount = res.data;
      // Fallback compatibility if connected to an older API revision lacking stage metadata.
      if (
        enriched.stage === undefined &&
        enriched.status === 'CONTACTS_VERIFIED' &&
        enriched.ageEligible
      ) {
        const me = await apiFetch<{ handle?: string | null }>('profile/me', { method: 'GET' });
        if (me.ok) {
          enriched = {
            ...enriched,
            handle: me.data.handle ?? null,
            hasHandle: Boolean(me.data.handle),
            hasProfile: true,
            stage: me.data.handle ? 'READY' : 'NEEDS_ONBOARDING',
          };
        }
      }
      if (lastAccountIdRef.current && lastAccountIdRef.current !== enriched.accountId) {
        clearAccountQueryCache();
      }
      lastAccountIdRef.current = enriched.accountId;
      setAccount(enriched);
      actorRef.current?.send({ type: 'SYNC_ACCOUNT', account: enriched });
      setLoading(false);
      return enriched;
    }
    if (lastAccountIdRef.current) {
      clearAccountQueryCache();
      lastAccountIdRef.current = null;
    }
    setAccount(null);
    actorRef.current?.send({ type: 'SYNC_ACCOUNT', account: null });
    setLoading(false);
    return null;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const clearLocal = useCallback(() => {
    clearAccountQueryCache();
    lastAccountIdRef.current = null;
    setAccount(null);
    actorRef.current?.send({ type: 'SIGN_OUT' });
  }, []);

  const signOut = useCallback(async () => {
    let providerLogoutUrl: string | null = null;
    const ok = await logoutSessions(async () => {
      if (!account) return true;
      const deviceId = account.sessions?.find((s) => s.isCurrent)?.deviceId ?? 'registration';
      const res = await apiFetch('auth/session/revoke', {
        method: 'POST', body: { deviceId }, headers: { 'x-mf-current-device': '1' },
      });
      return res.ok || res.status === 401;
    }, async () => {
      const res = await fetch('/api/auth/oidc/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
      if (res?.ok && oidcUser) {
        const data = await res.json();
        providerLogoutUrl = typeof data.logoutUrl === 'string' ? data.logoutUrl : null;
      }
      return res?.ok === true;
    });
    if (ok) {
      clearAccountQueryCache();
      lastAccountIdRef.current = null;
      setAccount(null);
      setOidcUser(null);
      actorRef.current?.send({ type: 'SIGN_OUT' });
      // Finish provider logout too; clearing only app cookies leaves its SSO
      // account active. The URL is generated by our same-origin logout route.
      if (typeof window !== 'undefined') window.location.replace(providerLogoutUrl ?? '/login');
    }
    return ok;
  }, [account, oidcUser]);

  const signOutOidc = useCallback(async () => {
    await signOut();
  }, [signOut]);

  return (
    <AuthContext.Provider
      value={{
        account,
        oidcUser,
        stage,
        handle,
        hasHandle,
        hasProfile,
        loading,
        refresh,
        clearLocal,
        signOut,
        signOutOidc,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
