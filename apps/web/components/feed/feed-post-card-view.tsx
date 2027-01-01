'use client';

import {
  Bookmark,
  Bot,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  Flag,
  Hash,
  Heart,
  History,
  Lock,
  MessageCircle,
  Quote,
  Repeat2,
  ShieldAlert,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Badge } from '../ui';
import { useI18n, type Locale } from '../../lib/i18n';
import { FeedMediaAttachments } from './feed-media-attachments';
import { FeedQuoteEmbed } from './feed-quote-embed';
import {
  formatThreadgateBadge,
  toSafeExternalUrl,
  type FeedPoll,
  type FeedPost,
} from './types';

const DynamicFeedPollWidget = dynamic(
  () => import('./feed-poll-widget').then((m) => m.FeedPollWidget),
  { ssr: true },
);

const CARD_COPY: Record<
  Locale,
  {
    saved: string;
    save: string;
    muteThread: string;
    unmuteThread: string;
    flag: string;
    threadgate: string;
    history: string;
  }
> = {
  en: {
    saved: 'Saved',
    save: 'Save',
    muteThread: 'Mute thread',
    unmuteThread: 'Unmute thread',
    flag: 'Flag',
    threadgate: 'Threadgate',
    history: 'History',
  },
  hi: {
    saved: 'सहेजा गया',
    save: 'सहेजें',
    muteThread: 'थ्रेड म्यूट करें',
    unmuteThread: 'थ्रेड अनम्यूट करें',
    flag: 'फ़्लैग',
    threadgate: 'थ्रेडगेट',
    history: 'इतिहास',
  },
  te: {
    saved: 'సేవ్ అయింది',
    save: 'సేవ్',
    muteThread: 'థ్రెడ్ మ్యూట్ చేయి',
    unmuteThread: 'థ్రెడ్ అన్‌మ్యూట్ చేయి',
    flag: 'ఫ్లాగ్',
    threadgate: 'థ్రెడ్‌గేట్',
    history: 'చరిత్ర',
  },
  ta: {
    saved: 'சேமிக்கப்பட்டது',
    save: 'சேமி',
    muteThread: 'உரையாடலை அமைதியாக்கு',
    unmuteThread: 'அமைதியை நீக்கு',
    flag: 'புகார்',
    threadgate: 'உரையாடல் கட்டுப்பாடு',
    history: 'வரலாறு',
  },
};

