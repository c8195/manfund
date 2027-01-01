import type { Metadata } from 'next';
import { resolveServiceUrl } from '../../../../../packages/platform/service-discovery.mjs';
import { PostThreadClient } from './post-thread-client';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PublicPostMeta {
  id: string;
  title?: string | null;
  body?: string | null;
  contentWarning?: string | null;
  visibility?: string | null;
  authorHandle?: string | null;
  authorStageName?: string | null;
  attachments?: Array<{
    attachmentKind?: string;
    url?: string | null;
    mediaId?: string | null;
    scanStatus?: string | null;
  }>;
}

function resolveSafeImageUrl(post: PublicPostMeta): string | null {
  if (!Array.isArray(post.attachments)) return null;
  for (const att of post.attachments) {
    if (att?.attachmentKind !== 'IMAGE') continue;
    if (att.url && /^https:\/\//i.test(att.url)) {
      return att.url;
    }
    if (att.mediaId && UUID_RE.test(att.mediaId) && att.scanStatus === 'CLEARED') {
      return `/api/proxy/media/preview?mediaId=${encodeURIComponent(att.mediaId)}`;
    }
  }
  return null;
}

async function fetchPublicPostMeta(id: string): Promise<PublicPostMeta | null> {
  if (!UUID_RE.test(id)) return null;
  let postUrl: string;
  try {
    postUrl = resolveServiceUrl('api', { path: '/api/v1/community/feed/post' });
  } catch {
    return null;
  }
  try {
    const res = await fetch(
      `${postUrl}?postId=${encodeURIComponent(id)}&includeParents=0`,
      { cache: 'no-store', signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { anchor?: PublicPostMeta };
    const anchor = data?.anchor;
    if (!anchor) return null;
    if (anchor.visibility !== 'PUBLIC') return null;
    return anchor;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const post = await fetchPublicPostMeta(id);
  if (!post) {
    return {
      title: 'Post — MAN-FUND',
      description: 'Community post thread on MAN-FUND.',
    };
  }

  const authorLabel = post.authorStageName || (post.authorHandle ? `@${post.authorHandle}` : 'Creator');
  const headline = (post.title || '').trim();
  const title = headline ? `${headline} — ${authorLabel} | MAN-FUND` : `${authorLabel} on MAN-FUND`;
  const contentWarning = (post.contentWarning || '').replace(/\s+/g, ' ').trim();
  const rawBody = (post.body || '').replace(/\s+/g, ' ').trim();
  const description = contentWarning
    ? `Content notice: ${contentWarning.slice(0, 140)}`
    : rawBody
      ? rawBody.slice(0, 160)
      : `Read this post from ${authorLabel} on MAN-FUND.`;
  const ogImage = contentWarning ? null : resolveSafeImageUrl(post);

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'article',
      ...(ogImage ? { images: [{ url: ogImage }] } : {}),
    },
    twitter: {
      card: ogImage ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(ogImage ? { images: [ogImage] } : {}),
    },
  };
}

export default function PostThreadPage() {
  return <PostThreadClient />;
}
