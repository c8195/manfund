import type { Metadata } from 'next';
import './design-system.css';
import { AppShell } from '../components/app-shell';
import { QueryProvider } from '../components/query-provider';
import { AuthProvider } from '../lib/auth-context';
import { I18nProvider } from '../lib/i18n';

export const metadata: Metadata = {
  title: 'MAN-FUND — Film Crew & Creator Platform',
  description: 'Local synthetic B03/B04 workspace for verified film crew accounts, 11-department craft profiles, safe portfolio quarantine, and public shareable cards.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <I18nProvider>
          <QueryProvider>
            <AuthProvider>
              <AppShell>{children}</AppShell>
            </AuthProvider>
          </QueryProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