export function FeedPostCard({
  post,
  viewerAccountId,
  isAnchor = false,
  inThreadChain = false,
  onLikeToggle,
  onRepostToggle,
  onBookmarkToggle,
  onQuoteClick,
  onReplyClick,
  onEditClick,
  onDeleteClick,
  onHistoryClick,
  onThreadgateClick,
  onDetachQuote,
  onApproveQuote,
  onPollUpdated,
  onTagClick,
  onMuteThreadClick,
  onFlagClick,
  isThreadMuted = false,
  onError,
  footerSlot,
}: {
  post: FeedPost;
  viewerAccountId?: string | null;
  isAnchor?: boolean;
  inThreadChain?: boolean;
  onLikeToggle?: (post: FeedPost) => void;
  onRepostToggle?: (post: FeedPost) => void;
  onBookmarkToggle?: (post: FeedPost) => void;
  onQuoteClick?: (post: FeedPost) => void;
  onReplyClick?: (post: FeedPost) => void;
  onEditClick?: (post: FeedPost) => void;
  onDeleteClick?: (post: FeedPost) => void;
  onHistoryClick?: (post: FeedPost) => void;
  onThreadgateClick?: (post: FeedPost) => void;
  onDetachQuote?: (quoteId: string) => void;
  onApproveQuote?: (quoteId: string) => void;
  onPollUpdated?: (postId: string, poll: FeedPoll) => void;
  onTagClick?: (tag: string) => void;
  onMuteThreadClick?: (post: FeedPost) => void;
  onFlagClick?: (post: FeedPost) => void;
  isThreadMuted?: boolean;
  onError?: (msg: string) => void;
  footerSlot?: ReactNode;
}) {
  const { locale, t } = useI18n();
  const c = CARD_COPY[locale];
  const [cwRevealed, setCwRevealed] = useState(false);
  const [warnExpanded, setWarnExpanded] = useState(false);
  const [blurRevealed, setBlurRevealed] = useState(false);

  if (post.filterMatch?.action === 'hide') {
    return null;
  }

  const isAuthor = Boolean(viewerAccountId && viewerAccountId === post.authorId);
  const displayName = post.authorStageName || (post.authorHandle ? `@${post.authorHandle}` : 'Creator');
  const initials = displayName.replace(/^@/, '').slice(0, 2).toUpperCase() || 'MF';
  const hasFilterWarn = post.filterMatch?.action === 'warn';
  const hasFilterBlur = post.filterMatch?.action === 'blur';
  const filterMatchedLabel = post.filterMatch?.matched?.length
    ? post.filterMatch.matched.join(', ')
    : 'custom filter';
  const hasCw = Boolean(post.contentWarning.trim());
  const cwText = post.contentWarning.trim();

  const imageAttachments = post.attachments.filter((a) => a.attachmentKind === 'IMAGE');
  const linkAttachments = post.attachments.filter((a) => a.attachmentKind === 'LINK_CARD' && a.url);
  const hasPromotedGallery = imageAttachments.length > 4 || imageAttachments.some((a) => a.isGalleryPromoted);
  const gateLabel = formatThreadgateBadge(post.threadgate);

  return (
    <article
      className={`mf-feed-card ${isAnchor ? 'mf-feed-card-anchor' : ''} ${inThreadChain ? 'mf-thread-parent-wrap' : ''}`}
      data-testid={`feed-post-${post.id}`}
    >
      <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
        <div className="mf-row" style={{ gap: '0.65rem', minWidth: 0 }}>
          <div className="mf-feed-avatar" aria-hidden="true">{initials}</div>
          <div style={{ minWidth: 0 }}>
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              {post.authorHandle ? (
                <Link href={`/u/${encodeURIComponent(post.authorHandle)}`} style={{ fontWeight: 700, color: 'var(--mf-ink)', textDecoration: 'none' }}>
                  {displayName}
                </Link>
              ) : (
                <strong>{displayName}</strong>
              )}
              {post.authorIsBot && (
                <Badge tone="info">
                  <Bot size={12} aria-hidden="true" /> Bot
                </Badge>
              )}
              {post.authorHandle && <span className="mf-muted">@{post.authorHandle}</span>}
            </div>
            <div className="mf-row" style={{ gap: '0.4rem', fontSize: '0.78rem' }}>
              <Link href={`/post/${encodeURIComponent(post.id)}`} className="mf-muted" style={{ textDecoration: 'none' }}>
                <Clock size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                {new Date(post.createdAt).toLocaleString()}
              </Link>
              {post.revision > 1 && (
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  style={{ minHeight: 22, padding: '0 0.45rem', fontSize: '0.73rem' }}
                  onClick={() => onHistoryClick?.(post)}
                >
                  <History size={11} />
                  <span>Edited v{post.revision}</span>
                  <span className="mf-sr-only"> · View edit history</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="mf-row" style={{ gap: '0.35rem' }}>
          {post.threadPosition > 0 && <Badge tone="neutral">Thread #{post.threadPosition + 1}</Badge>}
          {post.postKind !== 'UPDATE' && <Badge tone="info">{post.postKind}</Badge>}
          {post.visibility !== 'PUBLIC' && (
            <Badge tone="warning">
              <Lock size={11} />
              {post.visibility}
            </Badge>
          )}
          {gateLabel && <Badge tone="neutral">{gateLabel}</Badge>}
        </div>
      </div>

      {post.title && <h3 className="mf-h3" style={{ margin: 0 }}>{post.title}</h3>}

      {hasFilterWarn && (
        <div
          data-testid="filter-warn-banner"
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.5rem',
            padding: '0.6rem 0.85rem',
            borderRadius: 'var(--mf-radius-xs)',
            background: 'var(--mf-accent-soft)',
            color: 'var(--mf-accent-soft-ink)',
            border: '1px solid rgba(158, 76, 6, 0.3)',
          }}
        >
          <div className="mf-row" style={{ gap: '0.45rem' }}>
            <ShieldAlert size={16} aria-hidden="true" />
            <span style={{ fontSize: '0.86rem', fontWeight: 600 }}>
              Filter warning ({filterMatchedLabel})
            </span>
          </div>
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            data-testid="filter-warn-toggle"
            aria-expanded={warnExpanded}
            onClick={() => setWarnExpanded((v) => !v)}
          >
            {warnExpanded ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            <span>{warnExpanded ? 'Hide filtered post' : 'Show filtered post'}</span>
          </button>
        </div>
      )}

      {hasFilterBlur && (
        <div
          data-testid="filter-blur-banner"
          className="mf-row-between"
          style={{
            padding: '0.5rem 0.8rem',
            borderRadius: 'var(--mf-radius-xs)',
            background: 'var(--mf-surface-subtle)',
            border: '1px solid var(--mf-border-strong)',
          }}
        >
          <span className="mf-muted" style={{ fontSize: '0.84rem' }}>
            Blurred by filter ({filterMatchedLabel})
          </span>
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            data-testid="filter-blur-toggle"
            aria-pressed={blurRevealed}
            onClick={() => setBlurRevealed((v) => !v)}
          >
            {blurRevealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            <span>{blurRevealed ? 'Re-blur content' : 'Reveal blurred content'}</span>
          </button>
        </div>
      )}

      {hasFilterWarn && !warnExpanded ? null : hasCw && !cwRevealed ? (
        <div className="mf-cw-shield" data-testid="content-warning-shield">
          <div className="mf-row" style={{ gap: '0.45rem' }}>
            <ShieldAlert size={16} />
            <span style={{ fontSize: '0.86rem', fontWeight: 600 }}>Content notice: {cwText}</span>
          </div>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setCwRevealed(true)}>
            <Eye size={14} />
            <span>Show content</span>
          </button>
        </div>
      ) : (
        <div
          data-testid={hasFilterBlur ? 'filter-blur-wrapper' : undefined}
          data-blurred={hasFilterBlur ? (blurRevealed ? 'false' : 'true') : undefined}
          style={
            hasFilterBlur
              ? {
                  filter: blurRevealed ? 'none' : 'blur(8px)',
                  transition: 'filter 0.18s ease',
                  userSelect: blurRevealed ? 'auto' : 'none',
                  pointerEvents: blurRevealed ? 'auto' : 'none',
                }
              : undefined
          }
        >
          {hasCw && (
            <div className="mf-row-between" style={{ fontSize: '0.78rem' }}>
              <Badge tone="warning">Notice: {cwText}</Badge>
              <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setCwRevealed(false)}>
                <EyeOff size={13} />
                <span>Hide</span>
              </button>
            </div>
          )}

          <p className="mf-feed-body">{post.body}</p>

          {(post.hashtags.length > 0 || post.tags.length > 0) && (
            <div className="mf-row" style={{ gap: '0.35rem' }}>
              {Array.from(new Set([...post.hashtags, ...post.tags])).map((tag) =>
                onTagClick ? (
                  <button
                    key={tag}
                    type="button"
                    className="mf-tag-pill"
                    onClick={() => onTagClick(tag)}
                  >
                    <Hash size={11} />
                    {tag}
                  </button>
                ) : (
                  <Link key={tag} href={`/community?tag=${encodeURIComponent(tag)}`} className="mf-chip">
                    <Hash size={11} />
                    {tag}
                  </Link>
                ),
              )}
            </div>
          )}

          {post.sourceAttribution && (() => {
            const safeSourceUrl = toSafeExternalUrl(post.sourceAttribution, true);
            return (
              <div className="mf-hint" style={{ fontSize: '0.79rem' }}>
                Source attribution:{' '}
                {safeSourceUrl ? (
                  <a href={safeSourceUrl} target="_blank" rel="noopener noreferrer">{post.sourceAttribution}</a>
                ) : (
                  <span>{post.sourceAttribution}</span>
                )}
              </div>
            );
          })()}

          <FeedMediaAttachments
            imageAttachments={imageAttachments}
            linkAttachments={linkAttachments}
            hasPromotedGallery={hasPromotedGallery}
          />

          {post.poll && (
            <DynamicFeedPollWidget
              poll={post.poll}
              canInteract={Boolean(viewerAccountId)}
              onUpdated={(updated) => onPollUpdated?.(post.id, updated)}
              onError={onError}
            />
          )}

          {post.quote && (
            <FeedQuoteEmbed
              quote={post.quote}
              onDetachQuote={onDetachQuote}
              onApproveQuote={onApproveQuote}
            />
          )}
        </div>
      )}

      <div className="mf-feed-actions">
        {onReplyClick ? (
          <button type="button" className="mf-feed-action-btn" onClick={() => onReplyClick(post)}>
            <MessageCircle size={15} />
            <span className="mf-sr-only">Reply </span>
            <span>{post.replyCount}</span>
          </button>
        ) : (
          <Link href={`/post/${encodeURIComponent(post.id)}`} className="mf-feed-action-btn">
            <MessageCircle size={15} />
            <span className="mf-sr-only">Open thread and replies </span>
            <span>{post.replyCount}</span>
          </Link>
        )}

        <button
          type="button"
          className="mf-feed-action-btn"
          data-active={post.viewerReposted ? 'true' : 'false'}
          aria-pressed={post.viewerReposted}
          disabled={!viewerAccountId}
          onClick={() => onRepostToggle?.(post)}
        >
          <Repeat2 size={15} />
          <span className="mf-sr-only">Repost </span>
          <span>{post.repostCount}</span>
        </button>

        {onQuoteClick && post.threadgate?.allowQuotes !== false && post.threadgate?.quoteApprovalMode !== 'NONE' && (
          <button
            type="button"
            className="mf-feed-action-btn"
            disabled={!viewerAccountId}
            onClick={() => onQuoteClick(post)}
          >
            <Quote size={15} />
            <span className="mf-sr-only">Quote post </span>
            <span>{post.quoteCount}</span>
          </button>
        )}

        <button
          type="button"
          className="mf-feed-action-btn"
          data-active={post.viewerLiked ? 'true' : 'false'}
          aria-pressed={post.viewerLiked}
          disabled={!viewerAccountId}
          onClick={() => onLikeToggle?.(post)}
        >
          <Heart size={15} />
          <span className="mf-sr-only">Like </span>
          <span>{post.likeCount}</span>
        </button>

        <button
          type="button"
          className="mf-feed-action-btn"
          data-active={post.viewerBookmarked ? 'true' : 'false'}
          aria-pressed={post.viewerBookmarked}
          disabled={!viewerAccountId}
          onClick={() => onBookmarkToggle?.(post)}
        >
          <Bookmark size={15} />
          <span>{post.viewerBookmarked ? c.saved : c.save}</span>
          <span className="mf-sr-only"> bookmark</span>
        </button>

        <span style={{ flex: 1 }} />

        {viewerAccountId && onMuteThreadClick && (
          <button
            type="button"
            className="mf-feed-action-btn"
            aria-pressed={isThreadMuted}
            onClick={() => onMuteThreadClick(post)}
          >
            {isThreadMuted ? <Volume2 size={14} /> : <VolumeX size={14} />}
            <span>{isThreadMuted ? c.unmuteThread : c.muteThread}</span>
          </button>
        )}
        {viewerAccountId && onFlagClick && (
          <button type="button" className="mf-feed-action-btn" onClick={() => onFlagClick(post)}>
            <Flag size={14} />
            <span>{c.flag}</span>
          </button>
        )}
        {isAuthor && onThreadgateClick && (
          <button type="button" className="mf-feed-action-btn" onClick={() => onThreadgateClick(post)}>
            <Lock size={14} />
            <span>{c.threadgate}</span>
            <span className="mf-sr-only"> settings</span>
          </button>
        )}
        {isAuthor && onEditClick && (
          <button type="button" className="mf-feed-action-btn" onClick={() => onEditClick(post)}>
            <Edit3 size={14} />
            <span>{t('edit')}</span>
            <span className="mf-sr-only"> post</span>
          </button>
        )}
        {onHistoryClick && (
          <button type="button" className="mf-feed-action-btn" onClick={() => onHistoryClick(post)}>
            <History size={14} />
            <span>{c.history}</span>
          </button>
        )}
        {isAuthor && onDeleteClick && (
          <button type="button" className="mf-feed-action-btn" onClick={() => onDeleteClick(post)}>
            <Trash2 size={14} />
            <span>{t('delete')}</span>
            <span className="mf-sr-only"> post</span>
          </button>
        )}
      </div>

      {footerSlot}
    </article>
  );
}
