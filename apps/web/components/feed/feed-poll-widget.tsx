'use client';

import { Check, SkipForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createSocialRequestId } from '../../lib/community-feed-state';
import { Badge } from '../ui';
import { apiFetch, formatApiError } from '../../lib/api';
import {
  asNum,
  getOptionVoteCount,
  getScaleVoteCount,
  normalizeFeedPoll,
  type FeedPoll,
} from './types';

export function FeedPollWidget({
  poll,
  canInteract,
  onUpdated,
  onError,
}: {
  poll: FeedPoll;
  canInteract: boolean;
  onUpdated: (updated: FeedPoll) => void;
  onError?: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [multiSelected, setMultiSelected] = useState<number[]>(() => poll.viewerVote?.optionIndices ?? []);
  const [textAnswer, setTextAnswer] = useState(() => poll.viewerVote?.textAnswer ?? '');
  const [showResults, setShowResults] = useState(false);
  const voteSeqRef = useRef(0);

  useEffect(() => {
    setMultiSelected(poll.viewerVote?.optionIndices ?? []);
    setTextAnswer(poll.viewerVote?.textAnswer ?? '');
  }, [poll.id, poll.viewerVote]);

  const isClosed =
    Boolean(poll.closedAt) ||
    Boolean(poll.isClosed) ||
    (Boolean(poll.closesAt) && Number.isFinite(Date.parse(poll.closesAt!)) && Date.parse(poll.closesAt!) <= Date.now());
  const hasResponded = poll.viewerVoted || poll.viewerSkipped;
  const displayResults = hasResponded || isClosed || showResults;

  async function submitVote(payload: Record<string, unknown>) {
    if (!canInteract || busy || isClosed || poll.viewerSkipped) return;
    const seq = ++voteSeqRef.current;
    setBusy(true);
    const res = await apiFetch<{ poll?: Record<string, unknown> }>('community/feed/polls/vote', {
      method: 'POST',
      body: {
        pollId: poll.id,
        requestId: createSocialRequestId('vote'),
        ...payload,
      },
    });
    if (seq !== voteSeqRef.current) return;
    setBusy(false);
    if (!res.ok) {
      onError?.(formatApiError(res.error, res.status));
      return;
    }
    if (res.data.poll) {
      const normalized = normalizeFeedPoll(res.data.poll);
      if (normalized) onUpdated(normalized);
    }
  }

  async function submitSkip() {
    if (!canInteract || busy || isClosed || poll.viewerVoted || poll.viewerSkipped) return;
    const seq = ++voteSeqRef.current;
    setBusy(true);
    const res = await apiFetch<{ poll?: Record<string, unknown>; skipsCount?: number }>('community/feed/polls/skip', {
      method: 'POST',
      body: {
        pollId: poll.id,
        requestId: createSocialRequestId('skip'),
      },
    });
    if (seq !== voteSeqRef.current) return;
    setBusy(false);
    if (!res.ok) {
      onError?.(formatApiError(res.error, res.status));
      return;
    }
    if (res.data.poll) {
      const normalized = normalizeFeedPoll(res.data.poll);
      if (normalized) onUpdated(normalized);
    } else {
      onUpdated({
        ...poll,
        viewerSkipped: true,
        skipsCount: asNum(res.data.skipsCount, poll.skipsCount + 1),
      });
    }
  }

  const totalVotes = Math.max(0, poll.votesCount);

  return (
    <div className="mf-poll-box" data-testid={`poll-widget-${poll.id}`}>
      <div className="mf-row-between" style={{ gap: '0.5rem' }}>
        <strong style={{ fontSize: '0.92rem' }}>{poll.question}</strong>
        <div className="mf-row" style={{ gap: '0.35rem' }}>
          <Badge tone={isClosed ? 'neutral' : 'info'}>
            {poll.pollType === 'single'
              ? 'Single choice'
              : poll.pollType === 'multi'
                ? `Multi choice${poll.maxChoices ? ` (up to ${poll.maxChoices})` : ''}`
                : poll.pollType === 'scale'
                  ? `Scale ${poll.scaleMin ?? 1}–${poll.scaleMax ?? 5}`
                  : 'Short answer'}
          </Badge>
          {isClosed && <Badge tone="warning">Closed</Badge>}
        </div>
      </div>

      {poll.pollType === 'single' && (
        <div className="mf-stack-sm" role="radiogroup" aria-label={poll.question}>
          {poll.options.map((opt, idx) => {
            const count = getOptionVoteCount(poll, idx);
            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
            const selected = poll.viewerVote?.optionIndex === idx;
            return (
              <button
                key={`${idx}-${opt}`}
                type="button"
                role="radio"
                aria-checked={selected}
                className="mf-poll-option"
                data-selected={selected ? 'true' : 'false'}
                disabled={!canInteract || busy || isClosed || poll.viewerSkipped}
                onClick={() => void submitVote({ optionIndex: idx })}
              >
                {displayResults && <span className="mf-poll-bar" style={{ width: `${pct}%` }} aria-hidden="true" />}
                <span style={{ position: 'relative', zIndex: 1, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  {selected && <Check size={14} />}
                  <span>{opt}</span>
                </span>
                {displayResults && (
                  <span className="mf-muted" style={{ position: 'relative', zIndex: 1, fontSize: '0.78rem' }}>
                    {pct}% ({count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {poll.pollType === 'multi' && (
        <div className="mf-stack-sm" role="group" aria-label={poll.question}>
          {poll.options.map((opt, idx) => {
            const count = getOptionVoteCount(poll, idx);
            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
            const selected = multiSelected.includes(idx);
            return (
              <button
                key={`${idx}-${opt}`}
                type="button"
                role="checkbox"
                aria-checked={selected}
                className="mf-poll-option"
                data-selected={selected ? 'true' : 'false'}
                disabled={!canInteract || busy || isClosed || poll.viewerSkipped}
                onClick={() => {
                  setMultiSelected((prev) => {
                    if (prev.includes(idx)) return prev.filter((i) => i !== idx);
                    const cap = poll.maxChoices ?? poll.options.length;
                    if (prev.length >= cap) return prev;
                    return [...prev, idx];
                  });
                }}
              >
                {displayResults && <span className="mf-poll-bar" style={{ width: `${pct}%` }} aria-hidden="true" />}
                <span style={{ position: 'relative', zIndex: 1, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  {selected && <Check size={14} />}
                  <span>{opt}</span>
                </span>
                {displayResults && (
                  <span className="mf-muted" style={{ position: 'relative', zIndex: 1, fontSize: '0.78rem' }}>
                    {pct}% ({count})
                  </span>
                )}
              </button>
            );
          })}
          {canInteract && !isClosed && !poll.viewerSkipped && (
            <div>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || multiSelected.length === 0}
                onClick={() => void submitVote({ optionIndices: multiSelected })}
              >
                {poll.viewerVoted ? 'Update selection' : 'Submit vote'}
              </button>
            </div>
          )}
        </div>
      )}

      {poll.pollType === 'scale' && (
        <div className="mf-stack-sm">
          <div className="mf-scale-grid" role="radiogroup" aria-label={poll.question}>
            {(() => {
              const min = poll.scaleMin ?? 1;
              const max = poll.scaleMax ?? 5;
              const values: number[] = [];
              for (let v = min; v <= max && values.length <= 21; v++) values.push(v);
              return values.map((val) => {
                const selected = poll.viewerVote?.scaleValue === val;
                const count = getScaleVoteCount(poll, val);
                return (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className="mf-scale-btn"
                    data-selected={selected ? 'true' : 'false'}
                    disabled={!canInteract || busy || isClosed || poll.viewerSkipped}
                    onClick={() => void submitVote({ scaleValue: val })}
                  >
                    <span className="mf-sr-only">Rate </span>
                    {val}
                    <span className="mf-sr-only"> out of {max}</span>
                    {displayResults && count > 0 ? ` (${count})` : ''}
                  </button>
                );
              });
            })()}
          </div>
          {displayResults && poll.scaleAverage !== null && poll.scaleAverage !== undefined && (
            <span className="mf-hint">Average rating: {poll.scaleAverage}</span>
          )}
        </div>
      )}

      {poll.pollType === 'text' && (
        <div className="mf-stack-sm">
          {canInteract && !isClosed && !poll.viewerSkipped && (
            <form
              className="mf-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!textAnswer.trim()) return;
                void submitVote({ textAnswer: textAnswer.trim() });
              }}
            >
              <label htmlFor={`poll-text-${poll.id}`} className="mf-hint" style={{ position: 'absolute', left: -9999 }}>
                Poll answer for {poll.question}
              </label>
              <input
                id={`poll-text-${poll.id}`}
                className="mf-input"
                style={{ flex: 1, minWidth: 160 }}
                placeholder="Write a brief response (1–500 characters)…"
                maxLength={500}
                value={textAnswer}
                onChange={(e) => setTextAnswer(e.target.value)}
              />
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !textAnswer.trim()}>
                {poll.viewerVoted ? 'Update' : 'Submit'}
              </button>
            </form>
          )}
          {(() => {
            const responses =
              poll.textAnswers && poll.textAnswers.length > 0
                ? poll.textAnswers
                : (poll.textResponses ?? []);
            if (!displayResults || responses.length === 0) return null;
            return (
              <div className="mf-stack-sm">
                <span className="mf-hint">Recent anonymous responses:</span>
                {responses.slice(0, 5).map((ans, idx) => (
                  <div key={idx} className="mf-card-subtle" style={{ padding: '0.45rem 0.7rem', fontSize: '0.84rem' }}>
                    {ans}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      <div className="mf-row-between" style={{ fontSize: '0.78rem' }}>
        <span className="mf-muted">
          {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'} · {poll.skipsCount} {poll.skipsCount === 1 ? 'skip' : 'skips'}
          {poll.viewerSkipped ? ' · You skipped this poll' : ''}
          {poll.closesAt ? ` · Closes ${new Date(poll.closesAt).toLocaleString()}` : ''}
        </span>
        <div className="mf-row" style={{ gap: '0.35rem' }}>
          {!displayResults && (
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setShowResults(true)}>
              Results
            </button>
          )}
          {canInteract && poll.allowSkip !== false && !isClosed && !poll.viewerVoted && !poll.viewerSkipped && (
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy} onClick={() => void submitSkip()}>
              <SkipForward size={13} />
              <span>Skip</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
