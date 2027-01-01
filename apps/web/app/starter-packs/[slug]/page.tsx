import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { resolveServiceUrl } from '../../../../../packages/platform/service-discovery.mjs';
import { resolveLocale, translate } from '../../../lib/i18n-catalog';
import { StarterPackDetailClient } from './starter-pack-detail-client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const cleanSlug = decodeURIComponent(slug || '').trim().toLowerCase();
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get('mf_lang')?.value);
  const packTitle = translate(locale, 'starterPackTitle');

  try {
    const detailUrl = resolveServiceUrl('api', { path: '/api/v1/discovery/starter-packs/detail' });
    // Public metadata check without session cookies
    const res = await fetch(
      `${detailUrl}?slug=${encodeURIComponent(cleanSlug)}`,
      { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        starterPack?: { slug?: string; title?: string; description?: string };
      };
      const pack = json?.starterPack;
      if (pack?.title && pack?.slug) {
        return {
          title: `${pack.title} — ${packTitle} · MAN-FUND`,
          description: pack.description || 'Curated creator starter pack on MAN-FUND.',
          openGraph: {
            title: pack.title,
            description: pack.description || 'Curated creator starter pack on MAN-FUND.',
            images: [
              {
                url: `/api/proxy/discovery/og-card?kind=starter_pack&slug=${encodeURIComponent(pack.slug)}`,
                width: 1200,
                height: 630,
                alt: `${pack.title} OpenGraph card`,
              },
            ],
          },
        };
      }
    }
  } catch {
    // Fall back to generic metadata without openGraph.images when unavailable or non-public
  }

  return {
    title: `${packTitle} — MAN-FUND`,
    description: 'Curated creator starter pack on MAN-FUND.',
  };
}

export default async function StarterPackDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const cleanSlug = decodeURIComponent(slug || '').trim().toLowerCase();
  return <StarterPackDetailClient slug={cleanSlug} />;
}
