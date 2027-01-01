import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { resolveTrustedPublicOrigin } from '../../../packages/platform/service-discovery.mjs';
import './design-system.css';
import { AppShell } from '../components/app-shell';
import { ThemeProvider } from '../components/theme-provider';
import { ToastProvider } from '../components/toast-provider';
import { AuthProvider } from '../lib/auth-context';
import { I18nProvider } from '../lib/i18n';
import { THEME_INIT_SCRIPT } from '../lib/theme';

export async function generateMetadata(): Promise<Metadata> {
  const metadataBase = new URL(resolveTrustedPublicOrigin());
  return {
    metadataBase,
    title: 'MAN-FUND — Film Crew & Creator Platform',
    description: 'Local synthetic B03/B04 workspace for verified film crew accounts, 11-department craft profiles, safe portfolio quarantine, and public shareable cards.',
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Force per-request dynamic rendering so Next.js injects the proxy.ts CSP nonce on every HTML response.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <script nonce={nonce}>{THEME_INIT_SCRIPT}</script>
      </head>
      <body>
        <I18nProvider>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <AppShell>{children}</AppShell>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
