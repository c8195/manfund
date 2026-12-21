'use client';

import { ShieldCheck } from 'lucide-react';

export function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.11A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.59H1.28a12 12 0 0 0 0 10.82l4.01-3.11z" />
      <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.59l4.01 3.11C6.23 6.86 8.88 4.75 12 4.75z" />
    </svg>
  );
}

export function SocialAuthButtons({ mode = 'signin', next }: { mode?: 'signin' | 'signup'; next?: string }) {
  const suffix = next ? '&next=' + encodeURIComponent(next) : '';
  const googleLabel = mode === 'signup' ? 'Sign up with Google' : 'Continue with Google';
  const keycloakLabel =
    mode === 'signup'
      ? 'Continue with Keycloak (Social / Email / TOTP MFA)'
      : 'Sign in with Keycloak (Password / TOTP MFA / Social)';

  return (
    <div className="mf-stack-sm">
      <a
        href={'/api/auth/oidc/start?provider=google'+suffix}
        className="mf-btn mf-btn-secondary"
        style={{ width: '100%', justifyContent: 'center', fontWeight: 600 }}
      >
        <GoogleMark />
        <span>{googleLabel}</span>
      </a>
      <a
        href={'/api/auth/oidc/start?provider=keycloak'+suffix}
        className="mf-btn mf-btn-primary"
        style={{ width: '100%', justifyContent: 'center' }}
      >
        <ShieldCheck size={17} />
        <span>{keycloakLabel}</span>
      </a>
      <p className="mf-hint" style={{ margin: '0.15rem 0 0', textAlign: 'center' }}>
        Secured with OAuth 2.0 + PKCE (S256). Private details are never shared without your consent.
      </p>
    </div>
  );
}
