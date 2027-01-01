'use client';

import { Bot } from 'lucide-react';
import Link from 'next/link';
import { Badge } from '../ui';
import type { FeedQuote } from './types';

export function FeedQuoteEmbed({
  quote,
  onDetachQuote,
  onApproveQuote,
}: {
  quote: FeedQuote;
  onDetachQuote?: (quoteId: string) => void;
  onApproveQuote?: (quoteId: string) => void;
}) {
  if (quote.consentStatus === 'APPROVED' && quote.quotedPost) {
    return (
      <div className="mf-quote-card" data-testid="quoted-embed">
        <div className="mf-row-between">
          <div className="mf-row" style={{ gap: '0.35rem', fontSize: '0.82rem' }}>
            <strong>
              {quote.quotedPost.authorStageName ||
                (quote.quotedPost.authorHandle ? `@${quote.quotedPost.authorHandle}` : 'Creator')}
            </strong>
            {quote.quotedPost.authorIsBot && (
              <Badge tone="info">
                <Bot size={11} aria-hidden="true" /> Bot
              </Badge>
            )}
            {quote.quotedPost.authorHandle && <span className="mf-muted">@{quote.quotedPost.authorHandle}</span>}
          </div>
          <Link href={`/post/${encodeURIComponent(quote.quotedPost.id)}`} className="mf-hint" style={{ textDecoration: 'none' }}>
            View quoted post
          </Link>
        </div>
        <p style={{ margin: 0, fontSize: '0.88rem', whiteSpace: 'pre-wrap' }}>{quote.quotedPost.body}</p>
        {onDetachQuote && (
          <div>
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              onClick={() => onDetachQuote(quote.id)}
            >
              Detach quote
            </button>
          </div>
        )}
      </div>
    );
  }

  if (quote.consentStatus === 'DETACHED_BY_AUTHOR') {
    return (
      <p className="mf-muted" style={{ margin: 0, fontSize: '0.82rem' }} data-testid="quote-detached-notice">
        Quoted post detached by its author.
      </p>
    );
  }

  if (quote.consentStatus === 'APPROVED') {
    return (
      <p className="mf-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
        Quoted post was deleted or is unavailable.
      </p>
    );
  }

  return (
    <div className="mf-row-between" style={{ fontSize: '0.82rem' }}>
      <span className="mf-muted">Quote awaiting approval from the quoted author.</span>
      {onApproveQuote && (
        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => onApproveQuote(quote.id)}>
          Approve quote
        </button>
      )}
    </div>
  );
}
