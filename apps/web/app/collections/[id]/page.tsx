import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { resolveServiceUrl } from '../../../../../packages/platform/service-discovery.mjs';
import { resolveLocale, translate } from '../../../lib/i18n-catalog';
import { CollectionDetailClient } from './collection-detail-client';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const cleanId = decodeURIComponent(id || '').trim();
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get('mf_lang')?.value);
  const collectionLabel = translate(locale, 'collectionTitle');
  const query = UUID_RE.test(cleanId)
    ? `id=${encodeURIComponent(cleanId)}`
    : `slug=${encodeURIComponent(cleanId.toLowerCase())}`;

  try {
    const apiUrl = resolveServiceUrl('api', { path: '/api/v1/discovery/collections/detail' });
    // Public/unlisted check only (zero session cookies so private collections never leak metadata or og:image)
    const res = await fetch(
      `${apiUrl}?${query}`,
      { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        collection?: { id?: string; title?: string; description?: string; visibility?: string };
      };
      const col = json?.collection;
      if (col?.id && col?.title && (col.visibility === 'public' || col.visibility === 'unlisted')) {
        return {
          title: `${col.title} — ${collectionLabel} · MAN-FUND`,
          description: col.description || 'Curated collection on MAN-FUND.',
          openGraph: {
            title: col.title,
            description: col.description || 'Curated collection on MAN-FUND.',
            images: [
              {
                url: `/api/proxy/discovery/og-card?kind=collection&id=${encodeURIComponent(col.id)}`,
                width: 1200,
                height: 630,
                alt: `${col.title} OpenGraph card`,
              },
            ],
          },
        };
      }
    }
  } catch {
    // Fall back to generic metadata without openGraph.images on private/404/error
  }

  return {
    title: `${collectionLabel} — MAN-FUND`,
    description: 'Curated collection on MAN-FUND.',
  };
}

export default async function CollectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cleanId = decodeURIComponent(id || '').trim();
  return <CollectionDetailClient idOrSlug={cleanId} />;
}
