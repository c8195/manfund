import { ExternalLink, MessageCircle, Repeat2, Heart } from 'lucide-react';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { resolveServiceUrl } from '../../../../../../packages/platform/service-discovery.mjs';
import { Badge } from '../../../../components/ui';
import { resolveLocale, translate, type Locale } from '../../../../lib/i18n-catalog';

export const dynamic = 'force-dynamic';

interface PublicEmbedPost {
  id: string;
  authorHandle: string | null;
  authorStageName: string | null;
  title: string;
  body: string;
  visibility: string;
  contentWarning: string;
  tags: string[];
  hashtags: string[];
  likeCount: number;
  repostCount: number;
  replyCount: number;
  createdAt: string;
}

const EMBED_COPY: Record<
  Locale,
  {
    unavailable: string;
    publicBadge: string;
    viewThread: string;
  }
> = {
  en: {
    unavailable: 'This public post is unavailable or cannot be embedded.',
    publicBadge: 'Public embed',
    viewThread: 'View thread',
  },
  hi: {
    unavailable: 'यह सार्वजनिक पोस्ट अनुपलब्ध है या एम्बेड नहीं की जा सकती।',
    publicBadge: 'सार्वजनिक एम्बेड',
    viewThread: 'थ्रेड देखें',
  },
  te: {
    unavailable: 'ఈ పబ్లిక్ పోస్ట్ అందుబాటులో లేదు లేదా ఎంబెడ్ చేయలేము.',
    publicBadge: 'పబ్లిక్ ఎంబెడ్',
    viewThread: 'థ్రెడ్ చూడండి',
  },
  ta: {
    unavailable: 'இந்தப் பொதுப் பதிவு கிடைக்கவில்லை அல்லது உட்பொதிக்க முடியாது.',
    publicBadge: 'பொது உட்பொதிப்பு',
    viewThread: 'உரையாடலைப் பார்',
  },
};

function normalizeEmbedPost(raw: Record<string, unknown>): PublicEmbedPost {
  return {
    id: String(raw.id ?? ''),
    authorHandle: typeof (raw.authorHandle ?? raw.author_handle) === 'string'
      ? String(raw.authorHandle ?? raw.author_handle)
      : null,
    authorStageName: typeof (raw.authorStageName ?? raw.author_stage_name) === 'string'
      ? String(raw.authorStageName ?? raw.author_stage_name)
      : null,
    title: String(raw.title ?? ''),
    body: String(raw.body ?? ''),
    visibility: String(raw.visibility ?? 'PUBLIC'),
    contentWarning: String(raw.contentWarning ?? raw.content_warning ?? ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    hashtags: Array.isArray(raw.hashtags) ? raw.hashtags.map(String) : [],
    likeCount: Number(raw.likeCount ?? raw.like_count ?? 0),
    repostCount: Number(raw.repostCount ?? raw.repost_count ?? 0),
    replyCount: Number(raw.replyCount ?? raw.reply_count ?? 0),
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export default async function EmbedPostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const postId = decodeURIComponent(id || '').trim();
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get('mf_lang')?.value);
  const c = EMBED_COPY[locale];
  const embedLabel = translate(locale, 'embedTitle');

  let post: PublicEmbedPost | null = null;
  try {
    const postUrl = resolveServiceUrl('api', { path: '/api/v1/community/feed/post' });
    // Strictly PUBLIC embed: never forward cookies or Authorization headers.
    const res = await fetch(
      `${postUrl}?postId=${encodeURIComponent(postId)}`,
      { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(4000) },
    );
    if (res.ok) {
      const json = (await res.json()) as { anchor?: Record<string, unknown> };
      if (json.anchor) {
        const candidate = normalizeEmbedPost(json.anchor);
        if (candidate.visibility === 'PUBLIC') {
          post = candidate;
        }
      }
    }
  } catch {
    post = null;
  }

  if (!post) {
    return (
      <div className="mf-card mf-stack-sm" style={{ maxWidth: 560, margin: '1rem auto' }}>
        <Badge tone="neutral">{embedLabel}</Badge>
        <p className="mf-muted" style={{ margin: 0 }}>{c.unavailable}</p>
      </div>
    );
  }

  const authorLabel = post.authorStageName || (post.authorHandle ? `@${post.authorHandle}` : 'MAN-FUND Creator');
  const initials = authorLabel.trim().slice(0, 2).toUpperCase() || 'MF';
  const tags = [...new Set([...post.hashtags, ...post.tags])].slice(0, 5);

  return (
    <article
      className="mf-feed-card"
      style={{ maxWidth: 600, margin: '0.75rem auto' }}
      aria-label={embedLabel}
    >
      <div className="mf-row-between">
        <div className="mf-row" style={{ gap: '0.65rem' }}>
          <div className="mf-feed-avatar" aria-hidden="true">{initials}</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{authorLabel}</div>
            {post.authorHandle && (
              <div className="mf-hint">@{post.authorHandle}</div>
            )}
          </div>
        </div>
        <Badge tone="success">{c.publicBadge}</Badge>
      </div>

      {post.contentWarning && (
        <Badge tone="warning">Notice: {post.contentWarning}</Badge>
      )}

      {post.title && (
        <h2 className="mf-h3" style={{ margin: 0 }}>{post.title}</h2>
      )}

      <p className="mf-feed-body">{post.body}</p>

      {tags.length > 0 && (
        <div className="mf-row" style={{ gap: '0.35rem' }}>
          {tags.map((tag) => (
            <span key={tag} className="mf-chip">#{tag}</span>
          ))}
        </div>
      )}

      <div className="mf-row-between" style={{ paddingTop: '0.45rem', borderTop: '1px solid var(--mf-border)', fontSize: '0.82rem' }}>
        <div className="mf-row" style={{ gap: '0.9rem', color: 'var(--mf-ink-muted)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <Heart size={13} /> {post.likeCount}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <Repeat2 size={13} /> {post.repostCount}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <MessageCircle size={13} /> {post.replyCount}
          </span>
        </div>
        <Link
          href={`/post/${encodeURIComponent(post.id)}`}
          className="mf-btn mf-btn-secondary mf-btn-sm"
          target="_top"
        >
          <span>{c.viewThread}</span>
          <ExternalLink size={12} />
        </Link>
      </div>
    </article>
  );
}
