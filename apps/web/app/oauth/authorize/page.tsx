'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, ErrorBoundary, Field, Skeleton } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';

interface ConsentAppInfo {
  id: string;
  clientId: string;
  displayName: string;
  description: string;
  homepageUrl: string | null;
  redirectUris: string[];
  scopes: string[];
  isTrusted: boolean;
  isPublic: boolean;
  requirePkce: boolean;
  enabled: boolean;
}

interface ConsentInfoResponse {
  app: ConsentAppInfo;
  existingGrant: {
    id: string;
    grantedScopes: string[];
    createdAt: string;
    updatedAt: string;
  } | null;
}

const OAUTH_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    backToBots: string;
    deny: string;
    approve: string;
  }
> = {
  en: {
    eyebrow: 'OAuth2 Authorization · PKCE S256 Consent',
    heading: 'Authorize application',
    backToBots: 'Back to Bots & OAuth',
    deny: 'Deny',
    approve: 'Approve & issue code',
  },
  hi: {
    eyebrow: 'OAuth2 प्राधिकरण · PKCE S256 सहमति',
    heading: 'ऐप अधिकृत करें',
    backToBots: 'बॉट्स व OAuth पर लौटें',
    deny: 'अस्वीकार करें',
    approve: 'स्वीकृत करें व कोड जारी करें',
  },
  te: {
    eyebrow: 'OAuth2 అధికారం · PKCE S256 సమ్మతి',
    heading: 'యాప్‌కు అధికారం ఇవ్వండి',
    backToBots: 'బాట్స్ & OAuthకు తిరిగి వెళ్ళండి',
    deny: 'తిరస్కరించు',
    approve: 'ఆమోదించి కోడ్ జారీ చేయి',
  },
  ta: {
    eyebrow: 'OAuth2 அங்கீகாரம் · PKCE S256 ஒப்புதல்',
    heading: 'செயலிக்கு அனுமதி அளி',
    backToBots: 'பாட்கள் & OAuth பகுதிக்குத் திரும்பு',
    deny: 'மறு',
    approve: 'ஒப்புதல் அளித்து குறியீட்டை வழங்கு',
  },
};

