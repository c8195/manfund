'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createActor } from 'xstate';
import { apiFetch } from './api';
import { clearAccountQueryCache, getBrowserQueryClient, QueryProvider } from '../components/query-provider';
import { logoutSessions } from './logout-session';
import { RealtimeClient, type RealtimeEventEnvelope, type RealtimeStatus } from './realtime-client';
import { createRefreshGuard } from './session-refresh.mjs';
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

export interface SessionBroadcastMessage {
  type: 'session-changed' | 'account-switched' | 'cache-invalidate' | 'sign-out-pending' | 'partial-logout';
  accountId: string | null;
  queryKeys?: string[][];
  stage?: 'revoke' | 'cookies';
  dbRevoked?: boolean;
}

export function broadcastCacheInvalidation(
  accountId: string,
  queryKeys: readonly (readonly unknown[])[],
): void {
  if (typeof BroadcastChannel === 'undefined' || !accountId || queryKeys.length === 0) return;
  const normalizedKeys = queryKeys
    .filter((qk) => Array.isArray(qk) && qk.length > 0)
    .map((qk) => qk.map((part) => String(part)));
  if (normalizedKeys.length === 0) return;
  const ch = new BroadcastChannel('manfund-session');
  try {
    const payload: SessionBroadcastMessage = {
      type: 'cache-invalidate',
      accountId,
      queryKeys: normalizedKeys,
    };
    ch.postMessage(payload);
  } finally {
    ch.close();
  }
}

export interface PartialLogoutState {
  stage: 'revoke' | 'cookies';
  dbRevoked: boolean;
}

interface AuthContextValue {
  account: AuthAccount | null;
  oidcUser: OidcUser | null;
  stage: AccountStage;
  handle: string | null;
  hasHandle: boolean;
  hasProfile: boolean;
  loading: boolean;
  authUnavailable: boolean;
  partialLogout: PartialLogoutState | null;
  realtimeConnectionId: string | null;
  realtimeStatus: RealtimeStatus;
  sendTyping: (channelId: string, isTyping: boolean, rootPostId?: string | null) => Promise<void>;
  addRealtimeListener: (fn: (env: RealtimeEventEnvelope) => void) => () => void;
  broadcastCacheInvalidation: (queryKeys: readonly (readonly unknown[])[]) => void;
  refresh: () => Promise<AuthAccount | null>;
  clearLocal: () => void;
  signOut: () => Promise<boolean>;
  retrySignOut: () => Promise<boolean>;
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
  authUnavailable: false,
  partialLogout: null,
  realtimeConnectionId: null,
  realtimeStatus: 'idle',
  sendTyping: async () => {},
  addRealtimeListener: () => () => {},
  broadcastCacheInvalidation: () => {},
  refresh: async () => null,
  clearLocal: () => {},
  signOut: async () => false,
  retrySignOut: async () => false,
  signOutOidc: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const actorRef = useRef<ReturnType<typeof createActor<typeof onboardingMachine>> | null>(null);
  const lastAccountIdRef = useRef<string | null>(null);
  const refreshGuard = useRef(createRefreshGuard());
  const sessionChannel = useRef<BroadcastChannel | null>(null);
  const realtimeClientRef = useRef<RealtimeClient | null>(null);
  const realtimeListenersRef = useRef<Set<(env: RealtimeEventEnvelope) => void>>(new Set());
  const partialLogoutRef = useRef<PartialLogoutState | null>(null);
  const dbRevokedRef = useRef(false);
  const hadOidcUserRef = useRef(false);
  const oidcUserRef = useRef<OidcUser | null>(null);
  const signingOutRef = useRef(false);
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
  const [authUnavailable, setAuthUnavailable] = useState(false);
  const [partialLogout, setPartialLogoutState] = useState<PartialLogoutState | null>(null);
  const [realtimeConnectionId, setRealtimeConnectionId] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('idle');

  const setPartialLogout = useCallback((next: PartialLogoutState | null) => {
    partialLogoutRef.current = next;
    setPartialLogoutState(next);
  }, []);

  useEffect(() => {
    oidcUserRef.current = oidcUser;
  }, [oidcUser]);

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
    if (partialLogoutRef.current !== null || signingOutRef.current) return null;
    const request = refreshGuard.current.begin();
    const [res, oidcRes] = await Promise.all([
      apiFetch<AuthAccount>('auth/me', {
        method: 'GET',
        requiredFields: ['accountId'],
        validate: (d) =>
          typeof (d as { accountId?: unknown })?.accountId === 'string' &&
          (d as { accountId: string }).accountId.trim().length > 0
            ? true
            : { ok: false, error: 'INVALID_RESPONSE_SHAPE', issues: ['invalid:accountId'] },
      }),
      fetch('/api/auth/oidc/me', { cache: 'no-store', credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { authenticated: false, user: null }))
        .catch(() => ({ authenticated: false, user: null })),
    ]);
    if (!refreshGuard.current.isCurrent(request)) return null;
    if (!res.ok && res.status !== 401 && res.status !== 403) {
      setAuthUnavailable(true);
      setLoading(false);
      return null;
    }
    setAuthUnavailable(false);
    if (res.ok && res.data?.accountId) {
      let enriched: AuthAccount = res.data;
      // Fallback compatibility if connected to an older API revision lacking stage metadata.
      if (
        enriched.stage === undefined &&
        enriched.status === 'CONTACTS_VERIFIED' &&
        enriched.ageEligible
      ) {
        const me = await apiFetch<{ handle?: string | null }>('profile/me', { method: 'GET' });
        if (!refreshGuard.current.isCurrent(request)) return null;
        if (me.ok) {
          enriched = {
            ...enriched,
            handle: me.data.handle ?? null,
            hasHandle: Boolean(me.data.handle),
            hasProfile: true,
            stage: me.data.handle ? 'READY' : 'NEEDS_ONBOARDING',
          };
        } else if (me.status === 404) {
          enriched = {
            ...enriched,
            hasProfile: false,
            stage: enriched.hasHandle || enriched.handle ? 'NEEDS_PROFILE' : 'NEEDS_ONBOARDING',
          };
        } else if (me.status === 401) {
          setOidcUser(null);
          if (lastAccountIdRef.current) {
            clearAccountQueryCache();
            lastAccountIdRef.current = null;
            const msg: SessionBroadcastMessage = { type: 'session-changed', accountId: null };
            sessionChannel.current?.postMessage(msg);
          }
          setAccount(null);
          actorRef.current?.send({ type: 'SYNC_ACCOUNT', account: null });
          setLoading(false);
          return null;
        } else {
          // Never regress a verified account into onboarding/profile creation when profile read is unavailable.
          setAuthUnavailable(true);
          setLoading(false);
          return null;
        }
      }
      if (!refreshGuard.current.isCurrent(request)) return null;
      setPartialLogout(null);
      dbRevokedRef.current = false;
      hadOidcUserRef.current = false;
      setOidcUser(oidcRes?.authenticated && oidcRes.user ? (oidcRes.user as OidcUser) : null);
      const previousAccountId = lastAccountIdRef.current;
      if (previousAccountId && previousAccountId !== enriched.accountId) {
        clearAccountQueryCache();
      }
      const changedAccount = previousAccountId !== enriched.accountId;
      lastAccountIdRef.current = enriched.accountId;
      if (changedAccount) {
        const msg: SessionBroadcastMessage = {
          type: previousAccountId ? 'account-switched' : 'session-changed',
          accountId: enriched.accountId,
        };
        sessionChannel.current?.postMessage(msg);
      }
      setAccount(previous => JSON.stringify(previous) === JSON.stringify(enriched) ? previous : enriched);
      actorRef.current?.send({ type: 'SYNC_ACCOUNT', account: enriched });
      setLoading(false);
      return enriched;
    }
    setOidcUser(null);
    if (lastAccountIdRef.current) {
      clearAccountQueryCache();
      lastAccountIdRef.current = null;
      const msg: SessionBroadcastMessage = { type: 'session-changed', accountId: null };
      sessionChannel.current?.postMessage(msg);
    }
    setAccount(null);
    actorRef.current?.send({ type: 'SYNC_ACCOUNT', account: null });
    setLoading(false);
    return null;
  }, [setPartialLogout]);

  useEffect(() => {
    void refresh();
    const recheck = () => {
      if (partialLogoutRef.current !== null || signingOutRef.current) return;
      void refresh();
    };
    const visible = () => { if (document.visibilityState === 'visible') recheck(); };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('manfund-session') : null;
    sessionChannel.current = channel;
    if (channel) {
      channel.onmessage = (event: MessageEvent<unknown>) => {
        const raw = event.data;
        if (typeof raw === 'string') {
          if (raw === 'session-changed') recheck();
          return;
        }
        if (!raw || typeof raw !== 'object') {
          recheck();
          return;
        }
        const msg = raw as Partial<SessionBroadcastMessage>;
        if (msg.type === 'cache-invalidate') {
          if (
            typeof msg.accountId === 'string' &&
            msg.accountId === lastAccountIdRef.current &&
            Array.isArray(msg.queryKeys)
          ) {
            const qc = getBrowserQueryClient();
            if (qc) {
              for (const queryKey of msg.queryKeys) {
                if (Array.isArray(queryKey) && queryKey.length > 0) {
                  void qc.invalidateQueries({ queryKey });
                }
              }
            }
          }
          return;
        }
        if (msg.type === 'sign-out-pending') {
          if (oidcUserRef.current) hadOidcUserRef.current = true;
          refreshGuard.current.invalidate();
          realtimeClientRef.current?.disconnect();
          realtimeClientRef.current = null;
          setRealtimeConnectionId(null);
          setRealtimeStatus('idle');
          clearAccountQueryCache();
          lastAccountIdRef.current = null;
          setAccount(null);
          setOidcUser(null);
          setAuthUnavailable(false);
          actorRef.current?.send({ type: 'SIGN_OUT' });
          return;
        }
        if (msg.type === 'partial-logout') {
          if (oidcUserRef.current) hadOidcUserRef.current = true;
          refreshGuard.current.invalidate();
          realtimeClientRef.current?.disconnect();
          realtimeClientRef.current = null;
          setRealtimeConnectionId(null);
          setRealtimeStatus('idle');
          clearAccountQueryCache();
          lastAccountIdRef.current = null;
          setAccount(null);
          setOidcUser(null);
          setAuthUnavailable(false);
          const nextStage: 'revoke' | 'cookies' = msg.stage === 'cookies' ? 'cookies' : 'revoke';
          const nextDbRevoked = Boolean(msg.dbRevoked);
          dbRevokedRef.current = nextDbRevoked;
          setPartialLogout({ stage: nextStage, dbRevoked: nextDbRevoked });
          actorRef.current?.send({ type: 'SIGN_OUT' });
          return;
        }
        if (msg.type === 'session-changed' || msg.type === 'account-switched') {
          if (msg.type === 'session-changed' && msg.accountId === null && partialLogoutRef.current !== null) {
            // A sibling tab completed sign-out revocation; clear local partial-logout lock and re-sync.
            setPartialLogout(null);
            dbRevokedRef.current = false;
            hadOidcUserRef.current = false;
          }
          if ((msg.accountId ?? null) !== lastAccountIdRef.current) {
            clearAccountQueryCache();
          }
          recheck();
          return;
        }
        recheck();
      };
    }
    window.addEventListener('focus', recheck);
    window.addEventListener('online', recheck);
    document.addEventListener('visibilitychange', visible);
    return () => {
      refreshGuard.current.invalidate();
      channel?.close();
      sessionChannel.current = null;
      window.removeEventListener('focus', recheck);
      window.removeEventListener('online', recheck);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);

  useEffect(() => {
    realtimeClientRef.current?.disconnect();
    realtimeClientRef.current = null;
    if (typeof window === 'undefined' || !account?.accountId || stage !== 'READY') {
      setRealtimeConnectionId(null);
      setRealtimeStatus('idle');
      return;
    }
    const client = new RealtimeClient({
      invalidationDebounceMs: 250,
      queryClient: {
        invalidateQueries: (filters) => getBrowserQueryClient()?.invalidateQueries(filters),
      },
      onStatusChange: (nextStatus) => {
        setRealtimeStatus(nextStatus);
        setRealtimeConnectionId(client.getConnectionId());
      },
      onEvent: (env) => {
        if (env.event === 'connected') {
          setRealtimeConnectionId(client.getConnectionId());
        }
        for (const listener of realtimeListenersRef.current) {
          try {
            listener(env);
          } catch {
            // Never allow listener errors to disrupt realtime stream
          }
        }
      },
      onSessionRevoked: () => {
        void refresh();
      },
    });
    realtimeClientRef.current = client;
    void client.connect();
    return () => {
      client.disconnect();
      if (realtimeClientRef.current === client) {
        realtimeClientRef.current = null;
      }
      setRealtimeConnectionId(null);
      setRealtimeStatus('idle');
    };
  }, [account?.accountId, stage, refresh]);

  const addRealtimeListener = useCallback((fn: (env: RealtimeEventEnvelope) => void) => {
    realtimeListenersRef.current.add(fn);
    return () => {
      realtimeListenersRef.current.delete(fn);
    };
  }, []);

  const sendTyping = useCallback(async (channelId: string, isTyping: boolean, rootPostId?: string | null) => {
    if (!channelId) return;
    if (realtimeClientRef.current) {
      await realtimeClientRef.current.sendTyping(channelId, isTyping, rootPostId);
      return;
    }
    await apiFetch('community/channels/typing', {
      method: 'POST',
      body: { channelId, rootPostId: rootPostId ?? null, isTyping: Boolean(isTyping) },
    });
  }, []);

  const broadcastInvalidation = useCallback((queryKeys: readonly (readonly unknown[])[]) => {
    const accountId = lastAccountIdRef.current;
    if (!accountId || queryKeys.length === 0) return;
    const normalizedKeys = queryKeys
      .filter((qk) => Array.isArray(qk) && qk.length > 0)
      .map((qk) => qk.map((part) => String(part)));
    if (normalizedKeys.length === 0) return;
    const msg: SessionBroadcastMessage = {
      type: 'cache-invalidate',
      accountId,
      queryKeys: normalizedKeys,
    };
    if (sessionChannel.current) {
      sessionChannel.current.postMessage(msg);
      return;
    }
    broadcastCacheInvalidation(accountId, normalizedKeys);
  }, []);

  const clearLocal = useCallback(() => {
    realtimeClientRef.current?.disconnect();
    realtimeClientRef.current = null;
    setRealtimeConnectionId(null);
    setRealtimeStatus('idle');
    refreshGuard.current.invalidate();
    clearAccountQueryCache();
    lastAccountIdRef.current = null;
    dbRevokedRef.current = false;
    hadOidcUserRef.current = false;
    setPartialLogout(null);
    setAccount(null);
    setOidcUser(null);
    actorRef.current?.send({ type: 'SIGN_OUT' });
  }, [setPartialLogout]);

  const signOut = useCallback(async () => {
    if (signingOutRef.current) return false;
    signingOutRef.current = true;
    const hadOidc = hadOidcUserRef.current || Boolean(oidcUser);
    const shouldRevokeDb = !dbRevokedRef.current && (Boolean(account) || partialLogoutRef.current !== null);
    hadOidcUserRef.current = hadOidc;

    // Invalidate in-flight refreshes and hide stale private state immediately, even if logout is partial.
    refreshGuard.current.invalidate();
    realtimeClientRef.current?.disconnect();
    realtimeClientRef.current = null;
    setRealtimeConnectionId(null);
    setRealtimeStatus('idle');
    clearAccountQueryCache();
    lastAccountIdRef.current = null;
    setAccount(null);
    setOidcUser(null);
    setAuthUnavailable(false);
    actorRef.current?.send({ type: 'SIGN_OUT' });
    sessionChannel.current?.postMessage({ type: 'sign-out-pending', accountId: null } satisfies SessionBroadcastMessage);

    let providerLogoutUrl: string | null = null;
    let revokeFailed = false;
    let cookieClearError: string | null = null;
    try {
      const ok = await logoutSessions(async () => {
        if (!shouldRevokeDb) return true;
        const res = await apiFetch('auth/session/revoke', {
          method: 'POST',
          body: { current: true },
        });
        if (res.ok || res.status === 401) {
          dbRevokedRef.current = true;
          return true;
        }
        revokeFailed = true;
        return false;
      }, async () => {
        const res = await fetch('/api/auth/oidc/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => null);
        if (!res) return false;
        const data = (await res.json().catch(() => ({}))) as {
          cleared?: boolean;
          dbRevoked?: boolean;
          error?: string;
          logoutUrl?: string;
        };
        if (res.ok && data.cleared !== false) {
          if (hadOidc) {
            providerLogoutUrl = typeof data.logoutUrl === 'string' ? data.logoutUrl : null;
          }
          return true;
        }
        cookieClearError = typeof data.error === 'string' ? data.error : null;
        return false;
      });
      if (ok) {
        setPartialLogout(null);
        dbRevokedRef.current = false;
        hadOidcUserRef.current = false;
        sessionChannel.current?.postMessage({ type: 'session-changed', accountId: null } satisfies SessionBroadcastMessage);
        // Finish provider logout too; clearing only app cookies leaves its SSO
        // account active. The URL is generated by our same-origin logout route.
        if (typeof window !== 'undefined') window.location.replace(providerLogoutUrl ?? '/login');
        return true;
      }
      if (revokeFailed || cookieClearError === 'SESSION_REVOKE_FAILED') {
        dbRevokedRef.current = false;
        const nextState: PartialLogoutState = { stage: 'revoke', dbRevoked: false };
        setPartialLogout(nextState);
        sessionChannel.current?.postMessage({
          type: 'partial-logout',
          accountId: null,
          stage: nextState.stage,
          dbRevoked: nextState.dbRevoked,
        } satisfies SessionBroadcastMessage);
      } else {
        const nextState: PartialLogoutState = { stage: 'cookies', dbRevoked: dbRevokedRef.current };
        setPartialLogout(nextState);
        sessionChannel.current?.postMessage({
          type: 'partial-logout',
          accountId: null,
          stage: nextState.stage,
          dbRevoked: nextState.dbRevoked,
        } satisfies SessionBroadcastMessage);
      }
      return false;
    } finally {
      signingOutRef.current = false;
    }
  }, [account, oidcUser, setPartialLogout]);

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
        authUnavailable,
        partialLogout,
        realtimeConnectionId,
        realtimeStatus,
        sendTyping,
        addRealtimeListener,
        broadcastCacheInvalidation: broadcastInvalidation,
        refresh,
        clearLocal,
        signOut,
        retrySignOut: signOut,
        signOutOidc,
      }}
    >
      <QueryProvider accountKey={account?.accountId ?? 'signed-out'}>
        {children}
      </QueryProvider>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