function OAuthAuthorizeInner() {
  const { account, stage } = useAuth();
  const { locale, t } = useI18n();
  const c = OAUTH_COPY[locale];
  const searchParams = useSearchParams();
  const isReady = Boolean(account && stage === 'READY');

  const clientId = (searchParams.get('client_id') ?? searchParams.get('clientId') ?? '').trim();
  const redirectUri = (searchParams.get('redirect_uri') ?? searchParams.get('redirectUri') ?? '').trim();
  const rawScope = (searchParams.get('scope') ?? searchParams.get('scopes') ?? '').trim();
  const codeChallenge = (searchParams.get('code_challenge') ?? searchParams.get('codeChallenge') ?? '').trim();
  const codeChallengeMethod = (searchParams.get('code_challenge_method') ?? 'S256').trim();
  const stateParam = (searchParams.get('state') ?? '').trim();

  const requestedScopes = useMemo(() => {
    const parsed = rawScope.split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    return parsed.length > 0 ? Array.from(new Set(parsed)) : ['read'];
  }, [rawScope]);

  const [selectedScopes, setSelectedScopes] = useState<string[]>(requestedScopes);
  useEffect(() => {
    setSelectedScopes(requestedScopes);
  }, [requestedScopes]);

  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedAuth, setIssuedAuth] = useState<{
    code: string;
    state: string;
    redirectUri: string;
    scopes: string[];
    clientId: string;
  } | null>(null);

  // Interactive PKCE S256 Exchange & Userinfo verifier helper
  const [codeVerifier, setCodeVerifier] = useState('');
  const [exchangeResult, setExchangeResult] = useState<{
    accessToken: string;
    tokenType: string;
    expiresIn: number;
    scope: string;
    userinfo?: Record<string, unknown>;
  } | null>(null);

  useEffect(() => {
    if (!stateParam || typeof window === 'undefined') return;
    try {
      const saved = window.sessionStorage.getItem(`mf_pkce_${stateParam}`);
      if (saved) {
        const parsed = JSON.parse(saved) as { codeVerifier?: string };
        if (parsed.codeVerifier) setCodeVerifier(parsed.codeVerifier);
      }
    } catch {
      // Ignore storage errors
    }
  }, [stateParam]);

  const consentQuery = useQuery<ConsentInfoResponse>({
    queryKey: ['oauth-consent-info', account?.accountId ?? 'anon', clientId],
    enabled: isReady && Boolean(clientId),
    queryFn: async () => {
      const res = await apiFetch<ConsentInfoResponse>(
        `community/oauth/consent/info?clientId=${encodeURIComponent(clientId)}`,
      );
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data;
    },
  });

  async function handleApprove() {
    if (!clientId || !redirectUri || !codeChallenge) {
      setError('Missing required OAuth2 PKCE parameters (client_id, redirect_uri, code_challenge).');
      return;
    }
    setBusy(true);
    setError(null);
    setDenied(false);
    const res = await apiFetch<{
      code: string;
      state: string;
      redirectUri: string;
      scopes: string[];
      clientId: string;
    }>('community/oauth/authorize', {
      method: 'POST',
      body: {
        clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod,
        scopes: selectedScopes,
        state: stateParam,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setError(formatApiError(res.error, res.status));
      return;
    }
    setIssuedAuth(res.data);
  }

  async function handleExchangeAndUserinfo(e: React.FormEvent) {
    e.preventDefault();
    if (!issuedAuth || !codeVerifier.trim()) return;
    setBusy(true);
    setError(null);
    const tokenRes = await apiFetch<{
      accessToken: string;
      tokenType: string;
      expiresIn: number;
      scope: string;
    }>('community/oauth/token', {
      method: 'POST',
      body: {
        grantType: 'authorization_code',
        clientId: issuedAuth.clientId,
        code: issuedAuth.code,
        codeVerifier: codeVerifier.trim(),
        redirectUri: issuedAuth.redirectUri,
      },
    });
    if (!tokenRes.ok || !tokenRes.data?.accessToken) {
      setBusy(false);
      setError(formatApiError(tokenRes.error, tokenRes.status));
      return;
    }
    const uiRes = await apiFetch<Record<string, unknown>>('community/oauth/userinfo', {
      method: 'GET',
      headers: {
        authorization: `Bearer ${tokenRes.data.accessToken}`,
      },
    });
    setBusy(false);
    setExchangeResult({
      accessToken: tokenRes.data.accessToken,
      tokenType: tokenRes.data.tokenType ?? 'Bearer',
      expiresIn: tokenRes.data.expiresIn ?? 3600,
      scope: tokenRes.data.scope ?? issuedAuth.scopes.join(' '),
      userinfo: uiRes.ok ? uiRes.data : undefined,
    });
  }

  if (!isReady) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 560, margin: '2rem auto' }}>
        <p className="mf-muted" style={{ margin: 0 }}>Sign in to review and authorize this OAuth2 PKCE request.</p>
        <div>
          <Link href="/login" className="mf-btn mf-btn-primary mf-btn-sm">Sign in</Link>
        </div>
      </div>
    );
  }

  if (!clientId) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '2rem auto' }}>
        <Alert tone="warning">
          No <code>client_id</code> provided in the authorization URL. Launch consent from an app in{' '}
          <Link href="/bots">Bots &amp; OAuth</Link>.
        </Alert>
      </div>
    );
  }

  const app = consentQuery.data?.app;
  const existingGrant = consentQuery.data?.existingGrant;
  const redirectValid = Boolean(app && app.redirectUris.includes(redirectUri));

  return (
    <ErrorBoundary>
    <div style={{ maxWidth: 720, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head" style={{ marginBottom: '0.5rem' }}>
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
        </div>
        <Link href="/bots" className="mf-btn mf-btn-secondary mf-btn-sm">{c.backToBots}</Link>
      </div>

      {consentQuery.error && <Alert tone="danger">{consentQuery.error.message}</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}

      {denied && (
        <Alert tone="info">
          Authorization denied. No authorization code or access token was issued.
        </Alert>
      )}

      {app && (
        <section className="mf-card mf-stack" data-testid="oauth-consent-card">
          <div className="mf-row-between">
            <div>
              <h2 className="mf-h2" data-testid="oauth-app-title">{app.displayName}</h2>
              <div className="mf-hint mf-mono">client_id: {app.clientId}</div>
            </div>
            <div className="mf-row" style={{ gap: '0.35rem' }}>
              <Badge tone="info">PKCE {codeChallengeMethod}</Badge>
              {existingGrant && <Badge tone="success">Previously granted</Badge>}
            </div>
          </div>

          {app.description && <p style={{ margin: 0, color: 'var(--mf-ink-soft)' }}>{app.description}</p>}

          <div className="mf-card-subtle mf-stack-sm">
            <div className="mf-row-between">
              <span className="mf-label">Redirect URI</span>
              <Badge tone={redirectValid ? 'success' : 'danger'}>
                {redirectValid ? 'Registered match' : 'Unregistered URI'}
              </Badge>
            </div>
            <code className="mf-mono" data-testid="oauth-redirect-uri" style={{ overflowWrap: 'anywhere' }}>
              {redirectUri || '(none)'}
            </code>
          </div>

          <div className="mf-card-subtle mf-stack-sm">
            <div className="mf-row-between">
              <span className="mf-label">PKCE S256 Code Challenge</span>
              <Badge tone={codeChallengeMethod === 'S256' && codeChallenge.length >= 43 ? 'success' : 'danger'}>
                {codeChallengeMethod}
              </Badge>
            </div>
            <code className="mf-mono" style={{ fontSize: '0.8rem', overflowWrap: 'anywhere' }}>
              {codeChallenge || '(missing)'}
            </code>
          </div>

          <fieldset style={{ border: 'none', margin: 0, padding: 0 }}>
            <legend className="mf-label" style={{ marginBottom: '0.4rem' }}>Requested scopes</legend>
            <div className="mf-stack-sm" style={{ gap: '0.35rem' }}>
              {requestedScopes.map((sc) => {
                const allowedByApp = app.scopes.includes(sc);
                const checked = selectedScopes.includes(sc);
                return (
                  <label
                    key={sc}
                    htmlFor={`consent-scope-${sc}`}
                    className="mf-card-subtle mf-row-between"
                    style={{ padding: '0.5rem 0.75rem', cursor: allowedByApp ? 'pointer' : 'not-allowed' }}
                  >
                    <span className="mf-row" style={{ gap: '0.45rem' }}>
                      <input
                        id={`consent-scope-${sc}`}
                        type="checkbox"
                        checked={checked}
                        disabled={!allowedByApp || Boolean(issuedAuth)}
                        onChange={(e) => {
                          setSelectedScopes((prev) =>
                            e.target.checked ? [...prev, sc] : prev.filter((x) => x !== sc),
                          );
                        }}
                      />
                      <strong>{sc}</strong>
                    </span>
                    <Badge tone={allowedByApp ? 'info' : 'danger'}>
                      {allowedByApp ? 'App permitted' : 'Not registered'}
                    </Badge>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {!issuedAuth && (
            <div className="mf-row" style={{ justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-secondary"
                data-testid="oauth-deny-btn"
                disabled={busy}
                onClick={() => setDenied(true)}
              >
                <XCircle size={15} aria-hidden="true" />
                <span>{c.deny}</span>
              </button>
              <button
                type="button"
                className="mf-btn mf-btn-primary"
                data-testid="oauth-approve-btn"
                disabled={busy || !redirectValid || selectedScopes.length === 0 || codeChallengeMethod !== 'S256' || codeChallenge.length < 43}
                onClick={() => void handleApprove()}
              >
                <ShieldCheck size={15} aria-hidden="true" />
                <span>{busy ? t('loading') : c.approve}</span>
              </button>
            </div>
          )}
        </section>
      )}

      {issuedAuth && (
        <section className="mf-card mf-stack" data-testid="oauth-pkce-exchange-panel">
          <div className="mf-row" style={{ gap: '0.45rem' }}>
            <CheckCircle2 size={18} color="var(--mf-primary)" aria-hidden="true" />
            <h2 className="mf-h2" style={{ margin: 0 }}>Authorization code issued</h2>
          </div>

          <div className="mf-card-subtle mf-stack-sm">
            <div className="mf-row-between">
              <span className="mf-label">Single-use authorization code</span>
              <Badge tone="success">Expires in 5m</Badge>
            </div>
            <code className="mf-mono" data-testid="oauth-auth-code" style={{ overflowWrap: 'anywhere' }}>
              {issuedAuth.code}
            </code>
            {issuedAuth.state && (
              <div className="mf-hint mf-mono">state: {issuedAuth.state}</div>
            )}
            <div className="mf-hint">Approved scopes: {issuedAuth.scopes.join(', ')}</div>
          </div>

          <form className="mf-stack-sm" onSubmit={(e) => void handleExchangeAndUserinfo(e)}>
            <Field
              htmlFor="pkce-code-verifier"
              label="Verify PKCE S256 token exchange & userinfo (optional interactive check)"
              hint="Enter the PKCE code_verifier matching the S256 code_challenge above."
            >
              <div className="mf-row" style={{ gap: '0.5rem' }}>
                <input
                  id="pkce-code-verifier"
                  className="mf-input mf-mono"
                  style={{ flex: 1 }}
                  value={codeVerifier}
                  onChange={(e) => setCodeVerifier(e.target.value)}
                  placeholder="code_verifier (43–128 chars)"
                />
                <button
                  type="submit"
                  className="mf-btn mf-btn-primary mf-btn-sm"
                  data-testid="oauth-exchange-btn"
                  disabled={busy || codeVerifier.trim().length < 43}
                >
                  <KeyRound size={14} aria-hidden="true" />
                  <span>Exchange &amp; fetch userinfo</span>
                </button>
              </div>
            </Field>
          </form>

          {exchangeResult && (
            <div className="mf-card-subtle mf-stack-sm" data-testid="oauth-exchange-result">
              <div className="mf-row-between">
                <Badge tone="success">Bearer Token Issued</Badge>
                <span className="mf-hint">scope: {exchangeResult.scope}</span>
              </div>
              {exchangeResult.userinfo && (
                <div className="mf-hint mf-mono" style={{ overflowWrap: 'anywhere' }}>
                  userinfo: {JSON.stringify(exchangeResult.userinfo)}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
    </ErrorBoundary>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense fallback={<div className="mf-card"><Skeleton count={3} label="Loading authorization request…" /></div>}>
      <OAuthAuthorizeInner />
    </Suspense>
  );
}
